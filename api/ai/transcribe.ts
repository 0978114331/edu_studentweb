import type { IncomingMessage, ServerResponse } from 'node:http';
import { mapGeminiError } from '../_lib/aiPrompts';
import { isGeminiConfigured, transcribeAudioWithGemini } from '../_lib/gemini';
import { isOpenAiConfigured, transcribeAudioWithOpenAi } from '../_lib/openai';
import {
  cleanBilingualTranscript,
  detectTranscriptLanguage,
} from '../../src/lib/transcriptClean';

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

    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : 'audio/webm';
    const mimeType = rawMime === 'video/mp4' ? 'audio/mp4' : rawMime;
    const lang = typeof body.lang === 'string' ? body.lang : undefined;

    if (!audioBase64 || audioBase64.length > 16_000_000) {
      sendJson(res, 400, {
        error: 'Please record a short voice message before submitting.',
        code: 'BAD_AUDIO',
      });
      return;
    }

    if (!mimeType.startsWith('audio/')) {
      sendJson(res, 400, {
        error: 'Unsupported audio MIME type.',
        code: 'BAD_AUDIO',
      });
      return;
    }

    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();

    if (!geminiReady && !openAiReady) {
      sendJson(res, 503, {
        error: 'AI voice transcription requires GEMINI_API_KEY or OPENAI_API_KEY in server secrets.',
        code: 'GEMINI_API_KEY_MISSING',
      });
      return;
    }

    // Prefer Gemini for Khmer & bilingual dictation accuracy when available, or OpenAI Whisper
    if (geminiReady) {
      try {
        const result = await transcribeAudioWithGemini({ audioBase64, mimeType, lang });
        const cleaned = cleanBilingualTranscript(result.text);
        sendJson(res, 200, {
          text: cleaned,
          detectedLang: detectTranscriptLanguage(cleaned),
          engine: 'gemini',
        });
        return;
      } catch (err) {
        if (!openAiReady) throw err;
      }
    }

    const result = await transcribeAudioWithOpenAi({ audioBase64, mimeType, lang });
    const cleaned = cleanBilingualTranscript(result.text);
    sendJson(res, 200, {
      text: cleaned,
      detectedLang: detectTranscriptLanguage(cleaned),
      engine: 'openai',
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    if (!res.headersSent) {
      sendJson(res, mapped.status, { error: mapped.message, code: mapped.code });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
