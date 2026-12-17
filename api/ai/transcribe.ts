import type { IncomingMessage, ServerResponse } from 'node:http';
import { mapGeminiError } from '../_lib/aiPrompts';
import { isAnthropicConfigured, runAnthropicPrompt } from '../_lib/anthropic';
import { isGeminiConfigured, runToolPrompt, transcribeAudioWithGemini } from '../_lib/gemini';
import { collaborateTranscriptRepair, type CollabEngine } from '../_lib/multiAiCollab';
import { isOpenAiConfigured, runOpenAiPrompt, transcribeAudioWithOpenAi } from '../_lib/openai';
import {
  cleanBilingualTranscript,
  detectTranscriptLanguage,
  normalizeAudioMime,
} from '../_lib/transcriptClean';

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
    const rawMime = typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm';
    const mimeType = normalizeAudioMime(rawMime);
    const lang = typeof body.lang === 'string' ? body.lang : undefined;
    const collaborative = body.collaborative !== false;
    const mode = body.mode === 'meeting' ? 'meeting' : 'dictation';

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
    const anthropicReady = isAnthropicConfigured();

    if (!geminiReady && !openAiReady) {
      sendJson(res, 503, {
        error: 'AI voice transcription requires GEMINI_API_KEY or OPENAI_API_KEY in server secrets.',
        code: 'GEMINI_API_KEY_MISSING',
      });
      return;
    }

    let primaryText = '';
    let primaryEngine: CollabEngine = openAiReady && mode === 'meeting' ? 'openai' : 'gemini';
    let secondaryText = '';
    let secondaryEngine: CollabEngine | undefined;
    let firstError: unknown;

    if (mode === 'meeting' && openAiReady) {
      try {
        const oRes = await transcribeAudioWithOpenAi({ audioBase64, mimeType, lang });
        primaryText = cleanBilingualTranscript(oRes.text);
        primaryEngine = 'openai';
      } catch (err) {
        firstError = err;
      }

      const needsGeminiSecondary =
        geminiReady &&
        (!primaryText ||
          (collaborative &&
            (primaryText.length < 180 ||
              (lang?.startsWith('km') && !/[\u1780-\u17FF]/.test(primaryText)))));

      if (needsGeminiSecondary) {
        try {
          const gRes = await transcribeAudioWithGemini({ audioBase64, mimeType, lang });
          const gClean = cleanBilingualTranscript(gRes.text);
          if (!primaryText) {
            primaryText = gClean;
            primaryEngine = 'gemini';
          } else if (gClean) {
            secondaryText = gClean;
            secondaryEngine = 'gemini';
          }
        } catch (err) {
          if (!primaryText) {
            throw firstError ?? err;
          }
        }
      }
    } else {
      if (geminiReady) {
        try {
          const gRes = await transcribeAudioWithGemini({ audioBase64, mimeType, lang });
          primaryText = cleanBilingualTranscript(gRes.text);
          primaryEngine = 'gemini';
        } catch (err) {
          firstError = err;
        }
      }

      // Run OpenAI Whisper either as automatic failover OR as dual-ASR collaborator for faint/sparse meeting speech
      const needsSecondaryAsr =
        openAiReady &&
        (!primaryText || (collaborative && mode === 'meeting' && primaryText.length < 180));

      if (needsSecondaryAsr) {
        try {
          const oRes = await transcribeAudioWithOpenAi({ audioBase64, mimeType, lang });
          const oClean = cleanBilingualTranscript(oRes.text);
          if (!primaryText) {
            primaryText = oClean;
            primaryEngine = 'openai';
          } else if (oClean) {
            secondaryText = oClean;
            secondaryEngine = 'openai';
          }
        } catch (err) {
          if (!primaryText) {
            throw firstError ?? err;
          }
        }
      }
    }

    if (!primaryText) {
      if (firstError) throw firstError;
      sendJson(res, 200, {
        text: '',
        detectedLang: 'en',
        engine: primaryEngine,
        enginesUsed: [primaryEngine],
      });
      return;
    }

    let finalText = primaryText;
    let enginesUsed: CollabEngine[] = [primaryEngine];
    if (secondaryEngine) enginesUsed.push(secondaryEngine);

    if (collaborative && (anthropicReady || openAiReady || geminiReady)) {
      const repaired = await collaborateTranscriptRepair({
        primaryTranscript: primaryText,
        primaryEngine,
        secondaryTranscript: secondaryText || undefined,
        secondaryEngine,
        lang,
        status: { gemini: geminiReady, openai: openAiReady, anthropic: anthropicReady },
        cleanFallback: cleanBilingualTranscript,
        runners: {
          anthropic: async (sys, input) => {
            const out = await runAnthropicPrompt({ input, systemInstruction: sys, maxTokens: 3000 });
            return { text: out.text, model: out.model };
          },
          openai: async (sys, input) => {
            const text = await runOpenAiPrompt({ input, systemInstruction: sys, model: 'gpt-4o' });
            return { text, model: 'gpt-4o' };
          },
          gemini: async (sys, input) => {
            const text = await runToolPrompt({
              slug: 'ai-voice-report',
              name: 'Transcript Verifier',
              description: sys,
              input,
              lang,
            });
            return { text, model: 'gemini-4-hydrogen' };
          },
        },
      });
      finalText = repaired.text;
      enginesUsed = repaired.enginesUsed;
    }

    sendJson(res, 200, {
      text: finalText,
      detectedLang: detectTranscriptLanguage(finalText),
      engine: primaryEngine,
      enginesUsed,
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
