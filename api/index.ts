import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import healthHandler from './health';
import statsHandler from './stats';
import {
  getAuthoritativeAdminSettings,
  getPublicSettingsForCaller,
  isCallerAuthorizedAdmin,
  saveLocalAdminSettings,
  syncAdminSettingsToSupabase,
  verifyCallerIdentity,
} from './_lib/adminSettingsStore';
import {
  getGatewayReadiness,
} from './_lib/paymentGateway';
import { createDistributedRateLimiter } from './_lib/rateLimit';
import {
  invalidateServerlessToolSettingsCache,
  normalizeAdminToolSettings,
} from './_lib/toolPermissions';
import {
  adminManageUserProAndCreditsInStore,
  approveManualVerificationCase,
  changeUserPasswordInStore,
  checkBakongStatusForOwner,
  confirmAdminPurchaseById,
  confirmPendingPaymentByAdmin,
  consumeProToolAtomically,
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
  getPublicToolCatalogAsync,
  invalidateSupabaseToolCatalogCache,
  getUserNotificationsForCaller,
  getWalletSummaryAsync,
  grantManualEntitlement,
  markAdminAlertsRead,
  markUserNotificationsRead,
  recheckPaymentByAdmin,
  rejectManualVerificationCase,
  rejectPendingPaymentByAdmin,
  sendAdminUserNotification,
  setAdminCreditExpiryDays,
  setAdminCreditPerUsd,
  submitManualVerificationForOwner,
  updateAdminPaymentByAdmin,
  updateBankReceivingInfo,
  updateUserPreferences,
  verifyAndSettlePayment,
  verifyPaymentActiveForOwner,
  verifySandboxPaymentForOwner,
  type UserNotificationRecord,
} from './_lib/walletStore';
import {
  publishPaymentEvent,
  subscribePaymentEvents,
} from './_lib/paymentEvents';
import {
  handleStatelessBakongWebhook,
  handleStatelessPaymentWebhook,
  handleStatelessPayWayWebhook,
  logWebhookEvent,
  setNoCacheHeaders,
} from './_lib/webhookService';
import {
  buildTelegramReplyPayload,
  normalizeTelegramBotConfig,
  validateTelegramWebhookSecret,
} from './_lib/telegramBot';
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
} from './_lib/telegramBotStore';
import {
  clearSystemAlerts,
  getSystemAlertsSnapshot,
  markSystemAlertsRead,
  pushSystemAndTelegramAlert,
  type SystemAlertCategory,
} from './_lib/systemAlertsStore';
import {
  inspectMediaLink,
  proxyMediaThumbnail,
  streamMediaDownload,
} from './_lib/mediaDownloaderService';
import {
  parseHeroSlidesJson,
  validateHeroMediaDescriptor,
  validateHeroMediaMagicBytes,
} from './_lib/heroSlidesServer';

const app = express();
const isProd = process.env.NODE_ENV === 'production';

function safeHttpStatus(code: unknown, fallback = 400): number {
  const num = Number(code);
  return Number.isInteger(num) && num >= 100 && num <= 599 ? num : fallback;
}

app.disable('x-powered-by');
app.set('trust proxy', 1);

