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
  adminManageUserProAndCreditsInStore,
  approveManualVerificationCase,
  changeUserPasswordInStore,
  checkBakongStatusForOwner,
  confirmAdminPurchaseById,
  confirmPendingPaymentByAdmin,
  createPendingPayment,
  deleteAdminCreditGrant,
  deleteAdminPayments,
  deleteAdminPurchasesByIds,
  deleteAdminUserFromStore,
  getAdminCreditGrants,
  getAdminPaymentRecordAsync,
  getAdminPaymentsAndAlertsAsync,
  getAdminUserWalletsAsync,
  getBankReceivingInfo,
  getCreditPerUsd,
  getManualCaseReceiptImageAsync,
  getManualGrantAuditLogs,
  getPaymentStatusForOwner,
  getUserNotificationsForCaller,
  getWalletSummaryAsync,
  grantManualEntitlement,
  hasConfiguredWebhookSecret,
  markAdminAlertsRead,
  markUserNotificationsRead,
  recheckPaymentByAdmin,
  reconcilePendingBakongPayments,
  rejectManualVerificationCase,
  rejectPendingPaymentByAdmin,
  sendAdminUserNotification,
  setAdminCreditExpiryDays,
  setAdminCreditPerUsd,
  submitManualVerificationForOwner,
  updateAdminPaymentByAdmin,
  updateBankReceivingInfo,
  updateUserPreferences,
  consumeProToolAtomically,
  consumeToolCreditAfterAiOutput,
  getPublicToolCatalogAsync,
  invalidateSupabaseToolCatalogCache,
  verifyAndSettlePayment,
  verifyPaymentActiveForOwner,
  verifySandboxPaymentForOwner,
  type UserNotificationRecord,
} from './server/walletStore.ts';
import {
  publishPaymentEvent,
  subscribePaymentEvents,
} from './server/paymentEvents.ts';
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
import { createRateLimiter, extractClientIp } from './server/rateLimit.ts';
import { getCachedPublicSiteStats } from './server/statsStore.ts';
import {
  inspectMediaLink,
  proxyMediaThumbnail,
  streamMediaDownload,
} from './server/mediaDownloaderService.ts';
import {
  normalizeAdminToolSettings,
  resolveToolSlugForAiRoute,
} from './src/lib/toolPermissions.ts';
import {
  cleanBilingualTranscript,
  detectTranscriptLanguage,
} from './src/lib/transcriptClean.ts';
import {
  buildTelegramReplyPayload,
  normalizeTelegramBotConfig,
  validateTelegramWebhookSecret,
} from './src/lib/telegramBot.ts';
import {
  buildPaymentReviewKeyboard,
  detectRecentTelegramChats,
  getSafeTelegramBotSnapshot,
  hydrateTelegramConfigFromSupabase,
  processTelegramWebhookUpdate,
  saveTelegramBotSettings,
  sendAdminTelegramAlert,
  sendAdminTelegramAlertWithMarkup,
  sendAdminTelegramPhoto,
  syncTelegramCommandsAndWebhook,
  syncTelegramConfigToSupabase,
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
  parseHeroSlidesJson,
  validateHeroMediaDescriptor,
  validateHeroMediaMagicBytes,
} from './server/heroSlidesServer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_IMAGE_SIZES = new Set(['1024x1024', '1536x1024', '1024x1536']);

