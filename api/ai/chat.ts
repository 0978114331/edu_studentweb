import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildChatContents,
  getAssistantSystemInstruction,
  getToolSystemInstruction,
  mapGeminiError,
} from '../_lib/aiPrompts';
import {
  hasBinaryPdfAttachment,
  hasCodingIntent,
  resolvePreferredEngine,
  resolveProviderOrder,
} from '../_lib/aiRouter';
import {
  isAnthropicConfigured,
  runAnthropicPrompt,
  streamAnthropicConversation,
} from '../_lib/anthropic';
import { verifyCallerIdentity } from '../_lib/adminSettingsStore';
import { isGeminiConfigured, runToolPrompt, streamChatReply } from '../_lib/gemini';
import { collaborateMeetingReportSynthesis, type CollabEngine } from '../_lib/multiAiCollab';
import { isOpenAiConfigured, runOpenAiPrompt, streamOpenAiChat } from '../_lib/openai';
import { createDistributedRateLimiter } from '../_lib/rateLimit';
import { applyCorsHeaders, applySecurityHeaders } from '../_lib/security';
import { assertToolEnabledForRequest, resolveToolSlugForAiRoute } from '../_lib/toolPermissions';
import { consumeToolCreditAfterAiOutput, resolveServerToolEntitlement } from '../_lib/walletStore';

