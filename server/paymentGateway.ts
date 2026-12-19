import crypto from 'node:crypto';
import process from 'node:process';

export type PaymentGatewayProvider = 'payway' | 'bakong' | 'sandbox';
export type GatewayCheckStatus = 'PENDING' | 'PAID' | 'FAILED';

export interface GatewayConfig {
  provider: PaymentGatewayProvider;
  paywayMerchantId: string;
  paywayApiKey: string;
  paywayBaseUrl: string;
  paywayReturnUrl: string;
  bakongToken: string;
  bakongBaseUrl: string;
  bakongAccountId: string;
  bakongMerchantName: string;
  bakongMerchantCity: string;
}

export interface GatewayReadiness {
  provider: PaymentGatewayProvider;
  explicitProvider: string | null;
  configured: boolean;
  missingEnvVars: string[];
  message: string | null;
}

export interface GatewayInitiateResult {
  provider: PaymentGatewayProvider;
  configured: boolean;
  missingEnvVars: string[];
  message: string | null;
  qrString: string | null;
  checkoutUrl: string | null;
  qrMd5: string | null;
  raw?: Record<string, unknown> | null;
}

export interface GatewayVerifyResult {
  verified: boolean;
  provider: PaymentGatewayProvider;
  status: GatewayCheckStatus;
  amount: number | null;
  currency: string | null;
  gatewayRef: string | null;
  raw: Record<string, unknown> | null;
  error?: string;
}

const DEFAULT_PAYWAY_SANDBOX_URL = 'https://checkout-sandbox.payway.com.kh';
const DEFAULT_BAKONG_SIT_URL = 'https://sit-api-bakong.nbc.gov.kh';

/**
 * Reads server-side payment gateway configuration strictly from process.env.
 * Never references VITE_* or client-exposed environment variables.
 */
export function getGatewayConfig(): GatewayConfig {
  const paywayMerchantId = (process.env.PAYWAY_MERCHANT_ID || '').trim();
  const paywayApiKey = (process.env.PAYWAY_API_KEY || '').trim();
  const paywayBaseUrl = (process.env.PAYWAY_BASE_URL || DEFAULT_PAYWAY_SANDBOX_URL)
    .trim()
    .replace(/\/+$/, '');
  const paywayReturnUrl = (process.env.PAYWAY_RETURN_URL || '').trim();

  const bakongToken = (process.env.BAKONG_API_TOKEN || '').trim();
  const bakongBaseUrl = (process.env.BAKONG_BASE_URL || DEFAULT_BAKONG_SIT_URL)
    .trim()
    .replace(/\/+$/, '');
  const bakongAccountId = (process.env.BAKONG_ACCOUNT_ID || '').trim();
  const bakongMerchantName = (process.env.BAKONG_MERCHANT_NAME || 'EDUCATION').trim().slice(0, 25);
  const bakongMerchantCity = (process.env.BAKONG_MERCHANT_CITY || 'Phnom Penh').trim().slice(0, 15);

  const explicitProvider = (process.env.PAYMENT_GATEWAY_PROVIDER || '').trim().toLowerCase();
  const hasPayWay = paywayMerchantId.length > 0 && paywayApiKey.length > 0;
  const hasBakong = bakongToken.length > 0 && bakongAccountId.length > 0;

  let provider: PaymentGatewayProvider = 'sandbox';
  if (explicitProvider === 'bakong') {
    // Always honor explicit PAYMENT_GATEWAY_PROVIDER=bakong — never silently fall back to PayWay.
    provider = 'bakong';
  } else if (explicitProvider === 'payway') {
    provider = 'payway';
  } else if (explicitProvider === 'sandbox') {
    provider = 'sandbox';
  } else if (hasPayWay) {
    provider = 'payway';
  } else if (hasBakong) {
    provider = 'bakong';
  }

  return {
    provider,
    paywayMerchantId,
    paywayApiKey,
    paywayBaseUrl,
    paywayReturnUrl,
    bakongToken,
    bakongBaseUrl,
    bakongAccountId,
    bakongMerchantName,
    bakongMerchantCity,
  };
}

