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
import {
  applyCorsHeaders,
  applySecurityHeaders,
  isWebhookBypassPath,
  sanitizeClientError,
} from './_lib/security';
import { normalizeAdminToolSettings } from './_lib/toolPermissions';
import {
  adminManageUserProAndCredits,
  approveManualVerificationCase,
  attachTelegramMessageMetaToCase,
  changeUserPasswordInStore,
  checkBakongStatusForOwner,
  confirmAdminPaymentByTranId,
  consumeProToolAtomically,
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
  getWalletSummaryAsync,
  hydrateCreditRateFromSupabase,
  listAdminCreditGrants,
  deleteAdminCreditTransaction,
  listAdminUserWallets,
  listManualVerificationCasesAsync,
  listUserNotificationsForOwner,
  markAdminAlertsRead,
  markUserNotificationsReadForOwner,
  deleteAdminPaymentsByIds,
  deleteAdminPurchasesByIds,
  deleteAdminUser,
  recheckPaymentByAdmin,
  rejectAdminPaymentByTranId,
  rejectManualVerificationCase,
  sendAdminUserPaymentNotification,
  setAdminCreditPerUsd,
  submitManualVerificationForOwner,
  updateAdminPaymentOverride,
  updateBankReceivingInfo,
  updateUserPreferences,
  verifyAndSettlePayment,
  verifyPaymentActiveForOwner,
  verifySandboxPaymentForOwner,
} from './_lib/walletStore';
import {
  loadHeroSlidesOnServer,
  resolveSafeHeroMediaFilePath,
  saveHeroSlidesOnServer,
  validateAndStoreHeroMedia,
} from './_lib/mediaUpload';
import {
  inspectMediaLink,
  proxyMediaThumbnail,
  streamMediaDownload,
} from './_lib/mediaDownloaderService';
import { parseHeroSlidesJson } from './_lib/heroSlidesServer';
import { subscribePaymentEvents } from './_lib/paymentEvents';
import {
  handleStatelessBakongWebhook,
  handleStatelessPaymentWebhook,
  handleStatelessPayWayWebhook,
  logWebhookEvent,
  setNoCacheHeaders,
} from './_lib/webhookService';
import {
  buildTelegramReplyPayload,
  normalizeTelegramAdminChatId,
  normalizeTelegramBotConfig,
  normalizeTelegramBotTokenInput,
  validateTelegramWebhookSecret,
} from './_lib/telegramBot';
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
} from './_lib/telegramBotStore';
import {
  clearSystemAlerts,
  getSystemAlertsSnapshot,
  markSystemAlertsRead,
  pushSystemAndTelegramAlert,
  type SystemAlertCategory,
} from './_lib/systemAlertsStore';
import {
  inspectRequestForThreat,
  reportSecurityAlert,
  trackAuthOrAbuseStatus,
} from './_lib/securityMonitor';

const app = express();

