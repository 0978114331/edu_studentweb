import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildChatContents,
  getAssistantSystemInstruction,
  getToolSystemInstruction,
  mapGeminiError,
} from '../_lib/aiPrompts';
import { getEnginePreference, hasBinaryPdfAttachment } from '../_lib/aiRouter';
import { isGeminiConfigured, streamChatReply } from '../_lib/gemini';
import {
  isOpenAiConfigured,
  OpenAiRequestError,
  streamOpenAiChat,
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

    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    if (!geminiReady && !openAiReady) {
      const mapped = mapGeminiError(new Error('GEMINI_API_KEY_MISSING'));
      sendJson(res, mapped.status, { error: mapped.message, code: mapped.code });
      return;
    }

    const hasPdf = hasBinaryPdfAttachment(messages);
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

    const tryOpenAiFirst = (preferOpenAi && openAiReady) || (!geminiReady && openAiReady && !hasPdf);
    let openAiYielded = false;

    try {
      if (tryOpenAiFirst) {
        try {
          for await (const chunk of streamOpenAiChat({
            messages,
            systemInstruction,
            model: 'gpt-4o',
          })) {
            if (!openAiYielded) {
              res.write(`data: ${JSON.stringify({ engine: 'openai', model: 'gpt-4o' })}\n\n`);
              openAiYielded = true;
            }
            res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
          }
          res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
          res.end();
          return;
        } catch (openAiErr) {
          if (openAiYielded || !geminiReady || !shouldFallbackFromOpenAi(openAiErr)) {
            throw openAiErr;
          }
        }
      }

      if (!geminiReady) {
        throw new Error('GEMINI_API_KEY_MISSING');
      }

      let geminiMetaSent = false;
      try {
        for await (const chunk of streamChatReply(messages, lang, safeToolContext)) {
          if (!geminiMetaSent) {
            res.write(
              `data: ${JSON.stringify({
                engine: 'gemini',
                model: 'gemini-4-hydrogen',
                ...(tryOpenAiFirst ? { fallbackFrom: 'openai' } : {}),
              })}\n\n`
            );
            geminiMetaSent = true;
          }
          res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
        }
      } catch (geminiErr) {
        if (!geminiMetaSent && openAiReady && !tryOpenAiFirst && !hasPdf) {
          let fallbackOpenAiYielded = false;
          for await (const chunk of streamOpenAiChat({
            messages,
            systemInstruction,
            model: 'gpt-4o',
          })) {
            if (!fallbackOpenAiYielded) {
              res.write(
                `data: ${JSON.stringify({
                  engine: 'openai',
                  model: 'gpt-4o',
                  fallbackFrom: 'gemini',
                })}\n\n`
              );
              fallbackOpenAiYielded = true;
            }
            res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
          }
        } else {
          throw geminiErr;
        }
      }
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.write(`data: ${JSON.stringify({ error: mapped.message, code: mapped.code })}\n\n`);
      res.end();
    }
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
