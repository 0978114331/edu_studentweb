import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyCallerIdentity } from '../../_lib/adminSettingsStore';
import { createRateLimiter, extractClientIp } from '../../_lib/rateLimit';
import { applyCorsHeaders, applySecurityHeaders, sanitizeClientError } from '../../_lib/security';
import { getPaymentStatusForOwner } from '../../_lib/walletStore';

const statusRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });

interface VercelIncomingMessage extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
}

function sendJson(res: ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.end(JSON.stringify(body));
}

function firstQueryValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return String(value[0] || '').trim();
  return String(value || '').trim();
}

function extractReferenceAndMd5(req: VercelIncomingMessage): {
  reference: string;
  md5: string;
} {
  let reference = firstQueryValue(req.query?.reference) || firstQueryValue(req.query?.tranId);
  let md5 = firstQueryValue(req.query?.md5) || firstQueryValue(req.query?.qr_md5);

  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    if (!reference) {
      const match =
        parsed.pathname.match(/\/api\/payments\/status\/([^/?#]+)/i) ||
        parsed.pathname.match(/\/api\/payments\/([^/?#]+)\/status/i);
      if (match?.[1]) {
        reference = decodeURIComponent(match[1]).trim();
      }
    }
    if (!md5) {
      md5 = (parsed.searchParams.get('md5') || parsed.searchParams.get('qr_md5') || '').trim();
    }
    if (!reference) {
      reference = (
        parsed.searchParams.get('reference') ||
        parsed.searchParams.get('tranId') ||
        parsed.searchParams.get('tran_id') ||
        ''
      ).trim();
    }
  } catch {
    // Keep already extracted values if URL parsing fails
  }

  return { reference, md5 };
}

export default async function handler(
  req: VercelIncomingMessage,
  res: ServerResponse
): Promise<void> {
  applySecurityHeaders(res, { isApiRoute: true, noStore: true });
  applyCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    sendJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method Not Allowed' });
    return;
  }

  const ip = extractClientIp(req.headers, req.socket?.remoteAddress);
  const verdict = statusRateLimiter.check(ip);
  res.setHeader('X-RateLimit-Remaining', String(verdict.remaining));
  if (!verdict.allowed) {
    res.setHeader('Retry-After', String(verdict.resetAfterSec));
    sendJson(res, 429, {
      ok: false,
      code: 'RATE_LIMITED',
      error: `Too many requests. Please wait ${verdict.resetAfterSec}s before trying again.`,
    });
    return;
  }

  try {
    const caller = await verifyCallerIdentity(req.headers);
    if (!caller.authenticated || !caller.userId) {
      sendJson(res, 401, {
        ok: false,
        code: 'UNAUTHORIZED',
        error: 'Authentication required.',
      });
      return;
    }

    const { reference, md5 } = extractReferenceAndMd5(req);
    if (!reference && !md5) {
      sendJson(res, 400, {
        ok: false,
        code: 'INVALID_TRAN_ID',
        status: 'PENDING',
        paymentStatus: 'PENDING',
        credited: false,
        error: 'Payment reference or md5 is required.',
      });
      return;
    }

    const result = await getPaymentStatusForOwner({
      userId: caller.userId,
      tranId: reference || undefined,
      md5: md5 || undefined,
    });

    if (result.code === 'FORBIDDEN') {
      sendJson(res, 403, {
        ok: false,
        code: 'FORBIDDEN',
        error: result.message || 'You can only check status for your own payment.',
      });
      return;
    }

    // Never return 404 while polling if the payment record has not yet synced across serverless instances
    if (result.code === 'PAYMENT_NOT_FOUND') {
      console.warn(
        JSON.stringify({
          scope: 'payment_status',
          outcome: 'record_not_found',
          tranId: reference || null,
          md5Prefix: md5 ? md5.slice(0, 8) : null,
        })
      );
      sendJson(res, 200, {
        ok: true,
        code: 'PENDING',
        status: 'PENDING',
        paymentStatus: 'PENDING',
        diagnosticCode: 'RECORD_NOT_FOUND',
        credited: false,
        alreadyProcessed: false,
        tran_id: reference || undefined,
        md5: md5 || null,
        message:
          'Payment record was not found in the server database. Verify Supabase migrations and SUPABASE_SERVICE_ROLE_KEY.',
      });
      return;
    }

    const normalizedPaymentStatus = result.paymentStatus ?? 'PENDING';
    const isPaid = normalizedPaymentStatus === 'PAID';
    const httpStatus = result.status >= 400 && result.status !== 404 ? result.status : 200;

    sendJson(res, httpStatus, {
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
    sendJson(res, 500, {
      ok: false,
      code: 'PAYMENT_STATUS_ERROR',
      error: sanitizeClientError(err, 'Unable to check payment status.'),
    });
  }
}