export function isExplicitLiveProvider(): boolean {
  const explicitProvider = (process.env.PAYMENT_GATEWAY_PROVIDER || '').trim().toLowerCase();
  return explicitProvider === 'bakong' || explicitProvider === 'payway';
}

export function getGatewayReadiness(): GatewayReadiness {
  const cfg = getGatewayConfig();
  const explicitRaw = (process.env.PAYMENT_GATEWAY_PROVIDER || '').trim().toLowerCase();
  const explicitProvider =
    explicitRaw === 'bakong' || explicitRaw === 'payway' || explicitRaw === 'sandbox'
      ? explicitRaw
      : null;

  if (cfg.provider === 'bakong') {
    const missingEnvVars: string[] = [];
    if (!cfg.bakongAccountId) missingEnvVars.push('BAKONG_ACCOUNT_ID');
    if (!cfg.bakongToken) missingEnvVars.push('BAKONG_API_TOKEN');
    const configured = missingEnvVars.length === 0;
    return {
      provider: 'bakong',
      explicitProvider,
      configured,
      missingEnvVars,
      message: configured
        ? null
        : `Bakong KHQR live verification is awaiting configuration (${missingEnvVars.join(', ')}).`,
    };
  }

  if (cfg.provider === 'payway') {
    const missingEnvVars: string[] = [];
    if (!cfg.paywayMerchantId) missingEnvVars.push('PAYWAY_MERCHANT_ID');
    if (!cfg.paywayApiKey) missingEnvVars.push('PAYWAY_API_KEY');
    const configured = missingEnvVars.length === 0;
    const rawReturnUrl = cfg.paywayReturnUrl;
    const returnUrlMisconfigured = /\/payments\/purchase(\/|$|\?)/i.test(rawReturnUrl);
    return {
      provider: 'payway',
      explicitProvider,
      configured,
      missingEnvVars,
      message: configured
        ? returnUrlMisconfigured
          ? 'PAYWAY_RETURN_URL should point to your backend /api/payments/payway/callback route, not PayWay /payments/purchase.'
          : null
        : `ABA PayWay is awaiting configuration (${missingEnvVars.join(', ')}).`,
    };
  }

  return {
    provider: 'sandbox',
    explicitProvider,
    configured: true,
    missingEnvVars: [],
    message: null,
  };
}

export function isLiveGatewayConfigured(): boolean {
  const readiness = getGatewayReadiness();
  return (readiness.provider === 'payway' || readiness.provider === 'bakong') && readiness.configured;
}

/**
 * Generates UTC timestamp formatted as YYYYMMDDHHmmss for ABA PayWay requests.
 */
export function formatPayWayReqTime(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

/**
 * Computes ABA PayWay HMAC-SHA512 Base64 hash from concatenated input fields.
 */
export function computePayWayHash(rawString: string, apiKey: string): string {
  return crypto.createHmac('sha512', apiKey).update(rawString, 'utf8').digest('base64');
}

/**
 * Resolves the merchant callback URL for ABA PayWay return_url.
 * Guards against accidentally pointing return_url at PayWay's own /payments/purchase endpoint.
 */
export function resolvePayWayReturnUrl(rawReturnUrl?: string): string {
  const candidate = (rawReturnUrl ?? process.env.PAYWAY_RETURN_URL ?? '').trim();
  const isValidHttp = /^https?:\/\//i.test(candidate);
  const pointsToPayWayPurchase = /\/payments\/purchase(\/|$|\?)/i.test(candidate);
  if (isValidHttp && !pointsToPayWayPurchase) {
    return candidate;
  }
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(appUrl)) {
    return `${appUrl}/api/payments/payway/callback`;
  }
  return '';
}

export interface PayWayPurchaseFields {
  req_time: string;
  merchant_id: string;
  tran_id: string;
  amount: string;
  items: string;
  shipping: string;
  firstname: string;
  lastname: string;
  email: string;
  phone: string;
  type: string;
  payment_option: string;
  return_url: string;
  cancel_url: string;
  continue_success_url: string;
  return_deeplink: string;
  currency: string;
  custom_fields: string;
  return_params: string;
  payout: string;
  lifetime: string;
  additional_params: string;
  google_pay_token: string;
  skip_success_page: string;
  hash: string;
}

