import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  bakongAccountInformation: string;
  bakongAcquiringBank: string;
}

export interface GatewayReadiness {
  provider: PaymentGatewayProvider;
  explicitProvider: string | null;
  configured: boolean;
  missingEnvVars: string[];
  message: string | null;
}

export interface BakongDiagnostics {
  accountIdValid: boolean;
  accountIdIssue: string | null;
  merchantNameAscii: boolean;
  merchantCityAscii: boolean;
  environment: 'production' | 'sit' | 'custom';
  baseUrlHost: string | null;
  currency: 'USD';
  currencyCode: '840';
  supportedCurrencies: Array<{ code: 'USD' | 'KHR'; numeric: '840' | '116' }>;
  accountInformationPresent: boolean;
  acquiringBankPresent: boolean;
  sampleQrHasTag29Sub01: boolean;
  sampleQrHasTag29Sub02: boolean;
  sampleQrHasTag99: boolean;
}

// Official NBC Bakong Account ID format: <handle>@<bank_code>, max 32 chars, no spaces.
const BAKONG_ACCOUNT_ID_REGEX = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/;

export function isValidBakongAccountId(accountId: string): { valid: boolean; issue: string | null } {
  const trimmed = accountId.trim();
  if (!trimmed) return { valid: false, issue: 'BAKONG_ACCOUNT_ID is empty.' };
  if (/\s/.test(trimmed)) {
    return { valid: false, issue: 'BAKONG_ACCOUNT_ID must not contain spaces.' };
  }
  if (trimmed.length > 32) {
    return { valid: false, issue: 'BAKONG_ACCOUNT_ID must be 32 characters or fewer.' };
  }
  if (!BAKONG_ACCOUNT_ID_REGEX.test(trimmed)) {
    return {
      valid: false,
      issue:
        'BAKONG_ACCOUNT_ID must use the Bakong format username@bank (for example: name@abaa, name@aclb, or name@bkrt), not a raw phone or bank account number.',
    };
  }
  const domain = trimmed.split('@')[1] || '';
  if (domain.length < 3 || domain.length > 12) {
    return {
      valid: false,
      issue:
        'BAKONG_ACCOUNT_ID bank suffix after "@" looks invalid (expected e.g. @abaa, @aclb, @bkrt, @wing).',
    };
  }
  return { valid: true, issue: null };
}

