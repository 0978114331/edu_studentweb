import type { ServerResponse } from 'node:http';
import {
  getGatewayReadiness,
  isExplicitLiveProvider,
  isLiveGatewayConfigured,
} from './paymentGateway.ts';
import {
  hasConfiguredWebhookSecret,
  processVerifiedPaymentWebhook,
  verifyAndSettlePayment,
  verifyWebhookSignature,
} from './walletStore.ts';

const SENSITIVE_KEY_PATTERN =
  /^(hash|api[_-]?key|token|access[_-]?token|refresh[_-]?token|secret|password|authorization|x-webhook-signature|signature|cookie|set-cookie|client[_-]?secret|service[_-]?role[_-]?key)$/i;

const MAX_REDACT_DEPTH = 5;
const MAX_ARRAY_ITEMS = 50;
const MAX_STRING_LENGTH = 2000;

export interface WebhookLogEntry {
  provider: string;
  tranId?: string | null;
  eventType: string;
  signatureValid?: boolean | null;
  outcome: string;
  httpStatus: number;
  payload?: unknown;
  errorMessage?: string | null;
}

export interface WebhookRouteInput {
  provider?: string;
  eventType?: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
  query: Record<string, unknown>;
  rawBody?: Buffer;
}

export interface WebhookRouteOutput {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Applies strict no-cache headers for payment verification & status endpoints
 * so browsers, CDNs, and proxies never serve a stale PENDING status.
 */
export function setNoCacheHeaders(res: ServerResponse): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

/**
 * Deeply clones and redacts sensitive fields from webhook payloads before logging.
 */
export function redactWebhookData(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}...[truncated]` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= MAX_REDACT_DEPTH) return '[MAX_DEPTH]';

  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((item) => redactWebhookData(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactWebhookData(v, depth + 1);
      }
    }
    return out;
  }

  return String(value);
}

function getSupabaseServiceEnv(): { url: string; serviceKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
}

/**
 * Safely logs webhook receipts, outcomes, and errors with secret redaction.
 * Persists best-effort to public.payment_webhook_logs when Supabase service key is configured.
 * Never throws so logging failures cannot break payment settlement or crash the server.
 */
export async function logWebhookEvent(entry: WebhookLogEntry): Promise<void> {
  let sanitizedPayload: Record<string, unknown> | null = null;
  try {
    if (entry.payload !== undefined) {
      const redacted = redactWebhookData(entry.payload);
      sanitizedPayload =
        redacted && typeof redacted === 'object' && !Array.isArray(redacted)
          ? (redacted as Record<string, unknown>)
          : { value: redacted };
    }
  } catch {
    sanitizedPayload = { error: 'payload_redaction_failed' };
  }

  const safeError = entry.errorMessage ? String(entry.errorMessage).slice(0, 500) : null;
  const logRecord = {
    provider: String(entry.provider || 'payway').slice(0, 40),
    tran_id: entry.tranId ? String(entry.tranId).slice(0, 128) : null,
    event_type: String(entry.eventType || 'webhook').slice(0, 64),
    signature_valid: typeof entry.signatureValid === 'boolean' ? entry.signatureValid : null,
    outcome: String(entry.outcome || 'received').slice(0, 64),
    http_status: Number.isFinite(entry.httpStatus) ? entry.httpStatus : null,
    sanitized_payload: sanitizedPayload,
    error_message: safeError,
  };

  try {
    const serialized = JSON.stringify({
      scope: 'payment_webhook',
      at: new Date().toISOString(),
      ...logRecord,
    });
    if (entry.httpStatus >= 500 || entry.outcome === 'error') {
      console.error(serialized);
    } else {
      console.log(serialized);
    }
  } catch {
    // Never let logging errors affect webhook execution
  }

  const supa = getSupabaseServiceEnv();
  if (!supa) return;

  try {
    await fetch(`${supa.url}/rest/v1/payment_webhook_logs`, {
      method: 'POST',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(logRecord),
      signal: AbortSignal.timeout(3500),
    });
  } catch {
    // Best-effort audit log insert; never break payment webhook responses
  }
}

export function extractTranIdFromWebhookPayload(
  body: Record<string, unknown>,
  query: Record<string, unknown>
): string {
  return String(
    body.tran_id ??
      body.tranId ??
      body.unique_payment_id ??
      body.uniquePaymentId ??
      body.reference ??
      body.orderId ??
      query.tran_id ??
      query.tranId ??
      query.unique_payment_id ??
      query.reference ??
      query.orderId ??
      ''
  ).trim();
}

/**
 * Stateless webhook processor shared by POST /api/webhooks/payway.
 * Never trusts client-supplied status/amount directly: requires either a valid
 * HMAC-SHA256 webhook signature or live server-to-server gateway verification.
 */
export async function handleStatelessPayWayWebhook(
  input: WebhookRouteInput
): Promise<WebhookRouteOutput> {
  const provider = input.provider || 'payway';
  const eventType = input.eventType || 'payway_webhook';
  const body = input.body && typeof input.body === 'object' ? input.body : {};
  const query = input.query && typeof input.query === 'object' ? input.query : {};
  const tranId = extractTranIdFromWebhookPayload(body, query);
  const rawSigHeader = input.headers['x-webhook-signature'];
  const signature = Array.isArray(rawSigHeader) ? rawSigHeader[0] : rawSigHeader;
  const payloadForLog = {
    body,
    query,
    hasSignatureHeader: Boolean(signature),
  };

  try {
    const secretConfigured = hasConfiguredWebhookSecret();
    const hasValidSignature = Boolean(
      secretConfigured && input.rawBody && verifyWebhookSignature(input.rawBody, signature)
    );

    if (hasValidSignature) {
      const result = await processVerifiedPaymentWebhook(body);
      const outcome = result.alreadyProcessed
        ? 'duplicate_blocked'
        : result.code === 'CREDITED'
          ? 'credited'
          : result.code === 'FAILED_RECORDED'
            ? 'failed'
            : String(result.code || 'processed').toLowerCase();

      await logWebhookEvent({
        provider,
        tranId: result.tran_id || tranId || null,
        eventType,
        signatureValid: true,
        outcome,
        httpStatus: result.status,
        payload: payloadForLog,
      });

      return {
        status: result.status,
        body: {
          ...result,
          alreadyProcessed: Boolean(result.alreadyProcessed),
        },
      };
    }

    if (signature && secretConfigured) {
      await logWebhookEvent({
        provider,
        tranId: tranId || null,
        eventType,
        signatureValid: false,
        outcome: 'invalid_signature',
        httpStatus: 401,
        payload: payloadForLog,
        errorMessage: 'Invalid x-webhook-signature header.',
      });
      return {
        status: 401,
        body: {
          ok: false,
          code: 'INVALID_SIGNATURE',
          error: 'Invalid webhook signature.',
        },
      };
    }

    if (!tranId) {
      await logWebhookEvent({
        provider,
        tranId: null,
        eventType,
        signatureValid: signature ? false : null,
        outcome: 'invalid_payload',
        httpStatus: 400,
        payload: payloadForLog,
        errorMessage: 'tran_id is required.',
      });
      return {
        status: 400,
        body: {
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: 'tran_id is required.',
        },
      };
    }

    if (isLiveGatewayConfigured()) {
      const result = await verifyAndSettlePayment({
        tranId,
        allowGatewayQuery: true,
      });
      const outcome = result.alreadyProcessed
        ? 'duplicate_blocked'
        : result.code === 'CREDITED'
          ? 'credited'
          : result.code === 'FAILED_RECORDED'
            ? 'failed'
            : String(result.paymentStatus || result.code || 'pending').toLowerCase();

      await logWebhookEvent({
        provider,
        tranId: result.tran_id || tranId,
        eventType,
        signatureValid: null,
        outcome,
        httpStatus: result.status,
        payload: payloadForLog,
        errorMessage: result.verificationError ?? null,
      });

      return {
        status: result.status,
        body: {
          ...result,
          alreadyProcessed: Boolean(result.alreadyProcessed),
        },
      };
    }

    if (isExplicitLiveProvider()) {
      const readiness = getGatewayReadiness();
      const message =
        readiness.message ||
        `${readiness.provider} verification credentials are not configured on the server.`;
      await logWebhookEvent({
        provider: readiness.provider,
        tranId,
        eventType,
        signatureValid: null,
        outcome: 'gateway_not_configured',
        httpStatus: 503,
        payload: payloadForLog,
        errorMessage: message,
      });
      return {
        status: 503,
        body: {
          ok: false,
          code: 'GATEWAY_NOT_CONFIGURED',
          provider: readiness.provider,
          missingEnvVars: readiness.missingEnvVars,
          error: message,
        },
      };
    }

    await logWebhookEvent({
      provider,
      tranId,
      eventType,
      signatureValid: false,
      outcome: 'invalid_signature',
      httpStatus: 401,
      payload: payloadForLog,
      errorMessage: 'Invalid or missing webhook signature.',
    });
    return {
      status: 401,
      body: {
        ok: false,
        code: 'INVALID_SIGNATURE',
        error: 'Invalid or missing webhook signature.',
      },
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Unable to process payment webhook.';
    await logWebhookEvent({
      provider,
      tranId: tranId || null,
      eventType,
      signatureValid: null,
      outcome: 'error',
      httpStatus: 500,
      payload: payloadForLog,
      errorMessage,
    });
    return {
      status: 500,
      body: {
        ok: false,
        code: 'WEBHOOK_ERROR',
        error: errorMessage,
      },
    };
  }
}
