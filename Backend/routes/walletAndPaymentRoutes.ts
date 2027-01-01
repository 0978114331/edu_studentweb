import express, { Router } from 'express';
import {
  getAuthoritativeAdminSettings,
  verifyCallerIdentity,
} from '../adminSettingsStore.ts';
import { PAYLOAD_LIMITS, RATE_LIMIT_TIERS } from '../../Server/config/securityConfig.ts';
import { createTieredRateLimitMiddleware } from '../../Server/middleware/rateLimiter.ts';
import { captureWebhookRawBody } from '../../Server/middleware/requestGuards.ts';
import { publishPaymentEvent, subscribePaymentEvents } from '../paymentEvents.ts';
import { getGatewayReadiness } from '../paymentGateway.ts';
import {
  buildPaymentReviewKeyboard,
  sendAdminTelegramAlertWithMarkup,
  sendAdminTelegramPhoto,
} from '../telegramBotStore.ts';
import type { RawBodyRequest } from '../types/http.ts';
import { emitUserNotificationEvent, safeHttpStatus } from '../utils/httpUtils.ts';
import {
  changeUserPasswordInStore,
  checkBakongStatusForOwner,
  consumeProToolAtomically,
  createPendingPayment,
  getPaymentStatusForOwner,
  getPublicToolCatalog,
  getPublicToolCatalogAsync,
  getWalletSummaryAsync,
  submitManualVerificationForOwner,
  updateUserPreferences,
  verifyAndSettlePayment,
  verifyPaymentActiveForOwner,
  verifySandboxPaymentForOwner,
} from '../walletStore.ts';
import {
  handleStatelessBakongWebhook,
  handleStatelessPaymentWebhook,
  handleStatelessPayWayWebhook,
  logWebhookEvent,
  setNoCacheHeaders,
} from '../webhookService.ts';

export function createWalletAndPaymentRouter(isProd: boolean): Router {
  const router = Router();

  const authRateLimit = createTieredRateLimitMiddleware({ tier: RATE_LIMIT_TIERS.auth });
  const walletRateLimit = createTieredRateLimitMiddleware({ tier: RATE_LIMIT_TIERS.wallet });
  const paymentRateLimit = createTieredRateLimitMiddleware({
    tier: RATE_LIMIT_TIERS.payments,
    skip: (req) =>
      req.path === '/api/payments/events' ||
      req.path.includes('/webhook') ||
      req.path.includes('/payway/callback'),
  });

  router.use(['/api/wallet', '/api/tools/use'], walletRateLimit);
  router.use(['/api/payments', '/api/bakong'], paymentRateLimit);

  router.get('/api/wallet/tools', async (_req, res) => {
    try {
      const settings = await getAuthoritativeAdminSettings();
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getPublicToolCatalogAsync(settings));
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.json(getPublicToolCatalog());
    }
  });

  router.get('/api/wallet/me', async (req, res) => {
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

  router.patch('/api/wallet/settings', async (req, res) => {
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

  router.post('/api/wallet/change-password', authRateLimit, async (req, res) => {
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
      const settings = body.toolSlug ? await getAuthoritativeAdminSettings() : undefined;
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
        settings,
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

  router.post('/api/payments/initiate', handleInitiatePayment);
  router.post('/api/payments/create', handleInitiatePayment);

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
      const md5 =
        (Array.isArray(rawMd5) ? String(rawMd5[0] || '') : typeof rawMd5 === 'string' ? rawMd5 : '').trim() ||
        undefined;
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

  router.get('/api/payments/status/:tranId', handleGetPaymentStatus);
  router.get('/api/payments/:tranId/status', handleGetPaymentStatus);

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

  router.get('/api/bakong/check-status', handleBakongStatusCheck);
  router.post('/api/bakong/check-status', handleBakongStatusCheck);
  router.post('/api/bakong/verify-payment', handleBakongStatusCheck);

  router.post(
    '/api/payments/webhook',
    express.urlencoded({ extended: false, limit: PAYLOAD_LIMITS.webhookUrlEncoded, verify: captureWebhookRawBody }),
    async (req, res) => {
      setNoCacheHeaders(res);
      try {
        const result = await handleStatelessPaymentWebhook({
          eventType: 'payment_webhook',
          headers: req.headers,
          body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
          query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
          rawBody: (req as RawBodyRequest).rawBody,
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

  router.post(
    '/api/payments/payway/callback',
    express.urlencoded({ extended: false, limit: PAYLOAD_LIMITS.webhookUrlEncoded }),
    handlePayWayCallback
  );
  router.get('/api/payments/payway/callback', handlePayWayCallback);

  router.post(
    '/api/webhooks/payway',
    express.urlencoded({ extended: false, limit: PAYLOAD_LIMITS.webhookUrlEncoded, verify: captureWebhookRawBody }),
    async (req, res) => {
      setNoCacheHeaders(res);
      try {
        const result = await handleStatelessPayWayWebhook({
          provider: 'payway',
          eventType: 'payway_webhook',
          headers: req.headers,
          body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
          query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
          rawBody: (req as RawBodyRequest).rawBody,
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

  router.post(
    '/api/webhooks/bakong',
    express.urlencoded({ extended: false, limit: PAYLOAD_LIMITS.webhookUrlEncoded, verify: captureWebhookRawBody }),
    async (req, res) => {
      setNoCacheHeaders(res);
      try {
        const result = await handleStatelessBakongWebhook({
          provider: 'bakong',
          eventType: 'bakong_webhook',
          headers: req.headers,
          body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
          query: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
          rawBody: (req as RawBodyRequest).rawBody,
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

  router.post('/api/payments/:uniquePaymentId/verify-sandbox', async (req, res) => {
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

  router.post('/api/payments/:tranId/verify-now', async (req, res) => {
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

  router.post('/api/payments/:tranId/manual-verify', async (req, res) => {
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

  router.get('/api/payments/events', async (req, res) => {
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

  router.post('/api/tools/use', async (req, res) => {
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
      const settings = await getAuthoritativeAdminSettings();
      const result = await consumeProToolAtomically({
        userId: caller.userId,
        toolSlug,
        accountName: Array.isArray(accountNameHeader) ? accountNameHeader[0] : accountNameHeader,
        email: Array.isArray(emailHeader) ? emailHeader[0] : emailHeader,
        bearerToken: caller.bearerToken,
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

  return router;
}