function isAsciiPrintable(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

function sanitizeKhqrAscii(value: string, fallback: string, maxLen: number): string {
  const cleaned = value
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback.slice(0, maxLen);
}

export function parseEmvTlv(payload: string): Record<string, string> {
  const result: Record<string, string> = {};
  let index = 0;
  while (index + 4 <= payload.length) {
    const tag = payload.slice(index, index + 2);
    const len = Number.parseInt(payload.slice(index + 2, index + 4), 10);
    if (!Number.isFinite(len) || len < 0 || index + 4 + len > payload.length) {
      break;
    }
    result[tag] = payload.slice(index + 4, index + 4 + len);
    index += 4 + len;
  }
  return result;
}

export function normalizeBakongCurrency(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const upper = String(raw).trim().toUpperCase();
  if (upper === '840' || upper === 'USD') return 'USD';
  if (upper === '116' || upper === 'KHR') return 'KHR';
  return upper || null;
}

export function getBakongDiagnostics(): BakongDiagnostics {
  const cfg = getGatewayConfig();
  const idCheck = isValidBakongAccountId(cfg.bakongAccountId);
  const rawName = (process.env.BAKONG_MERCHANT_NAME || DEFAULT_BAKONG_MERCHANT_NAME).trim();
  const rawCity = (process.env.BAKONG_MERCHANT_CITY || DEFAULT_BAKONG_MERCHANT_CITY).trim();
  let environment: 'production' | 'sit' | 'custom' = 'custom';
  let baseUrlHost: string | null = null;
  try {
    const parsedUrl = new URL(cfg.bakongBaseUrl);
    baseUrlHost = parsedUrl.hostname.toLowerCase();
    if (baseUrlHost === 'api-bakong.nbc.gov.kh') environment = 'production';
    else if (baseUrlHost === 'sit-api-bakong.nbc.gov.kh') environment = 'sit';
  } catch {
    environment = 'custom';
    baseUrlHost = null;
  }

  let sampleQrHasTag29Sub01 = false;
  let sampleQrHasTag29Sub02 = false;
  let sampleQrHasTag99 = false;
  const sampleAccountId = idCheck.valid ? cfg.bakongAccountId : DEFAULT_BAKONG_ACCOUNT_ID;
  try {
    const sample = generateDynamicKhqr({
      tranId: 'EDUHEALTHCHECK',
      amount: 1,
      currency: 'USD',
      bakongAccountId: sampleAccountId,
      accountInformation: cfg.bakongAccountInformation,
      acquiringBank: cfg.bakongAcquiringBank,
      merchantName: cfg.bakongMerchantName,
      merchantCity: cfg.bakongMerchantCity,
    });
    const top = parseEmvTlv(sample.qrString);
    const tag29 = top['29'] ? parseEmvTlv(top['29']) : {};
    sampleQrHasTag29Sub01 = Boolean(tag29['01']);
    sampleQrHasTag29Sub02 = Boolean(tag29['02']);
    sampleQrHasTag99 = Boolean(top['99']);
  } catch {
    sampleQrHasTag29Sub01 = false;
    sampleQrHasTag29Sub02 = false;
    sampleQrHasTag99 = false;
  }

  return {
    accountIdValid: idCheck.valid,
    accountIdIssue: idCheck.issue,
    merchantNameAscii: rawName.length > 0 && isAsciiPrintable(rawName),
    merchantCityAscii: rawCity.length > 0 && isAsciiPrintable(rawCity),
    environment,
    baseUrlHost,
    currency: 'USD',
    currencyCode: '840',
    supportedCurrencies: [
      { code: 'USD', numeric: '840' },
      { code: 'KHR', numeric: '116' },
    ],
    accountInformationPresent: Boolean(cfg.bakongAccountInformation),
    acquiringBankPresent: Boolean(cfg.bakongAcquiringBank),
    sampleQrHasTag29Sub01,
    sampleQrHasTag29Sub02,
    sampleQrHasTag99,
  };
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
  transactionHash?: string | null;
  recipientAccountId?: string | null;
  notFound?: boolean;
  errorCode?: number | string | null;
  gatewayMessage?: string | null;
  unavailable?: boolean;
  retryAfterMs?: number;
  raw: Record<string, unknown> | null;
  error?: string;
}

export function doesBakongRecipientMatch(params: {
  recipientAccountId: string | null | undefined;
  expectedAccountId?: string | null;
  expectedAccountInfo?: string | null;
  fallbackAccountId?: string | null;
  fallbackAccountNumber?: string | null;
}): boolean {
  const actual = String(params.recipientAccountId || '').trim();
  if (!actual) return true;
  const actualLower = actual.toLowerCase();
  const actualDigits = actual.replace(/\D/g, '');

  const candidates = [
    params.expectedAccountId,
    params.expectedAccountInfo,
    params.fallbackAccountId,
    params.fallbackAccountNumber,
    DEFAULT_BAKONG_ACCOUNT_ID,
    DEFAULT_BAKONG_ACCOUNT_INFORMATION,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  for (const candidate of candidates) {
    if (actualLower === candidate.toLowerCase()) return true;
    const candidateDigits = candidate.replace(/\D/g, '');
    if (candidateDigits.length >= 6 && actualDigits.length >= 6 && actualDigits.endsWith(candidateDigits)) {
      return true;
    }
    if (candidateDigits.length >= 6 && actualDigits.length >= 6 && candidateDigits.endsWith(actualDigits)) {
      return true;
    }
  }
  return false;
}

export function evaluatePaidAmountAndCurrency(params: {
  expectedAmount: number;
  expectedCurrency: string;
  paidAmount: number | undefined;
  paidCurrency: string | undefined;
}):
  | { ok: true }
  | {
      ok: false;
      reason: 'amount_mismatch' | 'currency_mismatch';
      mismatchKind: 'underpayment' | 'overpayment' | 'currency_mismatch';
    } {
  const expectedCurr = normalizeBakongCurrency(params.expectedCurrency || 'USD') || 'USD';
  const actualCurr = normalizeBakongCurrency(params.paidCurrency || expectedCurr) || expectedCurr;
  const paid = params.paidAmount;

  if (paid === undefined) {
    return actualCurr === expectedCurr
      ? { ok: true }
      : { ok: false, reason: 'currency_mismatch', mismatchKind: 'currency_mismatch' };
  }
  if (!Number.isFinite(paid) || paid <= 0) {
    return { ok: false, reason: 'amount_mismatch', mismatchKind: 'underpayment' };
  }

  if (actualCurr === expectedCurr) {
    if (expectedCurr === 'USD') {
      const paidCents = Math.round(paid * 100) / 100;
      const expectedCents = Math.round(params.expectedAmount * 100) / 100;
      if (Math.abs(paidCents - expectedCents) <= 0.001) {
        return { ok: true };
      }
      return {
        ok: false,
        reason: 'amount_mismatch',
        mismatchKind: paidCents < expectedCents ? 'underpayment' : 'overpayment',
      };
    }
    if (expectedCurr === 'KHR') {
      const paidKhr = Math.round(paid);
      const expectedKhr = Math.round(params.expectedAmount);
      if (Math.abs(paidKhr - expectedKhr) <= 100) {
        return { ok: true };
      }
      return {
        ok: false,
        reason: 'amount_mismatch',
        mismatchKind: paidKhr < expectedKhr ? 'underpayment' : 'overpayment',
      };
    }
    return { ok: false, reason: 'currency_mismatch', mismatchKind: 'currency_mismatch' };
  }

  // Safe FX conversion tolerance only between USD (840) and KHR (116)
  if (expectedCurr === 'USD' && actualCurr === 'KHR') {
    const minKhr = params.expectedAmount * 3900;
    const maxKhr = params.expectedAmount * 4350;
    if (paid >= minKhr && paid <= maxKhr) {
      return { ok: true };
    }
    return {
      ok: false,
      reason: 'amount_mismatch',
      mismatchKind: paid < minKhr ? 'underpayment' : 'overpayment',
    };
  }
  if (expectedCurr === 'KHR' && actualCurr === 'USD') {
    const minUsd = params.expectedAmount / 4350;
    const maxUsd = params.expectedAmount / 3900;
    if (paid >= minUsd - 0.01 && paid <= maxUsd + 0.01) {
      return { ok: true };
    }
    return {
      ok: false,
      reason: 'amount_mismatch',
      mismatchKind: paid < minUsd - 0.01 ? 'underpayment' : 'overpayment',
    };
  }

  return { ok: false, reason: 'currency_mismatch', mismatchKind: 'currency_mismatch' };
}

export interface AmountCurrencyClassification {
  kind: 'exact_match' | 'underpayment' | 'overpayment' | 'currency_mismatch';
  expectedAmountUsd: number;
  paidAmountUsd: number | null;
  remainingAmountUsd: number;
  excessAmountUsd: number;
  expectedCurrency: 'USD' | 'KHR';
  actualCurrency: string;
}

function roundUsd(value: number): number {
  return Math.round(value * 100) / 100;
}

export function classifyPaidAmountAndCurrency(params: {
  expectedAmount: number;
  expectedCurrency: string;
  paidAmount: number | undefined;
  paidCurrency: string | undefined;
}): AmountCurrencyClassification {
  const expectedCurrNorm = normalizeBakongCurrency(params.expectedCurrency || 'USD');
  const expectedCurr: 'USD' | 'KHR' = expectedCurrNorm === 'KHR' ? 'KHR' : 'USD';
  const rawActualCurr = String(params.paidCurrency || expectedCurr).trim();
  const actualCurrNorm = normalizeBakongCurrency(rawActualCurr);
  const expectedUsd =
    expectedCurr === 'KHR' ? roundUsd(params.expectedAmount / 4000) : roundUsd(params.expectedAmount);

  if (!actualCurrNorm) {
    return {
      kind: 'currency_mismatch',
      expectedAmountUsd: expectedUsd,
      paidAmountUsd: null,
      remainingAmountUsd: expectedUsd,
      excessAmountUsd: 0,
      expectedCurrency: expectedCurr,
      actualCurrency: rawActualCurr || expectedCurr,
    };
  }

  const paid = params.paidAmount;
  if (paid === undefined) {
    return {
      kind: actualCurrNorm === expectedCurr ? 'exact_match' : 'currency_mismatch',
      expectedAmountUsd: expectedUsd,
      paidAmountUsd: actualCurrNorm === expectedCurr ? expectedUsd : null,
      remainingAmountUsd: actualCurrNorm === expectedCurr ? 0 : expectedUsd,
      excessAmountUsd: 0,
      expectedCurrency: expectedCurr,
      actualCurrency: actualCurrNorm,
    };
  }

  if (!Number.isFinite(paid) || paid < 0) {
    return {
      kind: 'underpayment',
      expectedAmountUsd: expectedUsd,
      paidAmountUsd: 0,
      remainingAmountUsd: expectedUsd,
      excessAmountUsd: 0,
      expectedCurrency: expectedCurr,
      actualCurrency: actualCurrNorm,
    };
  }

  const paidUsd = actualCurrNorm === 'KHR' ? roundUsd(paid / 4000) : roundUsd(paid);

  if (actualCurrNorm === expectedCurr) {
    if (expectedCurr === 'USD') {
      const diffCents = Math.round(paid * 100) - Math.round(params.expectedAmount * 100);
      if (Math.abs(diffCents) <= 0) {
        return {
          kind: 'exact_match',
          expectedAmountUsd: expectedUsd,
          paidAmountUsd: paidUsd,
          remainingAmountUsd: 0,
          excessAmountUsd: 0,
          expectedCurrency: expectedCurr,
          actualCurrency: actualCurrNorm,
        };
      }
      if (diffCents < 0) {
        return {
          kind: 'underpayment',
          expectedAmountUsd: expectedUsd,
          paidAmountUsd: paidUsd,
          remainingAmountUsd: roundUsd(Math.max(0.01, expectedUsd - paidUsd)),
          excessAmountUsd: 0,
          expectedCurrency: expectedCurr,
          actualCurrency: actualCurrNorm,
        };
      }
      return {
        kind: 'overpayment',
        expectedAmountUsd: expectedUsd,
        paidAmountUsd: paidUsd,
        remainingAmountUsd: 0,
        excessAmountUsd: roundUsd(Math.max(0.01, paidUsd - expectedUsd)),
        expectedCurrency: expectedCurr,
        actualCurrency: actualCurrNorm,
      };
    }

    const diffKhr = Math.round(paid) - Math.round(params.expectedAmount);
    if (Math.abs(diffKhr) <= 100) {
      return {
        kind: 'exact_match',
        expectedAmountUsd: expectedUsd,
        paidAmountUsd: paidUsd,
        remainingAmountUsd: 0,
        excessAmountUsd: 0,
        expectedCurrency: expectedCurr,
        actualCurrency: actualCurrNorm,
      };
    }
    if (diffKhr < 0) {
      return {
        kind: 'underpayment',
        expectedAmountUsd: expectedUsd,
        paidAmountUsd: paidUsd,
        remainingAmountUsd: roundUsd(Math.max(0.01, expectedUsd - paidUsd)),
        excessAmountUsd: 0,
        expectedCurrency: expectedCurr,
        actualCurrency: actualCurrNorm,
      };
    }
    return {
      kind: 'overpayment',
      expectedAmountUsd: expectedUsd,
      paidAmountUsd: paidUsd,
      remainingAmountUsd: 0,
      excessAmountUsd: roundUsd(Math.max(0.01, paidUsd - expectedUsd)),
      expectedCurrency: expectedCurr,
      actualCurrency: actualCurrNorm,
    };
  }

  // Cross-currency settlement is disabled by default (strict currency match) unless ALLOW_KHR_FX_CONVERSION=true
  if (process.env.ALLOW_KHR_FX_CONVERSION !== 'true') {
    return {
      kind: 'currency_mismatch',
      expectedAmountUsd: expectedUsd,
      paidAmountUsd: paidUsd,
      remainingAmountUsd: expectedUsd,
      excessAmountUsd: 0,
      expectedCurrency: expectedCurr,
      actualCurrency: actualCurrNorm,
    };
  }

  // Explicitly configured FX conversion tolerance between USD (840) and KHR (116)
  if (expectedCurr === 'USD' && actualCurrNorm === 'KHR') {
    const minKhr = params.expectedAmount * 3900;
    const maxKhr = params.expectedAmount * 4350;
    if (paid >= minKhr && paid <= maxKhr) {
      return {
        kind: 'exact_match',
        expectedAmountUsd: expectedUsd,
        paidAmountUsd: expectedUsd,
        remainingAmountUsd: 0,
        excessAmountUsd: 0,
        expectedCurrency: expectedCurr,
        actualCurrency: actualCurrNorm,
      };
    }
    if (paid < minKhr) {
      return {
        kind: 'underpayment',
        expectedAmountUsd: expectedUsd,
        paidAmountUsd: paidUsd,
        remainingAmountUsd: roundUsd(Math.max(0.01, expectedUsd - paidUsd)),
        excessAmountUsd: 0,
        expectedCurrency: expectedCurr,
        actualCurrency: actualCurrNorm,
      };
    }
    return {
      kind: 'overpayment',
      expectedAmountUsd: expectedUsd,
      paidAmountUsd: paidUsd,
      remainingAmountUsd: 0,
      excessAmountUsd: roundUsd(Math.max(0.01, paidUsd - expectedUsd)),
      expectedCurrency: expectedCurr,
      actualCurrency: actualCurrNorm,
    };
  }

  if (expectedCurr === 'KHR' && actualCurrNorm === 'USD') {
    const minUsd = params.expectedAmount / 4350;
    const maxUsd = params.expectedAmount / 3900;
    if (paid >= minUsd - 0.01 && paid <= maxUsd + 0.01) {
      return {
        kind: 'exact_match',
        expectedAmountUsd: expectedUsd,
        paidAmountUsd: expectedUsd,
        remainingAmountUsd: 0,
        excessAmountUsd: 0,
        expectedCurrency: expectedCurr,
        actualCurrency: actualCurrNorm,
      };
    }
    if (paid < minUsd - 0.01) {
      return {
        kind: 'underpayment',
        expectedAmountUsd: expectedUsd,
        paidAmountUsd: paidUsd,
        remainingAmountUsd: roundUsd(Math.max(0.01, expectedUsd - paidUsd)),
        excessAmountUsd: 0,
        expectedCurrency: expectedCurr,
        actualCurrency: actualCurrNorm,
      };
    }
    return {
      kind: 'overpayment',
      expectedAmountUsd: expectedUsd,
      paidAmountUsd: paidUsd,
      remainingAmountUsd: 0,
      excessAmountUsd: roundUsd(Math.max(0.01, paidUsd - expectedUsd)),
      expectedCurrency: expectedCurr,
      actualCurrency: actualCurrNorm,
    };
  }

  return {
    kind: 'currency_mismatch',
    expectedAmountUsd: expectedUsd,
    paidAmountUsd: paidUsd,
    remainingAmountUsd: expectedUsd,
    excessAmountUsd: 0,
    expectedCurrency: expectedCurr,
    actualCurrency: actualCurrNorm,
  };
}

const DEFAULT_PAYWAY_SANDBOX_URL = 'https://checkout-sandbox.payway.com.kh';
const DEFAULT_BAKONG_PRODUCTION_URL = 'https://api-bakong.nbc.gov.kh';
const DEFAULT_BAKONG_SIT_URL = 'https://sit-api-bakong.nbc.gov.kh';
export const DEFAULT_BAKONG_ACCOUNT_ID = 'abaakhppxxx@abaa';
export const DEFAULT_BAKONG_MERCHANT_NAME = 'SOPHEAK PHY';
export const DEFAULT_BAKONG_MERCHANT_CITY = 'Phnom Penh';
export const DEFAULT_BAKONG_ACCOUNT_INFORMATION = '017958107';
export const DEFAULT_BAKONG_ACQUIRING_BANK = 'ABA Bank';

/**
 * Reads server-side payment gateway configuration strictly from process.env.
 * Never references VITE_* or client-exposed environment variables.
 */
function normalizeGatewayBaseUrl(raw: string | undefined, fallback: string): string {
  const input = (raw || '').trim();
  if (!input) return fallback;
  const mdMatch = input.match(/\((https?:\/\/[^)\s]+)\)/i);
  const candidate = (mdMatch ? mdMatch[1] : input.split('](')[0].replace(/^\[/, '')).trim();
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fall through to safe fallback URL
  }
  return fallback;
}

export function getGatewayConfig(): GatewayConfig {
  const paywayMerchantId = (process.env.PAYWAY_MERCHANT_ID || '').trim();
  const paywayApiKey = (process.env.PAYWAY_API_KEY || '').trim();
  const paywayBaseUrl = normalizeGatewayBaseUrl(
    process.env.PAYWAY_BASE_URL,
    DEFAULT_PAYWAY_SANDBOX_URL
  );
  const paywayReturnUrl = (process.env.PAYWAY_RETURN_URL || '').trim();

  const bakongToken = (process.env.BAKONG_API_TOKEN || '').trim();
  const useSit = (process.env.BAKONG_USE_SIT || '').trim().toLowerCase() === 'true';
  const bakongBaseUrl = normalizeGatewayBaseUrl(
    process.env.BAKONG_BASE_URL,
    useSit ? DEFAULT_BAKONG_SIT_URL : DEFAULT_BAKONG_PRODUCTION_URL
  );
  const bakongAccountId = (process.env.BAKONG_ACCOUNT_ID || '').trim();
  const bakongMerchantName = (process.env.BAKONG_MERCHANT_NAME || DEFAULT_BAKONG_MERCHANT_NAME)
    .trim()
    .slice(0, 25);
  const bakongMerchantCity = (process.env.BAKONG_MERCHANT_CITY || DEFAULT_BAKONG_MERCHANT_CITY)
    .trim()
    .slice(0, 15);
  const bakongAccountInformation = (
    process.env.BAKONG_ACCOUNT_INFO ||
    process.env.BAKONG_ACCOUNT_INFORMATION ||
    DEFAULT_BAKONG_ACCOUNT_INFORMATION
  )
    .trim()
    .slice(0, 32);
  const bakongAcquiringBank = (
    process.env.BAKONG_ACQUIRING_BANK || DEFAULT_BAKONG_ACQUIRING_BANK
  )
    .trim()
    .slice(0, 32);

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
    bakongAccountInformation,
    bakongAcquiringBank,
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
    const idCheck = cfg.bakongAccountId ? isValidBakongAccountId(cfg.bakongAccountId) : null;
    const configured = missingEnvVars.length === 0 && Boolean(idCheck?.valid);
    const message =
      missingEnvVars.length > 0
        ? `Bakong KHQR live verification is awaiting configuration (${missingEnvVars.join(', ')}).`
        : idCheck && !idCheck.valid
          ? idCheck.issue
          : null;
    return {
      provider: 'bakong',
      explicitProvider,
      configured,
      missingEnvVars,
      message,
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
  const len = String(Buffer.byteLength(value, 'utf8')).padStart(2, '0');
  return `${id}${len}${value}`;
}

/**
 * CRC-16/CCITT-FALSE checksum required by EMVCo / Bakong KHQR tag 63.
 */
export function computeCrc16Ccitt(payload: string): string {
  const bytes = Buffer.from(payload, 'utf8');
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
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
  accountInformation?: string;
  acquiringBank?: string;
  merchantName?: string;
  merchantCity?: string;
  createdAtMs?: number;
  expiresAtMs?: number;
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
    (cfg.provider === 'sandbox' ? DEFAULT_BAKONG_ACCOUNT_ID : '')
  )
    .trim()
    .slice(0, 32);
  if (!accountId) {
    throw new Error('BAKONG_ACCOUNT_ID is not configured on the server.');
  }
  const idCheck = isValidBakongAccountId(accountId);
  if (!idCheck.valid) {
    throw new Error(idCheck.issue || 'Invalid BAKONG_ACCOUNT_ID format.');
  }

  const accountInformation = sanitizeKhqrAscii(
    params.accountInformation || cfg.bakongAccountInformation || DEFAULT_BAKONG_ACCOUNT_INFORMATION,
    DEFAULT_BAKONG_ACCOUNT_INFORMATION,
    32
  );
  const acquiringBank = sanitizeKhqrAscii(
    params.acquiringBank || cfg.bakongAcquiringBank || DEFAULT_BAKONG_ACQUIRING_BANK,
    DEFAULT_BAKONG_ACQUIRING_BANK,
    32
  );
  const merchantName = sanitizeKhqrAscii(
    params.merchantName || cfg.bakongMerchantName,
    DEFAULT_BAKONG_MERCHANT_NAME,
    25
  );
  const merchantCity = sanitizeKhqrAscii(
    params.merchantCity || cfg.bakongMerchantCity,
    DEFAULT_BAKONG_MERCHANT_CITY,
    15
  );
  const billNumber = sanitizeKhqrAscii(params.tranId, 'EDU', 25);

  const createdMs = Number.isFinite(params.createdAtMs) ? Math.floor(params.createdAtMs!) : Date.now();
  const expiresMs =
    Number.isFinite(params.expiresAtMs) && params.expiresAtMs! > createdMs
      ? Math.floor(params.expiresAtMs!)
      : createdMs + 10 * 60_000;

  // Tag 29 IndividualInfo: 00 = bakongAccountID, 01 = accountInformation (ABA acct), 02 = acquiringBank (ABA Bank)
  const merchantAccountInfo =
    tlv('00', accountId) +
    (accountInformation ? tlv('01', accountInformation) : '') +
    (acquiringBank ? tlv('02', acquiringBank) : '');
  const additionalData = tlv('01', billNumber) + tlv('07', 'EDU-WEB');
  // NBC Bakong KHQR dynamic payload (010212) requires Tag 99 with creation (00) & expiration (01) Unix ms timestamps.
  const timestampTemplate = tlv('00', String(createdMs)) + tlv('01', String(expiresMs));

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
    tlv('99', timestampTemplate) +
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
  accountInformation?: string;
  acquiringBank?: string;
  merchantName?: string;
  merchantCity?: string;
  createdAtMs?: number;
  expiresAtMs?: number;
}): Promise<GatewayInitiateResult> {
  const cfg = getGatewayConfig();
  const readiness = getGatewayReadiness();

  const safeGenerateKhqr = (khqrParams: Parameters<typeof generateDynamicKhqr>[0]) => {
    try {
      return generateDynamicKhqr(khqrParams);
    } catch {
      return null;
    }
  };

  // Explicit Bakong mode without valid credentials: never invent a Bakong account ID or emit an invalid QR.
  if (cfg.provider === 'bakong' && !readiness.configured) {
    const validAccountId =
      cfg.bakongAccountId && isValidBakongAccountId(cfg.bakongAccountId).valid
        ? cfg.bakongAccountId
        : null;
    const partialQr = validAccountId
      ? safeGenerateKhqr({
          tranId: params.tranId,
          amount: params.amount,
          currency: params.currency,
          bakongAccountId: validAccountId,
          accountInformation: params.accountInformation,
          acquiringBank: params.acquiringBank,
          merchantName: params.merchantName,
          merchantCity: params.merchantCity,
          createdAtMs: params.createdAtMs,
          expiresAtMs: params.expiresAtMs,
        })
      : null;
    return {
      provider: 'bakong',
      configured: false,
      missingEnvVars: readiness.missingEnvVars,
      message: readiness.message,
      qrString: partialQr?.qrString ?? null,
      checkoutUrl: null,
      qrMd5: partialQr?.qrMd5 ?? null,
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
    (cfg.bakongAccountId && isValidBakongAccountId(cfg.bakongAccountId).valid) ||
    cfg.provider === 'sandbox'
      ? safeGenerateKhqr({
          tranId: params.tranId,
          amount: params.amount,
          currency: params.currency,
          accountInformation: params.accountInformation,
          acquiringBank: params.acquiringBank,
          merchantName: params.merchantName,
          merchantCity: params.merchantCity,
          createdAtMs: params.createdAtMs,
          expiresAtMs: params.expiresAtMs,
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
      cache: 'no-store',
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
        payment_status_code?: number | string | null;
        total_amount?: number | string | null;
        payment_amount?: number | string | null;
        amount?: number | string | null;
        payment_currency?: string | null;
        currency?: string | null;
        apv?: string | null;
      };
      status?: { code?: string; message?: string };
    };

    if (!res.ok) {
      return {
        verified: false,
        provider: 'payway',
        status: 'PENDING',
        amount: null,
        currency: null,
        gatewayRef: null,
        raw: json as unknown as Record<string, unknown>,
        error: json?.status?.message || `PayWay verification failed (HTTP ${res.status}).`,
      };
    }

    const rawStatus = String(json?.data?.payment_status ?? '').trim().toUpperCase();
    const rawStatusCode = json?.data?.payment_status_code;
    const isExplicitZeroCode =
      rawStatusCode === 0 ||
      (typeof rawStatusCode === 'string' && /^(0|00)$/.test(rawStatusCode.trim()));
    let status: GatewayCheckStatus = 'PENDING';
    if (
      rawStatus === 'APPROVED' ||
      rawStatus === 'PAID' ||
      rawStatus === 'COMPLETED' ||
      rawStatus === 'SUCCESS' ||
      (rawStatus === '' && isExplicitZeroCode)
    ) {
      status = 'PAID';
    } else if (
      rawStatus === 'DECLINED' ||
      rawStatus === 'CANCELLED' ||
      rawStatus === 'CANCELED' ||
      rawStatus === 'FAILED' ||
      rawStatus === 'REFUNDED' ||
      rawStatus === 'EXPIRED'
    ) {
      status = 'FAILED';
    }

    const rawAmount = json?.data?.total_amount ?? json?.data?.payment_amount ?? json?.data?.amount;
    const hasAmount = rawAmount !== undefined && rawAmount !== null && String(rawAmount).trim() !== '';
    const parsedAmount = hasAmount ? Number(rawAmount) : null;
    const rawCurrency = json?.data?.payment_currency ?? json?.data?.currency;

    return {
      verified: true,
      provider: 'payway',
      status,
      amount: parsedAmount !== null && Number.isFinite(parsedAmount) ? parsedAmount : null,
      currency: rawCurrency ? normalizeBakongCurrency(String(rawCurrency)) : null,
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

const BAKONG_RATE_LIMIT_MIN_COOLDOWN_MS = 60 * 60_000;
const BAKONG_RATE_LIMIT_MAX_COOLDOWN_MS = 24 * 60 * 60_000;
const BAKONG_UNAVAILABLE_COOLDOWN_MS = 60_000;
const BAKONG_HTTP_429_RETRY_AFTER_MS = 30_000;
const CAMBODIA_UTC_OFFSET_MS = 7 * 60 * 60_000;

interface BakongDailyLimitState {
  tokenKey: string;
  untilMs: number;
  message: string;
  errorCode: number | string | null;
}

interface BakongUnavailableState {
  tokenKey: string;
  untilMs: number;
  httpStatus: number | null;
  errorCode: number | string | null;
  message: string;
}

let bakongDailyLimitState: BakongDailyLimitState | null = null;
let bakongDailyLimitLoadedFromDisk = false;
let bakongUnavailableState: BakongUnavailableState | null = null;

function getBakongRateLimitFilePath(): string {
  const dataDir = process.env.VERCEL
    ? path.resolve(os.tmpdir(), 'edu-data')
    : path.resolve(process.cwd(), '.data');
  return path.resolve(dataDir, 'bakong-rate-limit.json');
}

function shouldPersistBakongCooldown(): boolean {
  return process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT;
}

function computeBakongTokenKey(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);
}

/**
 * Bakong Open API resets its daily request quota at midnight Cambodia time (UTC+7).
 * Returns a UTC epoch timestamp targeting next Cambodia midnight (+5m grace),
 * clamped between 1 hour and 24 hours from now.
 */
export function computeNextBakongQuotaResetMs(nowMs = Date.now()): number {
  const cambodiaNowMs = nowMs + CAMBODIA_UTC_OFFSET_MS;
  const cambodiaDayMs = 24 * 60 * 60_000;
  const nextCambodiaMidnightLocal = (Math.floor(cambodiaNowMs / cambodiaDayMs) + 1) * cambodiaDayMs;
  const nextCambodiaMidnightUtc = nextCambodiaMidnightLocal - CAMBODIA_UTC_OFFSET_MS + 5 * 60_000;
  const rawDelay = nextCambodiaMidnightUtc - nowMs;
  const clampedDelay = Math.max(
    BAKONG_RATE_LIMIT_MIN_COOLDOWN_MS,
    Math.min(BAKONG_RATE_LIMIT_MAX_COOLDOWN_MS, rawDelay)
  );
  return nowMs + clampedDelay;
}

function loadBakongDailyLimitState(): BakongDailyLimitState | null {
  if (bakongDailyLimitState) return bakongDailyLimitState;
  if (bakongDailyLimitLoadedFromDisk || !shouldPersistBakongCooldown()) return null;
  bakongDailyLimitLoadedFromDisk = true;
  try {
    const filePath = getBakongRateLimitFilePath();
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<BakongDailyLimitState>;
    if (
      typeof parsed?.tokenKey === 'string' &&
      typeof parsed?.untilMs === 'number' &&
      Number.isFinite(parsed.untilMs) &&
      parsed.untilMs > Date.now()
    ) {
      bakongDailyLimitState = {
        tokenKey: parsed.tokenKey,
        untilMs: parsed.untilMs,
        message: typeof parsed.message === 'string' ? parsed.message : 'Daily request limit exceeded.',
        errorCode: parsed.errorCode ?? 17,
      };
      return bakongDailyLimitState;
    }
    fs.rmSync(filePath, { force: true });
  } catch {
    // Non-fatal cache read error
  }
  return null;
}

function saveBakongDailyLimitState(state: BakongDailyLimitState | null): void {
  bakongDailyLimitState = state;
  bakongDailyLimitLoadedFromDisk = true;
  if (!shouldPersistBakongCooldown()) return;
  try {
    const filePath = getBakongRateLimitFilePath();
    if (!state) {
      fs.rmSync(filePath, { force: true });
      return;
    }
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // Non-fatal cache write error
  }
}

export function getBakongDailyLimitStatus(nowMs = Date.now()): {
  paused: boolean;
  untilMs: number | null;
  remainingMinutes: number;
  message: string | null;
  errorCode: number | string | null;
} {
  const cfg = getGatewayConfig();
  if (!cfg.bakongToken) {
    return { paused: false, untilMs: null, remainingMinutes: 0, message: null, errorCode: null };
  }
  const state = loadBakongDailyLimitState();
  if (!state) {
    return { paused: false, untilMs: null, remainingMinutes: 0, message: null, errorCode: null };
  }
  const tokenKey = computeBakongTokenKey(cfg.bakongToken);
  if (state.tokenKey !== tokenKey || nowMs >= state.untilMs) {
    if (nowMs >= state.untilMs) {
      saveBakongDailyLimitState(null);
    }
    return { paused: false, untilMs: null, remainingMinutes: 0, message: null, errorCode: null };
  }
  return {
    paused: true,
    untilMs: state.untilMs,
    remainingMinutes: Math.max(1, Math.ceil((state.untilMs - nowMs) / 60_000)),
    message: state.message,
    errorCode: state.errorCode,
  };
}

export function isBakongDailyLimitPaused(nowMs = Date.now()): boolean {
  return getBakongDailyLimitStatus(nowMs).paused;
}

export function resetBakongRateLimitCacheForTests(): void {
  bakongDailyLimitState = null;
  bakongDailyLimitLoadedFromDisk = false;
  bakongUnavailableState = null;
}

export function getBakongUnavailableStatus(nowMs = Date.now(), tokenKey?: string): {
  paused: boolean;
  untilMs: number | null;
  retryAfterMs: number;
  httpStatus: number | null;
  errorCode: number | string | null;
  message: string | null;
} {
  if (!bakongUnavailableState) {
    return {
      paused: false,
      untilMs: null,
      retryAfterMs: 0,
      httpStatus: null,
      errorCode: null,
      message: null,
    };
  }
  if (
    (tokenKey && bakongUnavailableState.tokenKey !== tokenKey) ||
    nowMs >= bakongUnavailableState.untilMs
  ) {
    if (nowMs >= bakongUnavailableState.untilMs) {
      bakongUnavailableState = null;
    }
    return {
      paused: false,
      untilMs: null,
      retryAfterMs: 0,
      httpStatus: null,
      errorCode: null,
      message: null,
    };
  }
  return {
    paused: true,
    untilMs: bakongUnavailableState.untilMs,
    retryAfterMs: Math.max(1_000, bakongUnavailableState.untilMs - nowMs),
    httpStatus: bakongUnavailableState.httpStatus,
    errorCode: bakongUnavailableState.errorCode,
    message: bakongUnavailableState.message,
  };
}

function isBakongDailyLimitError(
  errorCode: number | string | null,
  gatewayMessage: string | null
): boolean {
  if (errorCode === 17 || String(errorCode ?? '') === '17') return true;
  const msg = (gatewayMessage || '').toLowerCase();
  return msg.includes('daily request limit') || /limit of \d+ exceeded/.test(msg);
}

export function isBakongTemporaryUnavailableError(
  httpStatus: number,
  errorCode: number | string | null,
  gatewayMessage: string | null
): boolean {
  if (httpStatus === 502 || httpStatus === 503 || httpStatus === 504) return true;
  if (errorCode === 20 || String(errorCode ?? '') === '20') return true;
  const msg = (gatewayMessage || '').toLowerCase();
  return (
    msg.includes('service is currently unavailable') ||
    msg.includes('service temporarily unavailable') ||
    msg.includes('temporarily unavailable')
  );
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

  const cleanMd5 = String(md5 || '').trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(cleanMd5)) {
    return {
      verified: false,
      provider: 'bakong',
      status: 'PENDING',
      amount: null,
      currency: null,
      gatewayRef: null,
      raw: null,
      error: 'Invalid KHQR MD5 hash format (expected 32 hex characters).',
    };
  }

  const tokenKey = computeBakongTokenKey(cfg.bakongToken);
  const dailyLimitStatus = getBakongDailyLimitStatus();
  if (dailyLimitStatus.paused) {
    return {
      verified: false,
      provider: 'bakong',
      status: 'PENDING',
      amount: null,
      currency: null,
      gatewayRef: null,
      notFound: false,
      errorCode: dailyLimitStatus.errorCode,
      gatewayMessage: dailyLimitStatus.message,
      unavailable: true,
      retryAfterMs: 60_000,
      raw: null,
      error:
        'Bakong Open API daily request limit reached (errorCode 17). Auto-checking is temporarily paused until tomorrow — please upload your receipt photo for manual Admin verification.',
    };
  }

  const unavailableStatus = getBakongUnavailableStatus(Date.now(), tokenKey);
  if (unavailableStatus.paused) {
    const waitSeconds = Math.max(1, Math.ceil(unavailableStatus.retryAfterMs / 1000));
    const statusLabel = unavailableStatus.httpStatus ? `HTTP ${unavailableStatus.httpStatus}` : 'unavailable';
    return {
      verified: false,
      provider: 'bakong',
      status: 'PENDING',
      amount: null,
      currency: null,
      gatewayRef: null,
      notFound: false,
      errorCode: unavailableStatus.errorCode,
      gatewayMessage: unavailableStatus.message,
      unavailable: true,
      retryAfterMs: unavailableStatus.retryAfterMs,
      raw: null,
      error: `Bakong Open API is temporarily unavailable (${statusLabel}). Auto-checking will retry in ~${waitSeconds}s — please upload your receipt photo or contact Admin for fast verification.`,
    };
  }

  let baseUrlHost = 'bakong-api';
  try {
    baseUrlHost = new URL(cfg.bakongBaseUrl).host;
  } catch {
    // keep fallback label
  }

  try {
    const res = await fetch(`${cfg.bakongBaseUrl}/v1/check_transaction_by_md5`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.bakongToken}`,
      },
      body: JSON.stringify({ md5: cleanMd5 }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      if (isBakongTemporaryUnavailableError(res.status, null, null)) {
        const nowMs = Date.now();
        const untilMs = nowMs + BAKONG_UNAVAILABLE_COOLDOWN_MS;
        const shouldLog =
          !bakongUnavailableState ||
          bakongUnavailableState.tokenKey !== tokenKey ||
          nowMs >= bakongUnavailableState.untilMs;
        bakongUnavailableState = {
          tokenKey,
          untilMs,
          httpStatus: res.status,
          errorCode: 20,
          message: 'Service is currently unavailable. Please try again later.',
        };
        if (shouldLog) {
          console.info(
            `[bakong] Open API temporarily unavailable on ${baseUrlHost} (HTTP ${res.status}, non-JSON); pausing auto-checks for 60s. Manual receipt verification remains active.`
          );
        }
        return {
          verified: false,
          provider: 'bakong',
          status: 'PENDING',
          amount: null,
          currency: null,
          gatewayRef: null,
          notFound: false,
          errorCode: 20,
          unavailable: true,
          retryAfterMs: BAKONG_UNAVAILABLE_COOLDOWN_MS,
          raw: null,
          error: `Bakong Open API is temporarily unavailable (HTTP ${res.status}). Auto-checking will retry in ~60s — please upload your receipt photo or contact Admin for fast verification.`,
        };
      }
      console.error(
        JSON.stringify({
          scope: 'bakong_check',
          baseUrlHost,
          httpStatus: res.status,
          md5Prefix: cleanMd5.slice(0, 8),
          error: 'non_json_response',
        })
      );
      return {
        verified: false,
        provider: 'bakong',
        status: 'PENDING',
        amount: null,
        currency: null,
        gatewayRef: null,
        retryAfterMs: 15_000,
        raw: null,
        error: `Unexpected non-JSON response (${res.status}) from Bakong Open API.`,
      };
    }

    const json = (await res.json()) as {
      responseCode?: number;
      responseMessage?: string;
      errorCode?: number | string;
      data?: {
        hash?: string;
        amount?: number | string;
        currency?: string;
        externalRef?: string;
        toAccountId?: string;
        receivingAccountId?: string;
        receiverAccountId?: string;
        merchantAccountId?: string;
        accountNumber?: string;
      } | null;
    };

    if (json?.responseCode === 0 && json?.data) {
      if (loadBakongDailyLimitState()?.tokenKey === tokenKey) {
        saveBakongDailyLimitState(null);
      }
      if (bakongUnavailableState?.tokenKey === tokenKey) {
        bakongUnavailableState = null;
      }
      const rawAmount = json.data.amount;
      const hasAmount = rawAmount !== undefined && rawAmount !== null && String(rawAmount).trim() !== '';
      const parsedAmount = hasAmount ? Number(rawAmount) : null;
      const recipientAccountId =
        json.data.toAccountId ||
        json.data.receivingAccountId ||
        json.data.receiverAccountId ||
        json.data.merchantAccountId ||
        json.data.accountNumber ||
        null;
      const transactionHash = json.data.hash ? String(json.data.hash).trim() : null;
      return {
        verified: true,
        provider: 'bakong',
        status: 'PAID',
        amount: parsedAmount !== null && Number.isFinite(parsedAmount) ? parsedAmount : null,
        currency: normalizeBakongCurrency(json.data.currency),
        gatewayRef: transactionHash || json.data.externalRef || null,
        transactionHash,
        recipientAccountId: recipientAccountId ? String(recipientAccountId).trim() : null,
        notFound: false,
        raw: json as unknown as Record<string, unknown>,
      };
    }

    const gatewayMessage = json?.responseMessage
      ? String(json.responseMessage).trim().slice(0, 240)
      : null;
    const errorCode =
      json?.errorCode !== undefined && json?.errorCode !== null ? json.errorCode : null;

    if (isBakongDailyLimitError(errorCode, gatewayMessage)) {
      const nowMs = Date.now();
      const untilMs = computeNextBakongQuotaResetMs(nowMs);
      saveBakongDailyLimitState({
        tokenKey,
        untilMs,
        message: gatewayMessage || 'Daily request limit exceeded.',
        errorCode: errorCode ?? 17,
      });
      console.info(
        `[bakong] Daily API quota reached on ${baseUrlHost}; auto-checking paused until ${new Date(untilMs).toISOString()} (${Math.round((untilMs - nowMs) / 60_000)}m). Manual receipt verification remains active.`
      );
      return {
        verified: false,
        provider: 'bakong',
        status: 'PENDING',
        amount: null,
        currency: null,
        gatewayRef: null,
        notFound: false,
        errorCode: errorCode ?? 17,
        gatewayMessage,
        unavailable: true,
        retryAfterMs: 60_000,
        raw: json as unknown as Record<string, unknown>,
        error:
          'Bakong Open API daily request limit reached (errorCode 17). Auto-checking is temporarily paused until tomorrow — please upload your receipt photo for manual Admin verification.',
      };
    }

    if (isBakongTemporaryUnavailableError(res.status, errorCode, gatewayMessage)) {
      const nowMs = Date.now();
      const untilMs = nowMs + BAKONG_UNAVAILABLE_COOLDOWN_MS;
      const shouldLog =
        !bakongUnavailableState ||
        bakongUnavailableState.tokenKey !== tokenKey ||
        nowMs >= bakongUnavailableState.untilMs;
      bakongUnavailableState = {
        tokenKey,
        untilMs,
        httpStatus: res.status,
        errorCode: errorCode ?? 20,
        message: gatewayMessage || 'Service is currently unavailable. Please try again later.',
      };
      if (shouldLog) {
        console.info(
          `[bakong] Open API temporarily unavailable on ${baseUrlHost} (HTTP ${res.status}, errorCode ${errorCode ?? 'n/a'}); pausing auto-checks for 60s. Manual receipt verification remains active.`
        );
      }
      return {
        verified: false,
        provider: 'bakong',
        status: 'PENDING',
        amount: null,
        currency: null,
        gatewayRef: null,
        notFound: false,
        errorCode: errorCode ?? 20,
        gatewayMessage,
        unavailable: true,
        retryAfterMs: BAKONG_UNAVAILABLE_COOLDOWN_MS,
        raw: json as unknown as Record<string, unknown>,
        error: `Bakong Open API is temporarily unavailable (HTTP ${res.status}). Auto-checking will retry in ~60s — please upload your receipt photo or contact Admin for fast verification.`,
      };
    }

    console.warn(
      JSON.stringify({
        scope: 'bakong_check',
        baseUrlHost,
        httpStatus: res.status,
        responseCode: json?.responseCode ?? null,
        errorCode,
        responseMessage: gatewayMessage,
        md5Prefix: cleanMd5.slice(0, 8),
      })
    );

    if (res.status === 401 || res.status === 403) {
      return {
        verified: false,
        provider: 'bakong',
        status: 'PENDING',
        amount: null,
        currency: null,
        gatewayRef: null,
        errorCode,
        gatewayMessage,
        raw: null,
        error: `Bakong Open API rejected server token (HTTP ${res.status}). Check BAKONG_API_TOKEN and BAKONG_BASE_URL.`,
      };
    }

    if (res.status === 429 || !res.ok) {
      return {
        verified: false,
        provider: 'bakong',
        status: 'PENDING',
        amount: null,
        currency: null,
        gatewayRef: null,
        errorCode,
        gatewayMessage,
        retryAfterMs: res.status === 429 ? BAKONG_HTTP_429_RETRY_AFTER_MS : 15_000,
        raw: json as unknown as Record<string, unknown>,
        error:
          res.status === 429
            ? 'Bakong Open API rate limit reached (HTTP 429). Retrying automatically.'
            : `Bakong Open API error (HTTP ${res.status})${gatewayMessage ? `: ${gatewayMessage}` : '.'}`,
      };
    }

    const msg = (gatewayMessage || '').toLowerCase();
    const hasNonNotFoundErrorCode = errorCode !== null && String(errorCode) !== '1';
    const isNotFound =
      !hasNonNotFoundErrorCode &&
      (json?.errorCode === 1 ||
        String(json?.errorCode ?? '') === '1' ||
        msg.includes('not be found') ||
        msg.includes('not found'));

    if (bakongUnavailableState?.tokenKey === tokenKey) {
      bakongUnavailableState = null;
    }
    return {
      verified: true,
      provider: 'bakong',
      status: 'PENDING',
      amount: null,
      currency: null,
      gatewayRef: null,
      notFound: isNotFound,
      errorCode,
      gatewayMessage,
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
