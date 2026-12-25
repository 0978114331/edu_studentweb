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
import { createRateLimiter, extractClientIp } from './_lib/rateLimit';
import { normalizeAdminToolSettings } from './_lib/toolPermissions';
import {
  approveManualVerificationCase,
  changeUserPasswordInStore,
  checkBakongStatusForOwner,
  confirmPendingPaymentByAdmin,
  consumeProToolAtomically,
  createPendingPayment,
  deleteAdminPayments,
  getAdminPaymentsAndAlertsAsync,
  getBankReceivingInfo,
  getManualCaseReceiptImage,
  getManualGrantAuditLogs,
  getPaymentStatusForOwner,
  
  getPublicToolCatalog,
  getUserNotificationsForCaller,
  getWalletSummaryAsync,
  grantManualEntitlement,
  markAdminAlertsRead,
  markUserNotificationsRead,
  recheckPaymentByAdmin,
  rejectManualVerificationCase,
  rejectPendingPaymentByAdmin,
  sendAdminUserNotification,
  setAdminCreditPerUsd,
  submitManualVerificationForOwner,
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

const app = express();
const isProd = process.env.NODE_ENV === 'production';

app.disable('x-powered-by');
app.set('trust proxy', 1);

const cspDirectives = [
  "default-src 'self'",
  "script-src 'self' 'sha256-OrcwgLqoAvtFOo3SmZdxwyw/8/5t0ieLuTfCxheIhfM='",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.openai.com https://generativelanguage.googleapis.com https://api.anthropic.com https://api-bakong.nbc.gov.kh https://checkout-sandbox.payway.com.kh https://checkout.payway.com.kh https://api.telegram.org",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self' https://aistudio.google.com https://*.googleusercontent.com",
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
    toolPlanOverrides:
      body.toolPlanOverrides && typeof body.toolPlanOverrides === 'object'
        ? body.toolPlanOverrides
        : current.toolPlanOverrides,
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

// ---------------------------------------------------------------------------
// Credit Wallet, Payments (Bakong KHQR / ABA PayWay), Webhooks & Admin Alerts
// ---------------------------------------------------------------------------

app.get('/api/wallet/tools', async (_req, res) => {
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
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const accountNameHeader = req.headers['x-user-name'];
    const emailHeader = req.headers['x-user-email'];
    const result = await createPendingPayment({
      userId: caller.userId,
      amountUsd: body.amount ?? body.amountUsd ?? body.amount_usd,
      currency: body.currency ?? 'USD',
      method: body.method ?? 'KHQR',
      planId: body.planId,
      billingCycle: body.billingCycle,
      toolSlug: body.toolSlug,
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
      error: isProd
        ? 'Unable to initiate payment.'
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
      error: isProd
        ? 'Unable to check payment status.'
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
      error: isProd
        ? 'Unable to verify Bakong KHQR payment.'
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
    const result = await handleStatelessPaymentWebhook({
      eventType: 'payment_webhook',
      headers: req.headers,
      body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
      query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
      rawBody: (req as express.Request & { rawBody?: Buffer }).rawBody,
    });
    res.status(result.status).json(result.body);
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
      error: isProd
        ? 'Unable to process PayWay callback.'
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
    const result = await handleStatelessPayWayWebhook({
      provider: 'payway',
      eventType: 'payway_webhook',
      headers: req.headers,
      body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
      query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
      rawBody: (req as express.Request & { rawBody?: Buffer }).rawBody,
    });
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
  res.status(result.status).json(result);
});

app.post('/api/payments/:tranId/manual-verify', async (req, res) => {
  setNoCacheHeaders(res);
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
  res.status(result.status).json(result);
});

function emitUserNotificationEvent(notif: UserNotificationRecord | null) {
  if (!notif) return;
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
}

app.get('/api/payments/events', async (req, res) => {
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
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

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
  res.status(result.status).json(result);
});

app.post('/api/admin/payments/confirm', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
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
  const actor = auth.caller.email || auth.caller.userId || 'admin';

  const result = await confirmPendingPaymentByAdmin({
    tranId,
    actor,
    expectedAmountUsd,
    adminMessage,
    sendMessageToUser,
  });
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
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
  emitUserNotificationEvent(result.notification);
  res.json(result);
});

app.post('/api/admin/payments/reject', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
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
    res.status(result.status).json({ ok: false, error: result.error });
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
});

app.post('/api/admin/payments/notify-user', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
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
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  emitUserNotificationEvent(result.notification);
  res.json(result);
});

app.post('/api/admin/payments/delete', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
    return;
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : [];
  const result = await deleteAdminPayments(ids);
  res.json(result);
});