const cspDirectives = [
  "default-src 'self'",
  "script-src 'self' 'sha256-OrcwgLqoAvtFOo3SmZdxwyw/8/5t0ieLuTfCxheIhfM=' 'wasm-unsafe-eval' blob: https://accounts.google.com https://apis.google.com https://www.gstatic.com https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "connect-src 'self' wss: https://*.supabase.co wss://*.supabase.co https://fonts.googleapis.com https://fonts.gstatic.com https://storage.googleapis.com https://api.openai.com https://generativelanguage.googleapis.com https://api.anthropic.com https://api-bakong.nbc.gov.kh https://checkout-sandbox.payway.com.kh https://checkout.payway.com.kh https://api.telegram.org https://accounts.google.com https://www.googleapis.com https://cdn.jsdelivr.net",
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

// Normalize Vercel rewrite path (/api/index.ts?__vercel_path=payments/initiate -> /api/payments/initiate)
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', cspDirectives);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  try {
    const rawUrl = req.url || '/';
    const parsed = new URL(rawUrl, 'http://localhost');
    const rewritten = parsed.searchParams.get('__vercel_path');
    if (rewritten !== null) {
      parsed.searchParams.delete('__vercel_path');
      const cleanSubPath = rewritten.replace(/^\/+/, '');
      const qs = parsed.searchParams.toString();
      req.url = `/api/${cleanSubPath}${qs ? `?${qs}` : ''}`;
    }
  } catch {
    // Keep original req.url if URL parsing fails
  }

  // Ensure dynamic / authenticated API responses default to no-store
  if (!res.getHeader('Cache-Control')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
  }

  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && allowedCorsOrigins.has(originHeader)) {
    res.setHeader('Access-Control-Allow-Origin', originHeader);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, x-admin-code, x-user-name, x-user-email, x-webhook-signature'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
  } else if (req.method === 'OPTIONS') {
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

const jsonDefaultParser = express.json({ limit: '256kb', verify: captureWebhookRawBody });
const jsonPublicParser = express.json({ limit: '64kb', verify: captureWebhookRawBody });
const jsonElevatedParser = express.json({ limit: '16mb', verify: captureWebhookRawBody });

app.use((req, res, next) => {
  const p = req.path || '';
  if (p.startsWith('/api/ai/') || p === '/api/admin/hero-slides/upload' || p.includes('/manual-verify')) {
    jsonElevatedParser(req, res, next);
    return;
  }
  if (p === '/api/contact' || p === '/api/alerts/event') {
    jsonPublicParser(req, res, next);
    return;
  }
  jsonDefaultParser(req, res, next);
});

const authRateLimiter = createDistributedRateLimiter({ id: 'auth', windowMs: 60_000, maxRequests: 15, ipBurstMaxRequests: 30 });
const walletRateLimiter = createDistributedRateLimiter({ id: 'wallet', windowMs: 60_000, maxRequests: 60, ipBurstMaxRequests: 120 });
const paymentRateLimiter = createDistributedRateLimiter({ id: 'payments', windowMs: 60_000, maxRequests: 45, ipBurstMaxRequests: 90 });
const adminRateLimiter = createDistributedRateLimiter({ id: 'admin', windowMs: 60_000, maxRequests: 90, ipBurstMaxRequests: 150 });
const publicAlertLimiter = createDistributedRateLimiter({ id: 'contact', windowMs: 60_000, maxRequests: 10, ipBurstMaxRequests: 20 });
const mediaInspectLimiter = createDistributedRateLimiter({ id: 'media_inspect', windowMs: 60_000, maxRequests: 30, ipBurstMaxRequests: 60 });
const mediaDownloadLimiter = createDistributedRateLimiter({ id: 'media_download', windowMs: 60_000, maxRequests: 15, ipBurstMaxRequests: 30 });

async function enforceLimiter(
  limiter: ReturnType<typeof createDistributedRateLimiter>,
  req: express.Request,
  res: express.Response,
  errorMessage: string
): Promise<boolean> {
  const verdict = await limiter.checkRequest({
    headers: req.headers,
    remoteAddress: req.socket?.remoteAddress,
  });
  res.setHeader('X-RateLimit-Limit', String(verdict.limit));
  res.setHeader('X-RateLimit-Remaining', String(verdict.remaining));
  res.setHeader('X-RateLimit-Reset', String(verdict.resetAfterSec));
  if (!verdict.allowed) {
    res.setHeader('Retry-After', String(verdict.resetAfterSec));
    res.status(429).json({
      ok: false,
      code: 'RATE_LIMITED',
      error: `${errorMessage} (${verdict.resetAfterSec}s)`,
    });
    return false;
  }
  return true;
}

app.use('/api/wallet/change-password', async (req, res, next) => {
  if (!(await enforceLimiter(authRateLimiter, req, res, 'Too many authentication attempts. Please wait before trying again.'))) {
    return;
  }
  next();
});

app.use(['/api/wallet', '/api/tools/use'], async (req, res, next) => {
  if (!(await enforceLimiter(walletRateLimiter, req, res, 'Too many wallet requests. Please wait before trying again.'))) {
    return;
  }
  next();
});

app.use(['/api/payments', '/api/bakong'], async (req, res, next) => {
  if (req.path.includes('/webhook') || req.path.includes('/payway/callback') || req.path === '/api/payments/events') {
    next();
    return;
  }
  if (!(await enforceLimiter(paymentRateLimiter, req, res, 'Too many payment requests. Please wait before trying again.'))) {
    return;
  }
  next();
});

app.use(['/api/admin', '/api/telegram'], async (req, res, next) => {
  if (req.path === '/api/telegram/webhook') {
    next();
    return;
  }
  if (!(await enforceLimiter(adminRateLimiter, req, res, 'Too many admin requests. Please slow down briefly.'))) {
    return;
  }
  next();
});

// ---------------------------------------------------------------------------
// Health & Stats (also available as standalone api/health.ts and api/stats.ts)
// ---------------------------------------------------------------------------

app.all('/api/health', async (req, res) => {
  await healthHandler(req, res);
});

app.all('/api/stats', async (req, res) => {
  await statsHandler(req, res);
});

// ---------------------------------------------------------------------------
// Tool Settings & Admin Controls
// ---------------------------------------------------------------------------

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
    res.status(auth.status).json({
      error: auth.error,
      code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
    });
    return;
  }
  const settings = await getAuthoritativeAdminSettings(true);
  res.json({ settings });
});