async function notifyUserPaymentTelegram(params: {
  userId?: string | null;
  userEmail?: string | null;
  tranId?: string | null;
  caseId?: string | null;
  status: 'approved' | 'rejected' | 'info';
  amountUsd?: number | null;
  currency?: 'USD' | 'KHR';
  credits?: number;
  newCredit?: number | null;
  reason?: string | null;
  title?: string | null;
  customText?: string | null;
}): Promise<void> {
  try {
    const amountLabel =
      typeof params.amountUsd === 'number' && Number.isFinite(params.amountUsd)
        ? params.currency === 'KHR'
          ? `${params.amountUsd.toLocaleString()} KHR`
          : `$${params.amountUsd.toFixed(2)}`
        : null;
    const lines: string[] = [];
    if (params.status === 'approved') {
      lines.push('✅ ការទូទាត់ត្រូវបានអនុម័ត · Payment Approved');
      if (params.tranId) lines.push(`Order: ${params.tranId}`);
      if (params.caseId) lines.push(`Case: ${params.caseId}`);
      if (amountLabel) lines.push(`Amount: ${amountLabel}`);
      if (typeof params.credits === 'number' && params.credits > 0) {
        lines.push(`Credits Added: +${params.credits.toLocaleString()} Credit`);
      }
      if (typeof params.newCredit === 'number' && Number.isFinite(params.newCredit)) {
        lines.push(`New Balance: ${params.newCredit.toLocaleString()} Credit`);
      }
      lines.push('សូមអរគុណ! Credit ត្រូវបានបញ្ចូលក្នុងគណនីរបស់អ្នករួចរាល់។');
    } else if (params.status === 'rejected') {
      lines.push('❌ ការទូទាត់មិនត្រូវបានអនុម័ត · Payment Not Approved');
      if (params.tranId) lines.push(`Order: ${params.tranId}`);
      if (params.caseId) lines.push(`Case: ${params.caseId}`);
      if (amountLabel) lines.push(`Amount: ${amountLabel}`);
      if (params.reason) lines.push(`មូលហេតុ / Reason: ${params.reason}`);
      lines.push('សូមពិនិត្យវិក្កយបត្ររបស់អ្នក ឬទាក់ទងមក Admin។');
    } else {
      lines.push(params.title || '🔔 សារពី Admin · EDU Payment Update');
      if (params.tranId) lines.push(`Order: ${params.tranId}`);
      if (params.customText) lines.push(params.customText);
    }
    await sendUserTelegramNotification({
      userId: params.userId,
      email: params.userEmail,
      text: lines.join('\n'),
    });
  } catch {
    // Non-blocking user Telegram DM
  }
}

// Normalize Vercel rewrite path (/api/index.ts?__vercel_path=payments/initiate -> /api/payments/initiate)
app.use((req, _res, next) => {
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
  next();
});

