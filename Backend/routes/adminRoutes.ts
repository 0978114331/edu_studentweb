import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import express, { Router } from 'express';
import { normalizeAdminToolSettings } from '../../Frontend/lib/toolPermissions.ts';
import {
  getAuthoritativeAdminSettings,
  isCallerAuthorizedAdmin,
  saveLocalAdminSettings,
  syncAdminSettingsToSupabase,
} from '../adminSettingsStore.ts';
import { PAYLOAD_LIMITS, RATE_LIMIT_TIERS } from '../../Server/config/securityConfig.ts';
import {
  parseHeroSlidesJson,
  validateHeroMediaDescriptor,
  validateHeroMediaMagicBytes,
} from '../heroSlidesServer.ts';
import { createTieredRateLimitMiddleware } from '../../Server/middleware/rateLimiter.ts';
import { publishPaymentEvent } from '../paymentEvents.ts';
import {
  clearSystemAlerts,
  getSystemAlertsSnapshot,
  markSystemAlertsRead,
  type SystemAlertCategory,
} from '../systemAlertsStore.ts';
import { emitUserNotificationEvent, safeHttpStatus } from '../utils/httpUtils.ts';
import {
  adminManageUserProAndCreditsInStore,
  approveManualVerificationCase,
  confirmAdminPurchaseById,
  confirmPendingPaymentByAdmin,
  deleteAdminCreditGrant,
  deleteAdminPayments,
  deleteAdminPurchasesByIds,
  deleteAdminUserFromStore,
  getAdminCreditGrants,
  getAdminPaymentRecordAsync,
  getAdminPaymentsAndAlertsAsync,
  getAdminUserWalletsAsync,
  getCreditPerUsd,
  getManualCaseReceiptImageAsync,
  getManualGrantAuditLogs,
  grantManualEntitlement,
  invalidateServerToolsCatalogCache,
  markAdminAlertsRead,
  recheckPaymentByAdmin,
  rejectManualVerificationCase,
  rejectPendingPaymentByAdmin,
  sendAdminUserNotification,
  setAdminCreditExpiryDays,
  setAdminCreditPerUsd,
  updateAdminPaymentByAdmin,
  updateBankReceivingInfo,
} from '../walletStore.ts';

export function createAdminRouter(isProd: boolean): Router {
  const router = Router();
  const adminRateLimit = createTieredRateLimitMiddleware({ tier: RATE_LIMIT_TIERS.admin });

  const heroDataRoot = process.env.VERCEL
    ? '/tmp/edu-data'
    : path.join(process.cwd(), '.data');
  const heroSlidesFilePath = path.join(heroDataRoot, 'hero-slides.json');
  const heroMediaDir = path.join(heroDataRoot, 'hero-media');

  router.use('/api/admin', adminRateLimit);

  router.get('/api/admin/tool-settings', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error, code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN' });
      return;
    }
    const settings = await getAuthoritativeAdminSettings(true);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ settings });
  });

  router.post('/api/admin/tool-settings', async (req, res) => {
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
    invalidateServerToolsCatalogCache();
    if (auth.caller.bearerToken) {
      await syncAdminSettingsToSupabase(saved, auth.caller.bearerToken);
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

  router.get('/api/admin/payments', async (req, res) => {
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

  router.get('/api/admin/payments/record', async (req, res) => {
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

  router.post('/api/admin/payments/recheck', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const tranId =
        typeof body.tranId === 'string'
          ? body.tranId.trim()
          : typeof body.tran_id === 'string'
            ? body.tran_id.trim()
            : '';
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

  router.post('/api/admin/payments/confirm', async (req, res) => {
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

  router.post('/api/admin/payments/reject', async (req, res) => {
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

  router.post('/api/admin/payments/notify-user', async (req, res) => {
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

  router.patch('/api/admin/payments/:tranId', handleAdminUpdatePayment);
  router.post('/api/admin/payments/update', handleAdminUpdatePayment);

  router.post('/api/admin/payments/delete', async (req, res) => {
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

  router.post('/api/admin/purchases/delete', async (req, res) => {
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

  router.post('/api/admin/purchases/confirm', async (req, res) => {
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

  router.post('/api/admin/alerts/read', async (req, res) => {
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

  router.get('/api/admin/manual-grant', async (req, res) => {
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

  router.post('/api/admin/manual-grant', async (req, res) => {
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

  router.get('/api/admin/manual-cases/:caseId/receipt', async (req, res) => {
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

  router.post('/api/admin/manual-cases/:caseId/approve', async (req, res) => {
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

  router.post('/api/admin/manual-cases/:caseId/reject', async (req, res) => {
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

  router.post('/api/admin/credit-rate', handleAdminCreditRate);
  router.post('/api/admin/wallet/rate', handleAdminCreditRate);

  router.post('/api/admin/wallet/expiry', async (req, res) => {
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

  router.get('/api/admin/users/wallets', async (req, res) => {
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

  router.post('/api/admin/users/manage', async (req, res) => {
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

  router.post('/api/admin/users/delete', handleAdminDeleteUser);
  router.delete('/api/admin/users/:userId', handleAdminDeleteUser);

  router.get('/api/admin/users/credit-grants', async (req, res) => {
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

  router.post('/api/admin/users/credit-grants/delete', async (req, res) => {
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

  router.post('/api/admin/bank-info', handleSaveBankInfo);
  router.patch('/api/admin/bank-info', handleSaveBankInfo);

  router.post('/api/admin/hero-slides', async (req, res) => {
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

  router.post(
    '/api/admin/hero-slides/upload',
    express.raw({ type: ['video/*', 'image/*', 'application/octet-stream'], limit: PAYLOAD_LIMITS.heroRawUpload }),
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

  router.get('/api/admin/system-alerts', async (req, res) => {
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

  router.post('/api/admin/system-alerts/read', async (req, res) => {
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

  router.post('/api/admin/system-alerts/clear', async (req, res) => {
    const auth = await isCallerAuthorizedAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, ...clearSystemAlerts() });
  });

  return router;
}