app.post('/api/admin/tool-settings', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({
      error: auth.error,
      code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const current = await getAuthoritativeAdminSettings();
  const merged = normalizeAdminToolSettings({
    disabledTools: Array.isArray(body.disabledTools) ? body.disabledTools : current.disabledTools,
    deletedTools: Array.isArray(body.deletedTools) ? body.deletedTools : current.deletedTools,
    homeToolSlugs:
      'homeToolSlugs' in body
        ? body.homeToolSlugs === null || Array.isArray(body.homeToolSlugs)
          ? body.homeToolSlugs
          : current.homeToolSlugs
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
    proToolFreeTrials:
      body.proToolFreeTrials && typeof body.proToolFreeTrials === 'object'
        ? body.proToolFreeTrials
        : current.proToolFreeTrials,
    updatedAt: new Date().toISOString(),
  });

  const saved = saveLocalAdminSettings(merged);
  invalidateServerlessToolSettingsCache();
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

// ---------------------------------------------------------------------------
// Credit Wallet, Payments (Bakong KHQR / ABA PayWay), Webhooks & Admin Alerts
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
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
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

async function handlePayWayCallback(req: express.Request, res: express.Response) {
  setNoCacheHeaders(res);
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const query = (req.query && typeof req.query === 'object' ? req.query : {}) as Record<
      string,
      unknown
    >;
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
    if (process.env.VERCEL) {
      res.write(`data: ${JSON.stringify({ type: 'connected', mode: 'serverless' })}\n\n`);
      res.end();
      return;
    }
    res.write(`data: ${JSON.stringify({ type: 'connected', mode: 'stream' })}\n\n`);

    let closed = false;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let maxStreamTimer: ReturnType<typeof setTimeout> | null = null;
    let unsubscribe = () => {};

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (maxStreamTimer) {
        clearTimeout(maxStreamTimer);
        maxStreamTimer = null;
      }
      unsubscribe();
    };

    unsubscribe = subscribePaymentEvents({
      userId: caller.userId,
      userEmail: callerEmail,
      isAdmin: caller.role === 'admin',
      send: (event) => {
        if (closed || res.writableEnded) return;
        try {
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        } catch {
          cleanup();
        }
      },
    });
    heartbeat = setInterval(() => {
      if (closed || res.writableEnded) {
        cleanup();
        return;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        cleanup();
      }
    }, 10_000);

    if (process.env.VERCEL) {
      maxStreamTimer = setTimeout(() => {
        if (!closed && !res.writableEnded) {
          try {
            res.end();
          } catch {
            // ignore close errors
          }
        }
        cleanup();
      }, 25_000);
    }

    req.on('close', cleanup);
    res.on('close', cleanup);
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
    if (body.plan !== undefined && body.plan !== 'pro' && body.plan !== 'free') {
      res.status(400).json({ ok: false, error: 'Invalid plan value. Must be "free" or "pro".' });
      return;
    }
    if (
      body.proDuration !== undefined &&
      body.proDuration !== 'none' &&
      body.proDuration !== '1m' &&
      body.proDuration !== '1y' &&
      body.proDuration !== 'permanent' &&
      body.proDuration !== 'clear' &&
      body.proDuration !== 'custom'
    ) {
      res.status(400).json({ ok: false, error: 'Invalid proDuration value.' });
      return;
    }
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
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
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
// Homepage Hero Slides Metadata & Media Upload / Range Streaming (Vercel)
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
// Telegram Bot Configuration, Sync, Simulator & Webhook (Vercel)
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

app.post('/api/contact', async (req, res) => {
  if (!(await enforceLimiter(publicAlertLimiter, req, res, 'Too many messages. Please wait a moment.'))) {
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
  if (!(await enforceLimiter(publicAlertLimiter, req, res, 'Too many events. Please wait a moment.'))) {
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

app.post('/api/media/inspect', async (req, res) => {
  if (!(await enforceLimiter(mediaInspectLimiter, req, res, 'Too many requests. Please wait a moment.'))) {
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
  if (!(await enforceLimiter(mediaDownloadLimiter, req, res, 'Too many download requests. Please wait a moment.'))) {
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
  if (!(await enforceLimiter(mediaInspectLimiter, req, res, 'Too many thumbnail requests. Please wait a moment.'))) {
    return;
  }
  await proxyMediaThumbnail(
    typeof req.query.url === 'string' ? req.query.url : '',
    typeof req.query.title === 'string' ? req.query.title : undefined,
    res
  );
});

// Scoped JSON-only 404 handler for unknown /api/* routes (never returns HTML)
app.use('/api', (req, res) => {
  res.status(404).json({
    ok: false,
    code: 'API_NOT_FOUND',
    error: `API route not found: ${req.method} ${req.originalUrl}`,
  });
});

// Global JSON error handler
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

    if (status >= 500) {
      void pushSystemAndTelegramAlert({
        category: 'system_error',
        severity: 'critical',
        title: `Server 500 Error (${req.method} ${req.originalUrl})`,
        message: err.message || 'Unhandled server error',
        source: 'Vercel API Middleware',
        dedupeKey: `srv500:${req.originalUrl}`,
        dedupeWindowMs: 60_000,
      });
    }

    if (req.originalUrl.startsWith('/api') || isJsonSyntaxError) {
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

export default app;
