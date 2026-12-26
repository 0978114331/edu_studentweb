import type { ServerResponse } from 'node:http';
import {
  checkBakongTransactionByMd5,
  checkPayWayTransaction,
  getGatewayConfig,
  getGatewayReadiness,
  isExplicitLiveProvider,
} from './paymentGateway.ts';
import { sanitizeClientError } from './security.ts';
import {
  findStoredPaymentSnapshot,
  hasConfiguredWebhookSecret,
  processVerifiedPaymentWebhook,
  recordUnmatchedPaymentReview,
  verifyAndSettlePayment,
  verifyWebhookSignature,
  type WebhookProcessResult,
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

function getNestedDataRecord(body: Record<string, unknown>): Record<string, unknown> {
  const nested = body.data;
  return nested && typeof nested === 'object' && !Array.isArray(nested)
    ? (nested as Record<string, unknown>)
    : {};
}

export function extractTranIdFromWebhookPayload(
  body: Record<string, unknown>,
  query: Record<string, unknown>
): string {
  const data = getNestedDataRecord(body);
  return String(
    body.tran_id ??
      body.tranId ??
      body.tran_no ??
      body.transaction_id ??
      body.transactionId ??
      body.unique_payment_id ??
      body.uniquePaymentId ??
      body.reference ??
      body.referenceId ??
      body.reference_id ??
      body.billNumber ??
      body.bill_number ??
      body.orderId ??
      body.order_id ??
      body.order_no ??
      data.tran_id ??
      data.tranId ??
      data.tran_no ??
      data.transaction_id ??
      data.unique_payment_id ??
      data.reference ??
      data.referenceId ??
      data.reference_id ??
      data.billNumber ??
      data.bill_number ??
      data.orderId ??
      data.order_id ??
      data.order_no ??
      query.tran_id ??
      query.tranId ??
      query.unique_payment_id ??
      query.reference ??
      query.referenceId ??
      query.reference_id ??
      query.billNumber ??
      query.bill_number ??
      query.orderId ??
      query.order_id ??
      ''
  ).trim();
}

export function extractQrMd5FromWebhookPayload(
  body: Record<string, unknown>,
  query: Record<string, unknown>
): string {
  const data = getNestedDataRecord(body);
  return String(
    body.qr_md5 ??
      body.qrMd5 ??
      body.md5 ??
      body.md5_hash ??
      data.qr_md5 ??
      data.qrMd5 ??
      data.md5 ??
      data.md5_hash ??
      query.qr_md5 ??
      query.qrMd5 ??
      query.md5 ??
      ''
  ).trim();
}

export function extractEventIdFromWebhookPayload(
  body: Record<string, unknown>,
  query: Record<string, unknown>,
  headers: Record<string, string | string[] | undefined>
): string {
  const data = getNestedDataRecord(body);
  const hdr = headers['x-webhook-event-id'] ?? headers['x-event-id'] ?? headers['idempotency-key'];
  const headerVal = Array.isArray(hdr) ? hdr[0] : hdr;
  return String(
    body.event_id ??
      body.eventId ??
      body.webhook_id ??
      data.event_id ??
      data.eventId ??
      query.event_id ??
      query.eventId ??
      headerVal ??
      ''
  ).trim();
}

export function extractReferenceCodeFromWebhookPayload(
  body: Record<string, unknown>,
  query: Record<string, unknown>
): string {
  const data = getNestedDataRecord(body);
  return String(
    body.reference_code ??
      body.referenceCode ??
      body.apv ??
      body.bank_ref ??
      body.hash ??
      data.reference_code ??
      data.referenceCode ??
      data.apv ??
      data.hash ??
      query.reference_code ??
      query.referenceCode ??
      ''
  ).trim();
}

function isDuplicateOutcome(result: WebhookProcessResult): boolean {
  const code = String(result.code || '').toUpperCase();
  const message = String(result.message || result.verificationError || '');
  return (
    Boolean(result.alreadyProcessed) ||
    code === 'DUPLICATE_BLOCKED' ||
    code === 'ALREADY_PAID' ||
    code === '23505' ||
    /23505|ALREADY_PAID|duplicate key/i.test(message)
  );
}

function classifyOutcome(result: WebhookProcessResult): string {
  if (isDuplicateOutcome(result)) return 'webhook_duplicate';
  if (result.diagnosticCode === 'PARTIAL_PAYMENT') return 'partial_underpayment';
  if (result.diagnosticCode === 'OVERPAYMENT_REVIEW') return 'overpayment_review';
  if (result.code === 'CREDITED') return 'credited';
  if (result.code === 'FAILED_RECORDED') return 'failed';
  return String(result.paymentStatus || result.code || 'processed').toLowerCase();
}

function buildWebhookResponse(result: WebhookProcessResult): WebhookRouteOutput {
  const duplicate = isDuplicateOutcome(result);
  const httpStatus = duplicate ? 200 : result.status;
  return {
    status: httpStatus,
    body: {
      ...result,
      ok: duplicate ? true : result.ok,
      alreadyProcessed: duplicate ? true : Boolean(result.alreadyProcessed),
      creditsAdded: duplicate ? 0 : (result.creditsAdded ?? 0),
    },
  };
}

function hasPayWayCredentials(): boolean {
  const cfg = getGatewayConfig();
  return Boolean(cfg.paywayMerchantId && cfg.paywayApiKey);
}

function hasBakongCredentials(): boolean {
  const cfg = getGatewayConfig();
  return Boolean(cfg.bakongAccountId && cfg.bakongToken);
}

/**
 * Stateless PayWay webhook processor shared by POST /api/webhooks/payway and POST /api/payments/webhook.
 * Routes confirmations through HMAC-SHA256 signature validation + checkPayWayTransaction(tranId)
 * before calling verifyAndSettlePayment -> settle_payment_atomic.
 */
export async function handleStatelessPayWayWebhook(
  input: WebhookRouteInput
): Promise<WebhookRouteOutput> {
  const provider = 'payway';
  const eventType = input.eventType || 'payway_webhook';
  const body = input.body && typeof input.body === 'object' ? input.body : {};
  const query = input.query && typeof input.query === 'object' ? input.query : {};
  const tranId = extractTranIdFromWebhookPayload(body, query);
  const eventId = extractEventIdFromWebhookPayload(body, query, input.headers);
  const referenceCode = extractReferenceCodeFromWebhookPayload(body, query);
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

    if (signature && (!secretConfigured || !hasValidSignature)) {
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
        signatureValid: hasValidSignature ? true : null,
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

    const paywayReady = hasPayWayCredentials();

    // Live PayWay path: ALWAYS verify server-to-server via checkPayWayTransaction(tranId)
    // before settling via settle_payment_atomic (both signed and unsigned callbacks).
    if (paywayReady) {
      const check = await checkPayWayTransaction(tranId);
      if (!check.verified || check.status === 'PENDING') {
        const snapshot = await findStoredPaymentSnapshot({ tranId });
        const response: WebhookRouteOutput = {
          status: 200,
          body: {
            ok: true,
            code: 'PENDING',
            diagnosticCode: 'PENDING',
            paymentStatus: 'PENDING',
            alreadyProcessed: false,
            tran_id: snapshot?.tranId || tranId,
            creditsAdded: 0,
            message: check.error || 'PayWay transaction is still pending confirmation.',
            verificationError: check.error ?? null,
          },
        };
        await logWebhookEvent({
          provider,
          tranId,
          eventType,
          signatureValid: hasValidSignature ? true : null,
          outcome: 'pending',
          httpStatus: 200,
          payload: payloadForLog,
          errorMessage: check.error ?? null,
        });
        return response;
      }

      const result = await verifyAndSettlePayment({
        tranId,
        trustedWebhookStatus: check.status === 'PAID' ? 'paid' : 'failed',
        trustedWebhookAmount: check.amount ?? undefined,
        trustedWebhookCurrency: check.currency ?? undefined,
        gatewayRef: check.gatewayRef ?? undefined,
        eventId: eventId || undefined,
        referenceCode: check.gatewayRef || referenceCode || undefined,
        verifiedBy: 'WEBHOOK',
        webhookPayload: check.raw ?? body,
        allowGatewayQuery: false,
        logDuplicateAlert: true,
      });

      if (result.code === 'PAYMENT_NOT_FOUND' && check.status === 'PAID') {
        const unmatchedAlert = await recordUnmatchedPaymentReview({
          provider: 'payway',
          tranId,
          amount: check.amount ?? null,
          currency: check.currency ?? 'USD',
          gatewayRef: check.gatewayRef ?? null,
        });
        const unmatchedResponse: WebhookRouteOutput = {
          status: 202,
          body: {
            ok: false,
            status: 202,
            code: 'UNMATCHED_PAYMENT',
            diagnosticCode: 'UNMATCHED_PAYMENT',
            paymentStatus: 'UNDER_REVIEW',
            requiresAdminReview: true,
            alreadyProcessed: false,
            tran_id: tranId,
            amount: check.amount ?? null,
            currency: check.currency ?? 'USD',
            gatewayRef: check.gatewayRef ?? null,
            creditsAdded: 0,
            alert: unmatchedAlert,
            message: 'Verified PayWay payment had no matching order and was flagged for Admin review.',
          },
        };
        await logWebhookEvent({
          provider,
          tranId,
          eventType,
          signatureValid: hasValidSignature ? true : null,
          outcome: 'unmatched_review',
          httpStatus: unmatchedResponse.status,
          payload: payloadForLog,
          errorMessage: result.message ?? 'Unmatched PayWay payment flagged for Admin review.',
        });
        return unmatchedResponse;
      }

      const response = buildWebhookResponse(result);
      await logWebhookEvent({
        provider,
        tranId: result.tran_id || tranId,
        eventType,
        signatureValid: hasValidSignature ? true : null,
        outcome: classifyOutcome(result),
        httpStatus: response.status,
        payload: payloadForLog,
        errorMessage: result.verificationError ?? null,
      });
      return response;
    }

    // Sandbox signed-webhook fallback (only when live PayWay credentials are absent and not explicit live mode).
    if (hasValidSignature && !isExplicitLiveProvider()) {
      const result = await processVerifiedPaymentWebhook({
        ...body,
        tran_id: tranId,
      });
      if (result.code === 'PAYMENT_NOT_FOUND') {
        const rawAmt = Number(body.amount_usd ?? body.amount);
        const unmatchedAlert = await recordUnmatchedPaymentReview({
          provider: 'payway',
          tranId,
          amount: Number.isFinite(rawAmt) ? rawAmt : null,
          currency: typeof body.currency === 'string' ? body.currency : 'USD',
          gatewayRef: typeof body.gateway_ref === 'string' ? body.gateway_ref : null,
        });
        await logWebhookEvent({
          provider,
          tranId,
          eventType,
          signatureValid: true,
          outcome: 'unmatched_review',
          httpStatus: 202,
          payload: payloadForLog,
          errorMessage: result.message ?? 'Unmatched payment flagged for Admin review.',
        });
        return {
          status: 202,
          body: {
            ok: false,
            status: 202,
            code: 'UNMATCHED_PAYMENT',
            diagnosticCode: 'UNMATCHED_PAYMENT',
            paymentStatus: 'UNDER_REVIEW',
            requiresAdminReview: true,
            alreadyProcessed: false,
            tran_id: tranId,
            creditsAdded: 0,
            alert: unmatchedAlert,
            message: 'Verified webhook payment had no matching order and was flagged for Admin review.',
          },
        };
      }
      const response = buildWebhookResponse(result);
      await logWebhookEvent({
        provider,
        tranId: result.tran_id || tranId,
        eventType,
        signatureValid: true,
        outcome: classifyOutcome(result),
        httpStatus: response.status,
        payload: payloadForLog,
      });
      return response;
    }

    if (isExplicitLiveProvider()) {
      const readiness = getGatewayReadiness();
      const message =
        readiness.message ||
        'ABA PayWay verification credentials are not configured on the server.';
      await logWebhookEvent({
        provider: 'payway',
        tranId,
        eventType,
        signatureValid: hasValidSignature ? true : null,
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
          provider: 'payway',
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
    const safeError = sanitizeClientError(err, 'Unable to process payment webhook.');
    await logWebhookEvent({
      provider,
      tranId: tranId || null,
      eventType,
      signatureValid: null,
      outcome: 'error',
      httpStatus: 500,
      payload: payloadForLog,
      errorMessage: err instanceof Error ? err.message : safeError,
    });
    return {
      status: 500,
      body: {
        ok: false,
        code: 'WEBHOOK_ERROR',
        error: safeError,
      },
    };
  }
}

/**
 * Stateless Bakong KHQR webhook processor shared by POST /api/webhooks/bakong and POST /api/payments/webhook.
 * Resolves qr_md5 from payload or stored public.payments row and ALWAYS calls
 * checkBakongTransactionByMd5(qr_md5) before settling via settle_payment_atomic.
 */
export async function handleStatelessBakongWebhook(
  input: WebhookRouteInput
): Promise<WebhookRouteOutput> {
  const provider = 'bakong';
  const eventType = input.eventType || 'bakong_webhook';
  const body = input.body && typeof input.body === 'object' ? input.body : {};
  const query = input.query && typeof input.query === 'object' ? input.query : {};
  const tranId = extractTranIdFromWebhookPayload(body, query);
  const rawMd5 = extractQrMd5FromWebhookPayload(body, query);
  const eventId = extractEventIdFromWebhookPayload(body, query, input.headers);
  const referenceCode = extractReferenceCodeFromWebhookPayload(body, query);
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

    if (signature && (!secretConfigured || !hasValidSignature)) {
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

    const normalizedRawMd5 = rawMd5.trim().toLowerCase();
    const stored = await findStoredPaymentSnapshot({
      tranId: tranId || null,
      md5: normalizedRawMd5 || null,
    });
    const storedMd5 = stored?.qrMd5 ? stored.qrMd5.trim().toLowerCase() : '';
    if (storedMd5 && normalizedRawMd5 && storedMd5 !== normalizedRawMd5) {
      await logWebhookEvent({
        provider,
        tranId: stored?.tranId || stored?.uniquePaymentId || tranId || null,
        eventType,
        signatureValid: hasValidSignature ? true : null,
        outcome: 'invalid_payload',
        httpStatus: 400,
        payload: payloadForLog,
        errorMessage: 'qr_md5 does not match the stored payment record.',
      });
      return {
        status: 400,
        body: {
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: 'qr_md5 does not match the stored payment record.',
        },
      };
    }
    const resolvedTranId = stored?.tranId || stored?.uniquePaymentId || tranId;
    const resolvedMd5 = storedMd5 || normalizedRawMd5 || '';

    const bakongReady = hasBakongCredentials();
    if (!bakongReady) {
      if (hasValidSignature && !isExplicitLiveProvider() && resolvedTranId) {
        const result = await processVerifiedPaymentWebhook({
          ...body,
          tran_id: resolvedTranId,
        });
        if (result.code === 'PAYMENT_NOT_FOUND') {
          const rawAmt = Number(body.amount_usd ?? body.amount);
          const unmatchedAlert = await recordUnmatchedPaymentReview({
            provider: 'bakong',
            tranId: resolvedTranId,
            md5: resolvedMd5 || null,
            amount: Number.isFinite(rawAmt) ? rawAmt : null,
            currency: typeof body.currency === 'string' ? body.currency : 'USD',
            gatewayRef: typeof body.gateway_ref === 'string' ? body.gateway_ref : null,
          });
          await logWebhookEvent({
            provider,
            tranId: resolvedTranId,
            eventType,
            signatureValid: true,
            outcome: 'unmatched_review',
            httpStatus: 202,
            payload: payloadForLog,
            errorMessage: result.message ?? 'Unmatched payment flagged for Admin review.',
          });
          return {
            status: 202,
            body: {
              ok: false,
              status: 202,
              code: 'UNMATCHED_PAYMENT',
              diagnosticCode: 'UNMATCHED_PAYMENT',
              paymentStatus: 'UNDER_REVIEW',
              requiresAdminReview: true,
              alreadyProcessed: false,
              tran_id: resolvedTranId,
              md5: resolvedMd5 || undefined,
              creditsAdded: 0,
              alert: unmatchedAlert,
              message: 'Verified Bakong webhook had no matching order and was flagged for Admin review.',
            },
          };
        }
        const response = buildWebhookResponse(result);
        await logWebhookEvent({
          provider,
          tranId: result.tran_id || resolvedTranId,
          eventType,
          signatureValid: true,
          outcome: classifyOutcome(result),
          httpStatus: response.status,
          payload: payloadForLog,
        });
        return response;
      }

      if (isExplicitLiveProvider()) {
        const readiness = getGatewayReadiness();
        const message =
          readiness.message ||
          'Bakong KHQR verification credentials are not configured on the server.';
        await logWebhookEvent({
          provider,
          tranId: resolvedTranId || null,
          eventType,
          signatureValid: hasValidSignature ? true : null,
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
            provider: 'bakong',
            missingEnvVars: readiness.missingEnvVars,
            error: message,
          },
        };
      }

      await logWebhookEvent({
        provider,
        tranId: resolvedTranId || null,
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
    }

    if (!resolvedMd5) {
      await logWebhookEvent({
        provider,
        tranId: resolvedTranId || null,
        eventType,
        signatureValid: hasValidSignature ? true : null,
        outcome: 'invalid_payload',
        httpStatus: 400,
        payload: payloadForLog,
        errorMessage: 'qr_md5 is required for Bakong verification.',
      });
      return {
        status: 400,
        body: {
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: 'qr_md5 is required for Bakong verification.',
        },
      };
    }

    const check = await checkBakongTransactionByMd5(resolvedMd5);
    if (!check.verified || check.status === 'PENDING') {
      await logWebhookEvent({
        provider,
        tranId: resolvedTranId || null,
        eventType,
        signatureValid: hasValidSignature ? true : null,
        outcome: 'pending',
        httpStatus: 200,
        payload: payloadForLog,
        errorMessage: check.error ?? null,
      });
      return {
        status: 200,
        body: {
          ok: true,
          code: 'PENDING',
          diagnosticCode: check.notFound ? 'BAKONG_NOT_FOUND' : 'PENDING',
          paymentStatus: 'PENDING',
          alreadyProcessed: false,
          tran_id: resolvedTranId || undefined,
          md5: resolvedMd5,
          creditsAdded: 0,
          message:
            check.error ||
            (check.notFound
              ? check.gatewayMessage
                ? `Bakong: ${check.gatewayMessage}${check.errorCode !== undefined && check.errorCode !== null ? ` (errorCode ${check.errorCode})` : ''}.`
                : 'Transaction not yet found on Bakong.'
              : 'Bakong transaction is still pending confirmation.'),
          verificationError: check.error ?? null,
        },
      };
    }

    const result = await verifyAndSettlePayment({
      tranId: resolvedTranId,
      md5: resolvedMd5,
      trustedWebhookStatus: check.status === 'PAID' ? 'paid' : 'failed',
      trustedWebhookAmount: check.amount ?? undefined,
      trustedWebhookCurrency: check.currency ?? undefined,
      trustedRecipientAccountId: check.recipientAccountId ?? null,
      gatewayRef: check.gatewayRef ?? undefined,
      eventId: eventId || undefined,
      referenceCode: check.gatewayRef || referenceCode || undefined,
      verifiedBy: 'WEBHOOK',
      webhookPayload: check.raw ?? body,
      allowGatewayQuery: false,
      logDuplicateAlert: true,
    });

    if (result.code === 'PAYMENT_NOT_FOUND' && check.status === 'PAID') {
      const unmatchedAlert = await recordUnmatchedPaymentReview({
        provider: 'bakong',
        tranId: resolvedTranId || null,
        md5: resolvedMd5 || null,
        amount: check.amount ?? null,
        currency: check.currency ?? 'USD',
        gatewayRef: check.gatewayRef ?? null,
      });
      const unmatchedResponse: WebhookRouteOutput = {
        status: 202,
        body: {
          ok: false,
          status: 202,
          code: 'UNMATCHED_PAYMENT',
          diagnosticCode: 'UNMATCHED_PAYMENT',
          paymentStatus: 'UNDER_REVIEW',
          requiresAdminReview: true,
          alreadyProcessed: false,
          tran_id: resolvedTranId || undefined,
          md5: resolvedMd5,
          amount: check.amount ?? null,
          currency: check.currency ?? 'USD',
          gatewayRef: check.gatewayRef ?? null,
          creditsAdded: 0,
          alert: unmatchedAlert,
          message: 'Verified Bakong KHQR payment had no matching order and was flagged for Admin review.',
        },
      };
      await logWebhookEvent({
        provider,
        tranId: resolvedTranId || null,
        eventType,
        signatureValid: hasValidSignature ? true : null,
        outcome: 'unmatched_review',
        httpStatus: unmatchedResponse.status,
        payload: payloadForLog,
        errorMessage: result.message ?? 'Unmatched Bakong payment flagged for Admin review.',
      });
      return unmatchedResponse;
    }

    const response = buildWebhookResponse(result);
    await logWebhookEvent({
      provider,
      tranId: result.tran_id || resolvedTranId || null,
      eventType,
      signatureValid: hasValidSignature ? true : null,
      outcome: classifyOutcome(result),
      httpStatus: response.status,
      payload: payloadForLog,
      errorMessage: result.verificationError ?? null,
    });
    return response;
  } catch (err) {
    const safeError = sanitizeClientError(err, 'Unable to process Bakong webhook.');
    await logWebhookEvent({
      provider,
      tranId: tranId || null,
      eventType,
      signatureValid: null,
      outcome: 'error',
      httpStatus: 500,
      payload: payloadForLog,
      errorMessage: err instanceof Error ? err.message : safeError,
    });
    return {
      status: 500,
      body: {
        ok: false,
        code: 'WEBHOOK_ERROR',
        error: safeError,
      },
    };
  }
}

/**
 * Provider-aware webhook router used by POST /api/payments/webhook.
 * Dispatches Bakong confirmations to handleStatelessBakongWebhook (checkBakongTransactionByMd5)
 * and PayWay confirmations to handleStatelessPayWayWebhook (signature check + checkPayWayTransaction).
 */
export async function handleStatelessPaymentWebhook(
  input: WebhookRouteInput
): Promise<WebhookRouteOutput> {
  const body = input.body && typeof input.body === 'object' ? input.body : {};
  const query = input.query && typeof input.query === 'object' ? input.query : {};
  const explicitProvider = String(input.provider || body.provider || query.provider || '')
    .trim()
    .toLowerCase();

  if (explicitProvider === 'bakong') {
    return handleStatelessBakongWebhook({ ...input, provider: 'bakong' });
  }
  if (explicitProvider === 'payway') {
    return handleStatelessPayWayWebhook({ ...input, provider: 'payway' });
  }

  const md5 = extractQrMd5FromWebhookPayload(body, query);
  const tranId = extractTranIdFromWebhookPayload(body, query);
  if (md5) {
    return handleStatelessBakongWebhook({ ...input, provider: 'bakong' });
  }
  if (tranId) {
    const stored = await findStoredPaymentSnapshot({ tranId });
    if (stored?.provider === 'bakong') {
      return handleStatelessBakongWebhook({ ...input, provider: 'bakong' });
    }
    if (stored?.provider === 'payway') {
      return handleStatelessPayWayWebhook({ ...input, provider: 'payway' });
    }
  }

  if (getGatewayConfig().provider === 'bakong') {
    return handleStatelessBakongWebhook({ ...input, provider: 'bakong' });
  }
  return handleStatelessPayWayWebhook({ ...input, provider: 'payway' });
}