/**
 * Builds the official ABA PayWay API v1 /payments/purchase form payload and
 * HMAC-SHA512 Base64 hash in the exact 24-field specification order.
 */
export function buildPayWayPurchasePayload(params: {
  reqTime: string;
  merchantId: string;
  apiKey: string;
  tranId: string;
  amount: string;
  itemsBase64: string;
  firstname: string;
  email: string;
  paymentOption: string;
  returnUrlPlain: string;
  currency: 'USD' | 'KHR';
  lifetimeMinutes?: number;
}): { fields: PayWayPurchaseFields; hashInput: string; hash: string } {
  const returnUrlBase64 = params.returnUrlPlain
    ? Buffer.from(params.returnUrlPlain, 'utf8').toString('base64')
    : '';
  const lifetime =
    typeof params.lifetimeMinutes === 'number' && params.lifetimeMinutes > 0
      ? String(Math.round(params.lifetimeMinutes))
      : '';

  const fields: Omit<PayWayPurchaseFields, 'hash'> = {
    req_time: params.reqTime,
    merchant_id: params.merchantId,
    tran_id: params.tranId,
    amount: params.amount,
    items: params.itemsBase64,
    shipping: '',
    firstname: params.firstname.slice(0, 40),
    lastname: '',
    email: params.email.slice(0, 120),
    phone: '',
    type: 'purchase',
    payment_option: params.paymentOption,
    return_url: returnUrlBase64,
    cancel_url: '',
    continue_success_url: '',
    return_deeplink: '',
    currency: params.currency,
    custom_fields: '',
    return_params: '',
    payout: '',
    lifetime,
    additional_params: '',
    google_pay_token: '',
    skip_success_page: '',
  };

  // Exact ABA PayWay v1 /api/payment-gateway/v1/payments/purchase hash field order:
  const hashInput = [
    fields.req_time,
    fields.merchant_id,
    fields.tran_id,
    fields.amount,
    fields.items,
    fields.shipping,
    fields.firstname,
    fields.lastname,
    fields.email,
    fields.phone,
    fields.type,
    fields.payment_option,
    fields.return_url,
    fields.cancel_url,
    fields.continue_success_url,
    fields.return_deeplink,
    fields.currency,
    fields.custom_fields,
    fields.return_params,
    fields.payout,
    fields.lifetime,
    fields.additional_params,
    fields.google_pay_token,
    fields.skip_success_page,
  ].join('');

  const hash = computePayWayHash(hashInput, params.apiKey);
  return {
    fields: { ...fields, hash },
    hashInput,
    hash,
  };
}

function tlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

/**
 * CRC-16/CCITT-FALSE checksum required by EMVCo / Bakong KHQR tag 63.
 */
export function computeCrc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function computeKhqrMd5(qrString: string): string {
  return crypto.createHash('md5').update(qrString, 'utf8').digest('hex');
}

/**
 * Builds an EMVCo / Bakong dynamic KHQR payload string with CRC16 and MD5 hash.
 */
export function generateDynamicKhqr(params: {
  tranId: string;
  amount: number;
  currency?: 'USD' | 'KHR';
  bakongAccountId?: string;
  merchantName?: string;
  merchantCity?: string;
}): { qrString: string; qrMd5: string } {
  const cfg = getGatewayConfig();
  const currency = params.currency === 'KHR' ? 'KHR' : 'USD';
  const currencyCode = currency === 'KHR' ? '116' : '840';
  const formattedAmount =
    currency === 'KHR'
      ? String(Math.round(params.amount))
      : params.amount.toFixed(2);

  const accountId = (
    params.bakongAccountId ||
    cfg.bakongAccountId ||
    (cfg.provider === 'sandbox' ? 'education@bkrt' : '')
  ).slice(0, 32);
  if (!accountId) {
    throw new Error('BAKONG_ACCOUNT_ID is not configured on the server.');
  }
  const merchantName = (params.merchantName || cfg.bakongMerchantName).slice(0, 25);
  const merchantCity = (params.merchantCity || cfg.bakongMerchantCity).slice(0, 15);
  const billNumber = params.tranId.slice(0, 25);

  const merchantAccountInfo = tlv('00', accountId);
  const additionalData = tlv('01', billNumber) + tlv('07', 'EDU-WEB');

  const withoutCrc =
    tlv('00', '01') +
    tlv('01', '12') +
    tlv('29', merchantAccountInfo) +
    tlv('52', '5999') +
    tlv('53', currencyCode) +
    tlv('54', formattedAmount) +
    tlv('58', 'KH') +
    tlv('59', merchantName) +
    tlv('60', merchantCity) +
    tlv('62', additionalData) +
    '6304';

  const crc = computeCrc16Ccitt(withoutCrc);
  const qrString = `${withoutCrc}${crc}`;
  return { qrString, qrMd5: computeKhqrMd5(qrString) };
}