app.post('/api/admin/purchases/delete', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
    return;
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  const supaUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (supaUrl && serviceKey && ids.length > 0) {
    try {
      const quoted = ids.map((id) => encodeURIComponent(id.trim())).join(',');
      await fetch(`${supaUrl}/rest/v1/purchases?id=in.(${quoted})`, {
        method: 'DELETE',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Prefer: 'return=minimal',
        },
        signal: AbortSignal.timeout(3500),
      });
    } catch {
      // Non-blocking remote cleanup
    }
  }
  res.json({ ok: true, deletedCount: ids.length, deletedIds: ids });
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

app.get('/api/admin/manual-grant', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
    return;
  }
  res.json({ ok: true, grants: getManualGrantAuditLogs() });
});

app.post('/api/admin/manual-grant', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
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
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  res.json(result);
});

app.get('/api/admin/manual-cases/:caseId/receipt', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
    return;
  }
  const caseId = String(req.params.caseId || '').trim();
  const img = getManualCaseReceiptImage(caseId);
  if (!img) {
    res.status(404).json({ ok: false, error: 'Receipt image not found.' });
    return;
  }
  res.setHeader('Content-Type', img.mime);
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.send(img.buffer);
});

app.post('/api/admin/manual-cases/:caseId/approve', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
    return;
  }
  const actor = auth.caller.email || auth.caller.userId || 'admin';
  const result = await approveManualVerificationCase({
    caseId: String(req.params.caseId || '').trim(),
    actor,
    channel: 'admin_dashboard',
  });
  if (!result.ok) {
    res.status(result.status).json({ ok: false, error: result.error });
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
});

app.post('/api/admin/manual-cases/:caseId/reject', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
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
    res.status(result.status).json({ ok: false, error: result.error });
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
});

async function handleAdminCreditRate(req: express.Request, res: express.Response) {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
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
    res.status(result.status).json({ ok: false, error: result.error });
    return;
  }
  res.json({
    ...result,
    isCustomRate: result.creditPerUsd !== result.defaultCreditPerUsd,
  });
}

app.post('/api/admin/credit-rate', handleAdminCreditRate);
app.post('/api/admin/wallet/rate', handleAdminCreditRate);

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
    res.status(result.status).json({ ok: false, code: 'VALIDATION_ERROR', error: result.error });
    return;
  }
  res.json({ ok: true, bankInfo: result.bankInfo });
}

app.post('/api/admin/bank-info', handleSaveBankInfo);
app.patch('/api/admin/bank-info', handleSaveBankInfo);

// ---------------------------------------------------------------------------
// Telegram Bot Configuration, Sync, Simulator & Webhook (Vercel)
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

app.get('/api/telegram/user-notifications', async (req, res) => {
  setNoCacheHeaders(res);
  const caller = await verifyCallerIdentity(req.headers);
  if (!caller.authenticated || !caller.userId) {
    res.status(401).json({ ok: false, error: 'Authentication required.' });
    return;
  }
  const emailHeader = req.headers['x-user-email'];
  const callerEmail = caller.email || (Array.isArray(emailHeader) ? emailHeader[0] : emailHeader) || null;
  res.json(getUserNotificationsForCaller({ userId: caller.userId, email: callerEmail }));
});

app.post('/api/telegram/user-notifications/read', async (req, res) => {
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
  const result = await markUserNotificationsRead({
    userId: caller.userId,
    email: callerEmail,
    notificationIds,
  });
  res.json(result);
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
  const syncResult = await syncTelegramCommandsAndWebhook({ webhookUrl });
  res.status(syncResult.ok ? 200 : 400).json(syncResult);
});

