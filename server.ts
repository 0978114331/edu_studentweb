import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  buildChatContents,
  getAssistantSystemInstruction,
  getToolSystemInstruction,
  mapGeminiError,
} from './server/aiPrompts.ts';
import {
  hasBinaryPdfAttachment,
  hasCodingIntent,
  resolveImageProviderOrder,
  resolvePreferredEngine,
  resolveProviderOrder,
} from './server/aiRouter.ts';
import {
  isAnthropicConfigured,
  runAnthropicPrompt,
  streamAnthropicConversation,
} from './server/anthropic.ts';
import {
  createLiveTranscribeSession,
  generateGeminiImage,
  isGeminiConfigured,
  runToolPrompt,
  streamChatReply,
  transcribeAudioWithGemini,
  virtualTryOnGemini,
} from './server/gemini.ts';
import {
  collaborateMeetingReportSynthesis,
  collaborateTranscriptRepair,
  runResilientTextEngines,
  type CollabEngine,
} from './server/multiAiCollab.ts';
import {
  generateOpenAiImage,
  isOpenAiConfigured,
  runOpenAiPrompt,
  streamOpenAiChat,
  transcribeAudioWithOpenAi,
  virtualTryOnOpenAi,
} from './server/openai.ts';
import {
  checkAndConsumeServerQuota,
  checkToolPermissionOnServer,
  getAuthoritativeAdminSettings,
  getPublicSettingsForCaller,
  isCallerAuthorizedAdmin,
  saveLocalAdminSettings,
  syncAdminSettingsToSupabase,
  verifyCallerIdentity,
} from './server/adminSettingsStore.ts';
import {
  adminManageUserProAndCredits,
  approveManualVerificationCase,
  changeUserPasswordInStore,
  checkBakongStatusForOwner,
  checkUserProCreditsForTool,
  confirmPendingPaymentByAdmin,
  createPendingPayment,
  getAdminPaymentsAndAlertsAsync,
  getBankReceivingInfo,
  getCreditExpiryDays,
  SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS,
  hydrateCreditExpiryDaysFromSupabase,
  setAdminCreditExpiryDays,
  getCreditPerUsd,
  getDefaultCreditPerUsd,
  getManualCaseReceiptImageAsync,
  getPaymentStatusForOwner,
  getPublicToolCatalog,
  getUserNotificationsForCaller,
  getWalletSummaryAsync,
  hasConfiguredWebhookSecret,
  hydrateCreditRateFromSupabase,
  listAdminUserWallets,
  markAdminAlertsRead,
  markUserInboxRead,
  markUserNotificationsRead,
  deleteAdminPaymentsByIds,
  deleteAdminPurchasesByIds,
  recheckPaymentByAdmin,
  reconcilePendingBakongPayments,
  recordClientVisaPurchaseNotification,
  rejectManualVerificationCase,
  rejectPendingPaymentByAdmin,
  sendAdminUserNotification,
  setAdminCreditPerUsd,
  submitManualVerificationForOwner,
  updateAdminPaymentOverride,
  updateBankReceivingInfo,
  updateManualCaseTelegramMetadata,
  updateUserPreferences,
  consumeProToolAtomically,
  verifyAndSettlePayment,
  verifyPaymentActiveForOwner,
  verifySandboxPaymentForOwner,
} from './server/walletStore.ts';
import {
  getBakongDiagnostics,
  getGatewayReadiness,
  isLiveGatewayConfigured,
  resolvePayWayReturnUrl,
} from './server/paymentGateway.ts';
import {
  handleStatelessBakongWebhook,
  handleStatelessPaymentWebhook,
  handleStatelessPayWayWebhook,
  logWebhookEvent,
  setNoCacheHeaders,
} from './server/webhookService.ts';
import { subscribePaymentEvents } from './server/paymentEvents.ts';
import {
  loadHeroSlidesOnServer,
  resolveSafeHeroMediaFilePath,
  saveHeroSlidesOnServer,
  validateAndStoreHeroMedia,
} from './server/mediaUpload.ts';
import {
  inspectMediaLink,
  proxyMediaThumbnail,
  streamMediaDownload,
} from './server/mediaDownloaderService.ts';
import { createRateLimiter, extractClientIp } from './server/rateLimit.ts';
import { getCachedPublicSiteStats } from './server/statsStore.ts';
import {
  normalizeAdminToolSettings,
  resolveToolSlugForAiRoute,
} from './src/lib/toolPermissions.ts';
import {
  cleanBilingualTranscript,
  detectTranscriptLanguage,
} from './src/lib/transcriptClean.ts';
import { parseHeroSlidesJson } from './src/lib/heroSlides.ts';
import {
  buildTelegramReplyPayload,
  normalizeTelegramAdminChatId,
  normalizeTelegramBotConfig,
  normalizeTelegramBotTokenInput,
  validateTelegramWebhookSecret,
} from './src/lib/telegramBot.ts';
import {
  buildPaymentReviewKeyboard,
  detectRecentTelegramChats,
  getLinkedUserTelegramChatId,
  getSafeTelegramBotSnapshot,
  hydrateTelegramConfigFromSupabase,
  linkUserTelegramChat,
  maskSecretToken,
  processTelegramWebhookUpdate,
  saveTelegramBotSettings,
  sendAdminTelegramAlert,
  sendAdminTelegramAlertWithMarkup,
  sendAdminTelegramPhoto,
  sendUserTelegramNotification,
  syncTelegramCommandsAndWebhook,
  syncTelegramConfigToSupabase,
  updateTelegramPaymentReviewMessage,
  verifyTelegramWebhookSecretHeader,
} from './server/telegramBotStore.ts';
import {
  clearSystemAlerts,
  getSystemAlertsSnapshot,
  markSystemAlertsRead,
  pushSystemAndTelegramAlert,
  type SystemAlertCategory,
} from './server/systemAlertsStore.ts';
import {
  inspectRequestForThreat,
  reportSecurityAlert,
  trackAuthOrAbuseStatus,
} from './server/securityMonitor.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_IMAGE_SIZES = new Set(['1024x1024', '1536x1024', '1024x1536']);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  const captureWebhookRawBody = (
    req: express.Request,
    _res: express.Response,
    buf: Buffer
  ) => {
    const reqUrl = req.originalUrl || req.url || '';
    if (reqUrl.startsWith('/api/payments/webhook') || reqUrl.startsWith('/api/webhooks/')) {
      (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
    }
  };

  app.use(
    express.json({
      limit: '16mb',
      verify: captureWebhookRawBody,
    })
  );

  // Real-time security probe, injection, and brute-force abuse monitor -> Dashboard & Telegram Bot
  app.use((req, res, next) => {
    const ip = extractClientIp(req.headers, req.socket.remoteAddress);
    const rawUrl = req.originalUrl || req.url || '/';
    const queryIdx = rawUrl.indexOf('?');
    const queryString = queryIdx >= 0 ? rawUrl.slice(queryIdx + 1) : '';
    const bodyText =
      req.body && typeof req.body === 'object' ? JSON.stringify(req.body).slice(0, 4000) : '';

    const verdict = inspectRequestForThreat({
      method: req.method,
      path: req.path || '/',
      rawUrl,
      queryString,
      bodyText,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
      ip,
    });

    if (verdict.detected) {
      void reportSecurityAlert({
        title: `ការព្រមានសុវត្ថិភាព: ${verdict.threatType}`,
        message: `${verdict.reason} · IP: ${ip} · Method: ${req.method}`,
        source: 'Security WAF Monitor',
        dedupeKey: verdict.dedupeKey,
        dedupeWindowMs: 30_000,
      });
      res.status(403).json({
        ok: false,
        code: 'SECURITY_BLOCKED',
        error: 'Blocked by security monitor.',
      });
      return;
    }

    if ((req.path || '').startsWith('/api/')) {
      const hasAdminHeader = Boolean(req.headers['x-admin-code']);
      res.on('finish', () => {
        if (hasAdminHeader && (res.statusCode === 401 || res.statusCode === 403)) {
          trackAuthOrAbuseStatus({
            ip,
            path: req.path || '/api',
            status: res.statusCode,
            detail: 'Unauthorized admin access code or privilege attempt',
            immediate: true,
          });
        } else if (res.statusCode === 401 || res.statusCode === 403 || res.statusCode === 429) {
          trackAuthOrAbuseStatus({
            ip,
            path: req.path || '/api',
            status: res.statusCode,
          });
        }
      });
    }

    next();
  });

  const walletRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });
  app.use(['/api/payments', '/api/bakong', '/api/wallet', '/api/tools/use'], (req, res, next) => {
    const ip = extractClientIp(req.headers, req.socket.remoteAddress);
    const verdict = walletRateLimiter.check(ip);
    res.setHeader('X-RateLimit-Remaining', String(verdict.remaining));
    if (!verdict.allowed) {
      res.setHeader('Retry-After', String(verdict.resetAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${verdict.resetAfterSec}s before trying again.`,
        code: 'RATE_LIMITED',
      });
      return;
    }
    next();
  });

  const aiRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 40 });
  app.use('/api/ai', (req, res, next) => {
    const ip = extractClientIp(req.headers, req.socket.remoteAddress);
    const verdict = aiRateLimiter.check(ip);
    res.setHeader('X-RateLimit-Remaining', String(verdict.remaining));
    if (!verdict.allowed) {
      res.setHeader('Retry-After', String(verdict.resetAfterSec));
      res.status(429).json({
        error: `Too many AI requests. Please wait ${verdict.resetAfterSec}s before trying again.`,
        code: 'RATE_LIMITED',
      });
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    const geminiConfigured = isGeminiConfigured();
    const openAiConfigured = isOpenAiConfigured();
    const anthropicConfigured = isAnthropicConfigured();
    const gatewayReadiness = getGatewayReadiness();
    const bakongDiagnostics = getBakongDiagnostics();
    res.json({
      ok: true,
      aiConfigured: geminiConfigured || openAiConfigured || anthropicConfigured,
      geminiConfigured,
      openAiConfigured,
      anthropicConfigured,
      paymentProvider: gatewayReadiness.provider,
      paymentGatewayConfigured: gatewayReadiness.configured,
      paymentMissingEnvVars: gatewayReadiness.missingEnvVars,
      paymentGatewayMessage: gatewayReadiness.message,
      bakongAccountIdValid: bakongDiagnostics.accountIdValid,
      bakongMerchantNameAscii: bakongDiagnostics.merchantNameAscii,
      bakongMerchantCityAscii: bakongDiagnostics.merchantCityAscii,
      bakongEnvironment: bakongDiagnostics.environment,
      bakongBaseUrlHost: bakongDiagnostics.baseUrlHost,
      bakongCurrency: bakongDiagnostics.currency,
      bakongCurrencyCode: bakongDiagnostics.currencyCode,
      bakongSupportedCurrencies: bakongDiagnostics.supportedCurrencies,
      bakongAccountInfoPresent: bakongDiagnostics.accountInformationPresent,
      bakongAcquiringBankPresent: bakongDiagnostics.acquiringBankPresent,
      bakongSampleQrHasTag29Sub01: bakongDiagnostics.sampleQrHasTag29Sub01,
      bakongSampleQrHasTag29Sub02: bakongDiagnostics.sampleQrHasTag29Sub02,
      bakongSampleQrHasTag99: bakongDiagnostics.sampleQrHasTag99,
      paywayCallbackPath: '/api/payments/payway/callback',
      paywayReturnUrlConfigured: Boolean(resolvePayWayReturnUrl()),
      webhookSecretConfigured: hasConfiguredWebhookSecret(),
      googleClientConfigured: Boolean((process.env.VITE_GOOGLE_CLIENT_ID || '').trim()),
    });
  });

  app.get('/api/stats', async (_req, res) => {
    try {
      const payload = await getCachedPublicSiteStats();
      res.setHeader('Cache-Control', 'public, s-maxage=30, max-age=30, stale-while-revalidate=60');
      res.json(payload);
    } catch {
      res.status(500).json({ configured: false, stats: null, cached: false });
    }
  });

  app.get('/api/tools/settings', async (req, res) => {
    try {
      const publicSettings = await getPublicSettingsForCaller(req.headers);
      res.json(publicSettings);
    } catch {
      res.status(500).json({ error: 'Failed to load tool settings.', code: 'INTERNAL_ERROR' });
    }
  });

  app.get('/api/admin/tool-settings', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error, code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN' });
      return;
    }
    const settings = await getAuthoritativeAdminSettings(true);
    res.json({ settings });
  });

  app.post('/api/admin/tool-settings', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error, code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const current = await getAuthoritativeAdminSettings();
    const merged = normalizeAdminToolSettings({
      disabledTools: Array.isArray(body.disabledTools) ? body.disabledTools : current.disabledTools,
      deletedTools: Array.isArray(body.deletedTools) ? body.deletedTools : current.deletedTools,
      homeToolSlugs:
        'homeToolSlugs' in body
          ? (body.homeToolSlugs === null || Array.isArray(body.homeToolSlugs)
              ? body.homeToolSlugs
              : current.homeToolSlugs)
          : current.homeToolSlugs,
      defaultDailyLimit:
        'defaultDailyLimit' in body ? body.defaultDailyLimit : current.defaultDailyLimit,
      toolDailyLimits:
        body.toolDailyLimits && typeof body.toolDailyLimits === 'object'
          ? body.toolDailyLimits
          : current.toolDailyLimits,
      userDailyLimits:
        body.userDailyLimits && typeof body.userDailyLimits === 'object'
          ? body.userDailyLimits
          : current.userDailyLimits,
      enabledEngines:
        body.enabledEngines && typeof body.enabledEngines === 'object'
          ? body.enabledEngines
          : current.enabledEngines,
      defaultAiEngine:
        typeof body.defaultAiEngine === 'string' ? body.defaultAiEngine : current.defaultAiEngine,
      autoFailover:
        typeof body.autoFailover === 'boolean' ? body.autoFailover : current.autoFailover,
      toolAiEngines:
        body.toolAiEngines && typeof body.toolAiEngines === 'object'
          ? body.toolAiEngines
          : current.toolAiEngines,
      updatedAt: new Date().toISOString(),
    });

    const saved = saveLocalAdminSettings(merged);
    if (auth.caller.bearerToken) {
      await syncAdminSettingsToSupabase(saved, auth.caller.bearerToken);
    }
    res.json({ ok: true, settings: saved });
  });

  app.post('/api/ai/chat', async (req, res) => {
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

    const creditCheck = await checkUserProCreditsForTool({
      userId: perm.caller.userId,
      toolSlug: activeSlug,
      accountName: perm.caller.accountName,
      email: perm.caller.email,
      settings: perm.settings,
    });
    if (!creditCheck.ok) {
      res.status(creditCheck.status).json({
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

    const quotaCheck = checkAndConsumeServerQuota({
      caller: perm.caller,
      slug: targetSlug,
      settings: perm.settings,
    });
    if (!quotaCheck.allowed) {
      res.status(quotaCheck.status).json({ error: quotaCheck.error, code: quotaCheck.code });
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

    let clientDisconnected = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
      }
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const settleProChatCredits = async () => {
      if (!creditCheck.requiresCredits || !perm.caller.userId || !activeSlug) {
        return { ok: true as const, wallet: undefined };
      }
      if (clientDisconnected || req.aborted || req.destroyed) {
        return { ok: false as const, aborted: true };
      }
      const consumed = await consumeProToolAtomically({
        userId: perm.caller.userId,
        toolSlug: activeSlug,
        accountName: perm.caller.accountName,
        email: perm.caller.email,
        settings: perm.settings,
      });
      if (!consumed.ok) {
        return {
          ok: false as const,
          aborted: false,
          error: consumed.error,
          code: consumed.code,
          required: consumed.required,
          credit: consumed.credit,
          balance: consumed.balance,
          toolName: consumed.toolName,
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
              const settled = await settleProChatCredits();
              if (!settled.ok) {
                if (!settled.aborted && !res.writableEnded) {
                  res.write(`data: ${JSON.stringify(settled)}\n\n`);
                }
                if (!res.writableEnded) res.end();
                return;
              }
              res.write(
                `data: ${JSON.stringify({
                  engine: collab.primaryEngine,
                  model: collab.model,
                  enginesUsed: collab.enginesUsed,
                  ...(collab.fallbackFrom ? { fallbackFrom: collab.fallbackFrom } : {}),
                })}\n\n`
              );
              res.write(`data: ${JSON.stringify({ text: collab.text })}\n\n`);
              res.write(
                `data: ${JSON.stringify({
                  done: true,
                  ...(settled.wallet ? { wallet: settled.wallet } : {}),
                })}\n\n`
              );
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
        if (clientDisconnected || req.aborted) break;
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
              if (clientDisconnected || req.aborted) break;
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
              if (clientDisconnected || req.aborted) break;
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
              if (clientDisconnected || req.aborted) break;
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

          if (clientDisconnected || req.aborted) {
            if (!res.writableEnded) res.end();
            return;
          }

          if (yieldedForProvider) {
            const settled = await settleProChatCredits();
            if (!settled.ok) {
              if (!settled.aborted && !res.writableEnded) {
                res.write(`data: ${JSON.stringify(settled)}\n\n`);
              }
              if (!res.writableEnded) res.end();
              return;
            }
            res.write(
              `data: ${JSON.stringify({
                done: true,
                ...(settled.wallet ? { wallet: settled.wallet } : {}),
              })}\n\n`
            );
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

      if (clientDisconnected || req.aborted) {
        if (!res.writableEnded) res.end();
        return;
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
      if (!res.writableEnded) {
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
  });

  app.post('/api/ai/tool', async (req, res) => {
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

      const creditCheck = await checkUserProCreditsForTool({
        userId: perm.caller.userId,
        toolSlug: safeSlug,
        accountName: perm.caller.accountName,
        email: perm.caller.email,
        settings: perm.settings,
      });
      if (!creditCheck.ok) {
        res.status(creditCheck.status).json({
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

      const quotaCheck = checkAndConsumeServerQuota({
        caller: perm.caller,
        slug: safeSlug,
        settings: perm.settings,
      });
      if (!quotaCheck.allowed) {
        res.status(quotaCheck.status).json({ error: quotaCheck.error, code: quotaCheck.code });
        return;
      }

      let clientDisconnected = false;
      res.on('close', () => {
        if (!res.writableEnded) {
          clientDisconnected = true;
        }
      });

      const settleProToolCredits = async (outputText: string) => {
        if (!outputText.trim()) {
          throw new Error('AI returned an empty output.');
        }
        if (!creditCheck.requiresCredits || !perm.caller.userId) {
          return { ok: true as const, wallet: undefined };
        }
        if (clientDisconnected || req.aborted || req.destroyed) {
          return { ok: false as const, aborted: true };
        }
        const consumed = await consumeProToolAtomically({
          userId: perm.caller.userId,
          toolSlug: safeSlug,
          accountName: perm.caller.accountName,
          email: perm.caller.email,
          settings: perm.settings,
        });
        if (!consumed.ok) {
          return {
            ok: false as const,
            aborted: false,
            status: consumed.status,
            payload: {
              error: consumed.error,
              code: consumed.code,
              required: consumed.required,
              credit: consumed.credit,
              balance: consumed.balance,
              toolName: consumed.toolName,
              toolSlug: safeSlug,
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
        const settled = await settleProToolCredits(collab.text);
        if (!settled.ok) {
          if (!settled.aborted) {
            res.status(settled.status ?? 402).json(settled.payload);
          } else if (!res.writableEnded) {
            res.end();
          }
          return;
        }
        res.json({
          output: collab.text,
          engine: collab.primaryEngine,
          model: collab.model,
          enginesUsed: collab.enginesUsed,
          ...(collab.fallbackFrom ? { fallbackFrom: collab.fallbackFrom } : {}),
          ...(settled.wallet ? { wallet: settled.wallet } : {}),
        });
        return;
      }

      const result = await runResilientTextEngines({
        order,
        systemInstruction,
        input: safeInput,
        runners,
      });
      const settled = await settleProToolCredits(result.text);
      if (!settled.ok) {
        if (!settled.aborted) {
          res.status(settled.status ?? 402).json(settled.payload);
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      res.json({
        output: result.text,
        engine: result.engine,
        model: result.model,
        enginesUsed: [result.engine],
        ...(result.fallbackFrom ? { fallbackFrom: result.fallbackFrom } : {}),
        ...(settled.wallet ? { wallet: settled.wallet } : {}),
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

  app.post('/api/ai/image', async (req, res) => {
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

    try {
      const settleProImageCredits = async (
        requiresCredits: boolean,
        imageDataUrl?: string | null
      ) => {
        if (!imageDataUrl || !imageDataUrl.trim()) {
          throw new Error('Image generation returned empty image data.');
        }
        if (!requiresCredits || !perm.caller.userId || !targetSlug) {
          return { ok: true as const, wallet: undefined };
        }
        if (clientDisconnected || req.aborted || req.destroyed) {
          return { ok: false as const, aborted: true };
        }
        const consumed = await consumeProToolAtomically({
          userId: perm.caller.userId,
          toolSlug: targetSlug,
          accountName: perm.caller.accountName,
          email: perm.caller.email,
          settings: perm.settings,
        });
        if (!consumed.ok) {
          return {
            ok: false as const,
            aborted: false,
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
          res.status(400).json({
            error: 'Please upload a valid portrait photo for studio enhancement.',
            code: 'BAD_IMAGE',
          });
          return;
        }

        const creditCheck = await checkUserProCreditsForTool({
          userId: perm.caller.userId,
          toolSlug: targetSlug,
          accountName: perm.caller.accountName,
          email: perm.caller.email,
          settings: perm.settings,
        });
        if (!creditCheck.ok) {
          res.status(creditCheck.status).json({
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

        const quotaCheck = checkAndConsumeServerQuota({
          caller: perm.caller,
          slug: targetSlug,
          settings: perm.settings,
        });
        if (!quotaCheck.allowed) {
          res.status(quotaCheck.status).json({ error: quotaCheck.error, code: quotaCheck.code });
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
          if (clientDisconnected || req.aborted) break;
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
            const settled = await settleProImageCredits(creditCheck.requiresCredits, result.imageDataUrl);
            if (!settled.ok) {
              if (!settled.aborted) {
                res.status(settled.status ?? 402).json(settled.payload);
              } else if (!res.writableEnded) {
                res.end();
              }
              return;
            }
            res.json({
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

        // Cloud Studio fallback preserves pre-cutout & clean composition
        enginesTried.push('cloud');
        const settledCloud = await settleProImageCredits(creditCheck.requiresCredits, personDataUrl);
        if (!settledCloud.ok) {
          if (!settledCloud.aborted) {
            res.status(settledCloud.status ?? 402).json(settledCloud.payload);
          } else if (!res.writableEnded) {
            res.end();
          }
          return;
        }
        res.json({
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

      const creditCheck = await checkUserProCreditsForTool({
        userId: perm.caller.userId,
        toolSlug: targetSlug,
        accountName: perm.caller.accountName,
        email: perm.caller.email,
        settings: perm.settings,
      });
      if (!creditCheck.ok) {
        res.status(creditCheck.status).json({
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

      const quotaCheck = checkAndConsumeServerQuota({
        caller: perm.caller,
        slug: targetSlug,
        settings: perm.settings,
      });
      if (!quotaCheck.allowed) {
        res.status(quotaCheck.status).json({ error: quotaCheck.error, code: quotaCheck.code });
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
        if (clientDisconnected || req.aborted) break;
        enginesTried.push(provider);
        try {
          const result =
            provider === 'openai'
              ? await generateOpenAiImage({ prompt: prompt.slice(0, 4000), size, styleHint })
              : await generateGeminiImage({ prompt: prompt.slice(0, 4000), size, styleHint });
          const settled = await settleProImageCredits(creditCheck.requiresCredits, result.imageDataUrl);
          if (!settled.ok) {
            if (!settled.aborted) {
              res.status(settled.status ?? 402).json(settled.payload);
            } else if (!res.writableEnded) {
              res.end();
            }
            return;
          }
          res.json({
            ...result,
            engine: provider,
            enginesTried,
            fallbackFrom: enginesTried.length > 1 ? enginesTried[0] : undefined,
            ...(settled.wallet ? { wallet: settled.wallet } : {}),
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
      if (clientDisconnected || req.aborted) {
        if (!res.writableEnded) res.end();
        return;
      }
      throw lastErr;
    } catch (err) {
      const fallbackImageHint = providers.length === 1 ? providers[0] : undefined;
      const mapped = mapGeminiError(err, fallbackImageHint);
      if (mapped.status >= 500) {
        void pushSystemAndTelegramAlert({
          category: 'system_error',
          severity: 'critical',
          title: `AI Image Error (${targetSlug || mode})`,
          message: mapped.message,
          source: '/api/ai/image',
          dedupeKey: `ai-image:${targetSlug || mode}:${mapped.code}`,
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

  app.post('/api/ai/transcribe', async (req, res) => {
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

      const creditCheck =
        mode === 'meeting'
          ? await checkUserProCreditsForTool({
              userId: perm.caller.userId,
              toolSlug: targetSlug,
              accountName: perm.caller.accountName,
              email: perm.caller.email,
              settings: perm.settings,
            })
          : { ok: true as const, requiresCredits: false };
      if (!creditCheck.ok) {
        res.status(creditCheck.status).json({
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

      let walletPayload:
        | {
            charged: number;
            credit: number;
            balance: number;
            creditPerUsd: number;
            toolSlug: string;
          }
        | undefined;
      if (creditCheck.requiresCredits && perm.caller.userId && targetSlug && finalText.trim()) {
        const consumed = await consumeProToolAtomically({
          userId: perm.caller.userId,
          toolSlug: targetSlug,
          accountName: perm.caller.accountName,
          email: perm.caller.email,
          settings: perm.settings,
        });
        if (!consumed.ok) {
          res.status(consumed.status).json({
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

      res.json({
        text: finalText,
        detectedLang: detectTranscriptLanguage(finalText),
        engine: primaryEngine,
        enginesUsed,
        ...(walletPayload ? { wallet: walletPayload } : {}),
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

  // ---------------------------------------------------------------------------
  // Credit Wallet, Payments, Verified Webhook, Pro Tool Deduction & Admin Alerts
  // ---------------------------------------------------------------------------

  app.get('/api/wallet/tools', async (_req, res) => {
    await Promise.all([hydrateCreditRateFromSupabase(), hydrateCreditExpiryDaysFromSupabase()]);
    const settings = await getAuthoritativeAdminSettings();
    res.json(getPublicToolCatalog(settings));
  });

  app.get('/api/wallet/me', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const page = Number(req.query.page) || 1;
    const pageSize = Number(req.query.pageSize) || 10;
    const reconcile = String(req.query.reconcile ?? 'true').toLowerCase() !== 'false';
    const accountNameHeader = req.headers['x-user-name'];
    const emailHeader = req.headers['x-user-email'];
    const summary = await getWalletSummaryAsync({
      userId: caller.userId,
      page,
      pageSize,
      reconcile,
      accountName: Array.isArray(accountNameHeader) ? accountNameHeader[0] : accountNameHeader,
      email: Array.isArray(emailHeader) ? emailHeader[0] : emailHeader,
    });
    res.json(summary);
  });

  app.post('/api/wallet/inbox/read', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const emailHeader = req.headers['x-user-email'];
    const result = await markUserInboxRead({
      userId: caller.userId,
      email: Array.isArray(emailHeader) ? emailHeader[0] : emailHeader,
      messageIds: Array.isArray(body.messageIds)
        ? body.messageIds.filter((id): id is string => typeof id === 'string')
        : undefined,
    });
    res.json(result);
  });

  app.post('/api/wallet/notify-purchase', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const accountNameHeader = req.headers['x-user-name'];
    const emailHeader = req.headers['x-user-email'];
    const result = await recordClientVisaPurchaseNotification({
      userId: caller.userId,
      accountName: Array.isArray(accountNameHeader) ? accountNameHeader[0] : accountNameHeader,
      email:
        typeof body.email === 'string' && body.email.trim()
          ? body.email.trim()
          : Array.isArray(emailHeader)
            ? emailHeader[0]
            : emailHeader,
      purchaseId: typeof body.purchaseId === 'string' ? body.purchaseId : '',
      invoiceNumber: typeof body.invoiceNumber === 'string' ? body.invoiceNumber : null,
      amountUsd: Number(body.amountUsd) || 0,
      method: typeof body.method === 'string' ? body.method : 'Visa',
      itemName: typeof body.itemName === 'string' ? body.itemName : null,
      creditsAdded: typeof body.creditsAdded === 'number' ? body.creditsAdded : undefined,
      expiresAt: typeof body.expiresAt === 'string' ? body.expiresAt : null,
      billingCycle:
        body.billingCycle === '1m' || body.billingCycle === '1y' ? body.billingCycle : null,
    });
    res.json(result);
  });

  app.patch('/api/wallet/settings', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = await updateUserPreferences({
      userId: caller.userId,
      accountName: typeof body.accountName === 'string' ? body.accountName : undefined,
      language: typeof body.language === 'string' ? body.language : undefined,
      theme: typeof body.theme === 'string' ? body.theme : undefined,
      notificationsEnabled:
        typeof body.notificationsEnabled === 'boolean' ? body.notificationsEnabled : undefined,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      user: result.user,
      balance: result.user.balance,
      credit: result.user.credit,
    });
  });

  app.post('/api/wallet/change-password', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = await changeUserPasswordInStore({
      userId: caller.userId,
      currentPassword: typeof body.currentPassword === 'string' ? body.currentPassword : '',
      newPassword: typeof body.newPassword === 'string' ? body.newPassword : '',
      confirmPassword: typeof body.confirmPassword === 'string' ? body.confirmPassword : '',
      bearerToken: caller.bearerToken,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  async function handleInitiatePayment(req: express.Request, res: express.Response) {
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Authentication required.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const accountNameHeader = req.headers['x-user-name'];
      const emailHeader = req.headers['x-user-email'];
      const result = await createPendingPayment({
        userId: caller.userId,
        amountUsd: body.amount ?? body.amountUsd ?? body.amount_usd,
        currency: body.currency ?? 'USD',
        method: body.method ?? 'KHQR',
        billingCycle: body.billingCycle ?? body.billing_cycle,
        planId: body.planId ?? body.plan_id,
        toolSlug: body.toolSlug ?? body.tool_slug,
        accountName: Array.isArray(accountNameHeader) ? accountNameHeader[0] : accountNameHeader,
        email: Array.isArray(emailHeader) ? emailHeader[0] : emailHeader,
      });
      if (!result.ok) {
        res.status(result.status).json({
          ok: false,
          code: result.code,
          error: result.error,
        });
        return;
      }
      res.status(201).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        code: 'PAYMENT_INITIATE_FAILED',
        error: err instanceof Error ? err.message : 'Unable to initiate payment.',
      });
    }
  }

  app.post('/api/payments/initiate', handleInitiatePayment);
  app.post('/api/payments/create', handleInitiatePayment);

  app.get('/api/payments/events', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Authentication required.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (payload: unknown) => {
      if (res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    writeEvent({ type: 'connected', at: new Date().toISOString() });

    const unsubscribe = subscribePaymentEvents({
      userId: caller.userId,
      userEmail: caller.email ?? null,
      isAdmin: caller.role === 'admin',
      send: (evt) => writeEvent(evt),
    });

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
    });
  });

  async function handleGetPaymentStatus(req: express.Request, res: express.Response) {
    setNoCacheHeaders(res);
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Authentication required.' });
        return;
      }
      const tranId = String(req.params.tranId || '').trim();
      const rawMd5 = req.query.md5 ?? req.query.qr_md5;
      const md5 = (Array.isArray(rawMd5) ? String(rawMd5[0] || '') : typeof rawMd5 === 'string' ? rawMd5 : '').trim() || undefined;
      if (!tranId && !md5) {
        res.status(400).json({ ok: false, code: 'INVALID_TRAN_ID', error: 'tranId or md5 is required.' });
        return;
      }
      const result = await getPaymentStatusForOwner({
        userId: caller.userId,
        tranId,
        md5,
      });
      if (result.code === 'FORBIDDEN') {
        res.status(403).json({
          ok: false,
          code: 'FORBIDDEN',
          error: result.message || 'You can only check status for your own payment.',
        });
        return;
      }
      if (result.code === 'PAYMENT_NOT_FOUND') {
        console.warn(
          JSON.stringify({
            scope: 'payment_status',
            outcome: 'record_not_found',
            tranId: tranId || null,
            md5Prefix: md5 ? md5.slice(0, 8) : null,
          })
        );
        res.status(200).json({
          ok: true,
          code: 'PENDING',
          status: 'PENDING',
          paymentStatus: 'PENDING',
          diagnosticCode: 'RECORD_NOT_FOUND',
          credited: false,
          alreadyProcessed: false,
          tran_id: tranId || undefined,
          md5: md5 || null,
          message:
            'Payment record was not found in the server database. Verify Supabase migrations and SUPABASE_SERVICE_ROLE_KEY.',
        });
        return;
      }
      const normalizedPaymentStatus = result.paymentStatus ?? 'PENDING';
      const isPaid = normalizedPaymentStatus === 'PAID';
      const httpStatus = result.status >= 400 && result.status !== 404 ? result.status : 200;
      res.status(httpStatus).json({
        ...result,
        status: normalizedPaymentStatus,
        paymentStatus: normalizedPaymentStatus,
        diagnosticCode: result.diagnosticCode ?? normalizedPaymentStatus,
        credited: isPaid,
        alreadyProcessed: Boolean(result.alreadyProcessed),
        balanceUsd: result.balanceUsd ?? result.balance,
        credits: result.credits ?? result.credit,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        code: 'PAYMENT_STATUS_ERROR',
        error: err instanceof Error ? err.message : 'Unable to check payment status.',
      });
    }
  }

  app.get('/api/payments/status/:tranId', handleGetPaymentStatus);
  app.get('/api/payments/:tranId/status', handleGetPaymentStatus);

  async function handleBakongStatusCheck(req: express.Request, res: express.Response) {
    setNoCacheHeaders(res);
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Authentication required.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const query = (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>;
      const md5 = String(body.md5 ?? body.qr_md5 ?? query.md5 ?? query.qr_md5 ?? '').trim();
      const tranId = String(
        body.tranId ??
          body.tran_id ??
          body.paymentIntentId ??
          body.orderId ??
          query.tranId ??
          query.tran_id ??
          query.paymentIntentId ??
          query.orderId ??
          ''
      ).trim();

      if (!md5 && !tranId) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_PAYLOAD',
          diagnosticCode: 'NOT_FOUND',
          error: 'md5 or tranId (paymentIntentId / orderId) is required.',
        });
        return;
      }

      const result = await checkBakongStatusForOwner({
        userId: caller.userId,
        md5: md5 || undefined,
        tranId: tranId || undefined,
      });
      if (result.code === 'FORBIDDEN') {
        res.status(403).json({
          ok: false,
          code: 'FORBIDDEN',
          error: result.message || 'You can only check status for your own payment.',
        });
        return;
      }
      if (result.code === 'PAYMENT_NOT_FOUND') {
        console.warn(
          JSON.stringify({
            scope: 'payment_status',
            outcome: 'record_not_found',
            tranId: tranId || null,
            md5Prefix: md5 ? md5.slice(0, 8) : null,
          })
        );
        res.status(200).json({
          ok: true,
          code: 'PENDING',
          status: 'PENDING',
          paymentStatus: 'PENDING',
          diagnosticCode: 'RECORD_NOT_FOUND',
          credited: false,
          alreadyProcessed: false,
          tran_id: tranId || undefined,
          md5: md5 || null,
          message:
            'Payment record was not found in the server database. Verify Supabase migrations and SUPABASE_SERVICE_ROLE_KEY.',
        });
        return;
      }
      const normalizedPaymentStatus = result.paymentStatus ?? 'PENDING';
      const isPaid = normalizedPaymentStatus === 'PAID';
      const httpStatus = result.status >= 400 && result.status !== 404 ? result.status : 200;
      res.status(httpStatus).json({
        ...result,
        status: normalizedPaymentStatus,
        paymentStatus: normalizedPaymentStatus,
        diagnosticCode: result.diagnosticCode ?? normalizedPaymentStatus,
        credited: isPaid,
        alreadyProcessed: Boolean(result.alreadyProcessed),
        balanceUsd: result.balanceUsd ?? result.balance,
        credits: result.credits ?? result.credit,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        code: 'BAKONG_STATUS_ERROR',
        error: err instanceof Error ? err.message : 'Unable to verify Bakong KHQR payment.',
      });
    }
  }

  app.get('/api/bakong/check-status', handleBakongStatusCheck);
  app.post('/api/bakong/check-status', handleBakongStatusCheck);
  app.post('/api/bakong/verify-payment', handleBakongStatusCheck);

  app.post(
    '/api/payments/webhook',
    express.urlencoded({ extended: false, limit: '1mb', verify: captureWebhookRawBody }),
    async (req, res) => {
      setNoCacheHeaders(res);
      const result = await handleStatelessPaymentWebhook({
        eventType: 'payment_webhook',
        headers: req.headers,
        body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
        query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
        rawBody: (req as express.Request & { rawBody?: Buffer }).rawBody,
      });
      if (result.status === 401 || result.status === 403) {
        const ip = extractClientIp(req.headers, req.socket.remoteAddress);
        trackAuthOrAbuseStatus({
          ip,
          path: req.path,
          status: result.status,
          detail: 'Invalid payment webhook signature attempt',
          immediate: true,
        });
      }
      res.status(result.status).json(result.body);
    }
  );

  // Dedicated ABA PayWay return_url callback route.
  // NEVER trusts client/callback status or amount — always re-verifies server-to-server
  // against PayWay /api/payment-gateway/v1/payments/check-transaction-2 before crediting.
  async function handlePayWayCallback(req: express.Request, res: express.Response) {
    setNoCacheHeaders(res);
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const query = (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>;
      const tranId = String(
        body.tran_id ?? body.tranId ?? query.tran_id ?? query.tranId ?? ''
      ).trim();

      if (!tranId) {
        await logWebhookEvent({
          provider: 'payway',
          tranId: null,
          eventType: 'payway_callback',
          outcome: 'invalid_payload',
          httpStatus: 400,
          payload: { body, query },
          errorMessage: 'tran_id is required on PayWay callback.',
        });
        res.status(400).json({
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: 'tran_id is required on PayWay callback.',
        });
        return;
      }

      const readiness = getGatewayReadiness();
      if (readiness.provider === 'payway' && !readiness.configured) {
        await logWebhookEvent({
          provider: 'payway',
          tranId,
          eventType: 'payway_callback',
          outcome: 'gateway_not_configured',
          httpStatus: 503,
          payload: { body, query },
          errorMessage: readiness.message || 'ABA PayWay credentials are not configured on the server.',
        });
        res.status(503).json({
          ok: false,
          code: 'GATEWAY_NOT_CONFIGURED',
          provider: 'payway',
          missingEnvVars: readiness.missingEnvVars,
          error: readiness.message || 'ABA PayWay credentials are not configured on the server.',
        });
        return;
      }

      const result = await verifyAndSettlePayment({
        tranId,
        allowGatewayQuery: true,
      });

      await logWebhookEvent({
        provider: 'payway',
        tranId: result.tran_id || tranId,
        eventType: 'payway_callback',
        outcome: result.alreadyProcessed
          ? 'webhook_duplicate'
          : String(result.paymentStatus || result.code || 'processed').toLowerCase(),
        httpStatus: result.status,
        payload: { method: req.method, query, body },
        errorMessage: result.verificationError ?? null,
      });

      if (req.method === 'GET') {
        const accept = String(req.headers.accept || '');
        if (accept.includes('text/html') && !accept.includes('application/json')) {
          const target = `/dashboard?tab=topup&tran_id=${encodeURIComponent(tranId)}&status=${encodeURIComponent(result.paymentStatus || 'PENDING')}`;
          res.redirect(302, target);
          return;
        }
      }

      res.status(result.status).json({
        ...result,
        alreadyProcessed: Boolean(result.alreadyProcessed),
      });
    } catch (err) {
      await logWebhookEvent({
        provider: 'payway',
        tranId: null,
        eventType: 'payway_callback',
        outcome: 'error',
        httpStatus: 500,
        errorMessage: err instanceof Error ? err.message : 'Unable to process PayWay callback.',
      });
      res.status(500).json({
        ok: false,
        code: 'PAYWAY_CALLBACK_ERROR',
        error: err instanceof Error ? err.message : 'Unable to process PayWay callback.',
      });
    }
  }

  app.post(
    '/api/payments/payway/callback',
    express.urlencoded({ extended: false, limit: '1mb' }),
    handlePayWayCallback
  );
  app.get('/api/payments/payway/callback', handlePayWayCallback);

  // Dedicated stateless PayWay webhook route outside the /api/payments rate limiter.
  // Accepts JSON or form-urlencoded payloads and never trusts client status/amount claims.
  app.post(
    '/api/webhooks/payway',
    express.urlencoded({ extended: false, limit: '1mb', verify: captureWebhookRawBody }),
    async (req, res) => {
      setNoCacheHeaders(res);
      const result = await handleStatelessPayWayWebhook({
        provider: 'payway',
        eventType: 'payway_webhook',
        headers: req.headers,
        body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
        query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
        rawBody: (req as express.Request & { rawBody?: Buffer }).rawBody,
      });
      if (result.status === 401 || result.status === 403) {
        const ip = extractClientIp(req.headers, req.socket.remoteAddress);
        trackAuthOrAbuseStatus({
          ip,
          path: req.path,
          status: result.status,
          detail: 'Invalid PayWay webhook signature attempt',
          immediate: true,
        });
      }
      res.status(result.status).json(result.body);
    }
  );

  // Dedicated stateless Bakong KHQR webhook route outside the /api/payments rate limiter.
  // Resolves qr_md5 and verifies server-to-server via checkBakongTransactionByMd5 before settling.
  app.post(
    '/api/webhooks/bakong',
    express.urlencoded({ extended: false, limit: '1mb', verify: captureWebhookRawBody }),
    async (req, res) => {
      setNoCacheHeaders(res);
      const result = await handleStatelessBakongWebhook({
        provider: 'bakong',
        eventType: 'bakong_webhook',
        headers: req.headers,
        body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
        query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
        rawBody: (req as express.Request & { rawBody?: Buffer }).rawBody,
      });
      if (result.status === 401 || result.status === 403) {
        const ip = extractClientIp(req.headers, req.socket.remoteAddress);
        trackAuthOrAbuseStatus({
          ip,
          path: req.path,
          status: result.status,
          detail: 'Invalid Bakong webhook signature attempt',
          immediate: true,
        });
      }
      res.status(result.status).json(result.body);
    }
  );

  app.post('/api/payments/:uniquePaymentId/verify-sandbox', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const result = await verifySandboxPaymentForOwner({
      userId: caller.userId,
      uniquePaymentId: String(req.params.uniquePaymentId || '').trim(),
    });
    res.status(result.status).json(result);
  });

  app.post('/api/payments/:tranId/verify-now', async (req, res) => {
    setNoCacheHeaders(res);
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Authentication required.' });
        return;
      }
      const tranId = String(req.params.tranId || '').trim();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const md5 = typeof body.md5 === 'string' && body.md5.trim() ? body.md5.trim() : undefined;
      const result = await verifyPaymentActiveForOwner({
        userId: caller.userId,
        tranId,
        md5,
      });
      res.status(result.status).json({
        ...result,
        status: result.paymentStatus ?? 'PENDING',
        credited: result.paymentStatus === 'PAID' || result.paymentStatus === 'CREDITED',
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        code: 'PAYMENT_VERIFY_ERROR',
        error: err instanceof Error ? err.message : 'Unable to verify payment.',
      });
    }
  });

  app.post('/api/payments/:tranId/manual-verify', async (req, res) => {
    setNoCacheHeaders(res);
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Authentication required.' });
        return;
      }
      const tranId = String(req.params.tranId || '').trim();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = await submitManualVerificationForOwner({
        userId: caller.userId,
        tranId,
        referenceCode: body.referenceCode,
        reference_code: body.reference_code,
        receiptUrl: body.receiptUrl,
        receipt_url: body.receipt_url,
        receiptImageData: body.receiptImageData,
        receipt_image_data: body.receipt_image_data,
        receiptFileName: body.receiptFileName,
        receipt_file_name: body.receipt_file_name,
        receiptMimeType: body.receiptMimeType,
        receipt_mime: body.receipt_mime,
        receiptSizeBytes: body.receiptSizeBytes,
        receipt_size: body.receipt_size,
        notes: body.notes,
        onCaseCreated: async (caseRecord, payment, receiptImage) => {
          try {
            await hydrateTelegramConfigFromSupabase();
            const amtLabel =
              payment.currency === 'KHR'
                ? `${payment.amountUsd.toLocaleString()} KHR`
                : `$${payment.amountUsd.toFixed(2)}`;
            const caption = [
              `🧾 សំណើផ្ទៀងផ្ទាត់វិក្កយបត្រថ្មី (${caseRecord.caseId})`,
              `👤 សមាជិក: ${caseRecord.userName || 'Member'}`,
              caseRecord.userEmail ? `📧 Email: ${caseRecord.userEmail}` : '',
              `💳 ទឹកប្រាក់: ${amtLabel} (+${caseRecord.credits.toLocaleString()} Credits)`,
              `🆔 Order: ${caseRecord.tranId}`,
              caseRecord.referenceCode ? `🔖 Ref Code: ${caseRecord.referenceCode}` : '',
              caseRecord.notes ? `📝 Notes: ${caseRecord.notes}` : '',
            ]
              .filter(Boolean)
              .join('\n');
            const keyboard = buildPaymentReviewKeyboard(caseRecord.caseId, 'km');
            const sent = receiptImage
              ? await sendAdminTelegramPhoto({
                  buffer: receiptImage.buffer,
                  mime: receiptImage.mime,
                  fileName: receiptImage.fileName,
                  caption,
                  replyMarkup: keyboard,
                })
              : await sendAdminTelegramAlertWithMarkup({
                  text: caption,
                  replyMarkup: keyboard,
                });
            if (sent.ok && sent.chatId && sent.messageId) {
              await updateManualCaseTelegramMetadata({
                caseId: caseRecord.caseId,
                chatId: sent.chatId,
                messageId: sent.messageId,
                hasPhoto: Boolean(sent.hasPhoto),
                caption,
              });
            }
          } catch {
            // Do not fail manual verification submission if Telegram notification fails
          }
        },
      });
      res.status(result.status).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        code: 'MANUAL_VERIFY_ERROR',
        error: err instanceof Error ? err.message : 'Unable to submit manual verification.',
      });
    }
  });

  app.post('/api/tools/use', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const toolSlug = String(body.toolSlug ?? body.tool_slug ?? '').trim();
    if (!toolSlug) {
      res.status(400).json({ error: 'toolSlug is required.' });
      return;
    }
    const accountNameHeader = req.headers['x-user-name'];
    const emailHeader = req.headers['x-user-email'];
    const settings = await getAuthoritativeAdminSettings();
    const result = await consumeProToolAtomically({
      userId: caller.userId,
      toolSlug,
      accountName: Array.isArray(accountNameHeader) ? accountNameHeader[0] : accountNameHeader,
      email: Array.isArray(emailHeader) ? emailHeader[0] : emailHeader,
      settings,
    });
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    res.json(result);
  });

  app.get('/api/admin/payments', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const reconcile = String(req.query.reconcile ?? 'true').toLowerCase() !== 'false';
    const data = await getAdminPaymentsAndAlertsAsync({ reconcile });
    res.json(data);
  });

  app.post('/api/admin/payments/recheck', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const tranId = typeof body.tranId === 'string' ? body.tranId.trim() : typeof body.tran_id === 'string' ? body.tran_id.trim() : '';
    const md5 = typeof body.md5 === 'string' ? body.md5.trim() : '';
    const result = await recheckPaymentByAdmin({ tranId, md5 });
    res.status(result.status).json(result);
  });

  app.post('/api/admin/alerts/read', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const alertIds = Array.isArray(body.alertIds)
      ? body.alertIds.filter((id): id is string => typeof id === 'string')
      : undefined;
    const result = await markAdminAlertsRead(alertIds);
    res.json(result);
  });

  app.post('/api/admin/payments/delete', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const ids = Array.isArray(body.ids)
      ? body.ids.filter((id): id is string => typeof id === 'string')
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'No payment IDs provided.' });
      return;
    }
    const result = await deleteAdminPaymentsByIds(ids);
    res.json(result);
  });

  app.post('/api/admin/payments/override', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const result = await updateAdminPaymentOverride(body);
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/admin/purchases/delete', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const ids = Array.isArray(body.ids)
      ? body.ids.filter((id): id is string => typeof id === 'string')
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'No purchase IDs provided.' });
      return;
    }
    try {
      const result = await deleteAdminPurchasesByIds(ids);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to delete purchases.',
      });
    }
  });

  app.get('/api/admin/manual-cases/:caseId/receipt', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const receipt = await getManualCaseReceiptImageAsync(String(req.params.caseId || ''));
    if (!receipt) {
      res.status(404).json({ ok: false, error: 'Receipt image not found.' });
      return;
    }
    res.setHeader('Content-Type', receipt.mime);
    res.setHeader('Content-Disposition', `inline; filename="${receipt.fileName.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(receipt.buffer);
  });

  app.post('/api/admin/manual-cases/:caseId/approve', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const caseId = String(req.params.caseId || '').trim();
    const actor = auth.email || auth.caller.accountName || auth.caller.userId || 'Admin';
    const result = await approveManualVerificationCase({
      caseId,
      actor,
      channel: 'admin_dashboard',
    });
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    void hydrateTelegramConfigFromSupabase().then(() => {
      if (result.caseRecord.telegramChatId && result.caseRecord.telegramMessageId) {
        void updateTelegramPaymentReviewMessage({
          chatId: result.caseRecord.telegramChatId,
          messageId: result.caseRecord.telegramMessageId,
          hasPhoto: result.caseRecord.telegramHasPhoto,
          originalCaption: result.caseRecord.telegramCaption,
          status: 'approved',
          caseId: result.caseRecord.caseId,
          tranId: result.caseRecord.tranId,
          actor,
          channel: 'admin_dashboard',
          creditsAdded: result.creditsAdded,
        });
      } else if (!result.alreadyProcessed) {
        const amtLabel =
          result.caseRecord.currency === 'KHR'
            ? `${result.caseRecord.amountUsd.toLocaleString()} KHR`
            : `$${result.caseRecord.amountUsd.toFixed(2)}`;
        void sendAdminTelegramAlert({
          text: [
            `✅ បានអនុម័តការទូទាត់ (${result.caseRecord.caseId})`,
            `👤 សមាជិក: ${result.caseRecord.userName}${result.caseRecord.userEmail ? ` (${result.caseRecord.userEmail})` : ''}`,
            `💳 ទឹកប្រាក់: ${amtLabel} (+${result.creditsAdded.toLocaleString()} Credits)`,
            `🆔 Order: ${result.caseRecord.tranId}`,
            `🛡 ដោយ: ${actor} (Admin Dashboard)`,
          ].join('\n'),
        });
      }
      if (!result.alreadyProcessed) {
        void sendUserTelegramNotification({
          userId: result.caseRecord.userId,
          email: result.caseRecord.userEmail,
          text: `✅ ការទូទាត់របស់អ្នក (${result.caseRecord.tranId}) ត្រូវបានអនុម័ត (+${result.creditsAdded.toLocaleString()} Credits)។`,
        });
      }
    });
    res.json({
      ok: true,
      caseId: result.caseRecord.caseId,
      tranId: result.caseRecord.tranId,
      alreadyProcessed: result.alreadyProcessed,
      creditsAdded: result.creditsAdded,
      balance: result.balance,
      credit: result.credit,
    });
  });

  app.post('/api/admin/manual-cases/:caseId/reject', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const caseId = String(req.params.caseId || '').trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const reason = typeof body.reason === 'string' ? body.reason : '';
    const actor = auth.email || auth.caller.accountName || auth.caller.userId || 'Admin';
    const result = await rejectManualVerificationCase({
      caseId,
      actor,
      channel: 'admin_dashboard',
      reason,
    });
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    void hydrateTelegramConfigFromSupabase().then(() => {
      if (result.caseRecord.telegramChatId && result.caseRecord.telegramMessageId) {
        void updateTelegramPaymentReviewMessage({
          chatId: result.caseRecord.telegramChatId,
          messageId: result.caseRecord.telegramMessageId,
          hasPhoto: result.caseRecord.telegramHasPhoto,
          originalCaption: result.caseRecord.telegramCaption,
          status: 'rejected',
          caseId: result.caseRecord.caseId,
          tranId: result.caseRecord.tranId,
          actor,
          channel: 'admin_dashboard',
          reason: result.caseRecord.rejectedReason,
        });
      } else if (!result.alreadyProcessed) {
        const amtLabel =
          result.caseRecord.currency === 'KHR'
            ? `${result.caseRecord.amountUsd.toLocaleString()} KHR`
            : `$${result.caseRecord.amountUsd.toFixed(2)}`;
        void sendAdminTelegramAlert({
          text: [
            `❌ បានបដិសេធការទូទាត់ (${result.caseRecord.caseId})`,
            `👤 សមាជិក: ${result.caseRecord.userName}${result.caseRecord.userEmail ? ` (${result.caseRecord.userEmail})` : ''}`,
            `💳 ទឹកប្រាក់: ${amtLabel}`,
            `🆔 Order: ${result.caseRecord.tranId}`,
            `📝 មូលហេតុ: ${result.caseRecord.rejectedReason || reason}`,
            `🛡 ដោយ: ${actor} (Admin Dashboard)`,
          ].join('\n'),
        });
      }
      if (!result.alreadyProcessed) {
        void sendUserTelegramNotification({
          userId: result.caseRecord.userId,
          email: result.caseRecord.userEmail,
          text: `❌ ការទូទាត់របស់អ្នក (${result.caseRecord.tranId}) មិនត្រូវបានអនុម័តទេ៖ ${result.caseRecord.rejectedReason || reason}`,
        });
      }
    });
    res.json({
      ok: true,
      caseId: result.caseRecord.caseId,
      tranId: result.caseRecord.tranId,
      reason: result.caseRecord.rejectedReason || reason,
    });
  });

  app.post('/api/admin/payments/confirm', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const tranId = typeof body.tranId === 'string' ? body.tranId : typeof body.tran_id === 'string' ? body.tran_id : '';
    const actor = auth.email || auth.caller.accountName || auth.caller.userId || 'Admin';
    const result = await confirmPendingPaymentByAdmin({
      tranId,
      actor,
      expectedAmountUsd: typeof body.expectedAmountUsd === 'number' ? body.expectedAmountUsd : undefined,
      adminMessage: typeof body.adminMessage === 'string' ? body.adminMessage : undefined,
      sendMessageToUser: typeof body.sendMessageToUser === 'boolean' ? body.sendMessageToUser : undefined,
    });
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    void hydrateTelegramConfigFromSupabase().then(() => {
      if (result.caseRecord?.telegramChatId && result.caseRecord?.telegramMessageId) {
        void updateTelegramPaymentReviewMessage({
          chatId: result.caseRecord.telegramChatId,
          messageId: result.caseRecord.telegramMessageId,
          hasPhoto: result.caseRecord.telegramHasPhoto,
          originalCaption: result.caseRecord.telegramCaption,
          status: 'approved',
          caseId: result.caseRecord.caseId,
          tranId: result.caseRecord.tranId,
          actor,
          channel: 'admin_dashboard',
          creditsAdded: result.creditsAdded,
        });
      } else if (!result.alreadyProcessed) {
        const amtLabel =
          result.currency === 'KHR'
            ? `${result.amountUsd.toLocaleString()} KHR`
            : `$${result.amountUsd.toFixed(2)}`;
        void sendAdminTelegramAlert({
          text: [
            `✅ បានអនុម័តការទូទាត់ (${tranId})`,
            `👤 សមាជិក: ${result.userName}${result.userEmail ? ` (${result.userEmail})` : ''}`,
            `💳 ទឹកប្រាក់: ${amtLabel} (+${result.creditsAdded.toLocaleString()} Credits)`,
            `🛡 ដោយ: ${actor} (Admin Dashboard)`,
          ].join('\n'),
        });
      }
      if (result.notification) {
        void sendUserTelegramNotification({
          userId: result.notification.userId,
          email: result.notification.userEmail,
          text: `✅ ${result.notification.title}\n${result.notification.message}`,
        });
      }
    });
    res.json({
      ok: true,
      tranId,
      paymentStatus: 'PAID',
      creditsAdded: result.creditsAdded,
      balance: result.balance,
      credit: result.credit,
      alreadyProcessed: result.alreadyProcessed,
    });
  });

  app.post('/api/admin/payments/reject', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const tranId = typeof body.tranId === 'string' ? body.tranId : typeof body.tran_id === 'string' ? body.tran_id : '';
    const reason = typeof body.reason === 'string' ? body.reason : '';
    const actor = auth.email || auth.caller.accountName || auth.caller.userId || 'Admin';
    const result = await rejectPendingPaymentByAdmin({
      tranId,
      actor,
      reason,
      adminMessage: typeof body.adminMessage === 'string' ? body.adminMessage : undefined,
      sendMessageToUser: typeof body.sendMessageToUser === 'boolean' ? body.sendMessageToUser : undefined,
    });
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    void hydrateTelegramConfigFromSupabase().then(() => {
      if (result.caseRecord?.telegramChatId && result.caseRecord?.telegramMessageId) {
        void updateTelegramPaymentReviewMessage({
          chatId: result.caseRecord.telegramChatId,
          messageId: result.caseRecord.telegramMessageId,
          hasPhoto: result.caseRecord.telegramHasPhoto,
          originalCaption: result.caseRecord.telegramCaption,
          status: 'rejected',
          caseId: result.caseRecord.caseId,
          tranId: result.caseRecord.tranId,
          actor,
          channel: 'admin_dashboard',
          reason: result.caseRecord.rejectedReason || reason,
        });
      } else {
        const amtLabel =
          result.currency === 'KHR'
            ? `${result.amountUsd.toLocaleString()} KHR`
            : `$${result.amountUsd.toFixed(2)}`;
        void sendAdminTelegramAlert({
          text: [
            `❌ បានបដិសេធការទូទាត់ (${tranId})`,
            `👤 សមាជិក: ${result.userName}${result.userEmail ? ` (${result.userEmail})` : ''}`,
            `💳 ទឹកប្រាក់: ${amtLabel}`,
            `📝 មូលហេតុ: ${reason}`,
            `🛡 ដោយ: ${actor} (Admin Dashboard)`,
          ].join('\n'),
        });
      }
      if (result.notification) {
        void sendUserTelegramNotification({
          userId: result.notification.userId,
          email: result.notification.userEmail,
          text: `❌ ${result.notification.title}\n${result.notification.message}`,
        });
      }
    });
    res.json({
      ok: true,
      tranId,
      paymentStatus: 'FAILED',
      reason,
    });
  });

  app.post('/api/admin/payments/notify-user', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const actor = auth.email || auth.caller.accountName || auth.caller.userId || 'Admin';
    const result = await sendAdminUserNotification({
      userId: typeof body.userId === 'string' ? body.userId : null,
      userEmail: typeof body.userEmail === 'string' ? body.userEmail : null,
      tranId: typeof body.tranId === 'string' ? body.tranId : null,
      status: typeof body.status === 'string' ? body.status : 'info',
      amountUsd: typeof body.amountUsd === 'number' ? body.amountUsd : null,
      currency: typeof body.currency === 'string' ? body.currency : 'USD',
      credits: typeof body.credits === 'number' ? body.credits : 0,
      title: typeof body.title === 'string' ? body.title : null,
      message: typeof body.message === 'string' ? body.message : '',
      actor,
    });
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    void sendUserTelegramNotification({
      userId: result.notification.userId,
      email: result.notification.userEmail,
      text: `📩 ${result.notification.title}\n${result.notification.message}`,
    });
    res.json({
      ok: true,
      notification: result.notification,
    });
  });

  app.get('/api/admin/users/wallets', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    await Promise.all([hydrateCreditRateFromSupabase(), hydrateCreditExpiryDaysFromSupabase()]);
    const data = await listAdminUserWallets();
    res.json(data);
  });

  app.get('/api/admin/wallet/rate', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    await hydrateCreditRateFromSupabase();
    const current = getCreditPerUsd();
    const def = getDefaultCreditPerUsd();
    res.json({
      ok: true,
      creditPerUsd: current,
      defaultCreditPerUsd: def,
      isCustomRate: current !== def,
    });
  });

  async function handleSaveCreditRate(req: express.Request, res: express.Response) {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rateInput = body.reset === true ? null : (body.creditPerUsd ?? body.rate ?? null);
    const result = await setAdminCreditPerUsd(rateInput);
    res.status(result.status).json(result);
  }

  app.post('/api/admin/wallet/rate', handleSaveCreditRate);
  app.patch('/api/admin/wallet/rate', handleSaveCreditRate);

  app.get('/api/admin/wallet/expiry', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    await hydrateCreditExpiryDaysFromSupabase();
    res.json({
      ok: true,
      defaultCreditExpiryDays: getCreditExpiryDays(),
      systemDefaultCreditExpiryDays: SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS,
    });
  });

  async function handleSaveCreditExpiry(req: express.Request, res: express.Response) {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const daysInput =
      body.reset === true ? null : (body.defaultCreditExpiryDays ?? body.days ?? null);
    const result = await setAdminCreditExpiryDays(daysInput);
    res.status(result.status).json(result);
  }

  app.post('/api/admin/wallet/expiry', handleSaveCreditExpiry);
  app.patch('/api/admin/wallet/expiry', handleSaveCreditExpiry);

  app.post('/api/admin/users/manage', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const result = await adminManageUserProAndCredits({
      userId: body.userId,
      email: body.email,
      fullName: body.fullName,
      creditMode: body.creditMode,
      creditAmount: body.creditAmount,
      preserveUsd: body.preserveUsd,
      creditExpiresAt: body.creditExpiresAt,
      creditExpiryMode: body.creditExpiryMode,
      plan: body.plan,
      proDuration: body.proDuration,
      proExpiresAt: body.proExpiresAt,
      proDailyLimit: body.proDailyLimit,
      role: body.role,
      note: body.note,
    });
    res.status(result.status).json(result);
  });

  app.get('/api/wallet/bank-info', (_req, res) => {
    res.json({ ok: true, bankInfo: getBankReceivingInfo() });
  });

  async function handleSaveBankInfo(req: express.Request, res: express.Response) {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({
        ok: false,
        code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
        error: auth.error,
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const result = await updateBankReceivingInfo({
      bankName: body.bankName,
      accountNumber: body.accountNumber,
      accountHolder: body.accountHolder,
      bakongAccountId: body.bakongAccountId,
      note: body.note,
    });
    if (!result.ok) {
      res.status(result.status).json({ ok: false, code: 'VALIDATION_ERROR', error: result.error });
      return;
    }
    res.json({ ok: true, bankInfo: result.bankInfo });
  }

  app.post('/api/admin/bank-info', handleSaveBankInfo);
  app.patch('/api/admin/bank-info', handleSaveBankInfo);

  // ---------------------------------------------------------------------------
  // Telegram Bot Configuration, Menu Builder, Simulator & Live Webhook
  // ---------------------------------------------------------------------------

  app.get('/api/telegram/config', async (req, res) => {
    await hydrateTelegramConfigFromSupabase();
    const auth = await isCallerAuthorizedAdmin(req.headers);
    const snapshot = getSafeTelegramBotSnapshot();
    if (!auth.ok) {
      res.json({
        ok: true,
        canEditServer: false,
        config: {
          ...snapshot.config,
          autoReplies: [],
          adminAlerts: {
            ...snapshot.config.adminAlerts,
            adminChatId: '',
          },
        },
        tokenConfigured: snapshot.tokenConfigured,
        webhookSecretConfigured: snapshot.webhookSecretConfigured,
        webhookSecretValid: snapshot.webhookSecretValid,
        adminChatIdConfigured: snapshot.adminChatIdConfigured,
        activeAdminChatId: '',
        tokenPreview: null,
        recentLogs: [],
        recentChats: [],
      });
      return;
    }
    res.json({
      ok: true,
      canEditServer: true,
      ...snapshot,
    });
  });

  app.post('/api/telegram/config', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({
        ok: false,
        code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
        error: auth.error,
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const rawSecret = typeof body.webhookSecret === 'string' ? body.webhookSecret : undefined;
    if (rawSecret && rawSecret.trim()) {
      const secretCheck = validateTelegramWebhookSecret(rawSecret);
      if (!secretCheck.valid) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_WEBHOOK_SECRET',
          error: secretCheck.reasonKm || secretCheck.reasonEn,
        });
        return;
      }
    }

    try {
      const saved = saveTelegramBotSettings({
        config: body.config,
        botToken: typeof body.botToken === 'string' ? body.botToken : undefined,
        clearBotToken: body.clearBotToken === true,
        webhookSecret: rawSecret,
        clearWebhookSecret: body.clearWebhookSecret === true,
      });
      if (auth.caller.bearerToken) {
        await syncTelegramConfigToSupabase(saved.config, auth.caller.bearerToken);
      }
      res.json({ ok: true, canEditServer: true, ...saved });
    } catch (err) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_TELEGRAM_CONFIG',
        error: err instanceof Error ? err.message : 'Unable to save Telegram Bot settings.',
      });
    }
  });

  app.post('/api/telegram/sync-commands', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({
        ok: false,
        code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
        error: auth.error,
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const webhookUrl = typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : undefined;
    const botToken = typeof body.botToken === 'string' ? normalizeTelegramBotTokenInput(body.botToken) : undefined;
    const webhookSecret = typeof body.webhookSecret === 'string' ? body.webhookSecret.trim() : undefined;
    const syncResult = await syncTelegramCommandsAndWebhook({ webhookUrl, botToken, webhookSecret });
    const snap = getSafeTelegramBotSnapshot();
    if (syncResult.ok && auth.caller.bearerToken) {
      await syncTelegramConfigToSupabase(snap.config, auth.caller.bearerToken);
    }
    res.status(syncResult.ok ? 200 : 400).json({
      ...syncResult,
      tokenConfigured: snap.tokenConfigured,
      tokenPreview: snap.tokenPreview,
      adminChatIdConfigured: snap.adminChatIdConfigured,
      activeAdminChatId: snap.activeAdminChatId,
    });
  });

  app.post('/api/telegram/detect-chat', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const botToken = typeof body.botToken === 'string' ? normalizeTelegramBotTokenInput(body.botToken) : undefined;
    const lang = body.lang === 'en' ? 'en' : 'km';
    const result = await detectRecentTelegramChats({ botToken, lang });
    const snap = getSafeTelegramBotSnapshot();
    if (result.ok && auth.caller.bearerToken) {
      await syncTelegramConfigToSupabase(snap.config, auth.caller.bearerToken);
    }
    res.status(result.ok ? 200 : 400).json({
      ...result,
      tokenConfigured: snap.tokenConfigured,
      tokenPreview: snap.tokenPreview,
    });
  });

  app.post('/api/telegram/test-alert', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const overrideChatId = normalizeTelegramAdminChatId(body.chatId);
    const overrideBotToken = normalizeTelegramBotTokenInput(body.botToken);
    const lang = body.lang === 'en' ? 'en' : 'km';
    const testMsg =
      lang === 'km'
        ? '✅ ការតភ្ជាប់ Telegram Alert របស់ EDU ដំណើរការជោគជ័យ! រាល់សមាជិកថ្មី មតិ User និងបញ្ហា System នឹងផ្ញើមកទីនេះដោយស្វ័យប្រវត្តិ។'
        : '✅ EDU Telegram Admin Alerts are active! New users, feedback, and system issues will arrive here.';

    if (overrideChatId || overrideBotToken) {
      const directRes = await sendAdminTelegramAlert({
        text: testMsg,
        chatId: overrideChatId || undefined,
        botToken: overrideBotToken || undefined,
        lang,
      });
      if (directRes.ok) {
        const snapBefore = getSafeTelegramBotSnapshot();
        const saved = saveTelegramBotSettings({
          botToken: overrideBotToken || undefined,
          config: overrideChatId
            ? {
                ...snapBefore.config,
                adminAlerts: {
                  ...snapBefore.config.adminAlerts,
                  adminChatId: overrideChatId,
                },
              }
            : undefined,
        });
        if (auth.caller.bearerToken) {
          await syncTelegramConfigToSupabase(saved.config, auth.caller.bearerToken);
        }
        res.status(200).json({
          ...directRes,
          recorded: false,
          tokenConfigured: saved.tokenConfigured,
          tokenPreview: saved.tokenPreview,
          adminChatIdConfigured: saved.adminChatIdConfigured,
          activeAdminChatId: saved.activeAdminChatId,
        });
        return;
      }
      res.status(400).json({ ...directRes, recorded: false });
      return;
    }

    const pushed = await pushSystemAndTelegramAlert({
      category: 'user_activity',
      severity: 'info',
      title: lang === 'km' ? 'សាកល្បងប្រព័ន្ធ Telegram Alert' : 'Telegram Alert System Test',
      message: testMsg,
      source: 'Admin Telegram Studio',
      bypassCategoryToggle: true,
    });
    const snap = getSafeTelegramBotSnapshot();
    res.status(pushed.telegramDelivered ? 200 : 400).json({
      ok: pushed.telegramDelivered,
      delivered: pushed.telegramDelivered,
      entry: pushed.entry,
      tokenConfigured: snap.tokenConfigured,
      tokenPreview: snap.tokenPreview,
      adminChatIdConfigured: snap.adminChatIdConfigured,
      activeAdminChatId: snap.activeAdminChatId,
      error: pushed.telegramDelivered
        ? undefined
        : lang === 'km'
          ? 'សូមបញ្ចូល Bot Token និង Admin Chat ID ឱ្យបានត្រឹមត្រូវ រួចចុច /start ក្នុង Bot ជាមុនសិន។'
          : 'Please verify your Bot Token, Admin Chat ID, and send /start to the bot first.',
    });
  });

  const publicAlertLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 25 });

  app.post('/api/contact', async (req, res) => {
    const ip = extractClientIp(req.headers, req.socket.remoteAddress);
    if (!publicAlertLimiter.check(ip).allowed) {
      res.status(429).json({ ok: false, error: 'Too many messages. Please wait a moment.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    const email = typeof body.email === 'string' ? body.email.trim().slice(0, 140) : '';
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1200) : '';
    if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 2) {
      res.status(400).json({ ok: false, error: 'Please fill in valid name, email, and message.' });
      return;
    }
    const pushed = await pushSystemAndTelegramAlert({
      category: 'user_feedback',
      severity: 'info',
      title: 'សារទំនាក់ទំនង / មតិពីអ្នកប្រើប្រាស់',
      message,
      userEmail: email,
      userName: name,
      source: 'Contact Form',
    });
    res.json({ ok: true, telegramDelivered: pushed.telegramDelivered });
  });

  app.post('/api/alerts/event', async (req, res) => {
    const ip = extractClientIp(req.headers, req.socket.remoteAddress);
    if (!publicAlertLimiter.check(ip).allowed) {
      res.status(429).json({ ok: false, error: 'Too many events.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const eventType = typeof body.eventType === 'string' ? body.eventType.trim() : '';
    const caller = await verifyCallerIdentity(req.headers);

    if (eventType === 'signin') {
      // Quietly acknowledge repeat logins without spamming Admin Dashboard or Telegram Bot
      res.json({ ok: true, recorded: false, telegramDelivered: false });
      return;
    }

    if (eventType === 'signup') {
      const rawEmail = typeof body.email === 'string' ? body.email.trim().slice(0, 140) : '';
      const rawName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 100) : '';
      const provider = typeof body.provider === 'string' ? body.provider.trim().slice(0, 40) : 'Email';
      if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        res.status(400).json({ ok: false, error: 'Valid email is required.' });
        return;
      }
      const pushed = await pushSystemAndTelegramAlert({
        category: 'new_user',
        severity: 'info',
        title: 'មានអ្នកចុះឈ្មោះថ្មី (New Signup)',
        message: `សមាជិកថ្មីទើបចុះឈ្មោះតាម ${provider}`,
        userEmail: rawEmail,
        userName: rawName || undefined,
        source: 'Auth Signup',
        dedupeKey: `signup:${rawEmail.toLowerCase()}`,
        dedupeWindowMs: 24 * 60 * 60_000,
      });
      res.json({ ok: true, recorded: pushed.recorded, telegramDelivered: pushed.telegramDelivered });
      return;
    }

    if (eventType === 'system_error') {
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : 'Runtime System Error';
      const message = typeof body.message === 'string' ? body.message.trim().slice(0, 600) : '';
      const source = typeof body.source === 'string' ? body.source.trim().slice(0, 60) : 'Web Client';
      if (!message) {
        res.status(400).json({ ok: false, error: 'message is required.' });
        return;
      }
      const pushed = await pushSystemAndTelegramAlert({
        category: 'system_error',
        severity: 'critical',
        title,
        message,
        userEmail:
          caller.email || (typeof body.email === 'string' ? body.email.trim().slice(0, 140) : undefined),
        source,
        dedupeKey: `client-err:${title}:${source}`,
        dedupeWindowMs: 60_000,
      });
      res.json({ ok: true, recorded: pushed.recorded, telegramDelivered: pushed.telegramDelivered });
      return;
    }

    res.status(400).json({ ok: false, error: 'Unsupported eventType.' });
  });

  app.get('/api/admin/system-alerts', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const rawCat = typeof req.query.category === 'string' ? req.query.category : 'all';
    const validCategories = new Set([
      'all',
      'system_error',
      'security_alert',
      'new_user',
      'user_feedback',
      'user_activity',
      'payment',
    ]);
    const category = (validCategories.has(rawCat) ? rawCat : 'all') as SystemAlertCategory | 'all';
    res.json({ ok: true, ...getSystemAlertsSnapshot({ category }) });
  });

  app.post('/api/admin/system-alerts/read', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const alertIds = Array.isArray(body.alertIds)
      ? body.alertIds.filter((id): id is string => typeof id === 'string')
      : undefined;
    res.json({ ok: true, ...markSystemAlertsRead(alertIds) });
  });

  app.post('/api/admin/system-alerts/clear', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, ...clearSystemAlerts() });
  });

  app.post('/api/telegram/test', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const auth = body.config ? await isCallerAuthorizedAdmin(req.headers) : { ok: false };
    const snapshot = getSafeTelegramBotSnapshot();
    const effectiveConfig =
      auth.ok && body.config ? normalizeTelegramBotConfig(body.config) : snapshot.config;
    const text = typeof body.text === 'string' ? body.text : undefined;
    const callbackData = typeof body.callbackData === 'string' ? body.callbackData : undefined;
    const lang = body.lang === 'en' ? 'en' : body.lang === 'km' ? 'km' : effectiveConfig.defaultLang;
    const fwdProto =
      typeof req.headers['x-forwarded-proto'] === 'string'
        ? req.headers['x-forwarded-proto'].split(',')[0].trim()
        : req.protocol || 'http';
    const fwdHost = (
      typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0].trim()
        : req.headers.host || ''
    ).trim();
    const reqOrigin = fwdHost ? `${fwdProto}://${fwdHost}` : undefined;
    const baseUrl = (process.env.APP_URL || '').trim() || reqOrigin || undefined;

    const reply = buildTelegramReplyPayload(effectiveConfig, {
      text,
      callbackData,
      baseUrl,
      lang,
    });

    if (reply.shouldCallAi && text && !callbackData) {
      try {
        const settings = await getAuthoritativeAdminSettings();
        const available: CollabEngine[] = [];
        if (settings.enabledEngines.gemini && isGeminiConfigured()) available.push('gemini');
        if (settings.enabledEngines.openai && isOpenAiConfigured()) available.push('openai');
        if (settings.enabledEngines.anthropic && isAnthropicConfigured()) available.push('anthropic');
        if (available.length > 0) {
          const aiResult = await runResilientTextEngines({
            order: available,
            systemInstruction:
              'Answer clearly and concisely like a helpful Telegram educational bot.',
            input: `You are ${effectiveConfig.botName}, a concise, friendly EDU Telegram study assistant. Reply in ${lang === 'km' ? 'Khmer' : 'English'} (under 120 words).\n\nStudent message: ${text}`,
            runners: {
              gemini: async (sys, inp) => ({
                text: await runToolPrompt({ slug: 'telegram-bot', description: sys, input: inp, lang }),
                model: 'gemini-4-hydrogen',
              }),
              openai: async (sys, inp) => ({
                text: await runOpenAiPrompt({ systemInstruction: sys, input: inp }),
                model: 'gpt-4o',
              }),
              anthropic: async (sys, inp) => runAnthropicPrompt({ systemInstruction: sys, input: inp }),
            },
          });
          if (aiResult.text && aiResult.text.trim()) {
            reply.text = aiResult.text.trim();
          }
        }
      } catch {
        // Keep clean fallback text
      }
    }

    res.json({ ok: true, reply });
  });

  app.get('/api/telegram/notifications', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const data = getUserNotificationsForCaller({
      userId: caller.userId,
      email: caller.email ?? null,
    });
    res.json({ ok: true, ...data });
  });

  app.post('/api/telegram/notifications/read', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const ids = Array.isArray(body.notificationIds)
      ? body.notificationIds.filter((id): id is string => typeof id === 'string')
      : undefined;
    const data = await markUserNotificationsRead({
      userId: caller.userId,
      email: caller.email ?? null,
      ids,
    });
    res.json(data);
  });

  app.get('/api/telegram/link', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const chatId = getLinkedUserTelegramChatId({
      userId: caller.userId,
      email: caller.email ?? null,
    });
    const snap = getSafeTelegramBotSnapshot();
    const botUsername = (snap.config.botUsername || 'edukh_ai_bot').replace(/^@/, '') || 'edukh_ai_bot';
    res.json({
      ok: true,
      linked: Boolean(chatId),
      chatIdMask: maskSecretToken(chatId),
      botUsername,
      deepLink: `https://t.me/${botUsername}`,
    });
  });

  app.post('/api/telegram/link', async (req, res) => {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const chatId = typeof body.chatId === 'string' ? body.chatId : '';
    const linked = linkUserTelegramChat({
      chatId,
      userId: caller.userId,
      email: caller.email ?? null,
    });
    if (!linked.ok) {
      res.status(400).json({ ok: false, error: 'Please provide a valid Telegram Chat ID.' });
      return;
    }
    const snap = getSafeTelegramBotSnapshot();
    const botUsername = (snap.config.botUsername || 'edukh_ai_bot').replace(/^@/, '') || 'edukh_ai_bot';
    res.json({
      ok: true,
      linked: true,
      chatIdMask: maskSecretToken(linked.chatId),
      botUsername,
      deepLink: `https://t.me/${botUsername}`,
    });
  });

  app.post('/api/telegram/webhook', async (req, res) => {
    await hydrateTelegramConfigFromSupabase();
    if (!verifyTelegramWebhookSecretHeader(req.headers['x-telegram-bot-api-secret-token'])) {
      const ip = extractClientIp(req.headers, req.socket.remoteAddress);
      trackAuthOrAbuseStatus({
        ip,
        path: '/api/telegram/webhook',
        status: 401,
        detail: 'Invalid Telegram webhook secret token attempt',
        immediate: true,
      });
      res.status(401).json({ ok: false, code: 'INVALID_TELEGRAM_SECRET', error: 'Invalid webhook secret.' });
      return;
    }
    const update = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const baseUrl = (process.env.APP_URL || '').trim() || undefined;
    const outcome = await processTelegramWebhookUpdate(update, {
      baseUrl,
      onPaymentReviewAction: async ({ action, caseId, actor, reason }) => {
        if (action === 'approve') {
          const resApprove = await approveManualVerificationCase({
            caseId,
            actor,
            channel: 'telegram_bot',
          });
          if (!resApprove.ok) {
            return { ok: false, message: resApprove.error };
          }
          if (!resApprove.alreadyProcessed) {
            void sendUserTelegramNotification({
              userId: resApprove.caseRecord.userId,
              email: resApprove.caseRecord.userEmail,
              text: `✅ ការទូទាត់របស់អ្នក (${resApprove.caseRecord.tranId}) ត្រូវបានអនុម័ត (+${resApprove.creditsAdded.toLocaleString()} Credits)។`,
            });
          }
          return { ok: true, message: resApprove.message };
        }
        const resReject = await rejectManualVerificationCase({
          caseId,
          actor,
          channel: 'telegram_bot',
          reason: reason || 'Payment receipt could not be verified.',
        });
        if (!resReject.ok) {
          return { ok: false, message: resReject.error };
        }
        if (!resReject.alreadyProcessed) {
          void sendUserTelegramNotification({
            userId: resReject.caseRecord.userId,
            email: resReject.caseRecord.userEmail,
            text: `❌ ការទូទាត់របស់អ្នក (${resReject.caseRecord.tranId}) មិនត្រូវបានអនុម័តទេ៖ ${resReject.caseRecord.rejectedReason || reason || ''}`,
          });
        }
        return { ok: true, message: resReject.message };
      },
      aiResponder: async (promptText) => {
        const settings = await getAuthoritativeAdminSettings();
        const available: CollabEngine[] = [];
        if (settings.enabledEngines.gemini && isGeminiConfigured()) available.push('gemini');
        if (settings.enabledEngines.openai && isOpenAiConfigured()) available.push('openai');
        if (settings.enabledEngines.anthropic && isAnthropicConfigured()) available.push('anthropic');
        if (available.length === 0) return null;
        const aiOut = await runResilientTextEngines({
          order: available,
          systemInstruction: 'Concise, polite EDU Assistant Telegram Bot.',
          input: `You are EDU Assistant Telegram Bot. Answer this student clearly in their language (under 140 words):\n\n${promptText}`,
          runners: {
            gemini: async (sys, inp) => ({
              text: await runToolPrompt({ slug: 'telegram-bot', description: sys, input: inp }),
              model: 'gemini-4-hydrogen',
            }),
            openai: async (sys, inp) => ({
              text: await runOpenAiPrompt({ systemInstruction: sys, input: inp }),
              model: 'gpt-4o',
            }),
            anthropic: async (sys, inp) => runAnthropicPrompt({ systemInstruction: sys, input: inp }),
          },
        });
        return aiOut.text || null;
      },
    });
    res.json(outcome);
  });

  // ---------------------------------------------------------------------------
  // Hero Media Slideshow & Video Downloader Studio Routes
  // ---------------------------------------------------------------------------

  app.get('/api/hero-slides', async (_req, res) => {
    try {
      const slides = await loadHeroSlidesOnServer();
      res.json({ ok: true, slides });
    } catch {
      res.json({ ok: true, slides: [] });
    }
  });

  app.post('/api/admin/hero-slides', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawSlides = Array.isArray(body.slides) ? body.slides : [];
    const normalized = parseHeroSlidesJson(JSON.stringify(rawSlides));
    const saved = await saveHeroSlidesOnServer(normalized);
    res.json(saved);
  });

  app.post(
    '/api/admin/hero-slides/upload',
    express.raw({ type: '*/*', limit: '22mb' }),
    async (req, res) => {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(auth.status).json({ ok: false, error: auth.error });
        return;
      }
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const rawName = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : 'upload.bin';
      let fileName = rawName;
      try {
        fileName = decodeURIComponent(rawName);
      } catch {
        // Keep rawName if malformed URI component
      }
      const mimeType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : '';
      const rawKind = typeof req.headers['x-media-kind'] === 'string' ? req.headers['x-media-kind'] : 'any';
      const expectedKind = rawKind === 'image' || rawKind === 'video' ? rawKind : 'any';
      const result = await validateAndStoreHeroMedia({
        buffer,
        fileName,
        mimeType,
        expectedKind,
      });
      res.status(result.status).json(result);
    }
  );

  app.get('/api/hero-media/:filename', (req, res) => {
    const safePath = resolveSafeHeroMediaFilePath(String(req.params.filename || ''));
    if (!safePath) {
      res.status(404).json({ ok: false, error: 'Media file not found.' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(safePath);
  });

  app.post('/api/media/inspect', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const url = typeof body.url === 'string' ? body.url : '';
    const result = await inspectMediaLink(url);
    res.status(result.ok ? 200 : result.status).json(result);
  });

  app.get('/api/media/download', async (req, res) => {
    await streamMediaDownload(
      {
        rawUrl: typeof req.query.url === 'string' ? req.query.url : '',
        mode: typeof req.query.mode === 'string' ? req.query.mode : undefined,
        quality: typeof req.query.quality === 'string' ? req.query.quality : undefined,
        audioFormat: typeof req.query.audioFormat === 'string' ? req.query.audioFormat : undefined,
        title: typeof req.query.title === 'string' ? req.query.title : undefined,
      },
      res
    );
  });

  app.get('/api/media/thumbnail', async (req, res) => {
    await proxyMediaThumbnail(
      typeof req.query.url === 'string' ? req.query.url : '',
      typeof req.query.title === 'string' ? req.query.title : undefined,
      res
    );
  });

  const httpServer = createServer(app);
  const liveWss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const reqUrl = new URL(req.url ?? '/', 'http://localhost');
      if (reqUrl.pathname === '/api/ai/live-transcribe') {
        liveWss.handleUpgrade(req, socket, head, (ws) => {
          liveWss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  liveWss.on('connection', async (clientWs, req) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    const wsSlug = (reqUrl.searchParams.get('tool') ?? 'ai-voice-report').trim() || 'ai-voice-report';
    const wsPerm = await checkToolPermissionOnServer(wsSlug, req.headers);
    if (!wsPerm.allowed) {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            code: wsPerm.code,
            message: wsPerm.error,
          })
        );
      }
      clientWs.close(1008, 'Tool disabled');
      return;
    }

    if (!isGeminiConfigured()) {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            code: 'GEMINI_API_KEY_MISSING',
            message: 'GEMINI_API_KEY is not configured for live transcription.',
          })
        );
      }
      clientWs.close(1008, 'Gemini key missing');
      return;
    }

    const langParam = (reqUrl.searchParams.get('lang') ?? 'bilingual').trim();
    const languageCodes =
      langParam === 'km-KH' || langParam === 'km'
        ? ['km-KH']
        : langParam === 'en-US' || langParam === 'en'
          ? ['en-US']
          : ['km-KH', 'en-US'];

    let closed = false;
    let readySent = false;
    let liveSession: Awaited<ReturnType<typeof createLiveTranscribeSession>> | null = null;
    const pendingAudioFrames: string[] = [];

    const safeSend = (payload: Record<string, unknown>) => {
      if (closed || clientWs.readyState !== WebSocket.OPEN) return;
      try {
        clientWs.send(JSON.stringify(payload));
      } catch {
        // Ignore send errors on closing socket
      }
    };

    const cleanup = () => {
      if (closed) return;
      closed = true;
      pendingAudioFrames.length = 0;
      try {
        liveSession?.close();
      } catch {
        // Ignore session close errors
      }
      liveSession = null;
    };

    clientWs.on('message', (raw) => {
      if (closed) return;
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; audio?: unknown };
        if (msg?.type === 'ping') {
          safeSend({ type: 'pong' });
          return;
        }
        if (msg?.type === 'stop') {
          cleanup();
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.close(1000, 'Stopped by client');
          }
          return;
        }
        if (typeof msg?.audio === 'string' && msg.audio.length > 0 && msg.audio.length < 260_000) {
          if (liveSession) {
            liveSession.sendRealtimeInput({
              audio: {
                data: msg.audio,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          } else {
            if (pendingAudioFrames.length >= 24) {
              pendingAudioFrames.shift();
            }
            pendingAudioFrames.push(msg.audio);
          }
        }
      } catch {
        // Ignore malformed frame JSON
      }
    });

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    try {
      const session = await createLiveTranscribeSession({
        languageCodes,
        onMessage: (message) => {
          if (closed) return;
          if (!readySent && message.setupComplete) {
            readySent = true;
            safeSend({ type: 'ready', model: 'gemini-3.5-transcribe-live' });
          }
          const content = message.serverContent;
          if (content?.interimInputTranscription?.text) {
            safeSend({
              type: 'interim',
              text: content.interimInputTranscription.text,
            });
          }
          if (content?.inputTranscription?.text) {
            safeSend({
              type: 'final',
              text: content.inputTranscription.text,
              finished: Boolean(content.inputTranscription.finished),
            });
          }
        },
        onError: (err) => {
          const msg = err instanceof Error ? err.message : 'Live transcription connection error';
          safeSend({ type: 'error', message: msg });
        },
        onClose: () => {
          if (!closed && clientWs.readyState === WebSocket.OPEN) {
            cleanup();
            clientWs.close(1000, 'Live session ended');
          }
        },
      });

      if (closed) {
        try {
          session.close();
        } catch {
          // Ignore
        }
        return;
      }

      liveSession = session;
      if (!readySent) {
        readySent = true;
        safeSend({ type: 'ready', model: 'gemini-3.5-transcribe-live' });
      }
      while (pendingAudioFrames.length > 0 && !closed) {
        const audio = pendingAudioFrames.shift();
        if (!audio) continue;
        liveSession.sendRealtimeInput({
          audio: {
            data: audio,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      }
    } catch (err) {
      const mapped = mapGeminiError(err);
      safeSend({ type: 'error', code: mapped.code, message: mapped.message });
      cleanup();
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close(1011, 'Failed to connect Gemini Live');
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Scoped JSON-only 404 handler for unknown /api/* routes (never returns HTML)
  // ---------------------------------------------------------------------------
  app.use('/api', (req, res) => {
    res.status(404).json({
      ok: false,
      code: 'API_NOT_FOUND',
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // ---------------------------------------------------------------------------
  // Global JSON error handler (malformed JSON SyntaxError, payload limits, 500s)
  // ---------------------------------------------------------------------------
  app.use(
    (
      err: Error & { status?: number; statusCode?: number; type?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }

      const isJsonSyntaxError =
        err instanceof SyntaxError &&
        (err.status === 400 || err.statusCode === 400 || err.type === 'entity.parse.failed');

      const status = isJsonSyntaxError
        ? 400
        : err.type === 'entity.too.large'
          ? 413
          : Number(err.status || err.statusCode) || 500;

      const isApiRoute = req.originalUrl.startsWith('/api');
      if (status >= 500) {
        void pushSystemAndTelegramAlert({
          category: 'system_error',
          severity: 'critical',
          title: `Server 500 Error (${req.method} ${req.originalUrl})`,
          message: err.message || 'Unhandled server error',
          source: 'Express Error Middleware',
          dedupeKey: `srv500:${req.originalUrl}`,
          dedupeWindowMs: 60_000,
        });
      }
      if (isApiRoute || isJsonSyntaxError) {
        res.status(status).json({
          ok: false,
          code: isJsonSyntaxError
            ? 'MALFORMED_JSON'
            : status === 413
              ? 'PAYLOAD_TOO_LARGE'
              : 'INTERNAL_ERROR',
          error: isJsonSyntaxError
            ? 'Malformed JSON request body.'
            : status === 413
              ? 'Request payload exceeds size limit.'
              : status >= 500
                ? 'Internal server error.'
                : err.message || 'Request failed.',
        });
        return;
      }

      next(err);
    }
  );

  // Never serve index.html (text/html) for missing hashed JS/CSS/WASM module assets
  app.use((req, res, next) => {
    const reqPath = req.path || '';
    if (/^\/assets\/[^/]+\.(?:js|mjs|css|wasm|map)$/i.test(reqPath)) {
      const publicRoot = path.resolve(__dirname, 'public');
      const distRoot = path.resolve(__dirname, 'dist');
      const publicFile = path.resolve(publicRoot, `.${reqPath}`);
      const distFile = path.resolve(distRoot, `.${reqPath}`);
      const inPublic = publicFile.startsWith(`${publicRoot}${path.sep}`) && fs.existsSync(publicFile);
      const inDist = distFile.startsWith(`${distRoot}${path.sep}`) && fs.existsSync(distFile);
      if (!inPublic && !inDist) {
        res.status(404).type('text/plain').send('Asset not found.');
        return;
      }
    }
    next();
  });

  if (!isProd) {
    // Uninstall any stale dev-mode service worker left over in the browser cache
    app.get(['/sw.js', '/dev-sw.js'], (_req, res) => {
      setNoCacheHeaders(res);
      res
        .status(200)
        .type('application/javascript')
        .send(
          `self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',(e)=>{e.waitUntil(caches.keys().then((ks)=>Promise.all(ks.map((k)=>caches.delete(k)))).then(()=>self.registration.unregister()).then(()=>self.clients.matchAll({type:'window'})).then((cs)=>cs.forEach((c)=>c.navigate(c.url))));});`
        );
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === 'sw.js') {
            setNoCacheHeaders(res);
          } else if (base === 'index.html') {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('/{*splat}', (req, res) => {
      if (/\.(?:js|mjs|css|wasm|map)$/i.test(req.path || '')) {
        res.status(404).type('text/plain').send('Asset not found.');
        return;
      }
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  function startPayWayReconciliationWorker() {
    if (!isLiveGatewayConfigured()) return;
    let inFlight = false;
    const timer = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await reconcilePendingBakongPayments({ maxChecks: 5 });
      } catch {
        // Non-fatal background worker
      } finally {
        inFlight = false;
      }
    }, 30_000);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`EDU server listening on http://0.0.0.0:${port}`);
    startPayWayReconciliationWorker();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