/**
 * Initiates a dynamic KHQR or ABA PayWay sandbox purchase on the server.
 */
export async function initiateGatewayPayment(params: {
  tranId: string;
  amount: number;
  currency: 'USD' | 'KHR';
  method: string;
  userName?: string;
  userEmail?: string;
}): Promise<GatewayInitiateResult> {
  const cfg = getGatewayConfig();
  const readiness = getGatewayReadiness();

  // Explicit Bakong mode without required credentials: never invent a Bakong account ID or fake QR.
  if (cfg.provider === 'bakong' && !readiness.configured) {
    return {
      provider: 'bakong',
      configured: false,
      missingEnvVars: readiness.missingEnvVars,
      message: readiness.message,
      qrString: cfg.bakongAccountId
        ? generateDynamicKhqr({
            tranId: params.tranId,
            amount: params.amount,
            currency: params.currency,
            bakongAccountId: cfg.bakongAccountId,
          }).qrString
        : null,
      checkoutUrl: null,
      qrMd5: cfg.bakongAccountId
        ? generateDynamicKhqr({
            tranId: params.tranId,
            amount: params.amount,
            currency: params.currency,
            bakongAccountId: cfg.bakongAccountId,
          }).qrMd5
        : null,
      raw: null,
    };
  }

  // Explicit PayWay mode without required credentials.
  if (cfg.provider === 'payway' && !readiness.configured) {
    return {
      provider: 'payway',
      configured: false,
      missingEnvVars: readiness.missingEnvVars,
      message: readiness.message,
      qrString: null,
      checkoutUrl: null,
      qrMd5: null,
      raw: null,
    };
  }

  const fallbackKhqr =
    cfg.bakongAccountId || cfg.provider === 'sandbox'
      ? generateDynamicKhqr({
          tranId: params.tranId,
          amount: params.amount,
          currency: params.currency,
        })
      : null;

  if (cfg.provider === 'payway') {
    const reqTime = formatPayWayReqTime();
    const amountStr =
      params.currency === 'KHR' ? String(Math.round(params.amount)) : params.amount.toFixed(2);
    const itemsBase64 = Buffer.from(
      JSON.stringify([{ name: 'EDU Credit Top-Up', quantity: 1, price: Number(amountStr) }]),
      'utf8'
    ).toString('base64');
    const paymentOption = params.method === 'Visa' ? 'cards' : 'abapay_khqr';
    const returnUrlPlain = resolvePayWayReturnUrl(cfg.paywayReturnUrl);

    const { fields } = buildPayWayPurchasePayload({
      reqTime,
      merchantId: cfg.paywayMerchantId,
      apiKey: cfg.paywayApiKey,
      tranId: params.tranId,
      amount: amountStr,
      itemsBase64,
      firstname: params.userName || 'Student',
      email: params.userEmail || '',
      paymentOption,
      returnUrlPlain,
      currency: params.currency,
      lifetimeMinutes: 10,
    });

    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(fields)) {
      if (value !== '') {
        form.append(key, value);
      }
    }

    try {
      const res = await fetch(`${cfg.paywayBaseUrl}/api/payment-gateway/v1/payments/purchase`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: AbortSignal.timeout(10_000),
      });

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const json = (await res.json()) as Record<string, unknown>;
        const statusObj =
          json.status && typeof json.status === 'object'
            ? (json.status as { code?: unknown; message?: unknown })
            : null;
        const statusCode = statusObj?.code !== undefined ? String(statusObj.code) : '';
        const statusMessage =
          typeof statusObj?.message === 'string' && statusObj.message.trim()
            ? statusObj.message.trim()
            : typeof json.description === 'string' && json.description.trim()
              ? json.description.trim()
              : null;
        const isPayWayError = statusCode !== '' && statusCode !== '00' && statusCode !== '0';

        const qrString =
          typeof json.qrString === 'string' && json.qrString.trim().length > 0
            ? json.qrString.trim()
            : fallbackKhqr?.qrString ?? null;
        const checkoutUrl =
          typeof json.abapay_deeplink === 'string' && json.abapay_deeplink.trim()
            ? json.abapay_deeplink.trim()
            : typeof json.checkout_qr_url === 'string' && json.checkout_qr_url.trim()
              ? json.checkout_qr_url.trim()
              : null;

        return {
          provider: 'payway',
          configured: !isPayWayError || Boolean(qrString || checkoutUrl),
          missingEnvVars: [],
          message: isPayWayError
            ? `PayWay Sandbox responded (${statusCode}): ${statusMessage || 'Request rejected.'}`
            : null,
          qrString: isPayWayError ? null : qrString,
          checkoutUrl,
          qrMd5: !isPayWayError && qrString ? computeKhqrMd5(qrString) : null,
          raw: json,
        };
      }
      return {
        provider: 'payway',
        configured: true,
        missingEnvVars: [],
        message: readiness.message,
        qrString: fallbackKhqr?.qrString ?? null,
        checkoutUrl: null,
        qrMd5: fallbackKhqr?.qrMd5 ?? null,
        raw: { status: res.status },
      };
    } catch (err) {
      return {
        provider: 'payway',
        configured: true,
        missingEnvVars: [],
        message:
          err instanceof Error
            ? `Unable to reach PayWay purchase endpoint: ${err.message}`
            : 'Unable to reach PayWay purchase endpoint right now.',
        qrString: fallbackKhqr?.qrString ?? null,
        checkoutUrl: null,
        qrMd5: fallbackKhqr?.qrMd5 ?? null,
        raw: null,
      };
    }
  }

  return {
    provider: cfg.provider,
    configured: readiness.configured,
    missingEnvVars: readiness.missingEnvVars,
    message: readiness.message,
    qrString: fallbackKhqr?.qrString ?? null,
    checkoutUrl: null,
    qrMd5: fallbackKhqr?.qrMd5 ?? null,
    raw: null,
  };
}