app.post('/api/telegram/detect-chat', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
    return;
  }
  const result = await detectRecentTelegramChats();
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/telegram/test-alert', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, error: auth.error });
    return;
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const overrideChatId = typeof body.chatId === 'string' ? body.chatId.trim() : undefined;
  const lang = body.lang === 'en' ? 'en' : 'km';
  const testMsg =
    lang === 'km'
      ? '✅ ការតភ្ជាប់ Telegram Alert របស់ EDU ដំណើរការជោគជ័យ! រាល់សមាជិកថ្មី មតិ User និងបញ្ហា System នឹងផ្ញើមកទីនេះដោយស្វ័យប្រវត្តិ។'
      : '✅ EDU Telegram Admin Alerts are active! New users, feedback, and system issues will arrive here.';

  if (overrideChatId) {
    const directRes = await sendAdminTelegramAlert({ text: testMsg, chatId: overrideChatId });
    res.status(directRes.ok ? 200 : 400).json({ ...directRes, recorded: false });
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
  res.status(pushed.telegramDelivered ? 200 : 400).json({
    ok: pushed.telegramDelivered,
    delivered: pushed.telegramDelivered,
    entry: pushed.entry,
    error: pushed.telegramDelivered
      ? undefined
      : 'សូមបញ្ចូល Bot Token និង Admin Chat ID ឱ្យបានត្រឹមត្រូវជាមុនសិន។',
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
});

app.post('/api/telegram/webhook', async (req, res) => {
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
        const resAction = await approveManualVerificationCase({
          caseId,
          actor,
          channel: 'telegram_bot',
        });
        if (!resAction.ok) {
          return { ok: false, message: resAction.error };
        }
        const now = new Date().toISOString();
        publishPaymentEvent({
          type: 'payment_approved',
          userId: resAction.userId,
          tranId: resAction.tranId,
          caseId: resAction.caseId,
          amountUsd: resAction.amountUsd,
          currency: resAction.currency,
          credits: resAction.creditsAdded,
          creditsAdded: resAction.creditsAdded,
          newBalance: resAction.newBalance,
          newCredit: resAction.newCredit,
          verifiedBy: actor,
          updatedAt: now,
        });
        publishPaymentEvent({
          type: 'manual_case_resolved',
          caseId: resAction.caseId,
          tranId: resAction.tranId,
          status: 'approved',
          actor,
          channel: 'telegram_bot',
          creditsAdded: resAction.creditsAdded,
          reason: null,
          resolvedAt: now,
        });
        emitUserNotificationEvent(resAction.notification);
        return {
          ok: true,
          message: resAction.alreadyProcessed
            ? `Case ${caseId} (${resAction.tranId}) was already approved.`
            : `Approved ${caseId} (${resAction.tranId}). Credited ${resAction.creditsAdded} Cr.`,
        };
      }
      const resAction = await rejectManualVerificationCase({
        caseId,
        actor,
        channel: 'telegram_bot',
        reason: reason || 'Rejected via Telegram Admin',
      });
      if (!resAction.ok) {
        return { ok: false, message: resAction.error };
      }
      const now = new Date().toISOString();
      publishPaymentEvent({
        type: 'payment_rejected',
        userId: resAction.userId,
        tranId: resAction.tranId,
        caseId: resAction.caseId,
        amountUsd: resAction.amountUsd,
        currency: resAction.currency,
        credits: resAction.credits,
        rejectedReason: resAction.reason,
        verifiedBy: actor,
        updatedAt: now,
      });
      publishPaymentEvent({
        type: 'manual_case_resolved',
        caseId: resAction.caseId,
        tranId: resAction.tranId,
        status: 'rejected',
        actor,
        channel: 'telegram_bot',
        creditsAdded: 0,
        reason: resAction.reason,
        resolvedAt: now,
      });
      emitUserNotificationEvent(resAction.notification);
      return {
        ok: true,
        message: `Rejected ${caseId} (${resAction.tranId}): ${resAction.reason}`,
      };
    },
  });
  res.json(outcome);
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