app.use((req, res, next) => {
  const reqPath = req.path || '';
  applySecurityHeaders(res, {
    isApiRoute: true,
    noStore: reqPath.startsWith('/api/payments') || reqPath.startsWith('/api/webhooks'),
  });
  applyCorsHeaders(req, res);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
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
  if (isWebhookBypassPath(req.originalUrl || req.url || '')) {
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
      billingCycle: body.billingCycle ?? body.billing_cycle,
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
      error: sanitizeClientError(err, 'Unable to initiate payment.'),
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
      error: sanitizeClientError(err, 'Unable to check payment status.'),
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
      error: sanitizeClientError(err, 'Unable to verify Bakong KHQR payment.'),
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
    const safeError = sanitizeClientError(err, 'Unable to process PayWay callback.');
    await logWebhookEvent({
      provider: 'payway',
      tranId: null,
      eventType: 'payway_callback',
      outcome: 'error',
      httpStatus: 500,
      errorMessage: err instanceof Error ? err.message : safeError,
    });
    res.status(500).json({
      ok: false,
      code: 'PAYWAY_CALLBACK_ERROR',
      error: safeError,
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
    const md5 =
      typeof body.md5 === 'string'
        ? body.md5.trim()
        : typeof body.qr_md5 === 'string'
          ? body.qr_md5.trim()
          : undefined;
    if (!tranId && !md5) {
      res.status(400).json({ ok: false, code: 'INVALID_TRAN_ID', error: 'tranId or md5 is required.' });
      return;
    }
    const result = await verifyPaymentActiveForOwner({
      userId: caller.userId,
      tranId,
      md5,
    });
    if (result.code === 'FORBIDDEN') {
      res.status(403).json({
        ok: false,
        code: 'FORBIDDEN',
        error: result.message || 'You can only verify your own payment.',
      });
      return;
    }
    if (result.code === 'PAYMENT_NOT_FOUND') {
      res.status(404).json({
        ok: false,
        code: 'PAYMENT_NOT_FOUND',
        diagnosticCode: 'NOT_FOUND',
        error: result.message,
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
      canonicalStatus: result.canonicalStatus ?? (isPaid ? 'CREDITED' : normalizedPaymentStatus),
      diagnosticCode: result.diagnosticCode ?? normalizedPaymentStatus,
      credited: isPaid,
      alreadyProcessed: Boolean(result.alreadyProcessed),
      balanceUsd: result.balanceUsd ?? result.balance,
      credits: result.credits ?? result.credit,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      code: 'VERIFY_NOW_ERROR',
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
      referenceCode:
        typeof body.reference_code === 'string'
          ? body.reference_code
          : typeof body.referenceCode === 'string'
            ? body.referenceCode
            : undefined,
      receiptUrl:
        typeof body.receipt_url === 'string'
          ? body.receipt_url
          : typeof body.receiptUrl === 'string'
            ? body.receiptUrl
            : undefined,
      receiptImageData:
        typeof body.receipt_image_data === 'string'
          ? body.receipt_image_data
          : typeof body.receiptImageData === 'string'
            ? body.receiptImageData
            : undefined,
      receiptFileName:
        typeof body.receipt_file_name === 'string'
          ? body.receipt_file_name
          : typeof body.receiptFileName === 'string'
            ? body.receiptFileName
            : undefined,
      receiptMimeType:
        typeof body.receipt_mime === 'string'
          ? body.receipt_mime
          : typeof body.receiptMimeType === 'string'
            ? body.receiptMimeType
            : undefined,
      receiptSizeBytes:
        typeof body.receipt_size === 'number'
          ? body.receipt_size
          : typeof body.receiptSizeBytes === 'number'
            ? body.receiptSizeBytes
            : undefined,
      notes: typeof body.notes === 'string' ? body.notes : undefined,
      onCaseCreated: async (record, _payment, receiptImage) => {
        const amountLabel =
          record.currency === 'KHR'
            ? `${record.amountUsd.toLocaleString()} KHR`
            : `$${record.amountUsd.toFixed(2)}`;
        const lines = [
          `💳 ការផ្ទៀងផ្ទាត់វិក្កយបត្រថ្មី (Manual Verification)`,
          `Case: ${record.caseId}`,
          `Order: ${record.tranId}`,
          `User: ${record.userName}${record.userEmail ? ` (${record.userEmail})` : ''}`,
          `Amount: ${amountLabel} (+${record.credits.toLocaleString()} Credits)`,
        ];
        if (record.referenceCode) lines.push(`Ref: ${record.referenceCode}`);
        if (record.receiptUrl) lines.push(`Link: ${record.receiptUrl}`);
        if (record.notes) lines.push(`Note: ${record.notes}`);
        const caption = lines.join('\n');
        const kb = buildPaymentReviewKeyboard(record.caseId, 'km');
        let tgRes = receiptImage?.buffer
          ? await sendAdminTelegramPhoto({
              buffer: receiptImage.buffer,
              mime: receiptImage.mime,
              fileName: receiptImage.fileName,
              caption,
              replyMarkup: kb,
            })
          : await sendAdminTelegramAlertWithMarkup({
              text: caption,
              replyMarkup: kb,
            });
        if (!tgRes.ok && receiptImage?.buffer) {
          tgRes = await sendAdminTelegramAlertWithMarkup({
            text: `${caption}\n(Receipt uploaded — review in Admin Dashboard)`,
            replyMarkup: kb,
          });
        }
        if (tgRes.ok && (tgRes.chatId || tgRes.messageId)) {
          await attachTelegramMessageMetaToCase(record.caseId, {
            chatId: tgRes.chatId ?? null,
            messageId: tgRes.messageId ?? null,
            hasPhoto: Boolean(tgRes.hasPhoto),
            caption,
          });
        }
      },
    });

    if (!result.ok) {
      res.status(result.status || 400).json({
        ok: false,
        code: result.code,
        error: result.message,
        message: result.message,
      });
      return;
    }

    const normalizedPaymentStatus = result.paymentStatus ?? 'PENDING';
    const isPaid = normalizedPaymentStatus === 'PAID';
    res.status(200).json({
      ...result,
      status: normalizedPaymentStatus,
      paymentStatus: normalizedPaymentStatus,
      canonicalStatus: result.canonicalStatus ?? (isPaid ? 'CREDITED' : 'VERIFYING_MANUAL'),
      diagnosticCode: result.diagnosticCode ?? normalizedPaymentStatus,
      credited: isPaid,
      alreadyProcessed: Boolean(result.alreadyProcessed),
      balanceUsd: result.balanceUsd ?? result.balance,
      credits: result.credits ?? result.credit,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      code: 'MANUAL_VERIFY_ERROR',
      error: err instanceof Error ? err.message : 'Unable to submit manual verification.',
    });
  }
});

app.get('/api/payments/events', async (req, res) => {
  setNoCacheHeaders(res);
  const caller = await verifyCallerIdentity(req.headers);
  if (!caller.authenticated || !caller.userId) {
    res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Authentication required.' });
    return;
  }
  const adminCheck = await isCallerAuthorizedAdmin(req.headers);
  const isAdmin = adminCheck.ok;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const writeEvent = (payload: Record<string, unknown>) => {
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // Ignore write failures
    }
  };

  const headerEmailRaw = req.headers['x-user-email'];
  const headerEmail = Array.isArray(headerEmailRaw) ? headerEmailRaw[0] : headerEmailRaw;
  const resolvedEmail =
    caller.email || (typeof headerEmail === 'string' && headerEmail.trim() ? headerEmail.trim() : null);

  writeEvent({ type: 'connected', isAdmin, ts: Date.now() });

  const unsubscribe = subscribePaymentEvents({
    userId: caller.userId,
    userEmail: resolvedEmail,
    isAdmin,
    send: (event) => {
      writeEvent(event as unknown as Record<string, unknown>);
    },
  });

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
      unsubscribe();
    }
  }, 20_000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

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

app.get('/api/admin/manual-cases', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const cases = await listManualVerificationCasesAsync();
  res.json({ ok: true, cases });
});

app.get('/api/admin/manual-cases/:caseId/receipt', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const caseId = String(req.params.caseId || '').trim();
  const img = await getManualCaseReceiptImageAsync(caseId);
  if (!img) {
    res.status(404).json({ ok: false, error: 'Receipt image not found.' });
    return;
  }
  res.setHeader('Content-Type', img.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('Content-Disposition', `inline; filename="${img.fileName}"`);
  res.send(img.buffer);
});

app.post('/api/admin/manual-cases/:caseId/approve', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const caseId = String(req.params.caseId || '').trim();
  const actor = auth.caller.email || 'admin';
  const result = await approveManualVerificationCase({
    caseId,
    actor,
    channel: 'admin_dashboard',
  });
  if (result.ok && result.telegramMeta?.chatId && result.telegramMeta?.messageId) {
    void updateTelegramPaymentReviewMessage({
      chatId: result.telegramMeta.chatId,
      messageId: result.telegramMeta.messageId,
      hasPhoto: result.telegramMeta.hasPhoto,
      originalCaption: result.telegramMeta.caption,
      status: 'approved',
      caseId: result.caseId,
      tranId: result.tranId,
      actor,
      channel: 'admin_dashboard',
      creditsAdded: result.creditsAdded,
    }).catch(() => undefined);
  }
  if (result.ok && !result.alreadyProcessed) {
    void notifyUserPaymentTelegram({
      userId: result.case.userId,
      userEmail: result.case.userEmail,
      tranId: result.tranId,
      caseId: result.caseId,
      status: 'approved',
      amountUsd: result.case.amountUsd,
      currency: result.case.currency,
      credits: result.creditsAdded,
    });
  }
  res.status(result.status).json(result);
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
  const actor = auth.caller.email || 'admin';
  const result = await rejectManualVerificationCase({
    caseId,
    actor,
    channel: 'admin_dashboard',
    reason,
  });
  if (result.ok && result.telegramMeta?.chatId && result.telegramMeta?.messageId) {
    void updateTelegramPaymentReviewMessage({
      chatId: result.telegramMeta.chatId,
      messageId: result.telegramMeta.messageId,
      hasPhoto: result.telegramMeta.hasPhoto,
      originalCaption: result.telegramMeta.caption,
      status: 'rejected',
      caseId: result.caseId,
      tranId: result.tranId,
      actor,
      channel: 'admin_dashboard',
      reason: result.reason,
    }).catch(() => undefined);
  }
  if (result.ok && !result.alreadyProcessed) {
    void notifyUserPaymentTelegram({
      userId: result.case.userId,
      userEmail: result.case.userEmail,
      tranId: result.tranId,
      caseId: result.caseId,
      status: 'rejected',
      amountUsd: result.case.amountUsd,
      currency: result.case.currency,
      reason: result.reason,
    });
  }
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

app.post('/api/admin/payments/confirm', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const tranId = typeof body.tranId === 'string' ? body.tranId : typeof body.tran_id === 'string' ? body.tran_id : '';
  const expectedAmountUsd =
    typeof body.expectedAmountUsd === 'number' && Number.isFinite(body.expectedAmountUsd)
      ? body.expectedAmountUsd
      : undefined;
  const sendMessageToUser = body.sendMessageToUser !== false;
  const actor = auth.caller.email || 'admin';
  const result = await confirmAdminPaymentByTranId({
    tranId,
    actor,
    expectedAmountUsd,
    channel: 'admin_dashboard',
    sendMessageToUser,
  });
  if (result.ok && result.telegramMeta?.chatId && result.telegramMeta?.messageId) {
    void updateTelegramPaymentReviewMessage({
      chatId: result.telegramMeta.chatId,
      messageId: result.telegramMeta.messageId,
      hasPhoto: result.telegramMeta.hasPhoto,
      originalCaption: result.telegramMeta.caption,
      status: 'approved',
      caseId: result.caseId || result.tranId,
      tranId: result.tranId,
      actor,
      channel: 'admin_dashboard',
      creditsAdded: result.creditsAdded,
    }).catch(() => undefined);
  }
  if (result.ok && !result.alreadyProcessed && sendMessageToUser) {
    void notifyUserPaymentTelegram({
      userId: result.userId,
      userEmail: result.userEmail,
      tranId: result.tranId,
      caseId: result.caseId,
      status: 'approved',
      amountUsd: result.amountUsd,
      currency: result.currency,
      credits: result.creditsAdded,
      newCredit: result.newCredit,
    });
  }
  res.status(result.status).json(result);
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
  const sendMessageToUser = body.sendMessageToUser !== false;
  const actor = auth.caller.email || 'admin';
  const result = await rejectAdminPaymentByTranId({
    tranId,
    actor,
    reason,
    channel: 'admin_dashboard',
    sendMessageToUser,
  });
  if (result.ok && result.telegramMeta?.chatId && result.telegramMeta?.messageId) {
    void updateTelegramPaymentReviewMessage({
      chatId: result.telegramMeta.chatId,
      messageId: result.telegramMeta.messageId,
      hasPhoto: result.telegramMeta.hasPhoto,
      originalCaption: result.telegramMeta.caption,
      status: 'rejected',
      caseId: result.caseId || result.tranId,
      tranId: result.tranId,
      actor,
      channel: 'admin_dashboard',
      reason: result.reason,
    }).catch(() => undefined);
  }
  if (result.ok && !result.alreadyProcessed && sendMessageToUser) {
    void notifyUserPaymentTelegram({
      userId: result.userId,
      userEmail: result.userEmail,
      tranId: result.tranId,
      caseId: result.caseId,
      status: 'rejected',
      amountUsd: result.amountUsd,
      currency: result.currency,
      reason: result.reason,
    });
  }
  res.status(result.status).json(result);
});

app.post('/api/admin/payments/notify-user', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const result = await sendAdminUserPaymentNotification({
    userId: typeof body.userId === 'string' ? body.userId : null,
    userEmail: typeof body.userEmail === 'string' ? body.userEmail : null,
    tranId: typeof body.tranId === 'string' ? body.tranId : null,
    status:
      body.status === 'success' || body.status === 'failed' || body.status === 'info'
        ? body.status
        : 'info',
    amountUsd: typeof body.amountUsd === 'number' ? body.amountUsd : null,
    currency: body.currency === 'KHR' ? 'KHR' : 'USD',
    credits: typeof body.credits === 'number' ? body.credits : 0,
    title: typeof body.title === 'string' ? body.title : undefined,
    message: typeof body.message === 'string' ? body.message : '',
    senderEmail: auth.caller.email || 'admin',
  });
  if (result.ok) {
    void notifyUserPaymentTelegram({
      userId: result.notification.userId,
      userEmail: result.notification.userEmail,
      tranId: result.notification.tranId,
      status:
        result.notification.status === 'success'
          ? 'approved'
          : result.notification.status === 'failed'
            ? 'rejected'
            : 'info',
      amountUsd: result.notification.amountUsd,
      currency: result.notification.currency,
      credits: result.notification.credits,
      title: result.notification.title,
      reason: result.notification.status === 'failed' ? result.notification.message : null,
      customText: result.notification.message,
    });
  }
  res.status(result.status).json(result);
});

