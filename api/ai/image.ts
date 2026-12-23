import type { IncomingMessage, ServerResponse } from 'node:http';
import { mapGeminiError } from '../_lib/aiPrompts';
import { resolveImageProviderOrder } from '../_lib/aiRouter';
import {
  generateGeminiImage,
  isGeminiConfigured,
  virtualTryOnGemini,
} from '../_lib/gemini';
import { verifyCallerIdentity } from '../_lib/adminSettingsStore';
import {
  generateOpenAiImage,
  isOpenAiConfigured,
  virtualTryOnOpenAi,
} from '../_lib/openai';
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

const VALID_IMAGE_SIZES = new Set(['1024x1024', '1536x1024', '1024x1536']);

type ImageProvider = 'openai' | 'gemini';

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

    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    const mode =
      body.mode === 'tryon' ? 'tryon' : body.mode === 'retouch' ? 'retouch' : 'generate';

    const targetSlug = resolveToolSlugForAiRoute('/api/ai/image', body);
    const perm = await assertToolEnabledForRequest(req, targetSlug);
    if (!perm.allowed) {
      sendJson(res, perm.status, { error: perm.error, code: perm.code });
      return;
    }

    const providers = resolveImageProviderOrder({
      slug: targetSlug ?? undefined,
      settings: perm.settings,
      configured: { gemini: geminiReady, openai: openAiReady },
    });

    let clientDisconnected = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
      }
    });

    const proDef = getServerToolBySlug(targetSlug, perm.settings);
    const verifyProCredits = async () => {
      const caller =
        proDef?.is_pro && proDef.cost > 0
          ? await verifyCallerIdentity(req.headers as Record<string, string | string[] | undefined>)
          : null;
      const creditCheck = await checkUserProCreditsForTool({
        userId: caller?.userId,
        toolSlug: targetSlug,
        accountName: caller?.accountName,
        email: caller?.email,
        settings: perm.settings,
      });
      return { caller, creditCheck };
    };

    const settleProImageCredits = async (
      caller: Awaited<ReturnType<typeof verifyCallerIdentity>> | null,
      requiresCredits: boolean,
      imageDataUrl?: string | null
    ) => {
      if (!imageDataUrl || !imageDataUrl.trim()) {
        throw new Error('Image generation returned empty image data.');
      }
      if (!requiresCredits || !caller?.userId || !targetSlug) {
        return { ok: true as const, wallet: undefined };
      }
      if (clientDisconnected || req.aborted || req.destroyed) {
        return { ok: false as const, aborted: true as const };
      }
      const consumed = await consumeProToolAtomically({
        userId: caller.userId,
        toolSlug: targetSlug,
        accountName: caller.accountName,
        email: caller.email,
        settings: perm.settings,
      });
      if (!consumed.ok) {
        return {
          ok: false as const,
          aborted: false as const,
          status: consumed.status,
          payload: {
            error: consumed.error,
            code: consumed.code,
            required: consumed.required,
            credit: consumed.credit,
            balance: consumed.balance,
            toolName: consumed.toolName,
            toolSlug: targetSlug,
          },
        };
      }
      return {
        ok: true as const,
        wallet: {
          charged: consumed.charged,
          credit: consumed.credit,
          balance: consumed.balance,
          creditPerUsd: consumed.creditPerUsd,
          toolSlug: consumed.tool.slug,
        },
      };
    };

    if (mode === 'tryon' || mode === 'retouch') {
      const personDataUrl = typeof body.personDataUrl === 'string' ? body.personDataUrl.trim() : '';
      if (!personDataUrl.startsWith('data:image/')) {
        sendJson(res, 400, {
          error: 'Please upload a valid portrait photo for studio enhancement.',
          code: 'BAD_IMAGE',
        });
        return;
      }

      const { caller, creditCheck } = await verifyProCredits();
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

      const outfitDataUrl =
        mode === 'tryon' &&
        typeof body.outfitDataUrl === 'string' &&
        body.outfitDataUrl.trim().startsWith('data:image/')
          ? body.outfitDataUrl.trim()
          : undefined;
      const hairstyleDataUrl =
        mode === 'tryon' &&
        typeof body.hairstyleDataUrl === 'string' &&
        body.hairstyleDataUrl.trim().startsWith('data:image/')
          ? body.hairstyleDataUrl.trim()
          : undefined;

      const outfitDescription =
        typeof body.outfitDescription === 'string' && body.outfitDescription.trim()
          ? body.outfitDescription.trim().slice(0, 400)
          : '';
      const hairstyleDescription =
        typeof body.hairstyleDescription === 'string' && body.hairstyleDescription.trim()
          ? body.hairstyleDescription.trim().slice(0, 300)
          : undefined;
      const glassesDescription =
        typeof body.glassesDescription === 'string' && body.glassesDescription.trim()
          ? body.glassesDescription.trim().slice(0, 200)
          : undefined;
      const bodyShapeDescription =
        typeof body.bodyShapeDescription === 'string' && body.bodyShapeDescription.trim()
          ? body.bodyShapeDescription.trim().slice(0, 200)
          : undefined;
      const bgHex =
        typeof body.bgHex === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(body.bgHex.trim())
          ? body.bgHex.trim()
          : '#2563EB';
      const sizeLabel =
        typeof body.sizeLabel === 'string' && body.sizeLabel.trim()
          ? body.sizeLabel.trim().slice(0, 40)
          : '4x6 cm';

      const enginesTried: string[] = [];

      // Tier 1 & Tier 2: Automatic silent failover OpenAI -> Gemini
      for (const provider of providers) {
        if (clientDisconnected || req.aborted) break;
        enginesTried.push(provider);
        try {
          const result =
            provider === 'openai'
              ? await virtualTryOnOpenAi({
                  personDataUrl,
                  outfitDataUrl,
                  outfitDescription:
                    outfitDescription || 'Formal dark blazer and crisp white collared shirt',
                  hairstyleDataUrl,
                  hairstyleDescription,
                  glassesDescription,
                  bodyShapeDescription,
                  bgHex,
                  sizeLabel,
                  mode,
                })
              : await virtualTryOnGemini({
                  personDataUrl,
                  outfitDataUrl,
                  outfitDescription,
                  hairstyleDataUrl,
                  hairstyleDescription,
                  glassesDescription,
                  bodyShapeDescription,
                  bgHex,
                  sizeLabel,
                  mode,
                });

          const settled = await settleProImageCredits(
            caller,
            creditCheck.requiresCredits,
            result.imageDataUrl
          );
          if (!settled.ok) {
            if (!settled.aborted) {
              sendJson(res, settled.status, settled.payload);
            } else if (!res.writableEnded) {
              res.end();
            }
            return;
          }
          sendJson(res, 200, {
            ...result,
            engine: provider,
            enginesTried,
            fallbackFrom: enginesTried.length > 1 ? enginesTried[0] : undefined,
            ...(settled.wallet ? { wallet: settled.wallet } : {}),
          });
          return;
        } catch {
          // Silently fail over to next engine
        }
      }

      if (clientDisconnected || req.aborted) {
        if (!res.writableEnded) res.end();
        return;
      }

      // Tier 3: Resilient Cloud Studio fallback keeps pre-cutout & studio lighting seamless
      enginesTried.push('cloud');
      const settledCloud = await settleProImageCredits(
        caller,
        creditCheck.requiresCredits,
        personDataUrl
      );
      if (!settledCloud.ok) {
        if (!settledCloud.aborted) {
          sendJson(res, settledCloud.status, settledCloud.payload);
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      sendJson(res, 200, {
        imageDataUrl: personDataUrl,
        model: 'edu-cloud-studio',
        engine: 'cloud',
        enginesTried,
        fallbackFrom: enginesTried[0] !== 'cloud' ? enginesTried[0] : undefined,
        ...(settledCloud.wallet ? { wallet: settledCloud.wallet } : {}),
      });
      return;
    }

    if (providers.length === 0) {
      const hasKeys = geminiReady || openAiReady;
      sendJson(res, 503, {
        error: hasKeys
          ? 'No image AI engine is currently enabled in Admin Settings.'
          : 'Image generation service is not configured yet.',
        code: hasKeys ? 'NO_AI_ENGINE_ENABLED' : 'GEMINI_API_KEY_MISSING',
      });
      return;
    }

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      sendJson(res, 400, {
        error: 'Please enter a prompt describing the image you want to generate.',
        code: 'BAD_REQUEST',
      });
      return;
    }

    const { caller, creditCheck } = await verifyProCredits();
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

    const rawSize = typeof body.size === 'string' ? body.size : '1024x1024';
    const size = VALID_IMAGE_SIZES.has(rawSize)
      ? (rawSize as '1024x1024' | '1536x1024' | '1024x1536')
      : '1024x1024';
    const styleHint =
      typeof body.styleHint === 'string' && body.styleHint.trim()
        ? body.styleHint.trim().slice(0, 300)
        : undefined;

    let lastErr: unknown;
    let lastFailedProvider: ImageProvider | undefined;
    const enginesTried: ImageProvider[] = [];

    for (const provider of providers) {
      if (clientDisconnected || req.aborted) break;
      enginesTried.push(provider);
      try {
        const result =
          provider === 'gemini'
            ? await generateGeminiImage({ prompt: prompt.slice(0, 4000), size, styleHint })
            : await generateOpenAiImage({ prompt: prompt.slice(0, 4000), size, styleHint });

        const settled = await settleProImageCredits(
          caller,
          creditCheck.requiresCredits,
          result.imageDataUrl
        );
        if (!settled.ok) {
          if (!settled.aborted) {
            sendJson(res, settled.status, settled.payload);
          } else if (!res.writableEnded) {
            res.end();
          }
          return;
        }
        sendJson(res, 200, {
          ...result,
          engine: provider,
          enginesTried,
          fallbackFrom: enginesTried.length > 1 ? enginesTried[0] : undefined,
          ...(settled.wallet ? { wallet: settled.wallet } : {}),
        });
        return;
      } catch (err) {
        lastFailedProvider = provider;
        if (err instanceof Error) {
          try {
            (err as Error & { engine?: ImageProvider }).engine ??= provider;
          } catch {
            // Ignore
          }
        }
        lastErr = err;
      }
    }

    if (clientDisconnected || req.aborted) {
      if (!res.writableEnded) res.end();
      return;
    }

    throw (
      lastErr ??
      Object.assign(new Error('Image generation failed.'), { engine: lastFailedProvider })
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
      res.end();
    }
  }
}
