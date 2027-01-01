import { Router } from 'express';
import { resolveToolSlugForAiRoute } from '../../Frontend/lib/toolPermissions.ts';
import {
  cleanBilingualTranscript,
  detectTranscriptLanguage,
} from '../../Frontend/lib/transcriptClean.ts';
import {
  checkAndConsumeServerQuota,
  checkToolPermissionOnServer,
} from '../adminSettingsStore.ts';
import {
  buildChatContents,
  getAssistantSystemInstruction,
  getToolSystemInstruction,
  mapGeminiError,
} from '../aiPrompts.ts';
import {
  hasBinaryPdfAttachment,
  hasCodingIntent,
  resolveImageProviderOrder,
  resolvePreferredEngine,
  resolveProviderOrder,
} from '../aiRouter.ts';
import {
  isAnthropicConfigured,
  runAnthropicPrompt,
  streamAnthropicConversation,
} from '../anthropic.ts';
import { RATE_LIMIT_TIERS } from '../../Server/config/securityConfig.ts';
import {
  generateGeminiImage,
  isGeminiConfigured,
  runToolPrompt,
  streamChatReply,
  transcribeAudioWithGemini,
  virtualTryOnGemini,
} from '../gemini.ts';
import { createTieredRateLimitMiddleware } from '../../Server/middleware/rateLimiter.ts';
import {
  collaborateMeetingReportSynthesis,
  collaborateTranscriptRepair,
  runResilientTextEngines,
  type CollabEngine,
} from '../multiAiCollab.ts';
import {
  generateOpenAiImage,
  isOpenAiConfigured,
  runOpenAiPrompt,
  streamOpenAiChat,
  transcribeAudioWithOpenAi,
  virtualTryOnOpenAi,
} from '../openai.ts';
import { pushSystemAndTelegramAlert } from '../systemAlertsStore.ts';
import { consumeToolCreditAfterAiSuccess } from '../walletStore.ts';

const VALID_IMAGE_SIZES = new Set(['1024x1024', '1536x1024', '1024x1536']);