app.post('/api/admin/purchases/override', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const result = await updateAdminPaymentOverride({
    id: typeof body.id === 'string' ? body.id : '',
    amount: typeof body.amount === 'number' ? body.amount : undefined,
    status:
      body.status === 'pending' || body.status === 'completed' || body.status === 'failed'
        ? body.status
        : undefined,
    payment_method: typeof body.payment_method === 'string' ? body.payment_method : undefined,
    created_at: typeof body.created_at === 'string' ? body.created_at : undefined,
    expires_at:
      body.expires_at === null
        ? null
        : typeof body.expires_at === 'string'
          ? body.expires_at
          : undefined,
    note: body.note === null ? null : typeof body.note === 'string' ? body.note : undefined,
    invoice_number:
      body.invoice_number === null
        ? null
        : typeof body.invoice_number === 'string'
          ? body.invoice_number
          : undefined,
  });
  res.status(result.ok ? 200 : result.status).json(result);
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
    adminId: auth.caller.userId,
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

app.post('/api/admin/users/delete', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const result = await deleteAdminUser({
    adminId: auth.caller.userId,
    userId: body.userId,
    email: body.email,
  });
  res.status(result.status).json(result);
});

app.delete('/api/admin/users/:userId', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const result = await deleteAdminUser({
    adminId: auth.caller.userId,
    userId: req.params.userId,
    email: typeof req.query.email === 'string' ? req.query.email : undefined,
  });
  res.status(result.status).json(result);
});

