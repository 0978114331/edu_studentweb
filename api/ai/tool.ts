import type { IncomingMessage, ServerResponse } from 'node:http';
import { getToolSystemInstruction, mapGeminiError } from '../_lib/aiPrompts';
import { getEnginePreference, hasBinaryPdfAttachment } from '../_lib/aiRouter';
import { isAnthropicConfigured, runAnthropicPrompt } from '../_lib/anthropic';
import { isGeminiConfigured, runToolPrompt } from '../_lib/gemini';
import {
  isOpenAiConfigured,
  OpenAiRequestError,
  runOpenAiPrompt,
} from '../_lib/openai';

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

function shouldFallbackFromOpenAi(err: unknown): boolean {
  if (err instanceof OpenAiRequestError) {
    return (
      err.code === 'OPENAI_API_KEY_MISSING' ||
      err.code === 'OPENAI_BILLING_REQUIRED' ||
      err.code === 'OPENAI_KEY_INVALID' ||
      err.code === 'OPENAI_RATE_LIMIT' ||
      err.status >= 500
    );
  }
  return false;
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

    const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
    if ((typeof body.input !== 'string' || !body.input.trim()) && !hasAttachments) {
      sendJson(res, 400, {
        error: 'Please enter your input or attach a file before running the tool.',
        code: 'BAD_REQUEST',
      });
      return;
    }

    const slug = typeof body.slug === 'string' ? body.slug : 'ai-chat';
    const name = typeof body.name === 'string' ? body.name : undefined;
    const description = typeof body.description === 'string' ? body.description : undefined;
    const input = typeof body.input === 'string' ? body.input : '';
    const lang = typeof body.lang === 'string' ? body.lang : undefined;

    const hasPdf = hasBinaryPdfAttachment([{ attachments: body.attachments }]);
    const preferOpenAi = getEnginePreference(slug) === 'openai' && !hasPdf;
    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    const anthropicReady = isAnthropicConfigured();
    const isVoiceReport = slug === 'ai-voice-report';

    const maybePolishVoiceReportWithClaude = async (
      draftOutput: string,
      baseEngine: string
    ): Promise<{ output: string; enginesUsed: string[] }> => {
      const enginesUsed = [baseEngine];
      if (!isVoiceReport || !anthropicReady) {
        return { output: draftOutput, enginesUsed };
      }
      try {
        const polished = await runAnthropicPrompt({
          systemInstruction: getToolSystemInstruction(slug, name, description, lang),
          input: `Please review, refine, and format the following draft voice report into a clean, publication-ready Word document structure. Preserve every detail and follow strict Khmer/English rules (never use Thai script).\n\nSource Notes:\n${input}\n\nDraft Report:\n${draftOutput}`,
        });
        enginesUsed.push('anthropic');
        return { output: polished.text || draftOutput, enginesUsed };
      } catch {
        return { output: draftOutput, enginesUsed };
      }
    };

    if (preferOpenAi && openAiReady) {
      try {
        const draft = await runOpenAiPrompt({
          input,
          attachments: body.attachments,
          systemInstruction: getToolSystemInstruction(slug, name, description, lang),
          model: 'gpt-4o',
        });
        const finalized = await maybePolishVoiceReportWithClaude(draft, 'openai');
        sendJson(res, 200, {
          output: finalized.output,
          engine: 'openai',
          model: 'gpt-4o',
          enginesUsed: finalized.enginesUsed,
        });
        return;
      } catch (openAiErr) {
        if ((!geminiReady && !anthropicReady) || !shouldFallbackFromOpenAi(openAiErr)) {
          throw openAiErr;
        }
      }
    }

    if (!geminiReady && openAiReady && !hasPdf) {
      const draft = await runOpenAiPrompt({
        input,
        attachments: body.attachments,
        systemInstruction: getToolSystemInstruction(slug, name, description, lang),
        model: 'gpt-4o',
      });
      const finalized = await maybePolishVoiceReportWithClaude(draft, 'openai');
      sendJson(res, 200, {
        output: finalized.output,
        engine: 'openai',
        model: 'gpt-4o',
        enginesUsed: finalized.enginesUsed,
      });
      return;
    }

    if (!geminiReady && !openAiReady && anthropicReady && !hasPdf) {
      const claude = await runAnthropicPrompt({
        input,
        systemInstruction: getToolSystemInstruction(slug, name, description, lang),
      });
      sendJson(res, 200, {
        output: claude.text,
        engine: 'anthropic',
        model: claude.model,
        enginesUsed: ['anthropic'],
      });
      return;
    }

    try {
      const draft = await runToolPrompt({
        slug,
        name,
        description,
        input,
        attachments: body.attachments,
        lang,
      });
      const finalized = await maybePolishVoiceReportWithClaude(draft, 'gemini');
      sendJson(res, 200, {
        output: finalized.output,
        engine: 'gemini',
        model: 'gemini-4-hydrogen',
        enginesUsed: finalized.enginesUsed,
      });
    } catch (geminiErr) {
      if (openAiReady && !preferOpenAi && !hasPdf) {
        const draft = await runOpenAiPrompt({
          input,
          attachments: body.attachments,
          systemInstruction: getToolSystemInstruction(slug, name, description, lang),
          model: 'gpt-4o',
        });
        const finalized = await maybePolishVoiceReportWithClaude(draft, 'openai');
        sendJson(res, 200, {
          output: finalized.output,
          engine: 'openai',
          model: 'gpt-4o',
          fallbackFrom: 'gemini',
          enginesUsed: finalized.enginesUsed,
        });
        return;
      }
      throw geminiErr;
    }
  } catch (err) {
    const mapped = mapGeminiError(err);
    if (!res.headersSent) {
      sendJson(res, mapped.status, { error: mapped.message, code: mapped.code });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