function safeHttpStatus(code: unknown, fallback = 400): number {
  const num = Number(code);
  return Number.isInteger(num) && num >= 100 && num <= 599 ? num : fallback;
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const cspDirectives = [
    "default-src 'self'",
    isProd
      ? "script-src 'self' 'sha256-OrcwgLqoAvtFOo3SmZdxwyw/8/5t0ieLuTfCxheIhfM=' 'wasm-unsafe-eval' blob: https://accounts.google.com https://apis.google.com https://www.gstatic.com https://cdn.jsdelivr.net"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://accounts.google.com https://apis.google.com https://www.gstatic.com https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "connect-src 'self' ws: wss: https://*.supabase.co wss://*.supabase.co https://fonts.googleapis.com https://fonts.gstatic.com https://storage.googleapis.com https://api.openai.com https://generativelanguage.googleapis.com https://api.anthropic.com https://api-bakong.nbc.gov.kh https://checkout-sandbox.payway.com.kh https://checkout.payway.com.kh https://api.telegram.org https://accounts.google.com https://www.googleapis.com https://cdn.jsdelivr.net",
    "frame-src 'self' https://accounts.google.com https://www.youtube-nocookie.com https://www.youtube.com https://www.tiktok.com https://www.facebook.com https://www.instagram.com https://open.spotify.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com https://makersuite.google.com https://*.googleusercontent.com https://*.usercontent.goog https://*.google.com https://*.run.app",
  ].join('; ');

  const allowedCorsOrigins = new Set<string>();
  for (const rawOrigin of [
    process.env.APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    ...(isProd ? [] : ['http://localhost:3000', 'http://127.0.0.1:3000']),
  ]) {
    if (typeof rawOrigin === 'string' && rawOrigin.trim()) {
      try {
        allowedCorsOrigins.add(new URL(rawOrigin.trim()).origin);
      } catch {
        // Ignore malformed env origin
      }
    }
  }

  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', cspDirectives);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && allowedCorsOrigins.has(originHeader)) {
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, x-admin-code, x-user-name, x-user-email, x-webhook-signature'
      );
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    } else if (req.method === 'OPTIONS' && req.path.startsWith('/api/')) {
      res.status(403).json({ ok: false, code: 'CORS_FORBIDDEN', error: 'Origin not allowed.' });
      return;
    }
    next();
  });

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

  const walletRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });
  app.use(['/api/payments', '/api/bakong', '/api/wallet', '/api/tools/use'], (req, res, next) => {
    if (req.path.includes('/webhook') || req.path.includes('/payway/callback')) {
      next();
      return;
    }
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
      toolPlanOverrides:
        body.toolPlanOverrides && typeof body.toolPlanOverrides === 'object'
          ? body.toolPlanOverrides
          : current.toolPlanOverrides,
      updatedAt: new Date().toISOString(),
    });

    const saved = saveLocalAdminSettings(merged);
    invalidateSupabaseToolCatalogCache();
    const syncRes = await syncAdminSettingsToSupabase(saved, auth.caller.bearerToken);
    if (!syncRes.ok) {
      res.status(502).json({
        ok: false,
        error: syncRes.error || 'Failed to sync tool settings to database.',
      });
      return;
    }
    try {
      publishPaymentEvent({
        type: 'system_settings_updated',
        scope: 'tool_settings',
        updatedAt: saved.updatedAt,
      });
    } catch {
      // Non-blocking SSE broadcast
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
      res.status(perm.status).json({
        error: perm.error,
        code: perm.code,
        ...(typeof perm.required === 'number' ? { required: perm.required } : {}),
        ...(typeof perm.credit === 'number' ? { credit: perm.credit } : {}),
        ...(typeof perm.balance === 'number' ? { balance: perm.balance } : {}),
        ...(perm.toolName ? { toolName: perm.toolName } : {}),
        ...(perm.toolSlug ? { toolSlug: perm.toolSlug } : {}),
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
              const creditRes = await consumeToolCreditAfterAiOutput({
                slug: activeSlug ?? null,
                userId: perm.caller.userId,
                role: perm.caller.role,
                accountName: perm.caller.accountName,
                email: perm.caller.email,
                bearerToken: perm.caller.bearerToken,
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
            const creditRes = await consumeToolCreditAfterAiOutput({
              slug: activeSlug ?? null,
              userId: perm.caller.userId,
              role: perm.caller.role,
              accountName: perm.caller.accountName,
              email: perm.caller.email,
              bearerToken: perm.caller.bearerToken,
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
      res.status(perm.status).json({
        error: perm.error,
        code: perm.code,
        ...(typeof perm.required === 'number' ? { required: perm.required } : {}),
        ...(typeof perm.credit === 'number' ? { credit: perm.credit } : {}),
        ...(typeof perm.balance === 'number' ? { balance: perm.balance } : {}),
        ...(perm.toolName ? { toolName: perm.toolName } : {}),
        ...(perm.toolSlug ? { toolSlug: perm.toolSlug } : {}),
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
        const creditRes = await consumeToolCreditAfterAiOutput({
          slug: safeSlug,
          userId: perm.caller.userId,
          role: perm.caller.role,
          accountName: perm.caller.accountName,
          email: perm.caller.email,
          bearerToken: perm.caller.bearerToken,
          settings: perm.settings,
        });
        res.json({
          output: collab.text,
          engine: collab.primaryEngine,
          model: collab.model,
          enginesUsed: collab.enginesUsed,
          ...(collab.fallbackFrom ? { fallbackFrom: collab.fallbackFrom } : {}),
          ...(creditRes.ok && creditRes.wallet ? { wallet: creditRes.wallet } : {}),
        });
        return;
      }

      const result = await runResilientTextEngines({
        order,
        systemInstruction,
        input: safeInput,
        runners,
      });
      const creditRes = await consumeToolCreditAfterAiOutput({
        slug: safeSlug,
        userId: perm.caller.userId,
        role: perm.caller.role,
        accountName: perm.caller.accountName,
        email: perm.caller.email,
        bearerToken: perm.caller.bearerToken,
        settings: perm.settings,
      });
      res.json({
        output: result.text,
        engine: result.engine,
        model: result.model,
        enginesUsed: [result.engine],
        ...(result.fallbackFrom ? { fallbackFrom: result.fallbackFrom } : {}),
        ...(creditRes.ok && creditRes.wallet ? { wallet: creditRes.wallet } : {}),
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
      res.status(perm.status).json({
        error: perm.error,
        code: perm.code,
        ...(typeof perm.required === 'number' ? { required: perm.required } : {}),
        ...(typeof perm.credit === 'number' ? { credit: perm.credit } : {}),
        ...(typeof perm.balance === 'number' ? { balance: perm.balance } : {}),
        ...(perm.toolName ? { toolName: perm.toolName } : {}),
        ...(perm.toolSlug ? { toolSlug: perm.toolSlug } : {}),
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
            const creditRes = await consumeToolCreditAfterAiOutput({
              slug: targetSlug,
              userId: perm.caller.userId,
              role: perm.caller.role,
              accountName: perm.caller.accountName,
              email: perm.caller.email,
              bearerToken: perm.caller.bearerToken,
              settings: perm.settings,
            });
            res.json({
              ...result,
              engine: provider,
              enginesTried,
              fallbackFrom: enginesTried.length > 1 ? enginesTried[0] : undefined,
              ...(creditRes.ok && creditRes.wallet ? { wallet: creditRes.wallet } : {}),
            });
            return;
          } catch {
            // Silently fail over to next engine
          }
        }

        // Cloud Studio fallback preserves pre-cutout & clean composition
        enginesTried.push('cloud');
        res.json({
          imageDataUrl: personDataUrl,
          model: 'edu-cloud-studio',
          engine: 'cloud',
          enginesTried,
          fallbackFrom: enginesTried[0] !== 'cloud' ? enginesTried[0] : undefined,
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
          const creditRes = await consumeToolCreditAfterAiOutput({
            slug: targetSlug,
            userId: perm.caller.userId,
            role: perm.caller.role,
            accountName: perm.caller.accountName,
            email: perm.caller.email,
            bearerToken: perm.caller.bearerToken,
            settings: perm.settings,
          });
          res.json({
            ...result,
            engine: provider,
            enginesTried,
            fallbackFrom: enginesTried.length > 1 ? enginesTried[0] : undefined,
            ...(creditRes.ok && creditRes.wallet ? { wallet: creditRes.wallet } : {}),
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
        res.status(perm.status).json({
          error: perm.error,
          code: perm.code,
          ...(typeof perm.required === 'number' ? { required: perm.required } : {}),
          ...(typeof perm.credit === 'number' ? { credit: perm.credit } : {}),
          ...(typeof perm.balance === 'number' ? { balance: perm.balance } : {}),
          ...(perm.toolName ? { toolName: perm.toolName } : {}),
          ...(perm.toolSlug ? { toolSlug: perm.toolSlug } : {}),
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

      const creditRes = await consumeToolCreditAfterAiOutput({
        slug: targetSlug,
        userId: perm.caller.userId,
        role: perm.caller.role,
        accountName: perm.caller.accountName,
        email: perm.caller.email,
        bearerToken: perm.caller.bearerToken,
        settings: perm.settings,
      });

      res.json({
        text: finalText,
        detectedLang: detectTranscriptLanguage(finalText),
        engine: primaryEngine,
        enginesUsed,
        ...(creditRes.ok && creditRes.wallet ? { wallet: creditRes.wallet } : {}),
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
    try {
      const settings = await getAuthoritativeAdminSettings(true);
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getPublicToolCatalogAsync(settings));
    } catch {
      res.status(500).json({ error: 'Failed to load tool catalog.' });
    }
  });

  app.get('/api/wallet/me', async (req, res) => {
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const page = Number(req.query.page) || 1;
      const pageSize = Number(req.query.pageSize) || 10;
      const accountNameHeader = req.headers['x-user-name'];
      const emailHeader = req.headers['x-user-email'];
      const summary = await getWalletSummaryAsync({
        userId: caller.userId,
        page,
        pageSize,
        accountName: Array.isArray(accountNameHeader) ? accountNameHeader[0] : accountNameHeader,
        email: Array.isArray(emailHeader) ? emailHeader[0] : emailHeader,
      });
      res.json(summary);
    } catch (err) {
      res.status(503).json({
        ok: false,
        code: 'WALLET_UNAVAILABLE',
        error: isProd
          ? 'Unable to load wallet right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load wallet right now.',
      });
    }
  });

  app.patch('/api/wallet/settings', async (req, res) => {
    try {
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
        res.status(safeHttpStatus(result.status, 400)).json({ error: result.error });
        return;
      }
      res.json({
        ok: true,
        user: result.user,
        balance: result.user.balance,
        credit: result.user.credit,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to update wallet settings.'
          : err instanceof Error
            ? err.message
            : 'Unable to update wallet settings.',
      });
    }
  });

  app.post('/api/wallet/change-password', async (req, res) => {
    try {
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
        res.status(safeHttpStatus(result.status, 400)).json({ error: result.error });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to change password right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to change password right now.',
      });
    }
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
      const resolvedName =
        (Array.isArray(accountNameHeader) ? accountNameHeader[0] : accountNameHeader) || 'Student';
      const resolvedEmail =
        caller.email || (Array.isArray(emailHeader) ? emailHeader[0] : emailHeader) || '';
      const result = await createPendingPayment({
        userId: caller.userId,
        amountUsd: body.amount ?? body.amountUsd ?? body.amount_usd,
        currency: body.currency ?? 'USD',
        method: body.method ?? 'KHQR',
        planId: body.planId,
        billingCycle: body.billingCycle,
        toolSlug: body.toolSlug,
        accountName: resolvedName,
        email: resolvedEmail,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({
          ok: false,
          code: result.code,
          error: result.error,
        });
        return;
      }
      try {
        publishPaymentEvent({
          type: 'pending_purchase_created',
          tranId: result.tran_id,
          userId: caller.userId,
          userName: String(resolvedName),
          userEmail: String(resolvedEmail).trim().toLowerCase(),
          amountUsd: result.amount,
          currency: result.currency,
          credits: result.payment.credits,
          method: result.payment.method,
          createdAt: result.payment.createdAt,
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.status(201).json(result);
    } catch (err) {
      console.error(
        JSON.stringify({
          scope: 'payment_initiate_error',
          message: err instanceof Error ? err.message : String(err),
        })
      );
      res.status(503).json({
        ok: false,
        code: 'PAYMENT_INITIATE_FAILED',
        error: isProd
          ? 'Unable to initiate payment right now. Please try again.'
          : err instanceof Error
            ? err.message
            : 'Unable to initiate payment.',
      });
    }
  }

  app.post('/api/payments/initiate', handleInitiatePayment);
  app.post('/api/payments/create', handleInitiatePayment);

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
      const httpStatus = safeHttpStatus(
        result.status >= 400 && result.status !== 404 ? result.status : 200,
        200
      );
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
      res.status(200).json({
        ok: true,
        code: 'PENDING',
        status: 'PENDING',
        paymentStatus: 'PENDING',
        diagnosticCode: 'PENDING',
        retryOrManual: true,
        credited: false,
        alreadyProcessed: false,
        verificationError: isProd
          ? 'Unable to reach verification gateway right now. Please retry or submit receipt manually.'
          : err instanceof Error
            ? err.message
            : 'Unable to check payment status.',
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
      const httpStatus = safeHttpStatus(
        result.status >= 400 && result.status !== 404 ? result.status : 200,
        200
      );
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
      res.status(200).json({
        ok: true,
        code: 'PENDING',
        status: 'PENDING',
        paymentStatus: 'PENDING',
        diagnosticCode: 'PENDING',
        retryOrManual: true,
        credited: false,
        alreadyProcessed: false,
        verificationError: isProd
          ? 'Unable to verify Bakong KHQR right now. Please retry or upload receipt manually.'
          : err instanceof Error
            ? err.message
            : 'Unable to verify Bakong KHQR payment.',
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
      try {
        const result = await handleStatelessPaymentWebhook({
          eventType: 'payment_webhook',
          headers: req.headers,
          body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
          query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
          rawBody: (req as express.Request & { rawBody?: Buffer }).rawBody,
        });
        res.status(safeHttpStatus(result.status, 200)).json(result.body);
      } catch (err) {
        res.status(503).json({
          ok: false,
          code: 'WEBHOOK_UNAVAILABLE',
          error: isProd
            ? 'Unable to process payment webhook.'
            : err instanceof Error
              ? err.message
              : 'Unable to process payment webhook.',
        });
      }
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

      res.status(safeHttpStatus(result.status, 200)).json({
        ...result,
        alreadyProcessed: Boolean(result.alreadyProcessed),
      });
    } catch (err) {
      await logWebhookEvent({
        provider: 'payway',
        tranId: null,
        eventType: 'payway_callback',
        outcome: 'error',
        httpStatus: 503,
        errorMessage: err instanceof Error ? err.message : 'Unable to process PayWay callback.',
      }).catch(() => {});
      res.status(503).json({
        ok: false,
        code: 'PAYWAY_CALLBACK_ERROR',
        error: isProd
          ? 'Unable to process PayWay callback right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to process PayWay callback.',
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
      try {
        const result = await handleStatelessPayWayWebhook({
          provider: 'payway',
          eventType: 'payway_webhook',
          headers: req.headers,
          body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
          query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
          rawBody: (req as express.Request & { rawBody?: Buffer }).rawBody,
        });
        res.status(safeHttpStatus(result.status, 200)).json(result.body);
      } catch (err) {
        res.status(503).json({
          ok: false,
          code: 'PAYWAY_WEBHOOK_UNAVAILABLE',
          error: isProd
            ? 'Unable to process PayWay webhook right now.'
            : err instanceof Error
              ? err.message
              : 'Unable to process PayWay webhook right now.',
        });
      }
    }
  );

  // Dedicated stateless Bakong KHQR webhook route outside the /api/payments rate limiter.
  // Resolves qr_md5 and verifies server-to-server via checkBakongTransactionByMd5 before settling.
  app.post(
    '/api/webhooks/bakong',
    express.urlencoded({ extended: false, limit: '1mb', verify: captureWebhookRawBody }),
    async (req, res) => {
      setNoCacheHeaders(res);
      try {
        const result = await handleStatelessBakongWebhook({
          provider: 'bakong',
          eventType: 'bakong_webhook',
          headers: req.headers,
          body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
          query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
          rawBody: (req as express.Request & { rawBody?: Buffer }).rawBody,
        });
        res.status(safeHttpStatus(result.status, 200)).json(result.body);
      } catch (err) {
        res.status(503).json({
          ok: false,
          code: 'BAKONG_WEBHOOK_UNAVAILABLE',
          error: isProd
            ? 'Unable to process Bakong webhook right now.'
            : err instanceof Error
              ? err.message
              : 'Unable to process Bakong webhook right now.',
        });
      }
    }
  );

  app.post('/api/payments/:uniquePaymentId/verify-sandbox', async (req, res) => {
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const result = await verifySandboxPaymentForOwner({
        userId: caller.userId,
        uniquePaymentId: String(req.params.uniquePaymentId || '').trim(),
      });
      res.status(safeHttpStatus(result.status, 200)).json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        code: 'SANDBOX_VERIFY_FAILED',
        error: isProd
          ? 'Unable to verify sandbox payment right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to verify sandbox payment right now.',
      });
    }
  });

  app.post('/api/payments/:tranId/verify-now', async (req, res) => {
    setNoCacheHeaders(res);
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const md5 = typeof body.md5 === 'string' ? body.md5.trim() : undefined;
      const result = await verifyPaymentActiveForOwner({
        userId: caller.userId,
        tranId: String(req.params.tranId || '').trim(),
        md5,
      });
      res.status(safeHttpStatus(result.status, 200)).json(result);
    } catch (err) {
      res.status(200).json({
        ok: true,
        code: 'PENDING',
        status: 'PENDING',
        paymentStatus: 'PENDING',
        diagnosticCode: 'PENDING',
        retryOrManual: true,
        verificationError: isProd
          ? 'Unable to verify with payment gateway right now. Please try again or submit receipt.'
          : err instanceof Error
            ? err.message
            : 'Unable to verify payment.',
      });
    }
  });

  app.post('/api/payments/:tranId/manual-verify', async (req, res) => {
    setNoCacheHeaders(res);
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = await submitManualVerificationForOwner({
        userId: caller.userId,
        tranId: String(req.params.tranId || '').trim(),
        referenceCode: typeof body.reference_code === 'string' ? body.reference_code : typeof body.referenceCode === 'string' ? body.referenceCode : undefined,
        receiptUrl: typeof body.receipt_url === 'string' ? body.receipt_url : typeof body.receiptUrl === 'string' ? body.receiptUrl : undefined,
        receiptImageData: typeof body.receipt_image_data === 'string' ? body.receipt_image_data : typeof body.receiptImageData === 'string' ? body.receiptImageData : undefined,
        receiptFileName: typeof body.receipt_file_name === 'string' ? body.receipt_file_name : typeof body.receiptFileName === 'string' ? body.receiptFileName : undefined,
        receiptMimeType: typeof body.receipt_mime === 'string' ? body.receipt_mime : typeof body.receiptMimeType === 'string' ? body.receiptMimeType : undefined,
        receiptSizeBytes: typeof body.receipt_size === 'number' ? body.receipt_size : typeof body.receiptSizeBytes === 'number' ? body.receiptSizeBytes : undefined,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
        onCaseCreated: async (mc, _payment, receiptImage) => {
          publishPaymentEvent({
            type: 'manual_case_created',
            caseId: mc.caseId,
            tranId: mc.tranId,
            userId: mc.userId,
            userName: mc.userName,
            userEmail: mc.userEmail,
            amountUsd: mc.amountUsd,
            currency: mc.currency,
            credits: mc.credits,
            hasReceiptImage: mc.hasReceiptImage,
            referenceCode: mc.referenceCode,
            notes: mc.notes,
            createdAt: mc.createdAt,
          });
          const caption = [
            `🧾 Manual Payment Verification (${mc.caseId})`,
            `• Order: ${mc.tranId}`,
            `• User: ${mc.userName} (${mc.userEmail || mc.userId})`,
            `• Amount: $${mc.amountUsd.toFixed(2)} (${mc.credits} Cr)`,
            mc.referenceCode ? `• Bank Ref: ${mc.referenceCode}` : null,
            mc.notes ? `• Note: ${mc.notes}` : null,
          ]
            .filter(Boolean)
            .join('\n');
          const keyboard = buildPaymentReviewKeyboard(mc.caseId, 'km');
          if (receiptImage) {
            await sendAdminTelegramPhoto({
              buffer: receiptImage.buffer,
              fileName: receiptImage.fileName,
              mime: receiptImage.mime,
              caption,
              replyMarkup: keyboard,
            }).catch(() => null);
          } else {
            await sendAdminTelegramAlertWithMarkup({
              text: caption,
              replyMarkup: keyboard,
            }).catch(() => null);
          }
        },
      });
      if (result.ok && result.notification) {
        emitUserNotificationEvent(result.notification);
      }
      res.status(safeHttpStatus(result.status, 200)).json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        code: 'MANUAL_VERIFY_UNAVAILABLE',
        error: isProd
          ? 'Unable to submit manual verification right now. Please try again.'
          : err instanceof Error
            ? err.message
            : 'Unable to submit manual verification.',
      });
    }
  });

  function emitUserNotificationEvent(notif: UserNotificationRecord | null) {
    if (!notif) return;
    try {
      publishPaymentEvent({
        type: 'user_notification',
        id: notif.id,
        userId: notif.userId,
        userEmail: notif.userEmail,
        tranId: notif.tranId,
        status: notif.status,
        amountUsd: notif.amountUsd,
        currency: notif.currency,
        credits: notif.credits,
        title: notif.title,
        message: notif.message,
        senderEmail: notif.senderEmail,
        createdAt: notif.createdAt,
      });
    } catch {
      // Non-blocking SSE emit
    }
  }

  app.get('/api/payments/events', async (req, res) => {
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }
      const emailHeader = req.headers['x-user-email'];
      const callerEmail = caller.email || (Array.isArray(emailHeader) ? emailHeader[0] : emailHeader) || null;
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      res.write(`data: ${JSON.stringify({ type: 'connected', mode: 'stream' })}\n\n`);

      const unsubscribe = subscribePaymentEvents({
        userId: caller.userId,
        userEmail: callerEmail,
        isAdmin: caller.role === 'admin',
        send: (event) => {
          if (!res.writableEnded) {
            res.write(`data: ${JSON.stringify(event)}\n\n`);
          }
        },
      });
      const heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': ping\n\n');
        }
      }, 25_000);

      req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    } catch {
      if (!res.headersSent) {
        res.status(503).json({ ok: false, error: 'Event stream unavailable.' });
      }
    }
  });

  app.post('/api/tools/use', async (req, res) => {
    try {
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
      const settings = await getAuthoritativeAdminSettings(true);
      const result = await consumeProToolAtomically({
        userId: caller.userId,
        toolSlug,
        accountName: Array.isArray(accountNameHeader) ? accountNameHeader[0] : accountNameHeader,
        email: Array.isArray(emailHeader) ? emailHeader[0] : emailHeader,
        settings,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to process tool usage right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to process tool usage.',
      });
    }
  });

  app.get('/api/admin/payments', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ error: auth.error });
        return;
      }
      const reconcile = String(req.query.reconcile ?? 'true').toLowerCase() !== 'false';
      const data = await getAdminPaymentsAndAlertsAsync({ reconcile });
      res.json(data);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to load admin payments right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load admin payments.',
      });
    }
  });

  app.get('/api/admin/payments/record', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ error: auth.error });
        return;
      }
      const tranId = typeof req.query.tranId === 'string' ? req.query.tranId : undefined;
      const caseId = typeof req.query.caseId === 'string' ? req.query.caseId : undefined;
      const paymentId = typeof req.query.paymentId === 'string' ? req.query.paymentId : undefined;
      const userId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
      const data = await getAdminPaymentRecordAsync({ tranId, caseId, paymentId, userId });
      res.json(data);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to load payment record right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load payment record.',
      });
    }
  });

  app.post('/api/admin/payments/recheck', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const tranId = typeof body.tranId === 'string' ? body.tranId.trim() : typeof body.tran_id === 'string' ? body.tran_id.trim() : '';
      const md5 = typeof body.md5 === 'string' ? body.md5.trim() : '';
      const result = await recheckPaymentByAdmin({ tranId, md5 });
      if (result.ok && result.code === 'CREDITED' && !result.alreadyProcessed && result.payment) {
        publishPaymentEvent({
          type: 'payment_approved',
          userId: result.payment.userId,
          tranId: result.tran_id || result.payment.tranId || result.payment.uniquePaymentId,
          caseId: result.payment.manualCaseId ?? null,
          amountUsd: result.payment.amountUsd,
          currency: result.payment.currency || 'USD',
          credits: result.payment.credits,
          creditsAdded: result.creditsAdded ?? result.payment.credits,
          newBalance: result.balance ?? 0,
          newCredit: result.credit ?? 0,
          verifiedBy: result.verifiedBy ?? 'ADMIN_RECHECK',
          updatedAt: new Date().toISOString(),
        });
      }
      res.status(safeHttpStatus(result.status, 200)).json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to re-check payment right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to re-check payment.',
      });
    }
  });

  app.post('/api/admin/payments/confirm', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const tranId =
        typeof body.tranId === 'string'
          ? body.tranId.trim()
          : typeof body.tran_id === 'string'
            ? body.tran_id.trim()
            : '';
      const expectedAmountUsd =
        body.expectedAmountUsd !== undefined && body.expectedAmountUsd !== null && body.expectedAmountUsd !== ''
          ? Number(body.expectedAmountUsd)
          : null;
      const adminMessage =
        typeof body.adminMessage === 'string'
          ? body.adminMessage
          : typeof body.message === 'string'
            ? body.message
            : null;
      const sendMessageToUser = body.sendMessageToUser !== false;
      const allowReconfirmFailed = body.allowReconfirmFailed !== false;
      const actor = auth.caller.email || auth.caller.userId || 'admin';

      const result = await confirmPendingPaymentByAdmin({
        tranId,
        actor,
        expectedAmountUsd,
        adminMessage,
        sendMessageToUser,
        allowReconfirmFailed,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      const now = new Date().toISOString();
      publishPaymentEvent({
        type: 'payment_approved',
        userId: result.userId,
        tranId: result.tranId,
        caseId: result.caseId,
        amountUsd: result.amountUsd,
        currency: result.currency,
        credits: result.creditsAdded,
        creditsAdded: result.creditsAdded,
        newBalance: result.newBalance,
        newCredit: result.newCredit,
        plan: result.plan,
        proExpiresAt: result.proExpiresAt,
        verifiedBy: actor,
        updatedAt: now,
      });
      if (result.caseId) {
        publishPaymentEvent({
          type: 'manual_case_resolved',
          caseId: result.caseId,
          tranId: result.tranId,
          status: 'approved',
          actor,
          channel: 'admin_dashboard',
          creditsAdded: result.creditsAdded,
          reason: null,
          resolvedAt: now,
        });
      }
      try {
        publishPaymentEvent({
          type: 'payments_updated',
          action: 'updated',
          tranId: result.tranId,
          userId: result.userId,
          updatedAt: now,
        });
        publishPaymentEvent({
          type: 'wallet_updated',
          userId: result.userId,
          userEmail: result.userEmail || '',
          credit: result.newCredit,
          balance: result.newBalance,
          creditPerUsd: getCreditPerUsd(),
          plan: result.plan,
          proExpiresAt: result.proExpiresAt,
          updatedAt: now,
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      emitUserNotificationEvent(result.notification);
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to confirm payment right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to confirm payment.',
      });
    }
  });

  app.post('/api/admin/payments/reject', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const tranId =
        typeof body.tranId === 'string'
          ? body.tranId.trim()
          : typeof body.tran_id === 'string'
            ? body.tran_id.trim()
            : '';
      const reason = typeof body.reason === 'string' ? body.reason : '';
      const adminMessage =
        typeof body.adminMessage === 'string'
          ? body.adminMessage
          : typeof body.message === 'string'
            ? body.message
            : null;
      const sendMessageToUser = body.sendMessageToUser !== false;
      const actor = auth.caller.email || auth.caller.userId || 'admin';

      const result = await rejectPendingPaymentByAdmin({
        tranId,
        actor,
        reason,
        adminMessage,
        sendMessageToUser,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      const now = new Date().toISOString();
      publishPaymentEvent({
        type: 'payment_rejected',
        userId: result.userId,
        tranId: result.tranId,
        caseId: result.caseId,
        amountUsd: result.amountUsd,
        currency: result.currency,
        credits: result.credits,
        rejectedReason: result.reason,
        verifiedBy: actor,
        updatedAt: now,
      });
      if (result.caseId) {
        publishPaymentEvent({
          type: 'manual_case_resolved',
          caseId: result.caseId,
          tranId: result.tranId,
          status: 'rejected',
          actor,
          channel: 'admin_dashboard',
          creditsAdded: 0,
          reason: result.reason,
          resolvedAt: now,
        });
      }
      emitUserNotificationEvent(result.notification);
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to reject payment right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to reject payment.',
      });
    }
  });

  app.post('/api/admin/payments/notify-user', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = await sendAdminUserNotification({
        userId: typeof body.userId === 'string' ? body.userId : null,
        userEmail: typeof body.userEmail === 'string' ? body.userEmail : null,
        tranId: typeof body.tranId === 'string' ? body.tranId : null,
        status: body.status === 'success' || body.status === 'failed' ? body.status : 'info',
        amountUsd: body.amountUsd !== undefined && body.amountUsd !== null ? Number(body.amountUsd) : null,
        currency: body.currency === 'KHR' ? 'KHR' : 'USD',
        credits: body.credits !== undefined && body.credits !== null ? Number(body.credits) : undefined,
        title: typeof body.title === 'string' ? body.title : null,
        message: typeof body.message === 'string' ? body.message : '',
        actor: auth.caller.email || auth.caller.userId || 'admin',
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      emitUserNotificationEvent(result.notification);
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to send notification right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to send notification.',
      });
    }
  });

  async function handleAdminUpdatePayment(req: express.Request, res: express.Response) {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const tranId =
        (typeof req.params?.tranId === 'string' && req.params.tranId.trim()) ||
        (typeof body.tranId === 'string' && body.tranId.trim()) ||
        (typeof body.tran_id === 'string' && body.tran_id.trim()) ||
        '';
      const actor = auth.caller.email || auth.caller.userId || 'admin';
      const result = await updateAdminPaymentByAdmin({
        tranId,
        actor,
        amountUsd:
          body.amountUsd !== undefined && body.amountUsd !== null && body.amountUsd !== ''
            ? Number(body.amountUsd)
            : undefined,
        credits:
          body.credits !== undefined && body.credits !== null && body.credits !== ''
            ? Number(body.credits)
            : undefined,
        status:
          typeof body.status === 'string'
            ? (body.status as 'pending' | 'verifying_manual' | 'paid' | 'credited' | 'failed' | 'expired')
            : undefined,
        method: typeof body.method === 'string' ? body.method : undefined,
        userEmail: typeof body.userEmail === 'string' ? body.userEmail : undefined,
        userName: typeof body.userName === 'string' ? body.userName : undefined,
        notes: body.notes === null ? null : typeof body.notes === 'string' ? body.notes : undefined,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      const now = new Date().toISOString();
      if (result.payment.status === 'paid' || result.payment.status === 'credited') {
        publishPaymentEvent({
          type: 'payment_approved',
          userId: result.payment.userId,
          tranId: result.tranId,
          caseId: null,
          amountUsd: result.payment.amountUsd,
          currency: result.payment.currency,
          credits: result.payment.credits,
          creditsAdded: Math.max(0, result.creditDeltaApplied),
          newBalance: result.userBalance ?? 0,
          newCredit: result.userCredit ?? 0,
          verifiedBy: actor,
          updatedAt: now,
        });
      } else if (result.payment.status === 'failed') {
        publishPaymentEvent({
          type: 'payment_rejected',
          userId: result.payment.userId,
          tranId: result.tranId,
          caseId: null,
          amountUsd: result.payment.amountUsd,
          currency: result.payment.currency,
          credits: result.payment.credits,
          rejectedReason: result.payment.rejectedReason || result.payment.adminNote || 'Updated by admin',
          verifiedBy: actor,
          updatedAt: now,
        });
      }
      try {
        publishPaymentEvent({
          type: 'payments_updated',
          action: 'updated',
          tranId: result.tranId,
          userId: result.payment.userId,
          updatedAt: now,
        });
        if (result.userCredit !== null && result.userCredit !== undefined) {
          publishPaymentEvent({
            type: 'wallet_updated',
            userId: result.payment.userId,
            userEmail: result.payment.userEmail || '',
            credit: result.userCredit,
            balance: result.userBalance ?? 0,
            creditPerUsd: getCreditPerUsd(),
            updatedAt: now,
          });
        }
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to update payment record right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to update payment record.',
      });
    }
  }

  app.patch('/api/admin/payments/:tranId', handleAdminUpdatePayment);
  app.post('/api/admin/payments/update', handleAdminUpdatePayment);

  app.post('/api/admin/payments/delete', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : [];
      const actorEmail = auth.caller.email || auth.caller.userId || null;
      const result = await deleteAdminPayments(ids, actorEmail);
      try {
        publishPaymentEvent({
          type: 'payments_updated',
          action: 'deleted',
          ids,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to delete payment records right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to delete payment records.',
      });
    }
  });

  app.post('/api/admin/purchases/delete', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const ids = Array.isArray(body.ids)
        ? body.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];
      const actorEmail = auth.caller.email || auth.caller.userId || null;
      const result = await deleteAdminPurchasesByIds(ids, actorEmail);
      try {
        publishPaymentEvent({
          type: 'payments_updated',
          action: 'purchases_deleted',
          ids,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json({ ok: true, deletedCount: result.deletedCount, deletedIds: ids });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to delete purchase records right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to delete purchase records.',
      });
    }
  });

  app.post('/api/admin/purchases/confirm', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const purchaseId = typeof body.purchaseId === 'string' ? body.purchaseId.trim() : '';
      const invoiceNumber = typeof body.invoiceNumber === 'string' ? body.invoiceNumber.trim() : null;
      const actor = auth.caller.email || auth.caller.userId || 'admin';
      const result = await confirmAdminPurchaseById({
        purchaseId,
        invoiceNumber,
        actor,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      const now = new Date().toISOString();
      try {
        publishPaymentEvent({
          type: 'payment_approved',
          userId: result.userId,
          tranId: invoiceNumber || result.purchaseId,
          caseId: null,
          amountUsd: 0,
          currency: 'USD',
          credits: result.creditsAdded,
          creditsAdded: result.creditsAdded,
          newBalance: result.newBalance,
          newCredit: result.newCredit,
          plan: result.plan,
          proExpiresAt: result.proExpiresAt,
          verifiedBy: actor,
          updatedAt: now,
        });
        publishPaymentEvent({
          type: 'payments_updated',
          action: 'updated',
          tranId: invoiceNumber || result.purchaseId,
          userId: result.userId,
          updatedAt: now,
        });
        publishPaymentEvent({
          type: 'wallet_updated',
          userId: result.userId,
          userEmail: '',
          credit: result.newCredit,
          balance: result.newBalance,
          creditPerUsd: getCreditPerUsd(),
          plan: result.plan,
          proExpiresAt: result.proExpiresAt,
          updatedAt: now,
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to confirm purchase right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to confirm purchase.',
      });
    }
  });

  app.post('/api/admin/alerts/read', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ error: auth.error });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const alertIds = Array.isArray(body.alertIds)
        ? body.alertIds.filter((id): id is string => typeof id === 'string')
        : undefined;
      const result = await markAdminAlertsRead(alertIds);
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to mark alerts read right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to mark alerts read.',
      });
    }
  });

  app.get('/api/admin/manual-grant', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      res.json({ ok: true, grants: getManualGrantAuditLogs() });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to load manual grants right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load manual grants.',
      });
    }
  });

  app.post('/api/admin/manual-grant', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = await grantManualEntitlement({
        adminId: auth.caller.userId || 'admin',
        userId: typeof body.userId === 'string' ? body.userId : '',
        plan: body.plan === 'pro' ? 'pro' : body.plan === 'free' ? 'free' : undefined,
        proExpiresAt: typeof body.proExpiresAt === 'string' ? body.proExpiresAt : null,
        toolSlug: typeof body.toolSlug === 'string' ? body.toolSlug : null,
        note: typeof body.note === 'string' ? body.note : undefined,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      try {
        const now = new Date().toISOString();
        publishPaymentEvent({
          type: 'wallet_updated',
          userId: result.user.userId,
          userEmail: result.user.email || '',
          credit: result.user.credit,
          balance: result.user.balance,
          creditPerUsd: getCreditPerUsd(),
          plan: result.user.plan,
          proExpiresAt: result.user.proExpiresAt ?? null,
          updatedAt: now,
        });
        publishPaymentEvent({
          type: 'payments_updated',
          action: 'granted',
          userId: result.user.userId,
          updatedAt: now,
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to grant manual entitlement right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to grant manual entitlement.',
      });
    }
  });

  app.get('/api/admin/manual-cases/:caseId/receipt', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const caseId = String(req.params.caseId || '').trim();
      const img = await getManualCaseReceiptImageAsync(caseId);
      if (!img) {
        res.status(404).json({ ok: false, error: 'Receipt image not found.' });
        return;
      }
      res.setHeader('Content-Type', img.mime);
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.send(img.buffer);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to load receipt image right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load receipt image.',
      });
    }
  });

  app.post('/api/admin/manual-cases/:caseId/approve', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const actor = auth.caller.email || auth.caller.userId || 'admin';
      const result = await approveManualVerificationCase({
        caseId: String(req.params.caseId || '').trim(),
        actor,
        channel: 'admin_dashboard',
        allowReconfirmRejected: body.allowReconfirmRejected !== false,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      const now = new Date().toISOString();
      publishPaymentEvent({
        type: 'payment_approved',
        userId: result.userId,
        tranId: result.tranId,
        caseId: result.caseId,
        amountUsd: result.amountUsd,
        currency: result.currency,
        credits: result.creditsAdded,
        creditsAdded: result.creditsAdded,
        newBalance: result.newBalance,
        newCredit: result.newCredit,
        verifiedBy: actor,
        updatedAt: now,
      });
      publishPaymentEvent({
        type: 'manual_case_resolved',
        caseId: result.caseId,
        tranId: result.tranId,
        status: 'approved',
        actor,
        channel: 'admin_dashboard',
        creditsAdded: result.creditsAdded,
        reason: null,
        resolvedAt: now,
      });
      emitUserNotificationEvent(result.notification);
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to approve case right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to approve case.',
      });
    }
  });

  app.post('/api/admin/manual-cases/:caseId/reject', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const reason = typeof body.reason === 'string' ? body.reason : '';
      const actor = auth.caller.email || auth.caller.userId || 'admin';
      const result = await rejectManualVerificationCase({
        caseId: String(req.params.caseId || '').trim(),
        actor,
        channel: 'admin_dashboard',
        reason,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      const now = new Date().toISOString();
      publishPaymentEvent({
        type: 'payment_rejected',
        userId: result.userId,
        tranId: result.tranId,
        caseId: result.caseId,
        amountUsd: result.amountUsd,
        currency: result.currency,
        credits: result.credits,
        rejectedReason: result.reason,
        verifiedBy: actor,
        updatedAt: now,
      });
      publishPaymentEvent({
        type: 'manual_case_resolved',
        caseId: result.caseId,
        tranId: result.tranId,
        status: 'rejected',
        actor,
        channel: 'admin_dashboard',
        creditsAdded: 0,
        reason: result.reason,
        resolvedAt: now,
      });
      emitUserNotificationEvent(result.notification);
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to reject case right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to reject case.',
      });
    }
  });

  async function handleAdminCreditRate(req: express.Request, res: express.Response) {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawRate = body.creditPerUsd;
      const parsedRate =
        body.reset === true || rawRate === null || rawRate === undefined || rawRate === ''
          ? null
          : Number(rawRate);
      const result = await setAdminCreditPerUsd(parsedRate);
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      try {
        publishPaymentEvent({
          type: 'system_settings_updated',
          scope: 'credit_rate',
          creditPerUsd: result.creditPerUsd,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json({
        ...result,
        isCustomRate: result.creditPerUsd !== result.defaultCreditPerUsd,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to update credit rate right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to update credit rate.',
      });
    }
  }

  app.post('/api/admin/credit-rate', handleAdminCreditRate);
  app.post('/api/admin/wallet/rate', handleAdminCreditRate);

  app.post('/api/admin/wallet/expiry', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawDays = body.defaultCreditExpiryDays;
      const parsedDays =
        body.reset === true || rawDays === null || rawDays === undefined || rawDays === ''
          ? null
          : Number(rawDays);
      const result = await setAdminCreditExpiryDays(parsedDays);
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      try {
        publishPaymentEvent({
          type: 'system_settings_updated',
          scope: 'credit_expiry',
          defaultCreditExpiryDays: result.defaultCreditExpiryDays,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to update credit expiry policy right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to update credit expiry policy.',
      });
    }
  });

  app.get('/api/admin/users/wallets', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const result = await getAdminUserWalletsAsync();
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to load user wallets right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load user wallets.',
      });
    }
  });

  app.post('/api/admin/users/manage', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = await adminManageUserProAndCreditsInStore({
        adminId: auth.caller.userId || 'admin',
        adminEmail: auth.caller.email ?? null,
        userId: typeof body.userId === 'string' ? body.userId : undefined,
        email: typeof body.email === 'string' ? body.email : undefined,
        fullName: typeof body.fullName === 'string' ? body.fullName : undefined,
        creditMode:
          body.creditMode === 'add' || body.creditMode === 'set' || body.creditMode === 'none'
            ? body.creditMode
            : undefined,
        creditAmount: body.creditAmount !== undefined ? Number(body.creditAmount) : undefined,
        preserveUsd: typeof body.preserveUsd === 'boolean' ? body.preserveUsd : undefined,
        creditExpiresAt:
          body.creditExpiresAt === null
            ? null
            : typeof body.creditExpiresAt === 'string'
              ? body.creditExpiresAt
              : undefined,
        creditExpiryMode:
          body.creditExpiryMode === 'default' ||
          body.creditExpiryMode === 'custom' ||
          body.creditExpiryMode === 'none' ||
          body.creditExpiryMode === 'keep'
            ? body.creditExpiryMode
            : undefined,
        plan: body.plan === 'pro' || body.plan === 'free' ? body.plan : undefined,
        proDuration:
          body.proDuration === 'none' ||
          body.proDuration === '1m' ||
          body.proDuration === '1y' ||
          body.proDuration === 'permanent' ||
          body.proDuration === 'clear' ||
          body.proDuration === 'custom'
            ? body.proDuration
            : undefined,
        proExpiresAt:
          body.proExpiresAt === null
            ? null
            : typeof body.proExpiresAt === 'string'
              ? body.proExpiresAt
              : undefined,
        proDailyLimit:
          body.proDailyLimit === null
            ? null
            : body.proDailyLimit !== undefined
              ? Number(body.proDailyLimit)
              : undefined,
        role:
          body.role === 'user' || body.role === 'teacher' || body.role === 'admin'
            ? body.role
            : undefined,
        note: typeof body.note === 'string' ? body.note : undefined,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      try {
        publishPaymentEvent({
          type: 'wallet_updated',
          userId: result.user.userId,
          userEmail: result.user.email,
          credit: result.user.credit,
          balance: result.user.balance,
          creditPerUsd: result.creditPerUsd,
          plan: result.user.plan,
          role: result.user.role,
          fullName: result.user.accountName,
          proExpiresAt: result.user.pro_expires_at,
          creditExpiresAt: result.user.creditExpiresAt,
          updatedAt: result.user.updatedAt,
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to update user right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to update user.',
      });
    }
  });

  async function handleAdminDeleteUser(req: express.Request, res: express.Response) {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const paramUserId = typeof req.params.userId === 'string' ? req.params.userId : '';
      const result = await deleteAdminUserFromStore({
        adminId: auth.caller.userId || 'admin',
        adminEmail: auth.caller.email ?? null,
        userId: paramUserId || (typeof body.userId === 'string' ? body.userId : undefined),
        email: typeof body.email === 'string' ? body.email : undefined,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      try {
        publishPaymentEvent({
          type: 'user_deleted',
          userId: result.deletedUserId,
          userEmail: result.deletedEmail,
          deletedAt: new Date().toISOString(),
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to delete user right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to delete user.',
      });
    }
  }

  app.post('/api/admin/users/delete', handleAdminDeleteUser);
  app.delete('/api/admin/users/:userId', handleAdminDeleteUser);

  app.get('/api/admin/users/credit-grants', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const limit = Number(req.query.limit) || 120;
      res.json(getAdminCreditGrants(limit));
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to load credit grant history right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load credit grant history.',
      });
    }
  });

  app.post('/api/admin/users/credit-grants/delete', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = await deleteAdminCreditGrant({
        adminId: auth.caller.userId || 'admin',
        adminEmail: auth.caller.email ?? null,
        transactionId: typeof body.transactionId === 'string' ? body.transactionId : '',
        userId: typeof body.userId === 'string' ? body.userId : undefined,
      });
      if (!result.ok) {
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, error: result.error });
        return;
      }
      try {
        const now = new Date().toISOString();
        publishPaymentEvent({
          type: 'wallet_updated',
          userId: result.user.userId,
          userEmail: result.user.email,
          credit: result.user.credit,
          balance: result.user.balance,
          creditPerUsd: getCreditPerUsd(),
          plan: result.user.plan,
          role: result.user.role,
          updatedAt: now,
        });
        publishPaymentEvent({
          type: 'payments_updated',
          action: 'grant_deleted',
          ids: [result.deletedTransactionId],
          userId: result.user.userId,
          updatedAt: now,
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to reverse credit grant right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to reverse credit grant.',
      });
    }
  });

  app.get('/api/wallet/bank-info', (_req, res) => {
    try {
      res.json({ ok: true, bankInfo: getBankReceivingInfo() });
    } catch {
      res.status(503).json({ ok: false, error: 'Unable to load bank details.' });
    }
  });

  async function handleSaveBankInfo(req: express.Request, res: express.Response) {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({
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
        res.status(safeHttpStatus(result.status, 400)).json({ ok: false, code: 'VALIDATION_ERROR', error: result.error });
        return;
      }
      try {
        publishPaymentEvent({
          type: 'system_settings_updated',
          scope: 'bank_info',
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Non-blocking SSE broadcast
      }
      res.json({ ok: true, bankInfo: result.bankInfo });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to save bank details right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to save bank details.',
      });
    }
  }

  app.post('/api/admin/bank-info', handleSaveBankInfo);
  app.patch('/api/admin/bank-info', handleSaveBankInfo);

  // ---------------------------------------------------------------------------
  // Homepage Hero Slides Metadata & Media Upload / Range Streaming (≤ 20 MB MP4)
  // ---------------------------------------------------------------------------

  const heroDataRoot = process.env.VERCEL
    ? '/tmp/edu-data'
    : path.join(process.cwd(), '.data');
  const heroSlidesFilePath = path.join(heroDataRoot, 'hero-slides.json');
  const heroMediaDir = path.join(heroDataRoot, 'hero-media');

  app.get('/api/hero-slides', (_req, res) => {
    try {
      let slides: ReturnType<typeof parseHeroSlidesJson> = [];
      if (fs.existsSync(heroSlidesFilePath)) {
        const raw = fs.readFileSync(heroSlidesFilePath, 'utf8');
        slides = parseHeroSlidesJson(raw);
      }
      res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
      res.json({ ok: true, slides });
    } catch {
      res.json({ ok: true, slides: [] });
    }
  });

  app.post('/api/admin/hero-slides', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({
          ok: false,
          code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
          error: auth.error,
        });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawSlides = Array.isArray(body.slides) ? body.slides : [];
      const slides = parseHeroSlidesJson(JSON.stringify(rawSlides));
      fs.mkdirSync(heroDataRoot, { recursive: true });
      fs.writeFileSync(heroSlidesFilePath, JSON.stringify(slides, null, 2), 'utf8');
      res.json({ ok: true, slides });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to save hero slides right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to save hero slides.',
      });
    }
  });

  app.post(
    '/api/admin/hero-slides/upload',
    express.raw({ type: ['video/*', 'image/*', 'application/octet-stream'], limit: '21mb' }),
    async (req, res) => {
      try {
        const auth = await isCallerAuthorizedAdmin(req.headers);
        if (!auth.ok) {
          res.status(safeHttpStatus(auth.status, 403)).json({
            ok: false,
            code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
            error: auth.error,
          });
          return;
        }

        const headerFileName = String(req.headers['x-file-name'] || '').trim();
        let fileName = 'hero-media';
        try {
          fileName = headerFileName ? decodeURIComponent(headerFileName) : fileName;
        } catch {
          fileName = headerFileName || fileName;
        }
        const mimeType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const kindHeader = String(req.headers['x-media-kind'] || '').trim();
        const expectedKind = kindHeader === 'video' ? 'video' : kindHeader === 'image' ? 'image' : 'any';

        let fileBuffer: Buffer | null = null;
        if (Buffer.isBuffer(req.body)) {
          fileBuffer = req.body;
        } else if (req.body && typeof req.body === 'object') {
          const obj = req.body as Record<string, unknown>;
          if (typeof obj.base64 === 'string') {
            const rawB64 = obj.base64.includes(',') ? obj.base64.split(',').pop() || '' : obj.base64;
            fileBuffer = Buffer.from(rawB64, 'base64');
            if (typeof obj.fileName === 'string' && obj.fileName.trim()) {
              fileName = obj.fileName.trim();
            }
          }
        }

        if (!fileBuffer || fileBuffer.length === 0) {
          res.status(400).json({
            ok: false,
            error: 'Empty media upload.',
            errorKm: 'ឯកសារទទេ ឬមិនអាចអានបានទេ។',
          });
          return;
        }

        const descCheck = validateHeroMediaDescriptor({
          fileName,
          mimeType,
          sizeBytes: fileBuffer.length,
          expectedKind,
        });
        if (!descCheck.ok || !descCheck.mediaType) {
          res.status(400).json({
            ok: false,
            error: descCheck.errorEn || 'Invalid hero media file.',
            errorKm: descCheck.errorKm || descCheck.errorEn,
          });
          return;
        }

        const magicCheck = validateHeroMediaMagicBytes(
          new Uint8Array(fileBuffer.subarray(0, Math.min(fileBuffer.length, 65536))),
          descCheck.mediaType
        );
        if (!magicCheck.ok) {
          res.status(400).json({
            ok: false,
            error: magicCheck.errorEn || 'Invalid file signature.',
            errorKm: magicCheck.errorKm || magicCheck.errorEn,
          });
          return;
        }

        const safeExt =
          descCheck.mediaType === 'video'
            ? '.mp4'
            : mimeType === 'image/png' || fileName.toLowerCase().endsWith('.png')
              ? '.png'
              : mimeType === 'image/webp' || fileName.toLowerCase().endsWith('.webp')
                ? '.webp'
                : '.jpg';
        const storedName = `hero-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`;
        fs.mkdirSync(heroMediaDir, { recursive: true });
        fs.writeFileSync(path.join(heroMediaDir, storedName), fileBuffer);

        res.json({
          ok: true,
          mediaType: descCheck.mediaType,
          url: `/api/hero-slides/media/${storedName}`,
        });
      } catch (err) {
        res.status(503).json({
          ok: false,
          error: isProd
            ? 'Unable to upload hero media right now.'
            : err instanceof Error
              ? err.message
              : 'Unable to upload hero media.',
          errorKm: 'ការផ្ទុកឯកសារឡើង Server បរាជ័យ។ សូមព្យាយាមម្តងទៀត ឬប្រើ External MP4 Link។',
        });
      }
    }
  );

  function handleServeHeroMedia(req: express.Request, res: express.Response) {
    try {
      const requested = path.basename(String(req.params.fileName || ''));
      if (!/^[a-zA-Z0-9._-]+\.(?:jpg|jpeg|png|webp|mp4)$/i.test(requested)) {
        res.status(404).end();
        return;
      }
      const targetPath = path.join(heroMediaDir, requested);
      if (!fs.existsSync(targetPath)) {
        res.status(404).end();
        return;
      }
      const stat = fs.statSync(targetPath);
      const ext = path.extname(requested).toLowerCase();
      const contentType =
        ext === '.mp4'
          ? 'video/mp4'
          : ext === '.png'
            ? 'image/png'
            : ext === '.webp'
              ? 'image/webp'
              : 'image/jpeg';

      res.setHeader('Content-Type', contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');

      const range = req.headers.range;
      if (range && ext === '.mp4') {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
          if (start >= 0 && end >= start && end < stat.size) {
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
            res.setHeader('Content-Length', String(end - start + 1));
            fs.createReadStream(targetPath, { start, end }).pipe(res);
            return;
          }
        }
      }

      res.setHeader('Content-Length', String(stat.size));
      fs.createReadStream(targetPath).pipe(res);
    } catch {
      if (!res.headersSent) res.status(404).end();
    }
  }

  app.get('/api/hero-slides/media/:fileName', handleServeHeroMedia);
  app.get('/api/hero-media/:fileName', handleServeHeroMedia);

  // ---------------------------------------------------------------------------
  // Telegram Bot Configuration, Menu Builder, Simulator & Live Webhook
  // ---------------------------------------------------------------------------

  app.get('/api/telegram/config', async (req, res) => {
    try {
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
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to load Telegram configuration right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load Telegram configuration.',
      });
    }
  });

  app.get('/api/telegram/user-notifications', async (req, res) => {
    setNoCacheHeaders(res);
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }
      const emailHeader = req.headers['x-user-email'];
      const callerEmail = caller.email || (Array.isArray(emailHeader) ? emailHeader[0] : emailHeader) || null;
      const adminCheck = await isCallerAuthorizedAdmin(req.headers);
      res.json(
        getUserNotificationsForCaller({
          userId: caller.userId,
          email: callerEmail,
          includeAllAdminHistory: adminCheck.ok,
        })
      );
    } catch (err) {
      res.status(503).json({
        ok: false,
        notifications: [],
        unreadCount: 0,
        error: isProd
          ? 'Unable to load notifications right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load notifications.',
      });
    }
  });

  app.post('/api/telegram/user-notifications/read', async (req, res) => {
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }
      const emailHeader = req.headers['x-user-email'];
      const callerEmail = caller.email || (Array.isArray(emailHeader) ? emailHeader[0] : emailHeader) || null;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const notificationIds = Array.isArray(body.notificationIds)
        ? body.notificationIds.filter((id): id is string => typeof id === 'string')
        : undefined;
      const adminCheck = await isCallerAuthorizedAdmin(req.headers);
      const result = await markUserNotificationsRead({
        userId: caller.userId,
        email: callerEmail,
        notificationIds,
        includeAllAdminHistory: adminCheck.ok,
      });
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to mark notifications read right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to mark notifications read.',
      });
    }
  });

  app.post('/api/telegram/config', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({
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
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({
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
      const botToken = typeof body.botToken === 'string' ? body.botToken : undefined;
      const webhookSecret = typeof body.webhookSecret === 'string' ? body.webhookSecret : undefined;
      const syncResult = await syncTelegramCommandsAndWebhook({ webhookUrl, botToken, webhookSecret });
      const snap = getSafeTelegramBotSnapshot();
      res.status(syncResult.ok ? 200 : 400).json({
        ...syncResult,
        tokenConfigured: snap.tokenConfigured,
        tokenPreview: snap.tokenPreview,
        webhookSecretConfigured: snap.webhookSecretConfigured,
        webhookSecretValid: snap.webhookSecretValid,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to sync Telegram commands right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to sync Telegram commands.',
      });
    }
  });

  app.post('/api/telegram/detect-chat', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = await detectRecentTelegramChats({
        botToken: typeof body.botToken === 'string' ? body.botToken : undefined,
        lang: body.lang === 'en' ? 'en' : 'km',
      });
      const snap = getSafeTelegramBotSnapshot();
      res.status(result.ok ? 200 : 400).json({
        ...result,
        tokenConfigured: snap.tokenConfigured,
        tokenPreview: snap.tokenPreview,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to detect Telegram chats right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to detect Telegram chats.',
      });
    }
  });

  app.post('/api/telegram/test-alert', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const overrideChatId = typeof body.chatId === 'string' ? body.chatId.trim() : undefined;
      const overrideToken = typeof body.botToken === 'string' ? body.botToken.trim() : undefined;
      const lang = body.lang === 'en' ? 'en' : 'km';
      const testMsg =
        lang === 'km'
          ? '✅ ការតភ្ជាប់ Telegram Alert របស់ EDU ដំណើរការជោគជ័យ! រាល់សមាជិកថ្មី មតិ User និងបញ្ហា System នឹងផ្ញើមកទីនេះដោយស្វ័យប្រវត្តិ។'
          : '✅ EDU Telegram Admin Alerts are active! New users, feedback, and system issues will arrive here.';

      if (overrideChatId || overrideToken) {
        const directRes = await sendAdminTelegramAlert({
          text: testMsg,
          chatId: overrideChatId,
          botToken: overrideToken,
          lang,
        });
        if (directRes.ok && overrideToken) {
          const cur = getSafeTelegramBotSnapshot();
          saveTelegramBotSettings({
            botToken: overrideToken,
            ...(overrideChatId
              ? {
                  config: {
                    ...cur.config,
                    adminAlerts: {
                      ...cur.config.adminAlerts,
                      adminChatId: overrideChatId,
                    },
                  },
                }
              : {}),
          });
        }
        const snap = getSafeTelegramBotSnapshot();
        res.status(directRes.ok ? 200 : 400).json({
          ...directRes,
          recorded: false,
          tokenConfigured: snap.tokenConfigured,
          tokenPreview: snap.tokenPreview,
          adminChatIdConfigured: Boolean(snap.config.adminAlerts.adminChatId),
        });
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
        adminChatIdConfigured: Boolean(snap.config.adminAlerts.adminChatId),
        error: pushed.telegramDelivered
          ? undefined
          : 'សូមបញ្ចូល Bot Token និង Admin Chat ID ឱ្យបានត្រឹមត្រូវជាមុនសិន។',
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to send Telegram test alert right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to send Telegram test alert.',
      });
    }
  });

  const publicAlertLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 25 });
  const mediaInspectLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });
  const mediaDownloadLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 15 });

  app.post('/api/media/inspect', async (req, res) => {
    const ip = extractClientIp(req.headers, req.socket.remoteAddress);
    if (!mediaInspectLimiter.check(ip).allowed) {
      res.status(429).json({ ok: false, error: 'Too many requests. Please wait a moment.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    const result = await inspectMediaLink(rawUrl);
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  });

  app.get('/api/media/download', async (req, res) => {
    const ip = extractClientIp(req.headers, req.socket.remoteAddress);
    if (!mediaDownloadLimiter.check(ip).allowed) {
      res.status(429).json({ error: 'Too many download requests. Please wait a moment.' });
      return;
    }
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
    const ip = extractClientIp(req.headers, req.socket.remoteAddress);
    if (!mediaInspectLimiter.check(ip).allowed) {
      res.status(429).json({ error: 'Too many thumbnail requests. Please wait a moment.' });
      return;
    }
    await proxyMediaThumbnail(
      typeof req.query.url === 'string' ? req.query.url : '',
      typeof req.query.title === 'string' ? req.query.title : undefined,
      res
    );
  });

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

    if (eventType === 'signup' || eventType === 'signin') {
      const rawEmail = typeof body.email === 'string' ? body.email.trim().slice(0, 140) : '';
      const rawName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 100) : '';
      const provider = typeof body.provider === 'string' ? body.provider.trim().slice(0, 40) : 'Email';
      if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        res.status(400).json({ ok: false, error: 'Valid email is required.' });
        return;
      }
      if (eventType === 'signin' && !caller.authenticated) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }
      const isNew = eventType === 'signup';
      const pushed = await pushSystemAndTelegramAlert({
        category: isNew ? 'new_user' : 'user_activity',
        severity: 'info',
        title: isNew ? 'មានអ្នកចុះឈ្មោះថ្មី (New Signup)' : 'អ្នកប្រើប្រាស់ចូលប្រើប្រព័ន្ធ (User Login)',
        message: isNew
          ? `សមាជិកថ្មីទើបចុះឈ្មោះតាម ${provider}`
          : `បានចូលប្រើប្រាស់វេទិកា EDU (${provider})`,
        userEmail: rawEmail,
        userName: rawName || undefined,
        source: isNew ? 'Auth Signup' : 'Auth Session',
        dedupeKey: `${eventType}:${rawEmail.toLowerCase()}`,
        dedupeWindowMs: isNew ? 24 * 60 * 60_000 : 30 * 60_000,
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
        userEmail: typeof body.email === 'string' ? body.email.trim().slice(0, 140) : undefined,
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
    const validCategories = new Set(['all', 'system_error', 'new_user', 'user_feedback', 'user_activity', 'payment']);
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
    try {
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
      const baseUrl = (process.env.APP_URL || '').trim() || undefined;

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
            const result = await runResilientTextEngines({
              order: available,
              systemInstruction:
                'Answer clearly and concisely like a helpful Telegram educational bot.',
              input: `You are ${effectiveConfig.botName}, a concise, friendly EDU Telegram study assistant. Reply in ${lang === 'km' ? 'Khmer' : 'English'} (under 120 words).\n\nStudent message: ${text}`,
              runners: {
                gemini: async (sys, textInput) => ({
                  text: await runToolPrompt({
                    slug: 'ai-chat',
                    name: 'Telegram Bot',
                    description: sys,
                    input: textInput,
                    lang,
                  }),
                }),
                openai: async (sys, textInput) => ({
                  text: await runOpenAiPrompt({
                    input: textInput,
                    systemInstruction: sys,
                    model: 'gpt-4o',
                  }),
                }),
                anthropic: async (sys, textInput) => {
                  const out = await runAnthropicPrompt({
                    input: textInput,
                    systemInstruction: sys,
                  });
                  return { text: out.text, model: out.model };
                },
              },
            });
            if (result.text && result.text.trim()) {
              reply.text = result.text.trim();
            }
          }
        } catch {
          // Keep clean fallback text
        }
      }

      res.json({ ok: true, reply });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to process Telegram bot test right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to process Telegram bot test.',
      });
    }
  });

  app.post('/api/telegram/webhook', async (req, res) => {
    try {
      if (!verifyTelegramWebhookSecretHeader(req.headers['x-telegram-bot-api-secret-token'])) {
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
          let approved:
            | {
                userId: string;
                tranId: string;
                caseId: string | null;
                amountUsd: number;
                currency: 'USD' | 'KHR';
                creditsAdded: number;
                newBalance: number;
                newCredit: number;
                plan?: 'free' | 'pro';
                proExpiresAt?: string | null;
                alreadyProcessed: boolean;
                notification: UserNotificationRecord | null;
              }
            | null = null;
          const resAction = await approveManualVerificationCase({
            caseId,
            actor,
            channel: 'telegram_bot',
            allowReconfirmRejected: true,
          });
          if (resAction.ok) {
            approved = resAction;
          } else if (resAction.code === 'CASE_NOT_FOUND') {
            const payRes = await confirmPendingPaymentByAdmin({
              tranId: caseId,
              actor,
              channel: 'telegram_bot',
              allowReconfirmFailed: true,
            });
            if (!payRes.ok) {
              return { ok: false, message: payRes.error };
            }
            approved = payRes;
          } else {
            return { ok: false, message: resAction.error };
          }

          const now = new Date().toISOString();
          publishPaymentEvent({
            type: 'payment_approved',
            userId: approved.userId,
            tranId: approved.tranId,
            caseId: approved.caseId,
            amountUsd: approved.amountUsd,
            currency: approved.currency,
            credits: approved.creditsAdded,
            creditsAdded: approved.creditsAdded,
            newBalance: approved.newBalance,
            newCredit: approved.newCredit,
            plan: approved.plan,
            proExpiresAt: approved.proExpiresAt,
            verifiedBy: actor,
            updatedAt: now,
          });
          if (approved.caseId) {
            publishPaymentEvent({
              type: 'manual_case_resolved',
              caseId: approved.caseId,
              tranId: approved.tranId,
              status: 'approved',
              actor,
              channel: 'telegram_bot',
              creditsAdded: approved.creditsAdded,
              reason: null,
              resolvedAt: now,
            });
          }
          try {
            publishPaymentEvent({
              type: 'payments_updated',
              action: 'updated',
              tranId: approved.tranId,
              userId: approved.userId,
              updatedAt: now,
            });
            publishPaymentEvent({
              type: 'wallet_updated',
              userId: approved.userId,
              userEmail: '',
              credit: approved.newCredit,
              balance: approved.newBalance,
              creditPerUsd: getCreditPerUsd(),
              plan: approved.plan,
              proExpiresAt: approved.proExpiresAt,
              updatedAt: now,
            });
          } catch {
            // Non-blocking SSE broadcast
          }
          emitUserNotificationEvent(approved.notification);
          return {
            ok: true,
            message: approved.alreadyProcessed
              ? `${caseId} (${approved.tranId}) was already confirmed.`
              : `Confirmed ${caseId} (${approved.tranId}). Credited ${approved.creditsAdded} Cr.`,
          };
        }

        let rejected:
          | {
              userId: string;
              tranId: string;
              caseId: string | null;
              amountUsd: number;
              currency: 'USD' | 'KHR';
              credits: number;
              reason: string;
              notification: UserNotificationRecord | null;
            }
          | null = null;
        const resAction = await rejectManualVerificationCase({
          caseId,
          actor,
          channel: 'telegram_bot',
          reason: reason || 'Rejected via Telegram Admin',
        });
        if (resAction.ok) {
          rejected = resAction;
        } else if (resAction.code === 'CASE_NOT_FOUND') {
          const payRes = await rejectPendingPaymentByAdmin({
            tranId: caseId,
            actor,
            channel: 'telegram_bot',
            reason: reason || 'Rejected via Telegram Admin',
          });
          if (!payRes.ok) {
            return { ok: false, message: payRes.error };
          }
          rejected = payRes;
        } else {
          return { ok: false, message: resAction.error };
        }

        const now = new Date().toISOString();
        publishPaymentEvent({
          type: 'payment_rejected',
          userId: rejected.userId,
          tranId: rejected.tranId,
          caseId: rejected.caseId,
          amountUsd: rejected.amountUsd,
          currency: rejected.currency,
          credits: rejected.credits,
          rejectedReason: rejected.reason,
          verifiedBy: actor,
          updatedAt: now,
        });
        if (rejected.caseId) {
          publishPaymentEvent({
            type: 'manual_case_resolved',
            caseId: rejected.caseId,
            tranId: rejected.tranId,
            status: 'rejected',
            actor,
            channel: 'telegram_bot',
            creditsAdded: 0,
            reason: rejected.reason,
            resolvedAt: now,
          });
        }
        try {
          publishPaymentEvent({
            type: 'payments_updated',
            action: 'updated',
            tranId: rejected.tranId,
            userId: rejected.userId,
            updatedAt: now,
          });
        } catch {
          // Non-blocking SSE broadcast
        }
        emitUserNotificationEvent(rejected.notification);
        return {
          ok: true,
          message: `Rejected ${caseId} (${rejected.tranId}): ${rejected.reason}`,
        };
      },
      onAdminCommand: async ({ command, query, actor }) => {
        if (command === 'confirm') {
          const target = query.trim();
          if (!target) {
            return { ok: false, text: 'Usage: /confirm <tranId or invoiceNumber>' };
          }
          const resConfirm = await confirmAdminPurchaseById({
            purchaseId: target,
            invoiceNumber: target,
            actor,
          });
          if (!resConfirm.ok) {
            return { ok: false, text: `⚠️ ${resConfirm.error}` };
          }
          const now = new Date().toISOString();
          try {
            publishPaymentEvent({
              type: 'payment_approved',
              userId: resConfirm.userId,
              tranId: target,
              caseId: null,
              amountUsd: 0,
              currency: 'USD',
              credits: resConfirm.creditsAdded,
              creditsAdded: resConfirm.creditsAdded,
              newBalance: resConfirm.newBalance,
              newCredit: resConfirm.newCredit,
              plan: resConfirm.plan,
              proExpiresAt: resConfirm.proExpiresAt,
              verifiedBy: actor,
              updatedAt: now,
            });
            publishPaymentEvent({
              type: 'payments_updated',
              action: 'updated',
              tranId: target,
              userId: resConfirm.userId,
              updatedAt: now,
            });
            publishPaymentEvent({
              type: 'wallet_updated',
              userId: resConfirm.userId,
              userEmail: '',
              credit: resConfirm.newCredit,
              balance: resConfirm.newBalance,
              creditPerUsd: getCreditPerUsd(),
              plan: resConfirm.plan,
              proExpiresAt: resConfirm.proExpiresAt,
              updatedAt: now,
            });
          } catch {
            // Non-blocking SSE broadcast
          }
          return {
            ok: true,
            text: resConfirm.alreadyProcessed
              ? `✅ Order ${target} was already confirmed (Current balance: ${resConfirm.newCredit} CR).`
              : `✅ Confirmed ${target}! Added +${resConfirm.creditsAdded} CR (New balance: ${resConfirm.newCredit} CR).`,
          };
        }

        const data = await getAdminPaymentsAndAlertsAsync({ reconcile: false });
        const allPayments = data.payments || [];
        if (command === 'pending') {
          const pendingList = allPayments
            .filter((p) => p.status !== 'paid' && p.status !== 'credited')
            .slice(0, 8);
          if (pendingList.length === 0) {
            return { ok: true, text: '✅ No unconfirmed or pending orders right now.' };
          }
          const lines = pendingList.map((p, idx) => {
            const amt =
              p.currency === 'KHR'
                ? `${Math.round(p.amountUsd).toLocaleString()} KHR`
                : `$${Number(p.amountUsd || 0).toFixed(2)}`;
            const tag = p.isExpired ? 'expired' : p.status;
            return `${idx + 1}. #${p.tran_id} · ${amt} (+${p.credits} CR)\n   ${p.userEmail || p.userName} [${tag}] · ${String(p.createdAt || '').slice(0, 16).replace('T', ' ')}`;
          });
          const inlineKeyboard = pendingList.map((p) => [
            {
              text: `✅ Confirm #${p.tran_id.slice(0, 18)}`,
              callback_data: `pay_ok:${p.tran_id}`.slice(0, 64),
            },
          ]);
          return {
            ok: true,
            text: `🕒 Unconfirmed Orders (${pendingList.length}):\n\n${lines.join('\n\n')}`,
            inlineKeyboard,
          };
        }

        const q = query.trim().toLowerCase();
        if (!q) {
          return { ok: false, text: 'Usage: /find <email, name, invoice, or tranId>' };
        }
        const matches = allPayments
          .filter((p) =>
            [
              p.tran_id,
              p.uniquePaymentId,
              p.invoiceNumber,
              p.userEmail,
              p.userName,
              p.referenceCode,
            ]
              .filter(Boolean)
              .some((v) => String(v).toLowerCase().includes(q))
          )
          .slice(0, 8);
        if (matches.length === 0) {
          return { ok: true, text: `No orders matched "${query.trim()}".` };
        }
        const lines = matches.map((p, idx) => {
          const amt =
            p.currency === 'KHR'
              ? `${Math.round(p.amountUsd).toLocaleString()} KHR`
              : `$${Number(p.amountUsd || 0).toFixed(2)}`;
          const tag = p.status === 'paid' || p.status === 'credited' ? 'paid' : p.isExpired ? 'expired' : p.status;
          return `${idx + 1}. #${p.tran_id} · ${amt} (+${p.credits} CR)\n   ${p.userEmail || p.userName} [${tag}] · ${String(p.createdAt || '').slice(0, 16).replace('T', ' ')}`;
        });
        const inlineKeyboard = matches
          .filter((p) => p.status !== 'paid' && p.status !== 'credited')
          .map((p) => [
            {
              text: `✅ Confirm #${p.tran_id.slice(0, 18)}`,
              callback_data: `pay_ok:${p.tran_id}`.slice(0, 64),
            },
          ]);
        return {
          ok: true,
          text: `🔎 Results for "${query.trim()}" (${matches.length}):\n\n${lines.join('\n\n')}`,
          ...(inlineKeyboard.length > 0 ? { inlineKeyboard } : {}),
        };
      },
      aiResponder: async (promptText) => {
        const settings = await getAuthoritativeAdminSettings();
        const available: CollabEngine[] = [];
        if (settings.enabledEngines.gemini && isGeminiConfigured()) available.push('gemini');
        if (settings.enabledEngines.openai && isOpenAiConfigured()) available.push('openai');
        if (settings.enabledEngines.anthropic && isAnthropicConfigured()) available.push('anthropic');
        if (available.length === 0) return null;
        const result = await runResilientTextEngines({
          order: available,
          systemInstruction: 'Concise, polite EDU Assistant Telegram Bot.',
          input: `You are EDU Assistant Telegram Bot. Answer this student clearly in their language (under 140 words):\n\n${promptText}`,
          runners: {
            gemini: async (sys, textInput) => ({
              text: await runToolPrompt({
                slug: 'ai-chat',
                name: 'Telegram Bot',
                description: sys,
                input: textInput,
              }),
            }),
            openai: async (sys, textInput) => ({
              text: await runOpenAiPrompt({
                input: textInput,
                systemInstruction: sys,
                model: 'gpt-4o',
              }),
            }),
            anthropic: async (sys, textInput) => {
              const out = await runAnthropicPrompt({
                input: textInput,
                systemInstruction: sys,
              });
              return { text: out.text, model: out.model };
            },
          },
        });
        return result.text || null;
      },
    });
      res.json(outcome);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to process Telegram webhook right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to process Telegram webhook.',
      });
    }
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
    // Uninstall any stale dev-mode service worker left over in the browser cache without forcing a double-load burst
    app.get('/sw.js', (_req, res) => {
      setNoCacheHeaders(res);
      res
        .status(200)
        .type('application/javascript')
        .send(
          `self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',(e)=>{e.waitUntil(caches.keys().then((ks)=>Promise.all(ks.map((k)=>caches.delete(k)))).then(()=>self.registration.unregister()));});`
        );
    });
    // Serve a zero-WebSocket /@vite/client shim when HMR is disabled so the browser
    // never attempts wss://...:24678 or endless fetch polling blocked by CSP/Cloud Run.
    app.get('/@vite/client', (_req, res) => {
      setNoCacheHeaders(res);
      res
        .status(200)
        .type('application/javascript')
        .send(`import "/node_modules/vite/dist/client/env.mjs";
const sheetsMap = new Map();
if (typeof document !== "undefined") {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    const id = el.getAttribute("data-vite-dev-id");
    if (id) sheetsMap.set(id, el);
  });
}
export function updateStyle(id, content) {
  if (typeof document === "undefined") return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay {}
`);
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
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
