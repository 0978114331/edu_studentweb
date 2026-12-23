import type { IncomingMessage, ServerResponse } from 'node:http';
import { mapGeminiError } from '../_lib/aiPrompts';
import { resolveProviderOrder } from '../_lib/aiRouter';
import { isAnthropicConfigured, runAnthropicPrompt } from '../_lib/anthropic';
import { isGeminiConfigured, runToolPrompt, transcribeAudioWithGemini } from '../_lib/gemini';
import { collaborateTranscriptRepair, type CollabEngine } from '../_lib/multiAiCollab';
import { isOpenAiConfigured, runOpenAiPrompt, transcribeAudioWithOpenAi } from '../_lib/openai';
import {
  cleanBilingualTranscript,
  detectTranscriptLanguage,
  normalizeAudioMime,
} from '../_lib/transcriptClean';
import { verifyCallerIdentity } from '../_lib/adminSettingsStore';
import { assertToolEnabledForRequest, resolveToolSlugForAiRoute } from '../_lib/toolPermissions';
import {
  checkUserProCreditsForTool,
  consumeProToolAtomically,
  getServerToolBySlug,
} from '../_lib/walletStore';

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

    const targetSlug = resolveToolSlugForAiRoute('/api/ai/transcribe', body);
    const perm = await assertToolEnabledForRequest(req, targetSlug);
    if (!perm.allowed) {
      sendJson(res, perm.status, { error: perm.error, code: perm.code });
      return;
    }

    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    const anthropicReady = isAnthropicConfigured();
    const enabledEngines = perm.settings.enabledEngines;
    const activeGemini = geminiReady && enabledEngines.gemini !== false;
    const activeOpenAi = openAiReady && enabledEngines.openai !== false;
    const activeAnthropic = anthropicReady && enabledEngines.anthropic !== false;
    const allowFailover = perm.settings.autoFailover !== false;

    const proDef = mode === 'meeting' ? getServerToolBySlug(targetSlug, perm.settings) : null;
    const caller =
      mode === 'meeting' && proDef?.is_pro && proDef.cost > 0
        ? await verifyCallerIdentity(req.headers as Record<string, string | string[] | undefined>)
        : null;
    const creditCheck =
      mode === 'meeting'
        ? await checkUserProCreditsForTool({
            userId: caller?.userId,
            toolSlug: targetSlug,
            accountName: caller?.accountName,
            email: caller?.email,
            settings: perm.settings,
          })
        : { ok: true as const, requiresCredits: false };
    if (!creditCheck.ok) {
      sendJson(res, creditCheck.status, {
        error: creditCheck.error,
        code: creditCheck.code,
        required: creditCheck.required,
        credit: creditCheck.credit,
        balance: creditCheck.balance,
        toolName: creditCheck.toolName,
        toolSlug: creditCheck.toolSlug,
      });
      return;
    }

    if (!activeGemini && !activeOpenAi) {
      const anyConfigured = geminiReady || openAiReady;
      sendJson(res, 503, {
        error: anyConfigured
          ? 'No voice transcription AI engine (Gemini or OpenAI) is enabled in Admin Settings.'
          : 'AI voice transcription requires GEMINI_API_KEY or OPENAI_API_KEY in server secrets.',
        code: anyConfigured ? 'NO_AI_ENGINE_ENABLED' : 'GEMINI_API_KEY_MISSING',
      });
      return;
    }

    const asrOrder = resolveProviderOrder({
      slug: targetSlug ?? undefined,
      settings: perm.settings,
      configured: { gemini: geminiReady, openai: openAiReady, anthropic: false },
      capableEngines: ['gemini', 'openai'],
    });
    const preferredAsr = asrOrder[0] === 'openai' ? 'openai' : 'gemini';

    const startedAt = Date.now();
    const withBudgetTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      return Promise.race([
        promise.finally(() => {
          if (timer) clearTimeout(timer);
        }),
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        }),
      ]);
    };

    let primaryText = '';
    let primaryEngine: CollabEngine = preferredAsr;
    let secondaryText = '';
    let secondaryEngine: CollabEngine | undefined;
    let firstError: unknown;
    let firstErrorProvider: 'gemini' | 'openai' | undefined;

    if (mode === 'dictation') {
      const dictationOrder = asrOrder.length > 0 ? asrOrder : [preferredAsr];
      for (const engine of dictationOrder) {
        try {
          if (engine === 'gemini' && activeGemini) {
            const gRes = await transcribeAudioWithGemini({
              audioBase64,
              mimeType,
              lang,
              fast: true,
            });
            primaryText = cleanBilingualTranscript(gRes.text);
            primaryEngine = 'gemini';
            break;
          } else if (engine === 'openai' && activeOpenAi) {
            const oRes = await transcribeAudioWithOpenAi({ audioBase64, mimeType, lang });
            primaryText = cleanBilingualTranscript(oRes.text);
            primaryEngine = 'openai';
            break;
          }
        } catch (err) {
          if (!firstError) {
            firstError = err;
            firstErrorProvider = engine === 'openai' ? 'openai' : 'gemini';
          }
        }
      }
    } else if (activeGemini && activeOpenAi && allowFailover) {
      const [gOutcome, oOutcome] = await Promise.allSettled([
        withBudgetTimeout(
          transcribeAudioWithGemini({ audioBase64, mimeType, lang, fast: true }),
          9500,
          'Gemini meeting ASR'
        ),
        withBudgetTimeout(
          transcribeAudioWithOpenAi({ audioBase64, mimeType, lang }),
          9500,
          'OpenAI Whisper ASR'
        ),
      ]);

      const gText = gOutcome.status === 'fulfilled' ? cleanBilingualTranscript(gOutcome.value.text) : '';
      const oText = oOutcome.status === 'fulfilled' ? cleanBilingualTranscript(oOutcome.value.text) : '';

      if (gOutcome.status === 'rejected') {
        firstError = gOutcome.reason;
        firstErrorProvider = 'gemini';
      } else if (oOutcome.status === 'rejected') {
        firstError = oOutcome.reason;
        firstErrorProvider = 'openai';
      }

      const prefersGemini =
        (preferredAsr === 'gemini' || Boolean(lang?.startsWith('km'))) && /[\u1780-\u17FF]/.test(gText);
      if (prefersGemini && gText) {
        primaryText = gText;
        primaryEngine = 'gemini';
        if (oText && oText !== gText) {
          secondaryText = oText;
          secondaryEngine = 'openai';
        }
      } else if (preferredAsr === 'gemini' && gText) {
        primaryText = gText;
        primaryEngine = 'gemini';
        if (oText && oText !== gText) {
          secondaryText = oText;
          secondaryEngine = 'openai';
        }
      } else if (oText) {
        primaryText = oText;
        primaryEngine = 'openai';
        if (gText && gText !== oText) {
          secondaryText = gText;
          secondaryEngine = 'gemini';
        }
      } else if (gText) {
        primaryText = gText;
        primaryEngine = 'gemini';
      }
    } else if (preferredAsr === 'openai' && activeOpenAi) {
      try {
        const oRes = await withBudgetTimeout(
          transcribeAudioWithOpenAi({ audioBase64, mimeType, lang }),
          9500,
          'OpenAI Whisper ASR'
        );
        primaryText = cleanBilingualTranscript(oRes.text);
        primaryEngine = 'openai';
      } catch (err) {
        firstError = err;
        firstErrorProvider = 'openai';
      }
    } else if (activeGemini) {
      try {
        const gRes = await withBudgetTimeout(
          transcribeAudioWithGemini({ audioBase64, mimeType, lang, fast: false }),
          9500,
          'Gemini meeting ASR'
        );
        primaryText = cleanBilingualTranscript(gRes.text);
        primaryEngine = 'gemini';
      } catch (err) {
        firstError = err;
        firstErrorProvider = 'gemini';
      }
    } else if (activeOpenAi) {
      try {
        const oRes = await withBudgetTimeout(
          transcribeAudioWithOpenAi({ audioBase64, mimeType, lang }),
          9500,
          'OpenAI Whisper ASR'
        );
        primaryText = cleanBilingualTranscript(oRes.text);
        primaryEngine = 'openai';
      } catch (err) {
        firstError = err;
        firstErrorProvider = 'openai';
      }
    }

    if (!primaryText) {
      if (firstError) {
        if (firstError instanceof Error && firstErrorProvider) {
          try {
            (firstError as Error & { engine?: 'gemini' | 'openai' }).engine ??= firstErrorProvider;
          } catch {
            // Ignore
          }
        }
        throw firstError;
      }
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

    const remainingBudgetMs = 16_000 - (Date.now() - startedAt);
    if (
      mode === 'meeting' &&
      collaborative &&
      allowFailover &&
      remainingBudgetMs >= 3500 &&
      (activeAnthropic || activeOpenAi || activeGemini)
    ) {
      try {
        const repaired = await withBudgetTimeout(
          collaborateTranscriptRepair({
            primaryTranscript: primaryText,
            primaryEngine,
            secondaryTranscript: secondaryText || undefined,
            secondaryEngine,
            lang,
            status: { gemini: activeGemini, openai: activeOpenAi, anthropic: activeAnthropic },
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
          }),
          Math.min(6000, remainingBudgetMs),
          'Collaborative transcript polish'
        );
        finalText = repaired.text;
        enginesUsed = repaired.enginesUsed;
      } catch {
        // Keep clean primary transcript without failing the request on timeout
      }
    }

    let walletPayload:
      | {
          charged: number;
          credit: number;
          balance: number;
          creditPerUsd: number;
          toolSlug: string;
        }
      | undefined;
    if (creditCheck.requiresCredits && caller?.userId && targetSlug && finalText.trim()) {
      const consumed = await consumeProToolAtomically({
        userId: caller.userId,
        toolSlug: targetSlug,
        accountName: caller.accountName,
        email: caller.email,
        settings: perm.settings,
      });
      if (!consumed.ok) {
        sendJson(res, consumed.status, {
          error: consumed.error,
          code: consumed.code,
          required: consumed.required,
          credit: consumed.credit,
          balance: consumed.balance,
          toolName: consumed.toolName,
          toolSlug: targetSlug,
        });
        return;
      }
      walletPayload = {
        charged: consumed.charged,
        credit: consumed.credit,
        balance: consumed.balance,
        creditPerUsd: consumed.creditPerUsd,
        toolSlug: consumed.tool.slug,
      };
    }

    sendJson(res, 200, {
      text: finalText,
      detectedLang: detectTranscriptLanguage(finalText),
      engine: primaryEngine,
      enginesUsed,
      ...(walletPayload ? { wallet: walletPayload } : {}),
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    if (!res.headersSent) {
      sendJson(res, mapped.status, {
        error: mapped.message,
        code: mapped.code,
        ...(mapped.engine ? { engine: mapped.engine } : {}),
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