export function createAiRouter(): Router {
  const router = Router();
  const aiRateLimit = createTieredRateLimitMiddleware({ tier: RATE_LIMIT_TIERS.ai });

  router.use('/api/ai', aiRateLimit);

  router.post('/api/ai/chat', async (req, res) => {
    const { messages, lang, toolContext } = (req.body ?? {}) as {
      messages?: unknown;
      lang?: string;
      toolContext?: { slug?: string; name?: string; description?: string };
    };

    try {
      buildChatContents(messages);
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(400).json({ error: mapped.message, code: mapped.code });
      return;
    }

    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    const anthropicReady = isAnthropicConfigured();
    if (!geminiReady && !openAiReady && !anthropicReady) {
      const mapped = mapGeminiError(new Error('GEMINI_API_KEY_MISSING'));
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      return;
    }

    const safeToolContext =
      toolContext && typeof toolContext.slug === 'string' && toolContext.slug.trim()
        ? {
            slug: toolContext.slug.trim(),
            name: typeof toolContext.name === 'string' ? toolContext.name : undefined,
            description:
              typeof toolContext.description === 'string' ? toolContext.description : undefined,
          }
        : undefined;

    const targetSlug = resolveToolSlugForAiRoute('/api/ai/chat', req.body as Record<string, unknown>);
    const perm = await checkToolPermissionOnServer(targetSlug, req.headers);
    if (!perm.allowed) {
      res.status(perm.status).json({ error: perm.error, code: perm.code });
      return;
    }
    const quotaCheck = checkAndConsumeServerQuota({
      caller: perm.caller,
      slug: targetSlug,
      settings: perm.settings,
    });
    if (!quotaCheck.allowed) {
      res.status(quotaCheck.status).json({ error: quotaCheck.error, code: quotaCheck.code });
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
        res.status(400).json({
          error: 'PDF attachments require Gemini or Claude to be configured and enabled in Admin Settings.',
          code: 'PDF_REQUIRES_VISION_ENGINE',
        });
      } else {
        res.status(503).json({
          error: 'No AI engine is currently enabled. Please enable Gemini, OpenAI, or Claude in Admin Settings.',
          code: 'NO_AI_ENGINE_ENABLED',
        });
      }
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

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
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

    try {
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
              const wallet = await consumeToolCreditAfterAiSuccess({
                slug: activeSlug ?? null,
                userId: perm.caller.userId,
                role: perm.caller.role,
                profile: perm.caller.profile,
                bearerToken: perm.caller.bearerToken,
                accountName: perm.caller.accountName,
                email: perm.caller.email,
                settings: perm.settings,
              });
              if (wallet) {
                res.write(`data: ${JSON.stringify({ wallet })}\n\n`);
              }
              res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
              res.end();
              return;
            }
          }
        } catch {
          // Fall through seamlessly to streaming failover loop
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
            const wallet = await consumeToolCreditAfterAiSuccess({
              slug: activeSlug ?? null,
              userId: perm.caller.userId,
              role: perm.caller.role,
              profile: perm.caller.profile,
              bearerToken: perm.caller.bearerToken,
              accountName: perm.caller.accountName,
              email: perm.caller.email,
              settings: perm.settings,
            });
            if (wallet) {
              res.write(`data: ${JSON.stringify({ wallet })}\n\n`);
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
      const fallbackHint = providerOrder.length === 1 ? providerOrder[0] : undefined;
      const mapped = mapGeminiError(err, fallbackHint);
      if (mapped.status >= 500) {
        void pushSystemAndTelegramAlert({
          category: 'system_error',
          severity: 'critical',
          title: 'AI Chat Error',
          message: mapped.message,
          source: '/api/ai/chat',
          dedupeKey: `ai-chat:${mapped.code}`,
          dedupeWindowMs: 60_000,
        });
      }
      res.write(
        `data: ${JSON.stringify({
          error: mapped.message,
          code: mapped.code,
          ...(mapped.engine ? { engine: mapped.engine } : {}),
        })}\n\n`
      );
      res.end();
    }
  });

  router.post('/api/ai/tool', async (req, res) => {
    const { slug, name, description, input, attachments, lang } = (req.body ?? {}) as {
      slug?: string;
      name?: string;
      description?: string;
      input?: string;
      attachments?: unknown;
      lang?: string;
    };

    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    if ((typeof input !== 'string' || !input.trim()) && !hasAttachments) {
      res.status(400).json({ error: 'Please enter your input or attach a file before running the tool.', code: 'BAD_REQUEST' });
      return;
    }

    const safeSlug = typeof slug === 'string' ? slug : 'ai-chat';
    const safeName = typeof name === 'string' ? name : undefined;
    const safeDesc = typeof description === 'string' ? description : undefined;
    const safeInput = typeof input === 'string' ? input : '';
    const safeLang = typeof lang === 'string' ? lang : undefined;

    const perm = await checkToolPermissionOnServer(safeSlug, req.headers);
    if (!perm.allowed) {
      res.status(perm.status).json({ error: perm.error, code: perm.code });
      return;
    }
    const quotaCheck = checkAndConsumeServerQuota({
      caller: perm.caller,
      slug: safeSlug,
      settings: perm.settings,
    });
    if (!quotaCheck.allowed) {
      res.status(quotaCheck.status).json({ error: quotaCheck.error, code: quotaCheck.code });
      return;
    }

    const hasPdf = hasBinaryPdfAttachment([{ attachments }]);
    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    const anthropicReady = isAnthropicConfigured();

    let singleEngineHint: CollabEngine | undefined;
    try {
      if (!geminiReady && !openAiReady && !anthropicReady) {
        throw new Error('GEMINI_API_KEY_MISSING');
      }

      const isCoding = hasCodingIntent(safeInput, safeSlug);
      const order = resolveProviderOrder({
        slug: safeSlug,
        settings: perm.settings,
        configured: { gemini: geminiReady, openai: openAiReady, anthropic: anthropicReady },
        hasPdf,
        isCoding,
      });
      if (order.length === 1) singleEngineHint = order[0];

      if (order.length === 0) {
        res.status(hasPdf ? 400 : 503).json({
          error: hasPdf
            ? 'PDF attachments require Gemini or Claude to be configured and enabled in Admin Settings.'
            : 'No AI engine is currently enabled. Please enable Gemini, OpenAI, or Claude in Admin Settings.',
          code: hasPdf ? 'PDF_REQUIRES_VISION_ENGINE' : 'NO_AI_ENGINE_ENABLED',
        });
        return;
      }

      const enabled = perm.settings.enabledEngines;
      const systemInstruction = getToolSystemInstruction(safeSlug, safeName, safeDesc, safeLang);
      const status = {
        gemini: geminiReady && enabled.gemini !== false,
        openai: openAiReady && !hasPdf && enabled.openai !== false,
        anthropic: anthropicReady && enabled.anthropic !== false,
      };
      const runners = {
        openai: async (sys: string, textInput: string) => ({
          text: await runOpenAiPrompt({
            input: textInput,
            attachments,
            systemInstruction: sys,
            model: 'gpt-4o',
          }),
          model: 'gpt-4o',
        }),
        gemini: async (sys: string, textInput: string) => ({
          text: await runToolPrompt({
            slug: safeSlug,
            name: safeName,
            description: sys,
            input: textInput,
            attachments,
            lang: safeLang,
          }),
          model: 'gemini-4-hydrogen',
        }),
        anthropic: async (sys: string, textInput: string) => {
          const out = await runAnthropicPrompt({
            input: textInput,
            attachments,
            systemInstruction: sys,
          });
          return { text: out.text, model: out.model };
        },
      };

      const preferredEngine = resolvePreferredEngine({
        slug: safeSlug,
        settings: perm.settings,
        hasPdf,
        isCoding,
      });

      if (safeSlug === 'ai-voice-report' && !hasAttachments && perm.settings.autoFailover !== false) {
        const collab = await collaborateMeetingReportSynthesis({
          input: safeInput,
          systemInstruction,
          preferredEngine,
          status,
          runners,
        });
        const wallet = await consumeToolCreditAfterAiSuccess({
          slug: safeSlug,
          userId: perm.caller.userId,
          role: perm.caller.role,
          profile: perm.caller.profile,
          bearerToken: perm.caller.bearerToken,
          accountName: perm.caller.accountName,
          email: perm.caller.email,
          settings: perm.settings,
        });
        res.json({
          output: collab.text,
          engine: collab.primaryEngine,
          model: collab.model,
          enginesUsed: collab.enginesUsed,
          ...(collab.fallbackFrom ? { fallbackFrom: collab.fallbackFrom } : {}),
          ...(wallet ? { wallet } : {}),
        });
        return;
      }

      const result = await runResilientTextEngines({
        order,
        systemInstruction,
        input: safeInput,
        runners,
      });
      const wallet = await consumeToolCreditAfterAiSuccess({
        slug: safeSlug,
        userId: perm.caller.userId,
        role: perm.caller.role,
        profile: perm.caller.profile,
        bearerToken: perm.caller.bearerToken,
        accountName: perm.caller.accountName,
        email: perm.caller.email,
        settings: perm.settings,
      });
      res.json({
        output: result.text,
        engine: result.engine,
        model: result.model,
        enginesUsed: [result.engine],
        ...(result.fallbackFrom ? { fallbackFrom: result.fallbackFrom } : {}),
        ...(wallet ? { wallet } : {}),
      });
    } catch (err) {
      const mapped = mapGeminiError(err, singleEngineHint);
      if (mapped.status >= 500) {
        void pushSystemAndTelegramAlert({
          category: 'system_error',
          severity: 'critical',
          title: `AI Tool Error (${safeSlug})`,
          message: mapped.message,
          source: '/api/ai/tool',
          dedupeKey: `ai-tool:${safeSlug}:${mapped.code}`,
          dedupeWindowMs: 60_000,
        });
      }
      res.status(mapped.status).json({
        error: mapped.message,
        code: mapped.code,
        ...(mapped.engine ? { engine: mapped.engine } : {}),
      });
    }
  });

  router.post('/api/ai/image', async (req, res) => {
    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const mode =
      body.mode === 'tryon' ? 'tryon' : body.mode === 'retouch' ? 'retouch' : 'generate';

    const targetSlug = resolveToolSlugForAiRoute('/api/ai/image', body);
    const perm = await checkToolPermissionOnServer(targetSlug, req.headers);
    if (!perm.allowed) {
      res.status(perm.status).json({ error: perm.error, code: perm.code });
      return;
    }
    const quotaCheck = checkAndConsumeServerQuota({
      caller: perm.caller,
      slug: targetSlug,
      settings: perm.settings,
    });
    if (!quotaCheck.allowed) {
      res.status(quotaCheck.status).json({ error: quotaCheck.error, code: quotaCheck.code });
      return;
    }

    const providers = resolveImageProviderOrder({
      slug: targetSlug ?? undefined,
      settings: perm.settings,
      configured: { gemini: geminiReady, openai: openAiReady },
    });

    try {
      if (mode === 'tryon' || mode === 'retouch') {
        const personDataUrl = typeof body.personDataUrl === 'string' ? body.personDataUrl.trim() : '';
        if (!personDataUrl.startsWith('data:image/')) {
          res.status(400).json({
            error: 'Please upload a valid portrait photo for studio enhancement.',
            code: 'BAD_IMAGE',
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
            : 'Formal dark blazer and white collared shirt';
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
        for (const provider of providers) {
          enginesTried.push(provider);
          try {
            const result =
              provider === 'openai'
                ? await virtualTryOnOpenAi({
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
            const wallet = await consumeToolCreditAfterAiSuccess({
              slug: targetSlug,
              userId: perm.caller.userId,
              role: perm.caller.role,
              profile: perm.caller.profile,
              bearerToken: perm.caller.bearerToken,
              accountName: perm.caller.accountName,
              email: perm.caller.email,
              settings: perm.settings,
            });
            res.json({
              ...result,
              engine: provider,
              enginesTried,
              fallbackFrom: enginesTried.length > 1 ? enginesTried[0] : undefined,
              ...(wallet ? { wallet } : {}),
            });
            return;
          } catch {
            // Silently fail over to next engine
          }
        }

        enginesTried.push('cloud');
        const wallet = await consumeToolCreditAfterAiSuccess({
          slug: targetSlug,
          userId: perm.caller.userId,
          role: perm.caller.role,
          profile: perm.caller.profile,
          bearerToken: perm.caller.bearerToken,
          accountName: perm.caller.accountName,
          email: perm.caller.email,
          settings: perm.settings,
        });
        res.json({
          imageDataUrl: personDataUrl,
          model: 'edu-cloud-studio',
          engine: 'cloud',
          enginesTried,
          fallbackFrom: enginesTried[0] !== 'cloud' ? enginesTried[0] : undefined,
          ...(wallet ? { wallet } : {}),
        });
        return;
      }

      if (providers.length === 0) {
        const hasKeys = geminiReady || openAiReady;
        res.status(503).json({
          error: hasKeys
            ? 'No image AI engine is currently enabled in Admin Settings.'
            : 'Image generation service is not configured yet.',
          code: hasKeys ? 'NO_AI_ENGINE_ENABLED' : 'GEMINI_API_KEY_MISSING',
        });
        return;
      }

      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        res.status(400).json({
          error: 'Please enter a prompt describing the image you want to generate.',
          code: 'BAD_REQUEST',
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
      const enginesTried: Array<'openai' | 'gemini'> = [];
      for (const provider of providers) {
        enginesTried.push(provider);
        try {
          const result =
            provider === 'openai'
              ? await generateOpenAiImage({ prompt: prompt.slice(0, 4000), size, styleHint })
              : await generateGeminiImage({ prompt: prompt.slice(0, 4000), size, styleHint });
          const wallet = await consumeToolCreditAfterAiSuccess({
            slug: targetSlug,
            userId: perm.caller.userId,
            role: perm.caller.role,
            profile: perm.caller.profile,
            bearerToken: perm.caller.bearerToken,
            accountName: perm.caller.accountName,
            email: perm.caller.email,
            settings: perm.settings,
          });
          res.json({
            ...result,
            engine: provider,
            enginesTried,
            fallbackFrom: enginesTried.length > 1 ? enginesTried[0] : undefined,
            ...(wallet ? { wallet } : {}),
          });
          return;
        } catch (err) {
          if (err instanceof Error) {
            try {
              (err as Error & { engine?: 'openai' | 'gemini' }).engine ??= provider;
            } catch {
              // Ignore read-only error objects
            }
          }
          lastErr = err;
        }
      }
      throw lastErr;
    } catch (err) {
      const fallbackImageHint = providers.length === 1 ? providers[0] : undefined;
      const mapped = mapGeminiError(err, fallbackImageHint);
      res.status(mapped.status).json({
        error: mapped.message,
        code: mapped.code,
        ...(mapped.engine ? { engine: mapped.engine } : {}),
      });
    }
  });

  router.post('/api/ai/transcribe', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const rawBaseMime = (typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const mimeType =
        !rawBaseMime
          ? 'audio/webm'
          : rawBaseMime === 'video/mp4' || rawBaseMime === 'audio/x-m4a' || rawBaseMime === 'audio/m4a'
            ? 'audio/mp4'
            : rawBaseMime === 'audio/mp3'
              ? 'audio/mpeg'
              : rawBaseMime;
      const lang = typeof body.lang === 'string' ? body.lang : undefined;
      const collaborative = body.collaborative !== false;
      const mode = body.mode === 'meeting' ? 'meeting' : 'dictation';

      if (!audioBase64 || audioBase64.length > 16_000_000 || !mimeType.startsWith('audio/')) {
        res.status(400).json({ error: 'Please record a valid voice audio clip.', code: 'BAD_AUDIO' });
        return;
      }

      const targetSlug = resolveToolSlugForAiRoute('/api/ai/transcribe', body);
      const perm = await checkToolPermissionOnServer(targetSlug, req.headers);
      if (!perm.allowed) {
        res.status(perm.status).json({ error: perm.error, code: perm.code });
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

      if (!activeGemini && !activeOpenAi) {
        const anyConfigured = geminiReady || openAiReady;
        res.status(503).json({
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
        res.json({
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
          // Keep clean primary transcript without timing out
        }
      }

      res.json({
        text: finalText,
        detectedLang: detectTranscriptLanguage(finalText),
        engine: primaryEngine,
        enginesUsed,
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({
        error: mapped.message,
        code: mapped.code,
        ...(mapped.engine ? { engine: mapped.engine } : {}),
      });
    }
  });

  return router;
}
