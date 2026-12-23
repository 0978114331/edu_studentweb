import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pushSystemAndTelegramAlert } from '../_lib/systemAlertsStore';
import { reconcilePendingBakongPayments } from '../_lib/walletStore';
import { setNoCacheHeaders } from '../_lib/webhookService';

type VercelRequest = IncomingMessage & {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
};

type VercelResponse = ServerResponse & {
  status: (code: number) => VercelResponse;
  json: (body: unknown) => VercelResponse;
};

function isCronAuthorized(req: VercelRequest): boolean {
  const configured = (process.env.CRON_SECRET || '').trim();
  if (!configured) {
    return process.env.NODE_ENV !== 'production' && !process.env.VERCEL;
  }
  const authHeader = req.headers.authorization;
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!raw || !raw.startsWith('Bearer ')) return false;
  const provided = raw.slice('Bearer '.length).trim();
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(configured, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  setNoCacheHeaders(res);
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Use GET or POST for cron reconciliation.',
    });
  }

  if (!isCronAuthorized(req)) {
    return res.status(401).json({
      ok: false,
      code: 'UNAUTHORIZED',
      error: 'Valid Bearer CRON_SECRET is required.',
    });
  }

  try {
    const rawLimit = Number(
      Array.isArray(req.query?.maxChecks) ? req.query?.maxChecks[0] : req.query?.maxChecks
    );
    const maxChecks = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(25, Math.floor(rawLimit)) : 15;
    const rawWindow = Number(process.env.PAYMENT_RECONCILE_WINDOW_HOURS || 24);
    const windowHours = Number.isFinite(rawWindow) && rawWindow > 0 ? rawWindow : 24;

    const result = await reconcilePendingBakongPayments({
      maxChecks,
      windowHours,
      skipExpired: true,
      onSettled: async (settled) => {
        const tranId = settled.tran_id || settled.payment?.tranId || settled.payment?.uniquePaymentId || 'payment';
        const amountUsd = settled.payment?.amountUsd ?? 0;
        const currency = settled.payment?.currency ?? 'USD';
        const creditsAdded = settled.creditsAdded ?? 0;
        const userId = settled.payment?.userId ?? 'unknown';
        await pushSystemAndTelegramAlert({
          category: 'payment',
          severity: 'info',
          title: 'Payment reconciled by cron',
          message: `Missed webhook recovered for ${tranId} (${currency === 'KHR' ? `${amountUsd.toLocaleString()} KHR` : `$${amountUsd.toFixed(2)}`}, +${creditsAdded.toLocaleString()} credits) for user ${userId}.`,
          source: 'vercel-cron-reconcile',
          dedupeKey: `cron_reconcile_${tranId}`,
          dedupeWindowMs: 60 * 60 * 1000,
        }).catch(() => undefined);
      },
    });

    return res.status(200).json({
      ok: true,
      ...result,
      windowHours,
      ranAt: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      code: 'RECONCILE_ERROR',
      error: err instanceof Error ? err.message : 'Unable to reconcile payments.',
    });
  }
}