/**
 * Verifies a transaction directly with ABA PayWay check-transaction-2 API
 * using server-side HMAC-SHA512 Base64(req_time + merchant_id + tran_id).
 */
export async function checkPayWayTransaction(tranId: string): Promise<GatewayVerifyResult> {
  const cfg = getGatewayConfig();
  if (!cfg.paywayMerchantId || !cfg.paywayApiKey) {
    return {
      verified: false,
      provider: 'payway',
      status: 'PENDING',
      amount: null,
      currency: null,
      gatewayRef: null,
      raw: null,
      error: 'ABA PayWay server credentials are not configured.',
    };
  }

  const reqTime = formatPayWayReqTime();
  const hash = computePayWayHash(`${reqTime}${cfg.paywayMerchantId}${tranId}`, cfg.paywayApiKey);

  try {
    const res = await fetch(`${cfg.paywayBaseUrl}/api/payment-gateway/v1/payments/check-transaction-2`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        req_time: reqTime,
        merchant_id: cfg.paywayMerchantId,
        tran_id: tranId,
        hash,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        verified: false,
        provider: 'payway',
        status: 'PENDING',
        amount: null,
        currency: null,
        gatewayRef: null,
        raw: null,
        error: `Unexpected non-JSON response (${res.status}) from PayWay.`,
      };
    }

    const json = (await res.json()) as {
      data?: {
        payment_status?: string;
        payment_status_code?: number;
        total_amount?: number | string;
        payment_amount?: number | string;
        payment_currency?: string;
        apv?: string;
      };
      status?: { code?: string; message?: string };
    };

    const rawStatus = String(json?.data?.payment_status ?? '').toUpperCase();
    const statusCode = Number(json?.data?.payment_status_code);
    let status: GatewayCheckStatus = 'PENDING';
    if (rawStatus === 'APPROVED' || statusCode === 0) {
      status = 'PAID';
    } else if (rawStatus === 'DECLINED' || rawStatus === 'CANCELLED' || rawStatus === 'FAILED') {
      status = 'FAILED';
    }

    const rawAmount = json?.data?.total_amount ?? json?.data?.payment_amount;
    const parsedAmount = rawAmount !== undefined ? Number(rawAmount) : null;

    return {
      verified: true,
      provider: 'payway',
      status,
      amount: parsedAmount !== null && Number.isFinite(parsedAmount) ? parsedAmount : null,
      currency: json?.data?.payment_currency ? String(json.data.payment_currency).toUpperCase() : null,
      gatewayRef: json?.data?.apv ? String(json.data.apv) : null,
      raw: json as unknown as Record<string, unknown>,
    };
  } catch (err) {
    return {
      verified: false,
      provider: 'payway',
      status: 'PENDING',
      amount: null,
      currency: null,
      gatewayRef: null,
      raw: null,
      error: err instanceof Error ? err.message : 'Unable to reach PayWay verification API.',
    };
  }
}