const aiChatRateLimiter = createDistributedRateLimiter({
  id: 'ai_chat',
  windowMs: 60_000,
  maxRequests: 35,
  ipBurstMaxRequests: 70,
});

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
    applySecurityHeaders(res, { isApiRoute: true, noStore: true });
    applyCorsHeaders(req, res);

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

    const verdict = await aiChatRateLimiter.checkRequest({
      headers: req.headers,
      remoteAddress: req.socket?.remoteAddress,
    });
    res.setHeader('X-RateLimit-Limit', String(verdict.limit));
    res.setHeader('X-RateLimit-Remaining', String(verdict.remaining));
    res.setHeader('X-RateLimit-Reset', String(verdict.resetAfterSec));
    if (!verdict.allowed) {
      res.setHeader('Retry-After', String(verdict.resetAfterSec));
      sendJson(res, 429, {
        error: `Too many AI requests. Please wait ${verdict.resetAfterSec}s before trying again.`,
        code: 'RATE_LIMITED',
      });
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
    const activeSlug = safeToolContext?.slug ?? targetSlug ?? undefined;
    const isCoding = hasCodingIntent(messages, activeSlug);
    const providerOrder = resolveProviderOrder({
      slug: activeSlug,
      settings: perm.settings,
      configured: { gemini: geminiReady, openai: openAiReady, anthropic: anthropicReady },
      hasPdf,
      isCoding,
    });

    if (providerOrder.length === 0) {
      if (hasPdf) {
        sendJson(res, 400, {
          error: 'PDF attachments require Gemini or Claude to be configured and enabled in Admin Settings.',
          code: 'PDF_REQUIRES_VISION_ENGINE',
        });
      } else {
        sendJson(res, 503, {
          error: 'No AI engine is currently enabled. Please enable Gemini, OpenAI, or Claude in Admin Settings.',
          code: 'NO_AI_ENGINE_ENABLED',
        });
      }
      return;
    }

    const caller = await verifyCallerIdentity(req.headers);
    const entitlement = await resolveServerToolEntitlement({
      slug: activeSlug ?? null,
      userId: caller.userId,
      role: caller.role,
      profile: caller.profile,
      bearerToken: caller.bearerToken,
      settings: perm.settings,
    });
    if (!entitlement.entitled) {
      sendJson(res, entitlement.status, {
        error: entitlement.error,
        code: entitlement.code,
        ...(typeof entitlement.required === 'number' ? { required: entitlement.required } : {}),
        ...(typeof entitlement.credit === 'number' ? { credit: entitlement.credit } : {}),
        ...(typeof entitlement.balance === 'number' ? { balance: entitlement.balance } : {}),
        ...(entitlement.toolName ? { toolName: entitlement.toolName } : {}),
        ...(entitlement.toolSlug ? { toolSlug: entitlement.toolSlug } : {}),
      });
      return;
    }

    const preferredEngine = resolvePreferredEngine({
      slug: activeSlug,
      settings: perm.settings,
      hasPdf,
      isCoding,
    });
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

    const enabledEngines = perm.settings.enabledEngines;
    const collabStatus = {
      gemini: geminiReady && enabledEngines.gemini !== false,
      openai: openAiReady && !hasPdf && enabledEngines.openai !== false,
      anthropic: anthropicReady && enabledEngines.anthropic !== false,
    };
    const availableTextCount = [collabStatus.gemini, collabStatus.openai, collabStatus.anthropic].filter(
      Boolean
    ).length;

    if (
      safeToolContext?.slug === 'ai-voice-report' &&
      !hasPdf &&
      perm.settings.autoFailover !== false &&
      availableTextCount >= 2 &&
      Array.isArray(messages)
    ) {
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
            preferredEngine,
            status: collabStatus,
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

          if (collab.text?.trim()) {
            res.write(
              `data: ${JSON.stringify({
                engine: collab.primaryEngine,
                model: collab.model,
                enginesUsed: collab.enginesUsed,
                ...(collab.fallbackFrom ? { fallbackFrom: collab.fallbackFrom } : {}),
              })}\n\n`
            );
            res.write(`data: ${JSON.stringify({ text: collab.text })}\n\n`);
            const creditRes = await consumeToolCreditAfterAiOutput({
              slug: activeSlug ?? null,
              userId: caller.userId,
              role: caller.role,
              accountName: caller.accountName,
              email: caller.email,
              bearerToken: caller.bearerToken,
              settings: perm.settings,
            });
            if (creditRes.ok && creditRes.wallet) {
              res.write(`data: ${JSON.stringify({ wallet: creditRes.wallet })}\n\n`);
            }
            res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
            res.end();
            return;
          }
        }
      } catch {
        // Fall through seamlessly to normal streaming failover loop
      }
    }

    let lastErr: unknown;
    let lastFailedProvider: CollabEngine | undefined;
    let firstAttempted: CollabEngine | undefined;

    for (const provider of providerOrder) {
      if (!firstAttempted) firstAttempted = provider;
      let yieldedForProvider = false;
      let pendingWhitespace = '';
      try {
        if (provider === 'openai') {
          for await (const chunk of streamOpenAiChat({
            messages,
            systemInstruction,
            model: 'gpt-4o',
          })) {
            if (!yieldedForProvider) {
              if (!chunk.trim()) {
                pendingWhitespace += chunk;
                continue;
              }
              res.write(
                `data: ${JSON.stringify({
                  engine: 'openai',
                  model: 'gpt-4o',
                  enginesUsed: ['openai'],
                  ...(firstAttempted !== 'openai' ? { fallbackFrom: firstAttempted } : {}),
                })}\n\n`
              );
              yieldedForProvider = true;
              res.write(`data: ${JSON.stringify({ text: pendingWhitespace + chunk })}\n\n`);
              pendingWhitespace = '';
            } else {
              res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
            }
          }
        } else if (provider === 'gemini') {
          for await (const chunk of streamChatReply(messages, lang, safeToolContext)) {
            if (!yieldedForProvider) {
              if (!chunk.trim()) {
                pendingWhitespace += chunk;
                continue;
              }
              res.write(
                `data: ${JSON.stringify({
                  engine: 'gemini',
                  model: 'gemini-4-hydrogen',
                  enginesUsed: ['gemini'],
                  ...(firstAttempted !== 'gemini' ? { fallbackFrom: firstAttempted } : {}),
                })}\n\n`
              );
              yieldedForProvider = true;
              res.write(`data: ${JSON.stringify({ text: pendingWhitespace + chunk })}\n\n`);
              pendingWhitespace = '';
            } else {
              res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
            }
          }
        } else {
          for await (const chunk of streamAnthropicConversation({
            messages,
            systemInstruction,
          })) {
            if (!yieldedForProvider) {
              if (!chunk.trim()) {
                pendingWhitespace += chunk;
                continue;
              }
              res.write(
                `data: ${JSON.stringify({
                  engine: 'anthropic',
                  model: 'claude-sonnet-4-5',
                  enginesUsed: ['anthropic'],
                  ...(firstAttempted !== 'anthropic' ? { fallbackFrom: firstAttempted } : {}),
                })}\n\n`
              );
              yieldedForProvider = true;
              res.write(`data: ${JSON.stringify({ text: pendingWhitespace + chunk })}\n\n`);
              pendingWhitespace = '';
            } else {
              res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
            }
          }
        }

        if (yieldedForProvider) {
          const creditRes = await consumeToolCreditAfterAiOutput({
            slug: activeSlug ?? null,
            userId: caller.userId,
            role: caller.role,
            accountName: caller.accountName,
            email: caller.email,
            bearerToken: caller.bearerToken,
            settings: perm.settings,
          });
          if (creditRes.ok && creditRes.wallet) {
            res.write(`data: ${JSON.stringify({ wallet: creditRes.wallet })}\n\n`);
          }
          res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
          res.end();
          return;
        }
        lastFailedProvider = provider;
        lastErr = Object.assign(new Error(`${provider} returned no text.`), { engine: provider });
      } catch (err) {
        lastFailedProvider = provider;
        if (err instanceof Error) {
          try {
            (err as Error & { engine?: CollabEngine }).engine ??= provider;
          } catch {
            // Ignore
          }
        }
        lastErr = err;
        if (yieldedForProvider) {
          throw err;
        }
      }
    }

    throw (
      lastErr ??
      Object.assign(new Error('All configured AI providers failed.'), {
        engine: lastFailedProvider ?? (providerOrder.length === 1 ? providerOrder[0] : undefined),
      })
    );
  } catch (err) {
    const mapped = mapGeminiError(err);
    if (!res.headersSent) {
      sendJson(res, mapped.status, {
        error: mapped.message,
        code: mapped.code,
        ...(mapped.engine ? { engine: mapped.engine } : {}),
      });
    } else if (!res.writableEnded) {
      res.write(
        `data: ${JSON.stringify({
          error: mapped.message,
          code: mapped.code,
          ...(mapped.engine ? { engine: mapped.engine } : {}),
        })}\n\n`
      );
      res.end();
    }
  }
}