app.get('/api/admin/users/credit-grants', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const rawLimit = Number(req.query.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(300, Math.floor(rawLimit)) : 120;
  await hydrateCreditRateFromSupabase();
  const data = await listAdminCreditGrants(limit);
  res.json(data);
});

app.post('/api/admin/users/credit-grants/delete', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const result = await deleteAdminCreditTransaction({
    transactionId: body.transactionId ?? body.id,
    userId: body.userId,
    createdAt: body.createdAt,
    creditDelta: body.creditDelta,
  });
  res.status(result.status).json(result);
});

app.delete('/api/admin/users/credit-grants/:id', async (req, res) => {
  const auth = await isCallerAuthorizedAdmin(req.headers);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const result = await deleteAdminCreditTransaction({
    transactionId: req.params.id,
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

app.get('/api/telegram/user-link', async (req, res) => {
  const caller = await verifyCallerIdentity(req.headers);
  if (!caller.authenticated || !caller.userId) {
    res.status(401).json({ ok: false, error: 'Authentication required.' });
    return;
  }
  const headerEmailRaw = req.headers['x-user-email'];
  const headerEmail = Array.isArray(headerEmailRaw) ? headerEmailRaw[0] : headerEmailRaw;
  const resolvedEmail =
    (caller.email || (typeof headerEmail === 'string' ? headerEmail : '')).trim().toLowerCase() || null;
  const chatId = getLinkedUserTelegramChatId({ userId: caller.userId, email: resolvedEmail });
  const snap = getSafeTelegramBotSnapshot();
  const botUsername = snap.config.botUsername.replace(/^@/, '') || 'edukh_ai_bot';
  const encodedEmail = resolvedEmail ? Buffer.from(resolvedEmail, 'utf8').toString('base64url') : '';
  const deepLink = encodedEmail
    ? `https://t.me/${botUsername}?start=link_${encodedEmail}`
    : `https://t.me/${botUsername}`;
  res.json({
    ok: true,
    linked: Boolean(chatId),
    chatIdMask: chatId ? maskSecretToken(chatId) : null,
    botUsername,
    deepLink,
  });
});

app.post('/api/telegram/user-link', async (req, res) => {
  const caller = await verifyCallerIdentity(req.headers);
  if (!caller.authenticated || !caller.userId) {
    res.status(401).json({ ok: false, error: 'Authentication required.' });
    return;
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const rawChatId = typeof body.chatId === 'string' ? body.chatId.trim() : '';
  const headerEmailRaw = req.headers['x-user-email'];
  const headerEmail = Array.isArray(headerEmailRaw) ? headerEmailRaw[0] : headerEmailRaw;
  const resolvedEmail =
    (caller.email || (typeof headerEmail === 'string' ? headerEmail : '')).trim().toLowerCase() || null;
  const linked = linkUserTelegramChat({
    chatId: rawChatId,
    userId: caller.userId,
    email: resolvedEmail,
  });
  if (!linked.ok) {
    res.status(400).json({ ok: false, error: 'Please enter a valid Telegram Chat ID.' });
    return;
  }
  void sendUserTelegramNotification({
    chatId: linked.chatId,
    userId: caller.userId,
    email: resolvedEmail,
    text: `✅ ភ្ជាប់គណនី EDU ជាមួយ Telegram ជោគជ័យ!\nរាល់ការអនុម័ត ឬបដិសេធការទូទាត់របស់អ្នក នឹងផ្ញើជូនដំណឹងមកទីនេះ។`,
  });
  res.json({
    ok: true,
    linked: true,
    chatIdMask: maskSecretToken(linked.chatId),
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
  res.json({ ok: true, reply });
});

app.get('/api/telegram/notifications', async (req, res) => {
  setNoCacheHeaders(res);
  const caller = await verifyCallerIdentity(req.headers);
  if (!caller.authenticated || !caller.userId) {
    res.status(401).json({ ok: false, error: 'Authentication required.' });
    return;
  }
  const headerEmailRaw = req.headers['x-user-email'];
  const headerEmail = Array.isArray(headerEmailRaw) ? headerEmailRaw[0] : headerEmailRaw;
  const result = listUserNotificationsForOwner({
    userId: caller.userId,
    userEmail: caller.email || (typeof headerEmail === 'string' ? headerEmail : null),
  });
  res.json(result);
});

app.post('/api/telegram/notifications/read', async (req, res) => {
  const caller = await verifyCallerIdentity(req.headers);
  if (!caller.authenticated || !caller.userId) {
    res.status(401).json({ ok: false, error: 'Authentication required.' });
    return;
  }
  const headerEmailRaw = req.headers['x-user-email'];
  const headerEmail = Array.isArray(headerEmailRaw) ? headerEmailRaw[0] : headerEmailRaw;
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const notificationIds = Array.isArray(body.notificationIds)
    ? body.notificationIds.filter((id): id is string => typeof id === 'string')
    : undefined;
  const result = await markUserNotificationsReadForOwner({
    userId: caller.userId,
    userEmail: caller.email || (typeof headerEmail === 'string' ? headerEmail : null),
    notificationIds,
  });
  res.json(result);
});

app.get('/api/hero-slides', async (_req, res) => {
  setNoCacheHeaders(res);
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
  express.raw({
    type: ['image/*', 'video/*', 'application/octet-stream'],
    limit: '21mb',
  }),
  async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const buffer = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buffer || buffer.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'Empty file upload.',
        errorKm: 'ឯកសារទទេ ឬមិនអាចអានបានទេ។',
      });
      return;
    }
    const rawFileNameHeader = req.headers['x-file-name'];
    const rawFileName = Array.isArray(rawFileNameHeader)
      ? rawFileNameHeader[0]
      : rawFileNameHeader || 'upload.bin';
    let decodedName = 'upload.bin';
    try {
      decodedName = decodeURIComponent(String(rawFileName));
    } catch {
      decodedName = String(rawFileName);
    }
    const rawKindHeader = req.headers['x-media-kind'];
    const rawKind = Array.isArray(rawKindHeader) ? rawKindHeader[0] : rawKindHeader;
    const expectedKind =
      rawKind === 'image' || rawKind === 'video' ? rawKind : 'any';
    const mimeType = typeof req.headers['content-type'] === 'string'
      ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
      : '';
    const outcome = await validateAndStoreHeroMedia({
      buffer,
      fileName: decodedName,
      mimeType,
      expectedKind,
    });
    res.status(outcome.status).json(outcome);
  }
);

app.get('/api/hero-media/:filename', (req, res) => {
  const filePath = resolveSafeHeroMediaFilePath(String(req.params.filename || ''));
  if (!filePath) {
    res.status(404).json({ ok: false, error: 'Media file not found.' });
    return;
  }
  const lower = filePath.toLowerCase();
  const contentType = lower.endsWith('.mp4')
    ? 'video/mp4'
    : lower.endsWith('.png')
      ? 'image/png'
      : lower.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
  res.setHeader('Content-Type', contentType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(filePath);
});

app.post('/api/telegram/webhook', async (req, res) => {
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
        const r = await approveManualVerificationCase({
          caseId,
          actor,
          channel: 'telegram_bot',
        });
        if (!r.ok) return { ok: false, message: r.error };
        if (!r.alreadyProcessed) {
          void notifyUserPaymentTelegram({
            userId: r.case.userId,
            userEmail: r.case.userEmail,
            tranId: r.tranId,
            caseId: r.caseId,
            status: 'approved',
            amountUsd: r.case.amountUsd,
            currency: r.case.currency,
            credits: r.creditsAdded,
          });
        }
        return {
          ok: true,
          message: r.alreadyProcessed
            ? `Case ${caseId} was already approved (${r.tranId}).`
            : `Approved ${caseId} (${r.tranId}) · +${r.creditsAdded} Credits added.`,
        };
      }
      const r = await rejectManualVerificationCase({
        caseId,
        actor,
        channel: 'telegram_bot',
        reason: reason || 'Rejected by admin via Telegram',
      });
      if (!r.ok) return { ok: false, message: r.error };
      if (!r.alreadyProcessed) {
        void notifyUserPaymentTelegram({
          userId: r.case.userId,
          userEmail: r.case.userEmail,
          tranId: r.tranId,
          caseId: r.caseId,
          status: 'rejected',
          amountUsd: r.case.amountUsd,
          currency: r.case.currency,
          reason: r.reason,
        });
      }
      return {
        ok: true,
        message: `Rejected ${caseId} (${r.tranId}): ${r.reason}`,
      };
    },
  });
  res.json(outcome);
});

app.post('/api/media/inspect', async (req, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const url = typeof body.url === 'string' ? body.url : '';
  try {
    const outcome = await inspectMediaLink(url);
    res.status(outcome.ok ? 200 : outcome.status).json(outcome);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to inspect media link.',
    });
  }
});

app.get('/api/media/download', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const mode = typeof req.query.mode === 'string' ? req.query.mode : undefined;
  const quality = typeof req.query.quality === 'string' ? req.query.quality : undefined;
  const audioFormat = typeof req.query.audioFormat === 'string' ? req.query.audioFormat : undefined;
  const title = typeof req.query.title === 'string' ? req.query.title : undefined;
  await streamMediaDownload({ rawUrl, mode, quality, audioFormat, title }, res);
});

app.get('/api/media/thumbnail', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const title = typeof req.query.title === 'string' ? req.query.title : undefined;
  await proxyMediaThumbnail(rawUrl, title, res);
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