/**
 * Verifies a dynamic KHQR payment directly with Bakong Open API
 * POST /v1/check_transaction_by_md5 using the server-side Bearer token.
 */
export async function checkBakongTransactionByMd5(md5: string): Promise<GatewayVerifyResult> {
  const cfg = getGatewayConfig();
  const missing: string[] = [];
  if (!cfg.bakongAccountId) missing.push('BAKONG_ACCOUNT_ID');
  if (!cfg.bakongToken) missing.push('BAKONG_API_TOKEN');
  if (missing.length > 0) {
    return {
      verified: false,
      provider: 'bakong',
      status: 'PENDING',
      amount: null,
      currency: null,
      gatewayRef: null,
      raw: null,
      error: `Bakong verification is awaiting configuration (${missing.join(', ')}).`,
    };
  }

  try {
    const res = await fetch(`${cfg.bakongBaseUrl}/v1/check_transaction_by_md5`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.bakongToken}`,
      },
      body: JSON.stringify({ md5 }),
      signal: AbortSignal.timeout(10_000),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        verified: false,
        provider: 'bakong',
        status: 'PENDING',
        amount: null,
        currency: null,
        gatewayRef: null,
        raw: null,
        error: `Unexpected non-JSON response (${res.status}) from Bakong Open API.`,
      };
    }

    const json = (await res.json()) as {
      responseCode?: number;
      responseMessage?: string;
      data?: {
        hash?: string;
        amount?: number | string;
        currency?: string;
        externalRef?: string;
      } | null;
    };

    if (json?.responseCode === 0 && json?.data) {
      const parsedAmount = json.data.amount !== undefined ? Number(json.data.amount) : null;
      return {
        verified: true,
        provider: 'bakong',
        status: 'PAID',
        amount: parsedAmount !== null && Number.isFinite(parsedAmount) ? parsedAmount : null,
        currency: json.data.currency ? String(json.data.currency).toUpperCase() : null,
        gatewayRef: json.data.hash || json.data.externalRef || null,
        raw: json as unknown as Record<string, unknown>,
      };
    }

    return {
      verified: true,
      provider: 'bakong',
      status: 'PENDING',
      amount: null,
      currency: null,
      gatewayRef: null,
      raw: json as unknown as Record<string, unknown>,
    };
  } catch (err) {
    return {
      verified: false,
      provider: 'bakong',
      status: 'PENDING',
      amount: null,
      currency: null,
      gatewayRef: null,
      raw: null,
      error: err instanceof Error ? err.message : 'Unable to reach Bakong Open API.',
    };
  }
}
