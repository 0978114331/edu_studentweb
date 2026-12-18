import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildChatContents,
  getAssistantSystemInstruction,
  getToolSystemInstruction,
  mapGeminiError,
} from '../_lib/aiPrompts';
import { getEnginePreference, hasBinaryPdfAttachment } from '../_lib/aiRouter';
import { isAnthropicConfigured, runAnthropicConversation, runAnthropicPrompt } from '../_lib/anthropic';
import { isGeminiConfigured, runToolPrompt, streamChatReply } from '../_lib/gemini';
import { collaborateMeetingReportSynthesis, type CollabEngine } from '../_lib/multiAiCollab';
import { isOpenAiConfigured, runOpenAiPrompt, streamOpenAiChat } from '../_lib/openai';
import { assertToolEnabledForRequest, resolveToolSlugForAiRoute } from '../_lib/toolPermissions';

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (Buffer.isBuffer(preParsed)) {
    const rawBuf = preParsed.toString('utf8').trim();
    return rawBuf ? (JSON.parse(rawBuf) as Record<string, unknown>) : {};
  }
  if (preParsed && typeof preParsed === 'object') {
    return preParsed as Record<string, unknown>;
  }
  if (typeof preParsed === 'string' && preParsed.trim()) {
    return JSON.parse(preParsed) as Record<string, unknown>;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      sendJson(res, 405, { error: 'Method Not Allowed', code: 'METHOD_NOT_ALLOWED' });
      return;
    }

    let body: Record<string, unknown> = {};
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON request body.', code: 'BAD_REQUEST' });
      return;
    }

    const messages = body.messages;
    const lang = typeof body.lang === 'string' ? body.lang : undefined;
    const rawToolContext =
      body.toolContext && typeof body.toolContext === 'object'
        ? (body.toolContext as { slug?: unknown; name?: unknown; description?: unknown })
        : undefined;

    try {
      buildChatContents(messages);
    } catch (err) {
      const mapped = mapGeminiError(err);
      sendJson(res, 400, { error: mapped.message, code: mapped.code });
      return;
    }

    const safeToolContext =
      rawToolContext && typeof rawToolContext.slug === 'string' && rawToolContext.slug.trim()
        ? {
            slug: rawToolContext.slug.trim(),
            name: typeof rawToolContext.name === 'string' ? rawToolContext.name : undefined,
            description:
              typeof rawToolContext.description === 'string'
                ? rawToolContext.description
                : undefined,
          }
        : undefined;

    const targetSlug = resolveToolSlugForAiRoute('/api/ai/chat', body);
    const perm = await assertToolEnabledForRequest(req, targetSlug);
    if (!perm.allowed) {
      sendJson(res, perm.status, { error: perm.error, code: perm.code });
      return;
    }

    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    const anthropicReady = isAnthropicConfigured();

    if (!geminiReady && !openAiReady && !anthropicReady) {
      const mapped = mapGeminiError(new Error('GEMINI_API_KEY_MISSING'));
      sendJson(res, mapped.status, { error: mapped.message, code: mapped.code });
      return;
    }

    const hasPdf = hasBinaryPdfAttachment(messages);
    if (hasPdf && !geminiReady) {
      sendJson(res, 400, {
        error: 'PDF attachments require GEMINI_API_KEY in server secrets.',
        code: 'PDF_REQUIRES_GEMINI',
      });
      return;
    }

    const preferOpenAi = getEnginePreference(safeToolContext?.slug) === 'openai' && !hasPdf;
    const systemInstruction = safeToolContext?.slug
      ? getToolSystemInstruction(
          safeToolContext.slug,
          safeToolContext.name,
          safeToolContext.description,
          lang
        )
      : getAssistantSystemInstruction(lang);

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const availableTextCount = [geminiReady, openAiReady && !hasPdf, anthropicReady && !hasPdf].filter(
      Boolean
    ).length;

    // Collaborative multi-AI pipeline for Meeting Voice Report when 2+ engines are active
    if (safeToolContext?.slug === 'ai-voice-report' && !hasPdf && availableTextCount >= 2 && Array.isArray(messages)) {
      try {
        const lastUserMsg = [...messages]
          .reverse()
          .find((m) => m && typeof m === 'object' && (m as { role?: unknown }).role === 'user') as
          | { content?: unknown }
          | undefined;
        const userText = typeof lastUserMsg?.content === 'string' ? lastUserMsg.content : '';
        if (userText.trim()) {
          const collab = await collaborateMeetingReportSynthesis({
            input: userText,
            systemInstruction,
            preferredEngine: preferOpenAi ? 'openai' : 'gemini',
            status: {
              gemini: geminiReady,
              openai: openAiReady,
              anthropic: anthropicReady,
            },
            runners: {
              gemini: async (sys, input) => ({
                text: await runToolPrompt({
                  slug: 'ai-voice-report',
                  name: safeToolContext.name,
                  description: sys,
                  input,
                  lang,
                }),
                model: 'gemini-4-hydrogen',
              }),
              openai: async (sys, input) => ({
                text: await runOpenAiPrompt({
                  input,
                  systemInstruction: sys,
                  model: 'gpt-4o',
                }),
                model: 'gpt-4o',
              }),
              anthropic: async (sys, input) => {
                const out = await runAnthropicPrompt({ input, systemInstruction: sys });
                return { text: out.text, model: out.model };
              },
            },
          });

          res.write(
            `data: ${JSON.stringify({
              engine: collab.primaryEngine,
              model: collab.model,
              enginesUsed: collab.enginesUsed,
              ...(collab.fallbackFrom ? { fallbackFrom: collab.fallbackFrom } : {}),
            })}\n\n`
          );
          res.write(`data: ${JSON.stringify({ text: collab.text })}\n\n`);
          res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
          res.end();
          return;
        }
      } catch {
        // Fall through seamlessly to normal streaming failover loop
      }
    }

    const baseOrder: CollabEngine[] = preferOpenAi
      ? ['openai', 'gemini', 'anthropic']
      : ['gemini', 'openai', 'anthropic'];
    const providerOrder = baseOrder.filter((p) => {
      if (p === 'gemini') return geminiReady;
      if (p === 'openai') return openAiReady && !hasPdf;
      return anthropicReady && !hasPdf;
    });

    let lastErr: unknown;
    let firstAttempted: CollabEngine | undefined;

    for (const provider of providerOrder) {
      if (!firstAttempted) firstAttempted = provider;
      let yieldedForProvider = false;
      try {
        if (provider === 'openai') {
          for await (const chunk of streamOpenAiChat({
            messages,
            systemInstruction,
            model: 'gpt-4o',
          })) {
            if (!yieldedForProvider) {
              res.write(
                `data: ${JSON.stringify({
                  engine: 'openai',
                  model: 'gpt-4o',
                  enginesUsed: ['openai'],
                  ...(firstAttempted !== 'openai' ? { fallbackFrom: firstAttempted } : {}),
                })}\n\n`
              );
              yieldedForProvider = true;
            }
            res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
          }
        } else if (provider === 'gemini') {
          for await (const chunk of streamChatReply(messages, lang, safeToolContext)) {
            if (!yieldedForProvider) {
              res.write(
                `data: ${JSON.stringify({
                  engine: 'gemini',
                  model: 'gemini-4-hydrogen',
                  enginesUsed: ['gemini'],
                  ...(firstAttempted !== 'gemini' ? { fallbackFrom: firstAttempted } : {}),
                })}\n\n`
              );
              yieldedForProvider = true;
            }
            res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
          }
        } else {
          const claude = await runAnthropicConversation({
            messages,
            systemInstruction,
          });
          res.write(
            `data: ${JSON.stringify({
              engine: 'anthropic',
              model: claude.model,
              enginesUsed: ['anthropic'],
              ...(firstAttempted !== 'anthropic' ? { fallbackFrom: firstAttempted } : {}),
            })}\n\n`
          );
          yieldedForProvider = true;
          res.write(`data: ${JSON.stringify({ text: claude.text })}\n\n`);
        }

        if (yieldedForProvider) {
          res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
          res.end();
          return;
        }
      } catch (err) {
        lastErr = err;
        if (yieldedForProvider) {
          throw err;
        }
      }
    }

    throw lastErr ?? new Error('All configured AI providers failed.');
  } catch (err) {
    const mapped = mapGeminiError(err);
    if (!res.headersSent) {
      sendJson(res, mapped.status, { error: mapped.message, code: mapped.code });
    } else if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ error: mapped.message, code: mapped.code })}\n\n`);
      res.end();
    }
  }
}
