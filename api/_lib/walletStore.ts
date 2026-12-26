import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {
  DEFAULT_BAKONG_ACCOUNT_ID,
  DEFAULT_BAKONG_ACCOUNT_INFORMATION,
  DEFAULT_BAKONG_ACQUIRING_BANK,
  DEFAULT_BAKONG_MERCHANT_NAME,
  checkBakongTransactionByMd5,
  checkPayWayTransaction,
  computeKhqrMd5,
  doesBakongRecipientMatch,
  evaluatePaidAmountAndCurrency,
  getGatewayConfig,
  getGatewayReadiness,
  initiateGatewayPayment,
  isExplicitLiveProvider,
  isLiveGatewayConfigured,
  normalizeBakongCurrency,
  type PaymentGatewayProvider,
} from './paymentGateway';
import { pushSystemAndTelegramAlert } from './systemAlertsStore';
import { publishPaymentEvent } from './paymentEvents';

export type WalletLanguage = 'km' | 'en';
export type WalletTheme = 'dark' | 'light';
export type PaymentMethod = 'ABA Pay' | 'KHQR' | 'Wing' | 'Visa';
export type PaymentStatus = 'pending' | 'verifying_manual' | 'paid' | 'credited' | 'failed' | 'expired';
export type CanonicalPaymentStatus =
  | 'PENDING'
  | 'VERIFYING_MANUAL'
  | 'PAID'
  | 'CREDITED'
  | 'FAILED'
  | 'EXPIRED';
export type AdminAlertType =
  | 'payment_success'
  | 'payment_failed'
  | 'webhook_duplicate'
  | 'manual_verification';

export interface ServerToolDefinition {
  slug: string;
  name: string;
  description: string;
  is_pro: boolean;
  cost: number;
  active: boolean;
  route: string;
}

export interface WalletUserRecord {
  userId: string;
  accountName: string;
  email: string;
  credit: number;
  balance: number;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  creditExpiresAt?: string | null;
  unlockedTools?: string[];
  language: WalletLanguage;
  theme: WalletTheme;
  notificationsEnabled: boolean;
  passwordHash?: string;
  passwordSalt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WalletTransactionRecord {
  id: string;
  userId: string;
  type: 'topup' | 'tool_use' | 'admin_adjust';
  description: string;
  creditDelta: number;
  amountUsd: number | null;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  uniquePaymentId: string;
  tranId?: string;
  amountUsd: number;
  currency?: 'USD' | 'KHR';
  provider?: PaymentGatewayProvider;
  qrString?: string | null;
  checkoutUrl?: string | null;
  qrMd5?: string | null;
  expiresAt?: string | null;
  gatewayRef?: string | null;
  gatewayConfigured?: boolean;
  missingEnvVars?: string[];
  gatewayMessage?: string | null;
  credits: number;
  method: PaymentMethod;
  status: PaymentStatus;
  billingCycle?: '1m' | '1y' | null;
  planId?: 'pro' | null;
  toolSlug?: string | null;
  invoiceNumber?: string | null;
  adminNote?: string | null;
  verifiedBy?: string | null;
  eventId?: string | null;
  referenceCode?: string | null;
  manualCaseId?: string | null;
  rejectedReason?: string | null;
  webhookStatus: string;
  webhookPayload: Record<string, unknown> | null;
  webhookVerifiedAt: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface AdminAlertRecord {
  id: string;
  type: AdminAlertType;
  paymentId: string;
  userId: string | null;
  userName: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface ManualGrantAuditLog {
  id: string;
  adminId: string;
  userId: string;
  toolSlug?: string | null;
  plan?: 'free' | 'pro' | null;
  proExpiresAt?: string | null;
  note?: string | null;
  createdAt: string;
}

export interface ManualVerificationCaseRecord {
  caseId: string;
  tranId: string;
  userId: string;
  userName: string;
  userEmail: string;
  amountUsd: number;
  currency: 'USD' | 'KHR';
  credits: number;
  provider: string;
  referenceCode: string | null;
  receiptUrl: string | null;
  receiptImageData: string | null;
  receiptFileName: string | null;
  receiptMime: string | null;
  receiptSize: number | null;
  hasReceiptImage: boolean;
  notes: string | null;
  status: 'open' | 'approved' | 'rejected';
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectedReason: string | null;
  telegramChatId?: string | null;
  telegramMessageId?: number | null;
  telegramHasPhoto?: boolean;
  telegramCaption?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminActionLogRecord {
  id: string;
  action:
    | 'approve_manual_case'
    | 'reject_manual_case'
    | 'confirm_payment'
    | 'reject_payment'
    | 'notify_user';
  tranId: string | null;
  caseId: string | null;
  userId: string | null;
  actor: string;
  channel: string;
  reason?: string | null;
  amountUsd?: number | null;
  creditsAdded?: number;
  message?: string | null;
  createdAt: string;
}

export interface UserNotificationRecord {
  id: string;
  userId: string;
  userEmail: string;
  tranId: string | null;
  status: 'success' | 'failed' | 'info';
  amountUsd: number | null;
  currency: 'USD' | 'KHR';
  credits: number;
  title: string;
  message: string;
  senderEmail: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface BankReceivingInfo {
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  bakongAccountId: string;
  note: string;
  updatedAt: string;
}

export const DEFAULT_BANK_RECEIVING_INFO: BankReceivingInfo = {
  bankName: DEFAULT_BAKONG_ACQUIRING_BANK,
  accountNumber: DEFAULT_BAKONG_ACCOUNT_INFORMATION,
  accountHolder: DEFAULT_BAKONG_MERCHANT_NAME,
  bakongAccountId: DEFAULT_BAKONG_ACCOUNT_ID,
  note: '',
  updatedAt: '',
};

export type WalletInboxCategory =
  | 'payment'
  | 'admin_credit'
  | 'low_credit'
  | 'expiry_warning';

export interface WalletInboxMessage {
  id: string;
  userId: string;
  userEmail: string;
  category: WalletInboxCategory;
  titleKm: string;
  titleEn: string;
  messageKm: string;
  messageEn: string;
  amountUsd?: number | null;
  creditsDelta?: number | null;
  creditsAfter?: number | null;
  plan?: 'free' | 'pro' | null;
  expiresAt?: string | null;
  isRead: boolean;
  dedupeKey?: string;
  createdAt: string;
}

interface WalletLedgerStore {
  users: Record<string, WalletUserRecord>;
  transactions: WalletTransactionRecord[];
  payments: PaymentRecord[];
  alerts: AdminAlertRecord[];
  inbox?: WalletInboxMessage[];
  manualCases?: ManualVerificationCaseRecord[];
  adminActionLogs?: AdminActionLogRecord[];
  manualGrantLogs?: ManualGrantAuditLog[];
  userNotifications?: UserNotificationRecord[];
  processedEventIds?: string[];
  bankInfo?: BankReceivingInfo;
  creditPerUsd?: number;
  defaultCreditExpiryDays?: number;
}

const DATA_DIR = process.env.VERCEL ? path.resolve(os.tmpdir(), 'edu-data') : path.resolve(process.cwd(), '.data');
const LEDGER_FILE_PATH = path.resolve(DATA_DIR, 'wallet-ledger.json');

export const ALLOWED_PAYMENT_METHODS: ReadonlySet<PaymentMethod> = new Set([
  'ABA Pay',
  'KHQR',
  'Wing',
  'Visa',
]);

export const SERVER_TOOLS: readonly ServerToolDefinition[] = [
  {
    slug: 'ai-writing',
    name: 'AI Writing',
    description: 'Generate essays, articles, and creative content with AI.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-writing',
  },
  {
    slug: 'ai-translator',
    name: 'AI Translator',
    description: 'Translate text between dozens of languages instantly.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-translator',
  },
  {
    slug: 'ai-grammar-checker',
    name: 'AI Grammar Checker',
    description: 'Fix grammar, spelling, and style in your writing.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-grammar-checker',
  },
  {
    slug: 'ai-resume-builder',
    name: 'AI Resume Builder',
    description: 'Craft a polished resume with AI guidance.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-resume-builder',
  },
  {
    slug: 'ai-programming',
    name: 'AI Programming Assistant',
    description: 'Get help writing and debugging code.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-programming',
  },
  {
    slug: 'ai-coding-helper',
    name: 'AI Coding Helper',
    description: 'Explain snippets and suggest improvements.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-coding-helper',
  },
  {
    slug: 'ai-chat',
    name: 'AI Chat Assistant',
    description: 'Conversational AI for any question.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-chat',
  },
  {
    slug: 'ai-math-solver',
    name: 'AI Math Solver',
    description: 'Solve equations and explain steps.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-math-solver',
  },
  {
    slug: 'ai-quiz-generator',
    name: 'AI Quiz Generator',
    description: 'Create quizzes from any topic.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-quiz-generator',
  },
  {
    slug: 'ai-flashcards',
    name: 'AI Flashcard Generator',
    description: 'Turn notes into study flashcards.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-flashcards',
  },
  {
    slug: 'ai-voice-report',
    name: 'AI Voice Report Summarizer',
    description: 'Transcribe and summarize voice audio into clean reports.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/tools/ai-voice-report',
  },
  {
    slug: 'photo-studio',
    name: '4x6 AI Photo Studio',
    description: 'Create 4x6 ID photos with AI background removal and outfits.',
    is_pro: true,
    cost: 1,
    active: true,
    route: '/photo-studio',
  },
  {
    slug: 'ai-pdf-reader',
    name: 'AI PDF Reader',
    description: 'Extract and understand content from PDF documents.',
    is_pro: true,
    cost: 2,
    active: true,
    route: '/tools/ai-pdf-reader',
  },
  {
    slug: 'ai-doc-summarizer',
    name: 'AI Document Summarizer',
    description: 'Summarize long documents into key points.',
    is_pro: true,
    cost: 2,
    active: true,
    route: '/tools/ai-doc-summarizer',
  },
  {
    slug: 'ai-image-generator',
    name: 'AI Image Generator',
    description: 'Create stunning images from text prompts.',
    is_pro: true,
    cost: 1,
    active: true,
    route: '/tools/ai-image-generator',
  },
  {
    slug: 'ai-logo-generator',
    name: 'AI Logo Generator',
    description: 'Design professional logos in seconds.',
    is_pro: true,
    cost: 1,
    active: true,
    route: '/tools/ai-logo-generator',
  },
  {
    slug: 'ai-presentation',
    name: 'AI Presentation Generator',
    description: 'Build slide decks from a topic outline.',
    is_pro: true,
    cost: 3,
    active: true,
    route: '/tools/ai-presentation',
  },
  {
    slug: 'ai-research',
    name: 'AI Research Assistant',
    description: 'Find and organize research sources.',
    is_pro: true,
    cost: 2,
    active: true,
    route: '/tools/ai-research',
  },
];

const SERVER_TOOL_MAP = new Map<string, ServerToolDefinition>(
  SERVER_TOOLS.map((tool) => [tool.slug, tool])
);

const EPHEMERAL_PREVIEW_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');

let cachedLedger: WalletLedgerStore | null = null;
let txChain: Promise<unknown> = Promise.resolve();

function withTxLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = txChain.then(fn, fn);
  txChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export const SYSTEM_DEFAULT_CREDIT_PER_USD = 20;

export function getDefaultCreditPerUsd(): number {
  const raw = Number(process.env.CREDIT_PER_USD);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 10_000) {
    return Math.round(raw);
  }
  return SYSTEM_DEFAULT_CREDIT_PER_USD;
}

export function getCreditPerUsd(): number {
  const store = loadLedger();
  if (
    typeof store.creditPerUsd === 'number' &&
    Number.isFinite(store.creditPerUsd) &&
    store.creditPerUsd >= 1 &&
    store.creditPerUsd <= 10_000
  ) {
    return Math.round(store.creditPerUsd);
  }
  return getDefaultCreditPerUsd();
}

export async function hydrateCreditRateFromSupabase(): Promise<number> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return getCreditPerUsd();
  try {
    const res = await fetch(
      `${supa.url}/rest/v1/site_content?id=eq.wallet.credit_per_usd&select=value_en&limit=1`,
      {
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
        },
        signal: AbortSignal.timeout(3000),
      }
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ value_en?: string | null }>;
      const raw = Number(rows?.[0]?.value_en);
      if (Number.isFinite(raw) && raw >= 1 && raw <= 10_000) {
        const store = loadLedger();
        const rounded = Math.round(raw);
        if (store.creditPerUsd !== rounded) {
          store.creditPerUsd = rounded;
          saveLedger(store);
        }
        return rounded;
      }
    }
  } catch {
    // Non-blocking remote read fallback
  }
  return getCreditPerUsd();
}

export async function setAdminCreditPerUsd(
  rateInput: unknown
): Promise<
  | {
      ok: true;
      status: number;
      creditPerUsd: number;
      defaultCreditPerUsd: number;
      isCustomRate: boolean;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const defaultRate = getDefaultCreditPerUsd();
  const isReset =
    rateInput === null ||
    rateInput === undefined ||
    String(rateInput).trim() === '' ||
    String(rateInput).trim().toLowerCase() === 'default';

  let nextCustomRate: number | undefined;
  if (!isReset) {
    const parsed = Number(rateInput);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 10_000) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RATE',
        error: 'Credit per $1.00 must be a number between 1 and 10,000.',
      };
    }
    const rounded = Math.round(parsed);
    if (rounded !== defaultRate) {
      nextCustomRate = rounded;
    }
  }

  return withTxLock(async () => {
    const store = loadLedger();
    if (nextCustomRate !== undefined) {
      store.creditPerUsd = nextCustomRate;
    } else {
      delete store.creditPerUsd;
    }
    saveLedger(store);

    const effectiveRate = nextCustomRate ?? defaultRate;
    const supa = getSupabaseServiceEnv();
    if (supa) {
      try {
        await fetch(`${supa.url}/rest/v1/site_content?on_conflict=id`, {
          method: 'POST',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal',
          },
          body: JSON.stringify([
            {
              id: 'wallet.credit_per_usd',
              section: 'wallet',
              value_en: String(effectiveRate),
              value_km: String(effectiveRate),
              updated_at: new Date().toISOString(),
            },
          ]),
          signal: AbortSignal.timeout(3500),
        });
      } catch {
        // Non-blocking remote sync
      }
    }

    return {
      ok: true,
      status: 200,
      creditPerUsd: effectiveRate,
      defaultCreditPerUsd: defaultRate,
      isCustomRate: effectiveRate !== defaultRate,
    };
  });
}

export function creditsToUsd(credits: number, rate = getCreditPerUsd()): number {
  return Math.round((credits / Math.max(rate, 1)) * 100) / 100;
}

export const SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS = 30;

export function getCreditExpiryDays(): number {
  const store = loadLedger();
  if (
    typeof store.defaultCreditExpiryDays === 'number' &&
    Number.isFinite(store.defaultCreditExpiryDays) &&
    store.defaultCreditExpiryDays >= 0 &&
    store.defaultCreditExpiryDays <= 3650
  ) {
    return Math.round(store.defaultCreditExpiryDays);
  }
  return SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS;
}

export async function hydrateCreditExpiryDaysFromSupabase(): Promise<number> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return getCreditExpiryDays();
  try {
    const res = await fetch(
      `${supa.url}/rest/v1/site_content?id=eq.wallet.default_credit_expiry_days&select=value_en&limit=1`,
      {
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
        },
        signal: AbortSignal.timeout(3000),
      }
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ value_en?: string | null }>;
      const raw = Number(rows?.[0]?.value_en);
      if (Number.isFinite(raw) && raw >= 0 && raw <= 3650) {
        const rounded = Math.round(raw);
        const store = loadLedger();
        if (store.defaultCreditExpiryDays !== rounded) {
          store.defaultCreditExpiryDays = rounded;
          saveLedger(store);
        }
        return rounded;
      }
    }
  } catch {
    // Non-blocking remote read fallback
  }
  return getCreditExpiryDays();
}

export async function setAdminCreditExpiryDays(
  daysInput: unknown
): Promise<
  | {
      ok: true;
      status: number;
      defaultCreditExpiryDays: number;
      systemDefaultCreditExpiryDays: number;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const isReset =
    daysInput === null ||
    daysInput === undefined ||
    String(daysInput).trim() === '' ||
    String(daysInput).trim().toLowerCase() === 'default';

  let nextDays = SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS;
  if (!isReset) {
    const parsed = Number(daysInput);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 3650) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_EXPIRY_DAYS',
        error: 'Credit validity days must be between 0 (never expires) and 3,650 days.',
      };
    }
    nextDays = Math.round(parsed);
  }

  return withTxLock(async () => {
    const store = loadLedger();
    store.defaultCreditExpiryDays = nextDays;
    saveLedger(store);

    const supa = getSupabaseServiceEnv();
    if (supa) {
      try {
        await fetch(`${supa.url}/rest/v1/site_content?on_conflict=id`, {
          method: 'POST',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal',
          },
          body: JSON.stringify([
            {
              id: 'wallet.default_credit_expiry_days',
              section: 'wallet',
              value_en: String(nextDays),
              value_km: String(nextDays),
              updated_at: new Date().toISOString(),
            },
          ]),
          signal: AbortSignal.timeout(3500),
        });
      } catch {
        // Non-blocking remote sync
      }
    }

    return {
      ok: true,
      status: 200,
      defaultCreditExpiryDays: nextDays,
      systemDefaultCreditExpiryDays: SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS,
    };
  });
}

export function resolveEffectiveCreditState(
  user: Pick<WalletUserRecord, 'credit' | 'balance' | 'creditExpiresAt'>,
  nowMs = Date.now()
): {
  credit: number;
  balance: number;
  creditsExpired: boolean;
  expiredCreditAmount: number;
  creditExpiresAt: string | null;
} {
  const rawCredit = Math.max(0, Number(user.credit) || 0);
  const rawBalance = Math.max(0, Math.round((Number(user.balance) || 0) * 100) / 100);
  const expiresAt = typeof user.creditExpiresAt === 'string' && user.creditExpiresAt.trim()
    ? user.creditExpiresAt.trim()
    : null;
  if (expiresAt) {
    const expMs = Date.parse(expiresAt);
    if (Number.isFinite(expMs) && expMs <= nowMs) {
      return {
        credit: 0,
        balance: 0,
        creditsExpired: rawCredit > 0 || rawBalance > 0,
        expiredCreditAmount: rawCredit,
        creditExpiresAt: expiresAt,
      };
    }
  }
  return {
    credit: rawCredit,
    balance: rawBalance,
    creditsExpired: false,
    expiredCreditAmount: 0,
    creditExpiresAt: expiresAt,
  };
}

function computeGrantedCreditExpiryIso(
  existingExpiry?: string | null,
  hadActiveCredit = false,
  nowMs = Date.now(),
  daysOverride?: number
): string | null {
  const days = typeof daysOverride === 'number' ? Math.round(daysOverride) : getCreditExpiryDays();
  if (days <= 0) return null;
  const candidateMs = nowMs + days * 24 * 60 * 60 * 1000;
  if (hadActiveCredit && existingExpiry) {
    const existingMs = Date.parse(existingExpiry);
    if (Number.isFinite(existingMs) && existingMs > candidateMs) {
      return new Date(existingMs).toISOString();
    }
  }
  return new Date(candidateMs).toISOString();
}

export function hasConfiguredWebhookSecret(): boolean {
  return (process.env.PAYMENT_WEBHOOK_SECRET || '').trim().length > 0;
}

export function isSandboxVerificationEnabled(): boolean {
  if (isExplicitLiveProvider()) return false;
  if (hasConfiguredWebhookSecret()) return false;
  return process.env.NODE_ENV !== 'production';
}

function getEffectiveWebhookSecret(): string {
  const configured = (process.env.PAYMENT_WEBHOOK_SECRET || '').trim();
  if (configured.length > 0) return configured;
  return EPHEMERAL_PREVIEW_WEBHOOK_SECRET;
}

function getSupabaseServiceEnv(): { url: string; serviceKey: string } | null {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
}

interface SupabasePaymentRow {
  id?: string;
  user_id: string;
  unique_payment_id: string;
  tran_id?: string | null;
  amount_usd: number | string;
  currency?: string | null;
  provider?: string | null;
  qr_string?: string | null;
  checkout_url?: string | null;
  qr_md5?: string | null;
  expires_at?: string | null;
  gateway_ref?: string | null;
  credits: number | string;
  method?: string | null;
  status?: string | null;
  webhook_payload?: Record<string, unknown> | null;
  webhook_verified_at?: string | null;
  created_at?: string | null;
}

function mapSupabasePaymentRow(row: SupabasePaymentRow): PaymentRecord {
  const rawStatus = String(row.status || 'pending').toLowerCase();
  const status: PaymentStatus =
    rawStatus === 'credited'
      ? 'credited'
      : rawStatus === 'paid'
        ? 'paid'
        : rawStatus === 'verifying_manual'
          ? 'verifying_manual'
          : rawStatus === 'expired'
            ? 'expired'
            : rawStatus === 'failed'
              ? 'failed'
              : 'pending';
  const rawCurrency = String(row.currency || 'USD').toUpperCase();
  const currency: 'USD' | 'KHR' = rawCurrency === 'KHR' ? 'KHR' : 'USD';
  const rawProvider = String(row.provider || 'sandbox').toLowerCase();
  const provider: PaymentGatewayProvider =
    rawProvider === 'bakong' || rawProvider === 'payway' ? rawProvider : 'sandbox';
  const rawMethod = String(row.method || 'KHQR') as PaymentMethod;
  const method: PaymentMethod = ALLOWED_PAYMENT_METHODS.has(rawMethod) ? rawMethod : 'KHQR';
  const tranId = String(row.tran_id || row.unique_payment_id).trim();
  const payloadBillingCycle =
    row.webhook_payload &&
    typeof row.webhook_payload === 'object' &&
    (row.webhook_payload.planBillingCycle === '1m' || row.webhook_payload.planBillingCycle === '1y')
      ? (row.webhook_payload.planBillingCycle as '1m' | '1y')
      : null;
  const rawManualCase =
    row.webhook_payload &&
    typeof row.webhook_payload === 'object' &&
    row.webhook_payload.manualCase &&
    typeof row.webhook_payload.manualCase === 'object'
      ? (row.webhook_payload.manualCase as Record<string, unknown>)
      : null;
  const payloadCaseId =
    rawManualCase && typeof rawManualCase.caseId === 'string' ? rawManualCase.caseId.trim() : null;
  const payloadReferenceCode =
    rawManualCase && typeof rawManualCase.referenceCode === 'string'
      ? rawManualCase.referenceCode.trim()
      : null;
  const payloadRejectedReason =
    rawManualCase && typeof rawManualCase.rejectedReason === 'string'
      ? rawManualCase.rejectedReason.trim()
      : null;
  const payloadUserName =
    rawManualCase && typeof rawManualCase.userName === 'string' && rawManualCase.userName.trim()
      ? rawManualCase.userName.trim()
      : 'Student';
  const payloadUserEmail =
    rawManualCase && typeof rawManualCase.userEmail === 'string' && rawManualCase.userEmail.trim()
      ? rawManualCase.userEmail.trim()
      : '';
  return {
    id: row.id || crypto.randomUUID(),
    userId: row.user_id,
    userName: payloadUserName,
    userEmail: payloadUserEmail,
    uniquePaymentId: String(row.unique_payment_id || tranId).trim(),
    tranId,
    amountUsd: Number(row.amount_usd) || 0,
    currency,
    provider,
    qrString: row.qr_string ?? null,
    checkoutUrl: row.checkout_url ?? null,
    qrMd5: row.qr_md5 ?? null,
    expiresAt: row.expires_at ?? null,
    gatewayRef: row.gateway_ref ?? null,
    gatewayConfigured: true,
    missingEnvVars: [],
    gatewayMessage: null,
    credits: Number(row.credits) || 0,
    method,
    status,
    billingCycle: payloadBillingCycle,
    manualCaseId: payloadCaseId,
    referenceCode: payloadReferenceCode,
    rejectedReason: payloadRejectedReason,
    webhookStatus:
      status === 'paid' || status === 'credited'
        ? 'verified_paid'
        : status === 'failed'
          ? 'failed'
          : status === 'verifying_manual'
            ? 'manual_verification'
            : 'awaiting_webhook',
    webhookPayload: row.webhook_payload ?? null,
    webhookVerifiedAt: row.webhook_verified_at ?? null,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function buildManualCaseSnapshot(mc: ManualVerificationCaseRecord): Record<string, unknown> {
  const cleanImage =
    typeof mc.receiptImageData === 'string' && mc.receiptImageData.length <= 750_000
      ? mc.receiptImageData
      : null;
  return {
    caseId: mc.caseId,
    tranId: mc.tranId,
    userId: mc.userId,
    userName: mc.userName,
    userEmail: mc.userEmail,
    amountUsd: mc.amountUsd,
    currency: mc.currency,
    credits: mc.credits,
    provider: mc.provider,
    referenceCode: mc.referenceCode ?? null,
    receiptUrl: mc.receiptUrl ?? null,
    receiptImageData: cleanImage,
    receiptFileName: mc.receiptFileName ?? null,
    receiptMime: mc.receiptMime ?? null,
    receiptSize: mc.receiptSize ?? null,
    hasReceiptImage: Boolean(mc.hasReceiptImage || cleanImage),
    notes: mc.notes ?? null,
    status: mc.status,
    reviewedBy: mc.reviewedBy ?? null,
    reviewedAt: mc.reviewedAt ?? null,
    rejectedReason: mc.rejectedReason ?? null,
    telegramChatId: mc.telegramChatId ?? null,
    telegramMessageId: typeof mc.telegramMessageId === 'number' ? mc.telegramMessageId : null,
    telegramHasPhoto: Boolean(mc.telegramHasPhoto),
    telegramCaption: mc.telegramCaption ?? null,
    createdAt: mc.createdAt,
    updatedAt: mc.updatedAt,
  };
}

function attachManualCaseSnapshotToPayment(
  payment: PaymentRecord,
  mc: ManualVerificationCaseRecord
): void {
  const existing =
    payment.webhookPayload && typeof payment.webhookPayload === 'object'
      ? { ...payment.webhookPayload }
      : {};
  existing.manualCase = buildManualCaseSnapshot(mc);
  payment.webhookPayload = existing;
  payment.manualCaseId = mc.caseId;
  if (mc.referenceCode && !payment.referenceCode) {
    payment.referenceCode = mc.referenceCode;
  }
}

function extractManualCaseFromWebhookPayload(
  payment: PaymentRecord,
  ownerOverride?: { userName?: string; userEmail?: string }
): ManualVerificationCaseRecord | null {
  const raw =
    payment.webhookPayload &&
    typeof payment.webhookPayload === 'object' &&
    payment.webhookPayload.manualCase &&
    typeof payment.webhookPayload.manualCase === 'object'
      ? (payment.webhookPayload.manualCase as Record<string, unknown>)
      : null;
  if (!raw || typeof raw.caseId !== 'string' || !raw.caseId.trim()) return null;

  const rawStatus = String(raw.status || '').toLowerCase();
  const inferredStatus: 'open' | 'approved' | 'rejected' =
    rawStatus === 'approved' || payment.status === 'paid' || payment.status === 'credited'
      ? 'approved'
      : rawStatus === 'rejected' || payment.status === 'failed'
        ? 'rejected'
        : 'open';

  const imgData =
    typeof raw.receiptImageData === 'string' && raw.receiptImageData.startsWith('data:image/')
      ? raw.receiptImageData
      : null;

  return {
    caseId: raw.caseId.trim(),
    tranId:
      typeof raw.tranId === 'string' && raw.tranId.trim()
        ? raw.tranId.trim()
        : payment.tranId || payment.uniquePaymentId,
    userId:
      typeof raw.userId === 'string' && raw.userId.trim() ? raw.userId.trim() : payment.userId,
    userName:
      (ownerOverride?.userName && ownerOverride.userName !== 'Student' ? ownerOverride.userName : '') ||
      (typeof raw.userName === 'string' && raw.userName.trim() ? raw.userName.trim() : payment.userName || 'Student'),
    userEmail:
      ownerOverride?.userEmail ||
      (typeof raw.userEmail === 'string' ? raw.userEmail.trim() : payment.userEmail || ''),
    amountUsd:
      typeof raw.amountUsd === 'number' && Number.isFinite(raw.amountUsd)
        ? raw.amountUsd
        : payment.amountUsd,
    currency: String(raw.currency || payment.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
    credits:
      typeof raw.credits === 'number' && Number.isFinite(raw.credits) ? raw.credits : payment.credits,
    provider: typeof raw.provider === 'string' && raw.provider.trim() ? raw.provider.trim() : payment.provider || 'bakong',
    referenceCode: typeof raw.referenceCode === 'string' ? raw.referenceCode : payment.referenceCode ?? null,
    receiptUrl: typeof raw.receiptUrl === 'string' ? raw.receiptUrl : null,
    receiptImageData: imgData,
    receiptFileName: typeof raw.receiptFileName === 'string' ? raw.receiptFileName : null,
    receiptMime: typeof raw.receiptMime === 'string' ? raw.receiptMime : null,
    receiptSize: typeof raw.receiptSize === 'number' ? raw.receiptSize : null,
    hasReceiptImage: Boolean(raw.hasReceiptImage || imgData),
    notes: typeof raw.notes === 'string' ? raw.notes : null,
    status: inferredStatus,
    reviewedBy: typeof raw.reviewedBy === 'string' ? raw.reviewedBy : payment.verifiedBy ?? null,
    reviewedAt: typeof raw.reviewedAt === 'string' ? raw.reviewedAt : payment.webhookVerifiedAt ?? null,
    rejectedReason: typeof raw.rejectedReason === 'string' ? raw.rejectedReason : payment.rejectedReason ?? null,
    telegramChatId: typeof raw.telegramChatId === 'string' ? raw.telegramChatId : null,
    telegramMessageId: typeof raw.telegramMessageId === 'number' ? raw.telegramMessageId : null,
    telegramHasPhoto: Boolean(raw.telegramHasPhoto),
    telegramCaption: typeof raw.telegramCaption === 'string' ? raw.telegramCaption : null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : payment.createdAt,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : payment.updatedAt ?? payment.createdAt,
  };
}

function upsertManualCaseInStore(
  store: WalletLedgerStore,
  incoming: ManualVerificationCaseRecord
): ManualVerificationCaseRecord {
  if (!Array.isArray(store.manualCases)) {
    store.manualCases = [];
  }
  const idx = store.manualCases.findIndex((c) => c.caseId === incoming.caseId);
  if (idx === -1) {
    store.manualCases.unshift(incoming);
    if (store.manualCases.length > 300) store.manualCases.length = 300;
    return incoming;
  }
  const existing = store.manualCases[idx];
  const mergedStatus: 'open' | 'approved' | 'rejected' =
    existing.status === 'approved' || incoming.status === 'approved'
      ? 'approved'
      : existing.status === 'rejected' || incoming.status === 'rejected'
        ? 'rejected'
        : 'open';
  const merged: ManualVerificationCaseRecord = {
    ...existing,
    ...incoming,
    userName:
      existing.userName && existing.userName !== 'Student' ? existing.userName : incoming.userName,
    userEmail: existing.userEmail || incoming.userEmail,
    receiptImageData: existing.receiptImageData ?? incoming.receiptImageData ?? null,
    hasReceiptImage: Boolean(existing.hasReceiptImage || incoming.hasReceiptImage || existing.receiptImageData || incoming.receiptImageData),
    status: mergedStatus,
    reviewedBy: existing.reviewedBy ?? incoming.reviewedBy ?? null,
    reviewedAt: existing.reviewedAt ?? incoming.reviewedAt ?? null,
    rejectedReason: existing.rejectedReason ?? incoming.rejectedReason ?? null,
    telegramChatId: existing.telegramChatId ?? incoming.telegramChatId ?? null,
    telegramMessageId: existing.telegramMessageId ?? incoming.telegramMessageId ?? null,
    telegramHasPhoto: Boolean(existing.telegramHasPhoto || incoming.telegramHasPhoto),
    telegramCaption: existing.telegramCaption ?? incoming.telegramCaption ?? null,
  };
  store.manualCases[idx] = merged;
  return merged;
}

function upsertPaymentInStore(store: WalletLedgerStore, incoming: PaymentRecord): PaymentRecord {
  const idx = store.payments.findIndex(
    (p) =>
      p.uniquePaymentId === incoming.uniquePaymentId ||
      (p.tranId && incoming.tranId && p.tranId === incoming.tranId)
  );
  if (idx === -1) {
    store.payments.push(incoming);
    return incoming;
  }
  const existing = store.payments[idx];
  const mergedStatus: PaymentStatus =
    existing.status === 'paid' ||
    existing.status === 'credited' ||
    incoming.status === 'paid' ||
    incoming.status === 'credited'
      ? existing.status === 'credited' || incoming.status === 'credited'
        ? 'credited'
        : 'paid'
      : existing.status === 'failed' || incoming.status === 'failed'
        ? 'failed'
        : existing.status === 'verifying_manual' || incoming.status === 'verifying_manual'
          ? 'verifying_manual'
          : existing.status === 'expired' || incoming.status === 'expired'
            ? 'expired'
            : 'pending';
  const merged: PaymentRecord = {
    ...existing,
    ...incoming,
    userName: existing.userName && existing.userName !== 'Student' ? existing.userName : incoming.userName,
    userEmail: existing.userEmail || incoming.userEmail,
    status: mergedStatus,
    manualCaseId: incoming.manualCaseId ?? existing.manualCaseId ?? null,
    referenceCode: incoming.referenceCode ?? existing.referenceCode ?? null,
    rejectedReason: incoming.rejectedReason ?? existing.rejectedReason ?? null,
    gatewayRef: incoming.gatewayRef ?? existing.gatewayRef ?? null,
    qrMd5: incoming.qrMd5 ?? existing.qrMd5 ?? null,
    qrString: incoming.qrString ?? existing.qrString ?? null,
  };
  store.payments[idx] = merged;
  return merged;
}

async function hydratePaymentFromSupabase(identifier: {
  tranId?: string | null;
  md5?: string | null;
}): Promise<PaymentRecord | null> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return null;
  const cleanTranId = String(identifier.tranId || '').trim();
  const cleanMd5 = String(identifier.md5 || '').trim().toLowerCase();
  const filters: string[] = [];
  if (cleanTranId) {
    const enc = encodeURIComponent(cleanTranId);
    filters.push(`tran_id.eq.${enc}`, `unique_payment_id.eq.${enc}`);
  }
  if (cleanMd5) {
    filters.push(`qr_md5.eq.${encodeURIComponent(cleanMd5)}`);
  }
  if (filters.length === 0) return null;

  try {
    const res = await fetch(
      `${supa.url}/rest/v1/payments?or=(${filters.join(',')})&order=created_at.desc&limit=1`,
      {
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
        },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) {
      let detail = '';
      try {
        const text = await res.text();
        detail = text.trim().slice(0, 200);
      } catch {
        // ignore body read error
      }
      console.error(
        JSON.stringify({
          scope: 'supabase_hydrate',
          table: 'payments',
          tranId: cleanTranId || null,
          md5Prefix: cleanMd5 ? cleanMd5.slice(0, 8) : null,
          httpStatus: res.status,
          detail: detail || null,
        })
      );
      return null;
    }
    const rows = (await res.json()) as SupabasePaymentRow[];
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const mapped = mapSupabasePaymentRow(rows[0]);
    const store = loadLedger();
    const merged = upsertPaymentInStore(store, mapped);
    const extractedCase = extractManualCaseFromWebhookPayload(merged, {
      userName: merged.userName,
      userEmail: merged.userEmail,
    });
    if (extractedCase) {
      upsertManualCaseInStore(store, extractedCase);
    }
    saveLedger(store);
    return merged;
  } catch (err) {
    console.error(
      JSON.stringify({
        scope: 'supabase_hydrate',
        table: 'payments',
        tranId: cleanTranId || null,
        md5Prefix: cleanMd5 ? cleanMd5.slice(0, 8) : null,
        message: err instanceof Error ? err.message.slice(0, 200) : 'network_error',
      })
    );
    return null;
  }
}

async function findPaidConflictInSupabase(params: {
  excludeTranId: string;
  qrMd5?: string | null;
  gatewayRef?: string | null;
}): Promise<boolean> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return false;
  const filters: string[] = [];
  if (params.qrMd5) filters.push(`qr_md5.eq.${encodeURIComponent(params.qrMd5)}`);
  if (params.gatewayRef) filters.push(`gateway_ref.eq.${encodeURIComponent(params.gatewayRef)}`);
  if (filters.length === 0) return false;

  try {
    const res = await fetch(
      `${supa.url}/rest/v1/payments?status=eq.paid&or=(${filters.join(',')})&select=tran_id,unique_payment_id&limit=5`,
      {
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
        },
        signal: AbortSignal.timeout(3500),
      }
    );
    if (!res.ok) return false;
    const rows = (await res.json()) as Array<{ tran_id?: string | null; unique_payment_id?: string | null }>;
    if (!Array.isArray(rows)) return false;
    return rows.some(
      (r) =>
        String(r.tran_id || '') !== params.excludeTranId &&
        String(r.unique_payment_id || '') !== params.excludeTranId
    );
  } catch {
    return false;
  }
}

function resolvePersistedPaymentProvider(
  payment: Pick<PaymentRecord, 'provider' | 'method'>
): 'payway' | 'bakong' {
  if (payment.provider === 'payway') return 'payway';
  if (payment.provider === 'bakong') return 'bakong';
  return payment.method === 'ABA Pay' || payment.method === 'Visa' ? 'payway' : 'bakong';
}

function isDuplicateErrorOrPayload(
  code: unknown,
  message: unknown
): boolean {
  const codeStr = String(code ?? '').trim().toUpperCase();
  const msgStr = String(message ?? '');
  return (
    codeStr === '23505' ||
    codeStr === 'ALREADY_PAID' ||
    codeStr === 'DUPLICATE_BLOCKED' ||
    /duplicate key|already[_\s-]?paid/i.test(msgStr)
  );
}

async function hydrateUserBalanceFromSupabase(
  userId: string
): Promise<{ credit: number; balance: number } | null> {
  const supa = getSupabaseServiceEnv();
  if (!supa || !userId) return null;
  try {
    const res = await fetch(
      `${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=credit,balance&limit=1`,
      {
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
        },
        signal: AbortSignal.timeout(3500),
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ credit?: number | string | null; balance?: number | string | null }>;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const credit = Number(rows[0].credit ?? 0);
    const balance = Number(rows[0].balance ?? 0);
    if (!Number.isFinite(credit) || !Number.isFinite(balance)) return null;
    return { credit, balance };
  } catch {
    return null;
  }
}

export async function findStoredPaymentSnapshot(identifier: {
  tranId?: string | null;
  md5?: string | null;
}): Promise<PaymentRecord | null> {
  const cleanTranId = String(identifier.tranId || '').trim();
  const cleanMd5 = String(identifier.md5 || '').trim();
  if (!cleanTranId && !cleanMd5) return null;

  const store = loadLedger();
  const local =
    (cleanTranId ? findPaymentById(store, cleanTranId) : undefined) ||
    (cleanMd5 ? findPaymentByMd5(store, cleanMd5) : undefined);
  if (local && local.status !== 'pending') {
    return local;
  }
  const hydrated = await hydratePaymentFromSupabase({ tranId: cleanTranId, md5: cleanMd5 });
  return hydrated ?? local ?? null;
}

async function trySettlePaymentViaSupabaseRpc(params: {
  tranId: string;
  verifiedStatus: 'PAID' | 'FAILED';
  paidAmount: number | null;
  paidCurrency: string;
  gatewayRef: string | null;
  webhookPayload: Record<string, unknown> | null;
  rate: number;
}): Promise<{
  handled: boolean;
  ok?: boolean;
  code?: 'CREDITED' | 'DUPLICATE_BLOCKED' | 'FAILED_RECORDED';
  alreadyProcessed?: boolean;
  needsDuplicateAlert?: boolean;
  paymentStatus?: 'PAID' | 'FAILED';
  credit?: number;
  balance?: number;
  creditsAdded?: number;
}> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return { handled: false };
  try {
    const res = await fetch(`${supa.url}/rest/v1/rpc/settle_payment_atomic`, {
      method: 'POST',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_tran_id: params.tranId,
        p_verified_status: params.verifiedStatus,
        p_paid_amount: params.paidAmount,
        p_paid_currency: params.paidCurrency,
        p_gateway_ref: params.gatewayRef,
        p_webhook_payload: params.webhookPayload,
        p_rate: params.rate,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      if (res.status === 409) {
        return {
          handled: true,
          ok: true,
          code: 'DUPLICATE_BLOCKED',
          alreadyProcessed: true,
          needsDuplicateAlert: true,
          paymentStatus: 'PAID',
          creditsAdded: 0,
        };
      }
      try {
        const errBody = (await res.json()) as {
          code?: string;
          message?: string;
          details?: string;
          error?: string;
        };
        if (
          isDuplicateErrorOrPayload(errBody?.code, errBody?.message) ||
          isDuplicateErrorOrPayload(errBody?.error, errBody?.details)
        ) {
          return {
            handled: true,
            ok: true,
            code: 'DUPLICATE_BLOCKED',
            alreadyProcessed: true,
            needsDuplicateAlert: true,
            paymentStatus: 'PAID',
            creditsAdded: 0,
          };
        }
        console.error(
          JSON.stringify({
            scope: 'wallet_settlement_rpc',
            outcome: 'http_error',
            httpStatus: res.status,
            tranId: params.tranId,
            code: errBody?.code ?? null,
            message: String(errBody?.message || errBody?.error || '').slice(0, 240),
          })
        );
      } catch {
        console.error(
          JSON.stringify({
            scope: 'wallet_settlement_rpc',
            outcome: 'http_error',
            httpStatus: res.status,
            tranId: params.tranId,
          })
        );
      }
      return { handled: false };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      error?: string;
      message?: string;
      alreadyProcessed?: boolean;
      paymentStatus?: string;
      credit?: number;
      balance?: number;
      creditsAdded?: number;
    };
    if (!data) {
      return { handled: false };
    }
    if (
      isDuplicateErrorOrPayload(data.code, data.message) ||
      isDuplicateErrorOrPayload(data.error, data.message)
    ) {
      return {
        handled: true,
        ok: true,
        code: 'DUPLICATE_BLOCKED',
        alreadyProcessed: true,
        needsDuplicateAlert: data.code !== 'DUPLICATE_BLOCKED',
        paymentStatus: data.paymentStatus === 'FAILED' ? 'FAILED' : 'PAID',
        credit: data.credit !== undefined ? Number(data.credit) : undefined,
        balance: data.balance !== undefined ? Number(data.balance) : undefined,
        creditsAdded: 0,
      };
    }
    if (data.code !== 'CREDITED' && data.code !== 'FAILED_RECORDED') {
      console.error(
        JSON.stringify({
          scope: 'wallet_settlement_rpc',
          outcome: 'unhandled_rpc_code',
          tranId: params.tranId,
          code: data.code ?? null,
          message: String(data.message || data.error || '').slice(0, 240),
        })
      );
      return { handled: false };
    }
    return {
      handled: true,
      ok: Boolean(data.ok),
      code: data.code,
      alreadyProcessed: Boolean(data.alreadyProcessed),
      needsDuplicateAlert: false,
      paymentStatus: data.paymentStatus === 'FAILED' ? 'FAILED' : 'PAID',
      credit: data.credit !== undefined ? Number(data.credit) : undefined,
      balance: data.balance !== undefined ? Number(data.balance) : undefined,
      creditsAdded: typeof data.creditsAdded === 'number' ? data.creditsAdded : Number(data.creditsAdded ?? 0),
    };
  } catch (err) {
    console.error(
      JSON.stringify({
        scope: 'wallet_settlement_rpc',
        outcome: 'network_error',
        tranId: params.tranId,
        message: err instanceof Error ? err.message.slice(0, 240) : 'Unknown error',
      })
    );
    return { handled: false };
  }
}

async function hydrateUserWalletFromSupabase(
  userId: string,
  defaults?: { accountName?: string | null; email?: string | null }
): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
  const encUser = encodeURIComponent(userId);
  try {
    const [profRes, txRes, payRes] = await Promise.all([
      fetch(
        `${supa.url}/rest/v1/profiles?id=eq.${encUser}&select=id,full_name,credit,balance,plan,pro_expires_at,language,theme,notifications_enabled&limit=1`,
        {
          headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
          signal: AbortSignal.timeout(3500),
        }
      ),
      fetch(
        `${supa.url}/rest/v1/transactions?user_id=eq.${encUser}&order=created_at.desc&limit=50`,
        {
          headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
          signal: AbortSignal.timeout(3500),
        }
      ),
      fetch(
        `${supa.url}/rest/v1/payments?user_id=eq.${encUser}&order=created_at.desc&limit=15`,
        {
          headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
          signal: AbortSignal.timeout(3500),
        }
      ),
    ]);

    const store = loadLedger();
    const user = ensureUserRecord(store, userId, defaults);
    let dirty = false;

    if (profRes.ok) {
      const rows = (await profRes.json()) as Array<{
        full_name?: string | null;
        credit?: number | string | null;
        balance?: number | string | null;
        plan?: string | null;
        pro_expires_at?: string | null;
        language?: string | null;
        theme?: string | null;
        notifications_enabled?: boolean | null;
      }>;
      const prof = rows?.[0];
      if (prof) {
        if (typeof prof.credit === 'number' || (typeof prof.credit === 'string' && prof.credit !== '')) {
          const remoteCredit = Number(prof.credit);
          if (Number.isFinite(remoteCredit)) {
            user.credit = remoteCredit;
            dirty = true;
          }
        }
        if (typeof prof.balance === 'number' || (typeof prof.balance === 'string' && prof.balance !== '')) {
          const remoteBalance = Number(prof.balance);
          if (Number.isFinite(remoteBalance)) {
            user.balance = Math.round(remoteBalance * 100) / 100;
            dirty = true;
          }
        }
        if (prof.plan === 'pro' || prof.plan === 'free') {
          user.plan = prof.plan;
          user.proExpiresAt = prof.pro_expires_at ?? null;
          dirty = true;
        }
        if (prof.full_name && (!user.accountName || user.accountName === 'Student')) {
          user.accountName = prof.full_name;
          dirty = true;
        }
        if (prof.language === 'km' || prof.language === 'en') {
          user.language = prof.language;
        }
        if (prof.theme === 'dark' || prof.theme === 'light') {
          user.theme = prof.theme;
        }
        if (typeof prof.notifications_enabled === 'boolean') {
          user.notificationsEnabled = prof.notifications_enabled;
        }
      }
    }

    if (txRes.ok) {
      const remoteTxs = (await txRes.json()) as Array<{
        id?: string;
        user_id: string;
        type: 'topup' | 'tool_use' | 'admin_adjust';
        description: string;
        credit_delta: number | string;
        amount_usd: number | string | null;
        created_at: string;
      }>;
      if (Array.isArray(remoteTxs) && remoteTxs.length > 0) {
        const mapped: WalletTransactionRecord[] = remoteTxs.map((r) => ({
          id: r.id || crypto.randomUUID(),
          userId: r.user_id,
          type: r.type,
          description: r.description,
          creditDelta: Number(r.credit_delta) || 0,
          amountUsd: r.amount_usd !== null && r.amount_usd !== undefined ? Number(r.amount_usd) : null,
          createdAt: r.created_at,
        }));
        const otherUsers = store.transactions.filter((tx) => tx.userId !== userId);
        store.transactions = [...mapped, ...otherUsers];
        dirty = true;
      }
    }

    if (payRes.ok) {
      const remotePays = (await payRes.json()) as SupabasePaymentRow[];
      if (Array.isArray(remotePays)) {
        for (const row of remotePays) {
          const merged = upsertPaymentInStore(store, mapSupabasePaymentRow(row));
          const extractedCase = extractManualCaseFromWebhookPayload(merged, {
            userName: user.accountName,
            userEmail: user.email,
          });
          if (extractedCase) {
            upsertManualCaseInStore(store, extractedCase);
          }
          dirty = true;
        }
      }
    }

    if (dirty) {
      saveLedger(store);
    }
  } catch {
    // Keep existing local/in-memory cache if Supabase is temporarily unreachable
  }
}

interface SupabaseAlertRow {
  id?: string;
  type?: string | null;
  payment_id?: string | null;
  user_id?: string | null;
  message?: string | null;
  is_read?: boolean | null;
  created_at?: string | null;
}

interface SupabaseProfileSummaryRow {
  id: string;
  full_name?: string | null;
  credit?: number | string | null;
  balance?: number | string | null;
}

async function hydrateAllPaymentsAndAlertsFromSupabase(): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
  try {
    const headers = {
      apikey: supa.serviceKey,
      Authorization: `Bearer ${supa.serviceKey}`,
    };
    const [payRes, alertRes, profRes] = await Promise.all([
      fetch(`${supa.url}/rest/v1/payments?order=created_at.desc&limit=150`, {
        headers,
        signal: AbortSignal.timeout(4500),
      }),
      fetch(`${supa.url}/rest/v1/admin_alerts?order=created_at.desc&limit=100`, {
        headers,
        signal: AbortSignal.timeout(4000),
      }),
      fetch(`${supa.url}/rest/v1/profiles?select=id,full_name,credit,balance&limit=500`, {
        headers,
        signal: AbortSignal.timeout(4000),
      }),
    ]);

    const store = loadLedger();
    let dirty = false;
    const profileNames = new Map<string, string>();

    if (profRes.ok) {
      const profiles = (await profRes.json()) as SupabaseProfileSummaryRow[];
      if (Array.isArray(profiles)) {
        for (const prof of profiles) {
          if (!prof?.id) continue;
          const cleanName = typeof prof.full_name === 'string' ? prof.full_name.trim() : '';
          if (cleanName) {
            profileNames.set(prof.id, cleanName);
          }
          const existingUser = store.users[prof.id];
          if (existingUser) {
            if (cleanName && (!existingUser.accountName || existingUser.accountName === 'Student')) {
              existingUser.accountName = cleanName;
              dirty = true;
            }
          }
        }
      }
    }

    if (payRes.ok) {
      const remotePays = (await payRes.json()) as SupabasePaymentRow[];
      if (Array.isArray(remotePays)) {
        for (const row of remotePays) {
          const mapped = mapSupabasePaymentRow(row);
          const resolvedName =
            profileNames.get(mapped.userId) ||
            store.users[mapped.userId]?.accountName ||
            mapped.userName;
          const resolvedEmail = store.users[mapped.userId]?.email || mapped.userEmail;
          mapped.userName = resolvedName;
          mapped.userEmail = resolvedEmail;
          const merged = upsertPaymentInStore(store, mapped);
          if ((!merged.userName || merged.userName === 'Student') && resolvedName && resolvedName !== 'Student') {
            merged.userName = resolvedName;
          }
          if (!merged.userEmail && resolvedEmail) {
            merged.userEmail = resolvedEmail;
          }
          const extractedCase = extractManualCaseFromWebhookPayload(merged, {
            userName: merged.userName,
            userEmail: merged.userEmail,
          });
          if (extractedCase) {
            upsertManualCaseInStore(store, extractedCase);
          }
          dirty = true;
        }
      }
    }

    if (alertRes.ok) {
      const remoteAlerts = (await alertRes.json()) as SupabaseAlertRow[];
      if (Array.isArray(remoteAlerts)) {
        const existingKeys = new Set(
          store.alerts.map((a) => `${a.type}|${a.paymentId}|${(a.createdAt || '').slice(0, 19)}`)
        );
        const existingIds = new Set(store.alerts.map((a) => a.id));
        for (const row of remoteAlerts) {
          const type: AdminAlertType =
            row.type === 'payment_success' ||
            row.type === 'webhook_duplicate' ||
            row.type === 'manual_verification'
              ? row.type
              : 'payment_failed';
          const paymentId = String(row.payment_id || '').trim();
          const createdAt = row.created_at || new Date().toISOString();
          const dedupeKey = `${type}|${paymentId}|${createdAt.slice(0, 19)}`;
          const id = row.id || crypto.randomUUID();
          if (existingIds.has(id) || existingKeys.has(dedupeKey)) continue;
          const userId = row.user_id || null;
          store.alerts.push({
            id,
            type,
            paymentId,
            userId,
            userName:
              (userId ? profileNames.get(userId) || store.users[userId]?.accountName : undefined) ||
              'Student',
            message: String(row.message || '').trim(),
            isRead: Boolean(row.is_read),
            createdAt,
          });
          existingIds.add(id);
          existingKeys.add(dedupeKey);
          dirty = true;
        }
        store.alerts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        if (store.alerts.length > 200) store.alerts.length = 200;
      }
    }

    if (dirty) {
      saveLedger(store);
    }
  } catch {
    // Keep existing local/in-memory cache if Supabase is temporarily unreachable
  }
}

export type ExternalPaymentProviderChecker = (payment: PaymentRecord) => Promise<{
  verified: boolean;
  status: 'PAID' | 'FAILED' | 'PENDING';
  amount?: number | null;
  currency?: string | null;
  gatewayRef?: string | null;
  recipientAccountId?: string | null;
  raw?: Record<string, unknown> | null;
  error?: string | null;
}>;

export async function reconcilePendingBakongPayments(params?: {
  userId?: string;
  maxChecks?: number;
  windowHours?: number;
  nowMs?: number;
  skipExpired?: boolean;
  providerChecker?: ExternalPaymentProviderChecker;
  onSettled?: (result: WebhookProcessResult) => Promise<void> | void;
}): Promise<{ checked: number; settled: number }> {
  const customChecker = params?.providerChecker;
  if (!customChecker) {
    if (!isLiveGatewayConfigured()) {
      return { checked: 0, settled: 0 };
    }
    const readiness = getGatewayReadiness();
    if (readiness.provider === 'bakong' && !readiness.configured) {
      return { checked: 0, settled: 0 };
    }
  }

  const maxChecks = Math.max(1, Math.min(Number(params?.maxChecks ?? 10) || 10, 25));
  const nowMs = typeof params?.nowMs === 'number' && Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
  const windowHours =
    typeof params?.windowHours === 'number' && Number.isFinite(params.windowHours) && params.windowHours > 0
      ? params.windowHours
      : 24;
  const cutoffMs = nowMs - windowHours * 60 * 60 * 1000;
  const store = loadLedger();

  const candidates = store.payments
    .filter((p) => {
      if (p.status !== 'pending' && p.status !== 'verifying_manual') return false;
      if (params?.userId && p.userId !== params.userId) return false;
      const createdMs = Date.parse(p.createdAt || '');
      if (Number.isFinite(createdMs) && createdMs < cutoffMs) return false;
      if (params?.skipExpired && p.status === 'pending' && p.expiresAt) {
        const expMs = Date.parse(p.expiresAt);
        if (Number.isFinite(expMs) && nowMs > expMs) return false;
      }
      if (customChecker) return true;
      if (p.provider === 'bakong') return Boolean(p.qrMd5 && p.qrMd5.trim());
      if (p.provider === 'payway') return Boolean((p.tranId || p.uniquePaymentId || '').trim());
      return false;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, maxChecks);

  let checked = 0;
  let settled = 0;
  for (const p of candidates) {
    checked += 1;
    try {
      let res: WebhookProcessResult;
      if (customChecker) {
        const check = await customChecker(p);
        if (check.verified && check.status === 'PAID') {
          res = await creditOnce({
            tranId: p.tranId || p.uniquePaymentId,
            paidAmount: check.amount ?? p.amountUsd,
            paidCurrency: check.currency ?? p.currency ?? 'USD',
            referenceCode: check.gatewayRef ?? undefined,
            gatewayRef: check.gatewayRef ?? undefined,
            verifiedBy: 'CRON_RECONCILE',
            webhookPayload: check.raw ?? undefined,
          });
        } else if (check.verified && check.status === 'FAILED') {
          res = await verifyAndSettlePayment({
            tranId: p.tranId || p.uniquePaymentId,
            trustedWebhookStatus: 'failed',
            verifiedBy: 'CRON_RECONCILE',
            webhookPayload: check.raw ?? undefined,
            allowGatewayQuery: false,
            logDuplicateAlert: false,
          });
        } else {
          res = {
            ok: true,
            status: 200,
            code: 'PENDING',
            canonicalStatus: p.status === 'verifying_manual' ? 'VERIFYING_MANUAL' : 'PENDING',
            paymentStatus: p.status === 'verifying_manual' ? 'VERIFYING_MANUAL' : 'PENDING',
            message: check.error || 'Payment still pending.',
            tran_id: p.tranId || p.uniquePaymentId,
          };
        }
      } else {
        res = await verifyAndSettlePayment({
          tranId: p.tranId || p.uniquePaymentId,
          md5: p.qrMd5 || undefined,
          verifiedBy: 'CRON_RECONCILE',
          allowGatewayQuery: true,
          logDuplicateAlert: false,
        });
      }
      if (res.ok && res.code === 'CREDITED') {
        settled += 1;
        if (params?.onSettled) {
          await params.onSettled(res);
        }
      }
    } catch {
      // Reconciliation is best-effort and must never break wallet/admin loads
    }
  }
  return { checked, settled };
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadLedger(): WalletLedgerStore {
  if (cachedLedger) return cachedLedger;
  try {
    if (fs.existsSync(LEDGER_FILE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LEDGER_FILE_PATH, 'utf8')) as Partial<WalletLedgerStore>;
      cachedLedger = {
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        payments: Array.isArray(parsed.payments) ? parsed.payments : [],
        alerts: Array.isArray(parsed.alerts) ? parsed.alerts : [],
        inbox: Array.isArray(parsed.inbox) ? parsed.inbox.slice(0, 400) : [],
        manualCases: Array.isArray(parsed.manualCases) ? parsed.manualCases : [],
        adminActionLogs: Array.isArray(parsed.adminActionLogs) ? parsed.adminActionLogs.slice(0, 300) : [],
        manualGrantLogs: Array.isArray(parsed.manualGrantLogs) ? parsed.manualGrantLogs.slice(0, 200) : [],
        userNotifications: Array.isArray(parsed.userNotifications)
          ? parsed.userNotifications.slice(0, 500)
          : [],
        processedEventIds: Array.isArray(parsed.processedEventIds)
          ? parsed.processedEventIds.slice(0, 1000)
          : [],
        bankInfo:
          parsed.bankInfo && typeof parsed.bankInfo === 'object'
            ? {
                bankName:
                  typeof parsed.bankInfo.bankName === 'string' && parsed.bankInfo.bankName.trim()
                    ? parsed.bankInfo.bankName.trim()
                    : DEFAULT_BANK_RECEIVING_INFO.bankName,
                accountNumber:
                  typeof parsed.bankInfo.accountNumber === 'string' &&
                  parsed.bankInfo.accountNumber.trim()
                    ? parsed.bankInfo.accountNumber.trim()
                    : DEFAULT_BANK_RECEIVING_INFO.accountNumber,
                accountHolder:
                  typeof parsed.bankInfo.accountHolder === 'string'
                    ? parsed.bankInfo.accountHolder.trim()
                    : '',
                bakongAccountId:
                  typeof parsed.bankInfo.bakongAccountId === 'string'
                    ? parsed.bankInfo.bakongAccountId.trim()
                    : '',
                note: typeof parsed.bankInfo.note === 'string' ? parsed.bankInfo.note.trim() : '',
                updatedAt:
                  typeof parsed.bankInfo.updatedAt === 'string' ? parsed.bankInfo.updatedAt : '',
              }
            : { ...DEFAULT_BANK_RECEIVING_INFO },
        ...(typeof parsed.creditPerUsd === 'number' &&
        Number.isFinite(parsed.creditPerUsd) &&
        parsed.creditPerUsd >= 1 &&
        parsed.creditPerUsd <= 10_000
          ? { creditPerUsd: Math.round(parsed.creditPerUsd) }
          : {}),
        ...(typeof parsed.defaultCreditExpiryDays === 'number' &&
        Number.isFinite(parsed.defaultCreditExpiryDays) &&
        parsed.defaultCreditExpiryDays >= 0 &&
        parsed.defaultCreditExpiryDays <= 3650
          ? { defaultCreditExpiryDays: Math.round(parsed.defaultCreditExpiryDays) }
          : {}),
      };
      return cachedLedger;
    }
  } catch {
    // Fall back to empty in-memory store if file is unreadable or corrupt
  }
  cachedLedger = {
    users: {},
    transactions: [],
    payments: [],
    alerts: [],
    inbox: [],
    manualCases: [],
    adminActionLogs: [],
    manualGrantLogs: [],
    userNotifications: [],
    processedEventIds: [],
    bankInfo: { ...DEFAULT_BANK_RECEIVING_INFO },
  };
  return cachedLedger;
}

function saveLedger(store: WalletLedgerStore): void {
  cachedLedger = store;
  try {
    ensureDataDir();
    fs.writeFileSync(LEDGER_FILE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // Keep in memory if filesystem is read-only
  }
}

function resolveActiveWalletPlan(user: Pick<WalletUserRecord, 'plan' | 'proExpiresAt'>): 'free' | 'pro' | undefined {
  if (!user.plan) return undefined;
  if (user.plan === 'pro') {
    if (user.proExpiresAt) {
      const expiryMs = Date.parse(user.proExpiresAt);
      if (Number.isFinite(expiryMs) && expiryMs <= Date.now()) {
        return 'free';
      }
    }
    return 'pro';
  }
  return 'free';
}

function ensureUserRecord(
  store: WalletLedgerStore,
  userId: string,
  defaults?: { accountName?: string | null; email?: string | null }
): WalletUserRecord {
  const normalizedEmail = (defaults?.email || '').trim().toLowerCase().slice(0, 160);
  const emailAliasKey = normalizedEmail ? `email:${normalizedEmail}` : '';
  const pendingEmailRecord =
    emailAliasKey && emailAliasKey !== userId ? store.users[emailAliasKey] : undefined;

  const existing = store.users[userId];
  if (existing) {
    let changed = false;
    if ((!existing.accountName || existing.accountName === 'Student') && defaults?.accountName) {
      existing.accountName = defaults.accountName.trim().slice(0, 80);
      changed = true;
    }
    if (!existing.email && defaults?.email) {
      existing.email = defaults.email.trim().slice(0, 160);
      changed = true;
    }
    if (pendingEmailRecord) {
      existing.credit = Math.max(0, existing.credit + Math.max(0, pendingEmailRecord.credit || 0));
      existing.balance =
        Math.round(
          (Math.max(0, Number(existing.balance) || 0) +
            Math.max(0, Number(pendingEmailRecord.balance) || 0)) *
            100
        ) / 100;
      if (pendingEmailRecord.plan) {
        existing.plan = pendingEmailRecord.plan;
        existing.proExpiresAt = pendingEmailRecord.proExpiresAt ?? null;
      }
      for (const tx of store.transactions) {
        if (tx.userId === emailAliasKey) tx.userId = userId;
      }
      for (const p of store.payments) {
        if (p.userId === emailAliasKey) p.userId = userId;
      }
      delete store.users[emailAliasKey];
      changed = true;
    }
    if (changed) {
      existing.updatedAt = new Date().toISOString();
      saveLedger(store);
    }
    return existing;
  }

  const now = new Date().toISOString();
  const rate = getCreditPerUsd();
  const initialCredit = pendingEmailRecord ? Math.max(0, pendingEmailRecord.credit || 0) : 0;
  const created: WalletUserRecord = {
    userId,
    accountName:
      (defaults?.accountName || '').trim().slice(0, 80) ||
      (pendingEmailRecord?.accountName && pendingEmailRecord.accountName !== 'Student'
        ? pendingEmailRecord.accountName
        : 'Student'),
    email: (defaults?.email || '').trim().slice(0, 160) || pendingEmailRecord?.email || '',
    credit: initialCredit,
    balance: pendingEmailRecord
      ? Math.max(0, Math.round((Number(pendingEmailRecord.balance) || 0) * 100) / 100)
      : creditsToUsd(initialCredit, rate),
    ...(pendingEmailRecord?.plan
      ? {
          plan: pendingEmailRecord.plan,
          proExpiresAt: pendingEmailRecord.proExpiresAt ?? null,
        }
      : {}),
    language: pendingEmailRecord?.language ?? 'km',
    theme: pendingEmailRecord?.theme ?? 'dark',
    notificationsEnabled: pendingEmailRecord?.notificationsEnabled ?? true,
    createdAt: pendingEmailRecord?.createdAt || now,
    updatedAt: now,
  };
  store.users[userId] = created;
  if (pendingEmailRecord) {
    for (const tx of store.transactions) {
      if (tx.userId === emailAliasKey) tx.userId = userId;
    }
    for (const p of store.payments) {
      if (p.userId === emailAliasKey) p.userId = userId;
    }
    delete store.users[emailAliasKey];
  }
  saveLedger(store);
  return created;
}

function safePublicUser(user: WalletUserRecord) {
  const activePlan = resolveActiveWalletPlan(user);
  const eff = resolveEffectiveCreditState(user);
  return {
    userId: user.userId,
    accountName: user.accountName,
    email: user.email,
    credit: eff.credit,
    balance: eff.balance,
    creditExpiresAt: eff.creditExpiresAt,
    creditsExpired: eff.creditsExpired,
    ...(eff.expiredCreditAmount > 0 ? { expiredCreditAmount: eff.expiredCreditAmount } : {}),
    ...(activePlan ? { plan: activePlan } : {}),
    ...(user.proExpiresAt !== undefined ? { proExpiresAt: user.proExpiresAt } : {}),
    unlockedTools: Array.isArray(user.unlockedTools) ? [...user.unlockedTools] : [],
    language: user.language,
    theme: user.theme,
    notificationsEnabled: user.notificationsEnabled,
    updatedAt: user.updatedAt,
  };
}

async function mirrorProfileToSupabase(user: WalletUserRecord): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
  try {
    const res = await fetch(`${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.userId)}`, {
      method: 'PATCH',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        full_name: user.accountName,
        credit: user.credit,
        balance: user.balance,
        language: user.language,
        theme: user.theme,
        notifications_enabled: user.notificationsEnabled,
      }),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) {
      console.error(
        JSON.stringify({
          scope: 'supabase_mirror',
          table: 'profiles',
          httpStatus: res.status,
        })
      );
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        scope: 'supabase_mirror',
        table: 'profiles',
        message: err instanceof Error ? err.message.slice(0, 200) : 'network_error',
      })
    );
  }
}

async function mirrorTransactionToSupabase(tx: WalletTransactionRecord): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
  try {
    const res = await fetch(`${supa.url}/rest/v1/transactions`, {
      method: 'POST',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        user_id: tx.userId,
        type: tx.type,
        description: tx.description,
        credit_delta: tx.creditDelta,
        amount_usd: tx.amountUsd,
        created_at: tx.createdAt,
      }),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) {
      console.error(
        JSON.stringify({
          scope: 'supabase_mirror',
          table: 'transactions',
          httpStatus: res.status,
        })
      );
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        scope: 'supabase_mirror',
        table: 'transactions',
        message: err instanceof Error ? err.message.slice(0, 200) : 'network_error',
      })
    );
  }
}

async function mirrorPaymentToSupabase(
  payment: PaymentRecord
): Promise<{ ok: boolean; error?: string }> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return { ok: true };
  const persistedProvider = resolvePersistedPaymentProvider(payment);
  const persistedTranId = String(payment.tranId || payment.uniquePaymentId || '').trim();
  const persistedQrMd5Raw =
    payment.qrMd5 ??
    (persistedProvider === 'bakong' && payment.qrString ? computeKhqrMd5(payment.qrString) : null);
  const persistedQrMd5 = persistedQrMd5Raw ? persistedQrMd5Raw.trim().toLowerCase() : null;
  try {
    const res = await fetch(`${supa.url}/rest/v1/payments?on_conflict=unique_payment_id`, {
      method: 'POST',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([
        {
          user_id: payment.userId,
          unique_payment_id: payment.uniquePaymentId || persistedTranId,
          tran_id: persistedTranId,
          amount_usd: payment.amountUsd,
          currency: payment.currency || 'USD',
          provider: persistedProvider,
          qr_string: payment.qrString ?? null,
          checkout_url: payment.checkoutUrl ?? null,
          qr_md5: persistedQrMd5,
          expires_at: payment.expiresAt ?? null,
          gateway_ref: payment.gatewayRef ?? null,
          credits: payment.credits,
          method: payment.method,
          status: payment.status,
          webhook_payload: payment.webhookPayload,
          webhook_verified_at: payment.webhookVerifiedAt,
          created_at: payment.createdAt,
        },
      ]),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) {
      let detail = '';
      try {
        const text = await res.text();
        detail = text.trim().slice(0, 240);
      } catch {
        // ignore body read error
      }
      console.error(
        JSON.stringify({
          scope: 'supabase_mirror',
          table: 'payments',
          tranId: persistedTranId,
          httpStatus: res.status,
          detail: detail || null,
        })
      );
      return {
        ok: false,
        error: `Supabase returned HTTP ${res.status}${detail ? `: ${detail}` : '.'}`,
      };
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 200) : 'network_error';
    console.error(
      JSON.stringify({
        scope: 'supabase_mirror',
        table: 'payments',
        tranId: persistedTranId,
        message,
      })
    );
    return { ok: false, error: message };
  }
}

async function mirrorAlertToSupabase(alert: AdminAlertRecord): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
  try {
    await fetch(`${supa.url}/rest/v1/admin_alerts`, {
      method: 'POST',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        type: alert.type,
        payment_id: alert.paymentId,
        user_id: alert.userId,
        message: alert.message,
        is_read: alert.isRead,
        created_at: alert.createdAt,
      }),
      signal: AbortSignal.timeout(3500),
    });
  } catch {
    // Non-blocking mirror
  }
}

export interface ServerToolPlanOverride {
  is_pro: boolean;
  price?: number;
  cost?: number;
}

export interface ServerToolSettingsLike {
  toolPlanOverrides?: Record<string, ServerToolPlanOverride>;
  disabledTools?: string[];
  deletedTools?: string[];
}

export function getPublicToolCatalog(settings?: ServerToolSettingsLike | null) {
  return {
    creditPerUsd: getCreditPerUsd(),
    defaultCreditPerUsd: getDefaultCreditPerUsd(),
    defaultCreditExpiryDays: getCreditExpiryDays(),
    tools: SERVER_TOOLS.filter((tool) => tool.active).map(
      (tool) => getServerToolBySlug(tool.slug, settings) ?? tool
    ),
  };
}

export function getUserWalletRecord(
  userId: string,
  defaults?: { accountName?: string | null; email?: string | null }
) {
  const store = loadLedger();
  return safePublicUser(ensureUserRecord(store, userId, defaults));
}

export function getWalletSummary(params: {
  userId: string;
  page?: number;
  pageSize?: number;
  accountName?: string | null;
  email?: string | null;
}) {
  const store = loadLedger();
  const user = ensureUserRecord(store, params.userId, {
    accountName: params.accountName,
    email: params.email,
  });

  const pageSize = Math.min(Math.max(Math.floor(Number(params.pageSize) || 10), 1), 50);
  const userTx = store.transactions
    .filter((tx) => tx.userId === params.userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const totalTransactions = userTx.length;
  const totalPages = Math.max(1, Math.ceil(totalTransactions / pageSize));
  const page = Math.min(Math.max(Math.floor(Number(params.page) || 1), 1), totalPages);
  const start = (page - 1) * pageSize;
  const transactions = userTx.slice(start, start + pageSize);

  const pendingPayments = store.payments
    .filter(
      (p) =>
        p.userId === params.userId &&
        (p.status === 'pending' || p.status === 'verifying_manual')
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5)
    .map((p) => ({
      tran_id: p.tranId || p.uniquePaymentId,
      uniquePaymentId: p.uniquePaymentId,
      amountUsd: p.amountUsd,
      currency: p.currency || 'USD',
      provider: p.provider || 'sandbox',
      qr_string: p.qrString ?? null,
      checkout_url: p.checkoutUrl ?? null,
      qr_md5: p.qrMd5 ?? null,
      expires_at: p.expiresAt ?? null,
      gatewayConfigured: p.gatewayConfigured ?? true,
      missingEnvVars: p.missingEnvVars ?? [],
      gatewayMessage: p.gatewayMessage ?? null,
      credits: p.credits,
      method: p.method,
      status: p.status,
      case_id: p.manualCaseId ?? null,
      reference_code: p.referenceCode ?? null,
      planId: p.planId ?? null,
      toolSlug: p.toolSlug ?? null,
      createdAt: p.createdAt,
    }));

  const eff = resolveEffectiveCreditState(user);

  const recentPaymentUpdates = store.payments
    .filter(
      (p) =>
        p.userId === params.userId &&
        (p.status === 'paid' || p.status === 'credited' || p.status === 'failed')
    )
    .sort((a, b) =>
      String(b.updatedAt || b.webhookVerifiedAt || b.createdAt).localeCompare(
        String(a.updatedAt || a.webhookVerifiedAt || a.createdAt)
      )
    )
    .slice(0, 10)
    .map((p) => ({
      tranId: p.tranId || p.uniquePaymentId,
      status:
        p.status === 'paid' || p.status === 'credited'
          ? 'CREDITED'
          : p.status === 'failed'
            ? 'FAILED'
            : String(p.status).toUpperCase(),
      amountUsd: p.amountUsd,
      currency: (p.currency || 'USD') as 'USD' | 'KHR',
      credits: p.credits,
      verifiedBy: p.verifiedBy ?? null,
      rejectedReason: p.rejectedReason ?? null,
      newBalance: eff.balance,
      newCredit: eff.credit,
      updatedAt: p.updatedAt ?? p.webhookVerifiedAt ?? p.createdAt ?? null,
    }));
  const soonThresholdMs = 3 * 86_400_000;
  const nowMs = Date.now();
  const expiryCandidates: Array<{ kind: 'credit' | 'pro'; iso: string; msLeft: number }> = [];
  if (eff.creditExpiresAt && eff.credit > 0 && !eff.creditsExpired) {
    const ms = Date.parse(eff.creditExpiresAt) - nowMs;
    if (Number.isFinite(ms) && ms > 0 && ms <= soonThresholdMs) {
      expiryCandidates.push({ kind: 'credit', iso: eff.creditExpiresAt, msLeft: ms });
    }
  }
  if (user.plan === 'pro' && user.proExpiresAt) {
    const ms = Date.parse(user.proExpiresAt) - nowMs;
    if (Number.isFinite(ms) && ms > 0 && ms <= soonThresholdMs) {
      expiryCandidates.push({ kind: 'pro', iso: user.proExpiresAt, msLeft: ms });
    }
  }
  if (expiryCandidates.length > 0) {
    expiryCandidates.sort((a, b) => a.msLeft - b.msLeft);
    const soonest = expiryCandidates[0];
    const daysLeft = Math.max(1, Math.ceil(soonest.msLeft / 86_400_000));
    const dateStr = soonest.iso.slice(0, 10);
    const userEmailLabel = user.email || user.accountName || user.userId;
    const insertedWarning = appendUserInboxMessage(
      store,
      {
        userId: user.userId,
        userEmail: user.email || '',
        category: 'expiry_warning',
        titleKm: 'សុពលភាពជិតផុតកំណត់',
        titleEn: 'Validity Expiring Soon',
        messageKm: `ជូនដំណឹងពី Bot · គណនី ${userEmailLabel} នៅសល់ ${daysLeft} ថ្ងៃទៀតផុតកំណត់ (${dateStr}) · សមតុល្យបច្ចុប្បន្ន៖ ${eff.credit.toLocaleString('en-US')} Credits។`,
        messageEn: `Bot Notice · ${userEmailLabel} expires in ${daysLeft} day(s) on ${dateStr} · Current balance: ${eff.credit.toLocaleString('en-US')} Credits.`,
        creditsAfter: eff.credit,
        plan: resolveActiveWalletPlan(user) ?? 'free',
        expiresAt: soonest.iso,
        dedupeKey: `expiry-warn:${user.userId}:${soonest.kind}:${dateStr}`,
      },
      24 * 60 * 60_000
    );
    if (insertedWarning) {
      saveLedger(store);
    }
  }
  const botNotifChanged = evaluateAutoBotNotifications(store, user, eff, nowMs);
  if (botNotifChanged) {
    saveLedger(store);
  }

  const normalizedEmail = (user.email || params.email || '').trim().toLowerCase();
  const inboxMessages = (store.inbox ?? [])
    .filter(
      (m) =>
        m.userId === params.userId ||
        (normalizedEmail.length > 0 && m.userEmail.trim().toLowerCase() === normalizedEmail)
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 40);
  const unreadInboxCount = inboxMessages.filter((m) => !m.isRead).length;

  return {
    user: safePublicUser(user),
    balance: eff.balance,
    balanceUsd: eff.balance,
    credit: eff.credit,
    credits: eff.credit,
    creditExpiresAt: eff.creditExpiresAt,
    creditsExpired: eff.creditsExpired,
    expiredCreditAmount: eff.expiredCreditAmount,
    defaultCreditExpiryDays: getCreditExpiryDays(),
    creditPerUsd: getCreditPerUsd(),
    sandboxAvailable: isSandboxVerificationEnabled(),
    totalTransactions,
    pagination: {
      page,
      pageSize,
      totalTransactions,
      totalPages,
    },
    transactions,
    pendingPayments,
    recentPaymentUpdates,
    inboxMessages,
    unreadInboxCount,
  };
}

export async function getWalletSummaryAsync(params: {
  userId: string;
  page?: number;
  pageSize?: number;
  accountName?: string | null;
  email?: string | null;
  reconcile?: boolean;
}) {
  await hydrateUserWalletFromSupabase(params.userId, {
    accountName: params.accountName,
    email: params.email,
  });
  if (params.reconcile !== false) {
    await reconcilePendingBakongPayments({ userId: params.userId, maxChecks: 3 });
  }
  return getWalletSummary(params);
}

export async function updateUserPreferences(params: {
  userId: string;
  accountName?: string;
  language?: string;
  theme?: string;
  notificationsEnabled?: boolean;
  email?: string | null;
}): Promise<{ ok: true; user: ReturnType<typeof safePublicUser> } | { ok: false; status: number; error: string }> {
  return withTxLock(async () => {
    const store = loadLedger();
    const user = ensureUserRecord(store, params.userId, { email: params.email });

    if (params.accountName !== undefined) {
      const trimmed = String(params.accountName).trim();
      if (trimmed.length < 1 || trimmed.length > 80) {
        return { ok: false, status: 400, error: 'Account name must be between 1 and 80 characters.' };
      }
      user.accountName = trimmed;
    }

    if (params.language !== undefined) {
      if (params.language !== 'km' && params.language !== 'en') {
        return { ok: false, status: 400, error: 'Language must be "km" or "en".' };
      }
      user.language = params.language;
    }

    if (params.theme !== undefined) {
      if (params.theme !== 'dark' && params.theme !== 'light') {
        return { ok: false, status: 400, error: 'Theme must be "dark" or "light".' };
      }
      user.theme = params.theme;
    }

    if (params.notificationsEnabled !== undefined) {
      if (typeof params.notificationsEnabled !== 'boolean') {
        return { ok: false, status: 400, error: 'notificationsEnabled must be a boolean.' };
      }
      user.notificationsEnabled = params.notificationsEnabled;
    }

    user.updatedAt = new Date().toISOString();
    saveLedger(store);
    await mirrorProfileToSupabase(user);

    return { ok: true, user: safePublicUser(user) };
  });
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

export async function changeUserPasswordInStore(params: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
  bearerToken?: string | null;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const current = String(params.currentPassword || '');
  const next = String(params.newPassword || '');
  const confirm = String(params.confirmPassword || '');

  if (!current) {
    return { ok: false, status: 400, error: 'Current password is required.' };
  }
  if (next.length < 6) {
    return { ok: false, status: 400, error: 'New password must be at least 6 characters.' };
  }
  if (next !== confirm) {
    return { ok: false, status: 400, error: 'New password and confirmation do not match.' };
  }

  // Live Supabase Auth password update when configured
  const supaUrl = (process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supaAnon = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (supaUrl && supaAnon && params.bearerToken && !params.bearerToken.startsWith('mock-access-token-')) {
    try {
      const updateRes = await fetch(`${supaUrl}/auth/v1/user`, {
        method: 'PUT',
        headers: {
          apikey: supaAnon,
          Authorization: `Bearer ${params.bearerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ password: next }),
        signal: AbortSignal.timeout(5000),
      });
      if (!updateRes.ok) {
        return { ok: false, status: updateRes.status === 401 ? 401 : 400, error: 'Could not update password.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, status: 502, error: 'Unable to reach authentication service.' };
    }
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const user = ensureUserRecord(store, params.userId);
    if (user.passwordHash && user.passwordSalt) {
      const computed = Buffer.from(hashPassword(current, user.passwordSalt), 'hex');
      const expected = Buffer.from(user.passwordHash, 'hex');
      if (computed.length !== expected.length || !crypto.timingSafeEqual(computed, expected)) {
        return { ok: false, status: 400, error: 'Current password is incorrect.' };
      }
    }
    const newSalt = crypto.randomBytes(16).toString('hex');
    user.passwordSalt = newSalt;
    user.passwordHash = hashPassword(next, newSalt);
    user.updatedAt = new Date().toISOString();
    saveLedger(store);
    return { ok: true };
  });
}

export async function createPendingPayment(params: {
  userId: string;
  amountUsd: unknown;
  currency?: unknown;
  method: unknown;
  billingCycle?: unknown;
  planId?: unknown;
  toolSlug?: unknown;
  accountName?: string | null;
  email?: string | null;
}): Promise<
  | {
      ok: true;
      tran_id: string;
      qr_string: string | null;
      checkout_url: string | null;
      qr_md5: string | null;
      amount: number;
      currency: 'USD' | 'KHR';
      provider: PaymentGatewayProvider;
      gatewayConfigured: boolean;
      missingEnvVars: string[];
      gatewayMessage: string | null;
      status: 'PENDING';
      expires_at: string;
      planId: 'pro' | null;
      billingCycle: '1m' | '1y' | null;
      toolSlug: string | null;
      payment: {
        tran_id: string;
        uniquePaymentId: string;
        amountUsd: number;
        currency: 'USD' | 'KHR';
        provider: PaymentGatewayProvider;
        qr_string: string | null;
        checkout_url: string | null;
        qr_md5: string | null;
        expires_at: string;
        gatewayConfigured: boolean;
        missingEnvVars: string[];
        gatewayMessage: string | null;
        credits: number;
        method: PaymentMethod;
        status: PaymentStatus;
        planId?: 'pro' | null;
        billingCycle?: '1m' | '1y' | null;
        toolSlug?: string | null;
        createdAt: string;
      };
      creditPerUsd: number;
      sandboxAvailable: boolean;
      balance: number;
      credit: number;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const rawPlanId = typeof params.planId === 'string' ? params.planId.trim().toLowerCase() : '';
  const planId: 'pro' | null = rawPlanId === 'pro' ? 'pro' : null;
  const rawToolSlug = typeof params.toolSlug === 'string' ? params.toolSlug.trim() : '';
  const toolSlug: string | null = rawToolSlug ? rawToolSlug : null;

  if (toolSlug && !SERVER_TOOL_MAP.has(toolSlug)) {
    return {
      ok: false,
      status: 404,
      code: 'TOOL_NOT_FOUND',
      error: `Requested tool "${toolSlug}" was not found.`,
    };
  }

  const billingCycle: '1m' | '1y' | null =
    params.billingCycle === '1y' ? '1y' : params.billingCycle === '1m' ? '1m' : planId === 'pro' ? '1m' : null;

  const currencyCandidate = String(params.currency ?? 'USD').trim().toUpperCase();
  if (currencyCandidate !== 'USD' && currencyCandidate !== 'KHR') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_CURRENCY',
      error: 'Currency must be USD or KHR.',
    };
  }
  const currency: 'USD' | 'KHR' = currencyCandidate === 'KHR' ? 'KHR' : 'USD';

  // Enforce authoritative backend catalog pricing for Pro plans ($9 / $79) and Pro tools ($4.99).
  let numericAmount = Number(params.amountUsd);
  if (planId === 'pro') {
    const authoritativeUsd = billingCycle === '1y' ? 79 : 9;
    numericAmount = currency === 'KHR' ? Math.round(authoritativeUsd * 4000) : authoritativeUsd;
  } else if (toolSlug) {
    const authoritativeToolUsd = 4.99;
    numericAmount = currency === 'KHR' ? Math.round(authoritativeToolUsd * 4000) : authoritativeToolUsd;
  }

  if (currency === 'USD') {
    if (!Number.isFinite(numericAmount) || numericAmount < 0.01 || numericAmount > 10_000) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_AMOUNT',
        error: 'Amount must be between $0.01 and $10,000 USD.',
      };
    }
  } else if (!Number.isFinite(numericAmount) || numericAmount < 100 || numericAmount > 40_000_000) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_AMOUNT',
      error: 'Amount must be between 100 and 40,000,000 KHR.',
    };
  }

  const roundedAmount =
    currency === 'KHR'
      ? Math.round(numericAmount)
      : Math.round(numericAmount * 100) / 100;

  const amountUsdEquivalent =
    currency === 'KHR' ? Math.round((roundedAmount / 4000) * 100) / 100 : roundedAmount;

  const rawMethod = String(params.method || 'KHQR').trim();
  const methodCandidate = (rawMethod === '' ? 'KHQR' : rawMethod) as PaymentMethod;
  if (!ALLOWED_PAYMENT_METHODS.has(methodCandidate)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_METHOD',
      error: 'Invalid payment method. Choose ABA Pay, KHQR, Wing, or Visa.',
    };
  }

  // Generate ABA PayWay-compatible unique tran_id (<= 20 chars)
  const tranId = `EDU${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`.slice(0, 20);
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const expiresAtDate = new Date(nowDate.getTime() + 10 * 60_000);
  const expiresAt = expiresAtDate.toISOString();

  const preStore = loadLedger();
  const bankInfo = preStore.bankInfo || DEFAULT_BANK_RECEIVING_INFO;

  // Call ABA PayWay Sandbox or generate EMVCo/Bakong dynamic KHQR + MD5 hash
  const gatewayInit = await initiateGatewayPayment({
    tranId,
    amount: roundedAmount,
    currency,
    method: methodCandidate,
    userName: params.accountName || undefined,
    userEmail: params.email || undefined,
    accountInformation: bankInfo.accountNumber || DEFAULT_BAKONG_ACCOUNT_INFORMATION,
    acquiringBank: bankInfo.bankName || DEFAULT_BAKONG_ACQUIRING_BANK,
    merchantName: bankInfo.accountHolder || DEFAULT_BAKONG_MERCHANT_NAME,
    createdAtMs: nowDate.getTime(),
    expiresAtMs: expiresAtDate.getTime(),
  });

  return withTxLock(async () => {
    const store = loadLedger();
    const user = ensureUserRecord(store, params.userId, {
      accountName: params.accountName,
      email: params.email,
    });
    const rate = getCreditPerUsd();
    // Server computes credits strictly from authoritative rate — never trusts client credits/price.
    const credits = Math.max(1, Math.round(amountUsdEquivalent * rate));

    const persistedProvider = resolvePersistedPaymentProvider({
      provider: gatewayInit.provider,
      method: methodCandidate,
    });
    const rawQrMd5 =
      gatewayInit.qrMd5 ??
      (persistedProvider === 'bakong' && gatewayInit.qrString
        ? computeKhqrMd5(gatewayInit.qrString)
        : null);
    const resolvedQrMd5 = rawQrMd5 ? rawQrMd5.trim().toLowerCase() : null;

    const payment: PaymentRecord = {
      id: crypto.randomUUID(),
      userId: params.userId,
      userName: user.accountName,
      userEmail: user.email,
      uniquePaymentId: tranId,
      tranId,
      amountUsd: roundedAmount,
      currency,
      provider: gatewayInit.provider,
      qrString: gatewayInit.qrString,
      checkoutUrl: gatewayInit.checkoutUrl,
      qrMd5: resolvedQrMd5,
      expiresAt,
      gatewayRef: null,
      gatewayConfigured: gatewayInit.configured,
      missingEnvVars: gatewayInit.missingEnvVars,
      gatewayMessage: gatewayInit.message,
      credits,
      method: methodCandidate,
      status: 'pending',
      ...(billingCycle ? { billingCycle } : {}),
      ...(planId ? { planId } : {}),
      ...(toolSlug ? { toolSlug } : {}),
      webhookStatus: gatewayInit.configured ? 'awaiting_webhook' : 'gateway_not_configured',
      webhookPayload:
        billingCycle || planId || toolSlug
          ? {
              ...(billingCycle ? { planBillingCycle: billingCycle } : {}),
              ...(planId ? { planId } : {}),
              ...(toolSlug ? { toolSlug } : {}),
            }
          : null,
      webhookVerifiedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const mirrorRes = await mirrorPaymentToSupabase(payment);
    if (!mirrorRes.ok) {
      return {
        ok: false,
        status: 503,
        code: 'DATABASE_PERSIST_FAILED',
        error: `Unable to save payment record to database (${mirrorRes.error || 'write failed'}). Please verify Supabase migrations and SUPABASE_SERVICE_ROLE_KEY.`,
      };
    }

    store.payments.push(payment);
    saveLedger(store);

    return {
      ok: true,
      tran_id: tranId,
      qr_string: gatewayInit.qrString,
      checkout_url: gatewayInit.checkoutUrl,
      qr_md5: payment.qrMd5 ?? null,
      amount: roundedAmount,
      currency,
      provider: gatewayInit.provider,
      gatewayConfigured: gatewayInit.configured,
      missingEnvVars: gatewayInit.missingEnvVars,
      gatewayMessage: gatewayInit.message,
      status: 'PENDING',
      expires_at: expiresAt,
      planId,
      billingCycle,
      toolSlug,
      payment: {
        tran_id: tranId,
        uniquePaymentId: payment.uniquePaymentId,
        amountUsd: payment.amountUsd,
        currency,
        provider: gatewayInit.provider,
        qr_string: gatewayInit.qrString,
        checkout_url: gatewayInit.checkoutUrl,
        qr_md5: payment.qrMd5 ?? null,
        expires_at: expiresAt,
        gatewayConfigured: gatewayInit.configured,
        missingEnvVars: gatewayInit.missingEnvVars,
        gatewayMessage: gatewayInit.message,
        credits: payment.credits,
        method: payment.method,
        status: payment.status,
        planId,
        billingCycle,
        toolSlug,
        createdAt: payment.createdAt,
      },
      creditPerUsd: rate,
      sandboxAvailable: isSandboxVerificationEnabled() && !isLiveGatewayConfigured(),
      balance: user.balance,
      credit: user.credit,
    };
  });
}

export function signWebhookPayload(rawBody: string | Buffer): string {
  return crypto
    .createHmac('sha256', getEffectiveWebhookSecret())
    .update(rawBody)
    .digest('hex');
}

export function verifyWebhookSignature(rawBody: string | Buffer, signatureHeader: string | undefined): boolean {
  if (process.env.NODE_ENV === 'production' && !hasConfiguredWebhookSecret()) {
    return false;
  }
  if (!signatureHeader || typeof signatureHeader !== 'string') return false;
  const cleaned = signatureHeader.trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-f]{64}$/i.test(cleaned)) return false;
  const expectedHex = signWebhookPayload(rawBody);
  const actualBuf = Buffer.from(cleaned.toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export type PaymentDiagnosticCode =
  | 'PENDING'
  | 'VERIFYING_MANUAL'
  | 'NOT_FOUND'
  | 'RECORD_NOT_FOUND'
  | 'BAKONG_NOT_FOUND'
  | 'PARTIAL_PAYMENT'
  | 'OVERPAYMENT_REVIEW'
  | 'AMOUNT_MISMATCH'
  | 'CURRENCY_MISMATCH'
  | 'RECIPIENT_MISMATCH'
  | 'ALREADY_CREDITED'
  | 'PAID'
  | 'FAILED'
  | 'EXPIRED'
  | 'GATEWAY_NOT_CONFIGURED';

export interface WebhookProcessResult {
  ok: boolean;
  status: number;
  code:
    | 'CREDITED'
    | 'PENDING'
    | 'VERIFYING_MANUAL'
    | 'EXPIRED'
    | 'FAILED_RECORDED'
    | 'DUPLICATE_BLOCKED'
    | 'PAYMENT_NOT_FOUND'
    | 'GATEWAY_NOT_CONFIGURED'
    | 'INVALID_PAYLOAD'
    | 'DUPLICATE_REFERENCE'
    | 'FORBIDDEN';
  diagnosticCode?: PaymentDiagnosticCode;
  canonicalStatus?: CanonicalPaymentStatus;
  paymentStatus?: 'PENDING' | 'VERIFYING_MANUAL' | 'PAID' | 'CREDITED' | 'FAILED' | 'EXPIRED';
  alreadyProcessed?: boolean;
  missingEnvVars?: string[];
  tran_id?: string;
  md5?: string | null;
  verifiedBy?: string | null;
  referenceCode?: string | null;
  case_id?: string | null;
  has_receipt_image?: boolean;
  rejectedReason?: string | null;
  retryOrManual?: boolean;
  guidance?: string | null;
  unlockedPlan?: 'pro';
  proExpiresAt?: string | null;
  unlockedToolSlug?: string;
  message: string;
  error?: string;
  verificationError?: string | null;
  mismatchReason?: 'underpayment' | 'overpayment' | 'amount_mismatch' | 'currency_mismatch' | 'recipient_mismatch' | null;
  payment?: PaymentRecord;
  balance?: number;
  balanceUsd?: number;
  credit?: number;
  credits?: number;
  creditsAdded?: number;
  alert?: AdminAlertRecord;
}

function findPaymentById(store: WalletLedgerStore, id: string): PaymentRecord | undefined {
  const lower = id.trim().toLowerCase();
  return store.payments.find(
    (p) =>
      p.uniquePaymentId === id ||
      p.tranId === id ||
      (p.qrMd5 && p.qrMd5.trim().toLowerCase() === lower)
  );
}

function findPaymentByMd5(store: WalletLedgerStore, md5: string): PaymentRecord | undefined {
  const clean = md5.trim().toLowerCase();
  if (!clean) return undefined;
  return store.payments.find((p) => p.qrMd5 && p.qrMd5.trim().toLowerCase() === clean);
}

/**
 * Shared authoritative verification + atomic idempotent wallet settlement handler.
 * Used by GET /api/payments/status/:tranId, POST /api/payments/webhook, and sandbox verify.
 */
export async function verifyAndSettlePayment(params: {
  tranId: string;
  md5?: string;
  trustedWebhookStatus?: 'paid' | 'failed';
  trustedWebhookAmount?: number;
  trustedWebhookCurrency?: string;
  trustedRecipientAccountId?: string | null;
  gatewayRef?: string;
  eventId?: string;
  referenceCode?: string;
  verifiedBy?: string;
  webhookPayload?: Record<string, unknown>;
  allowGatewayQuery?: boolean;
  logDuplicateAlert?: boolean;
}): Promise<WebhookProcessResult> {
  const tranId = String(params.tranId || '').trim();
  const explicitMd5 = String(params.md5 || '').trim().toLowerCase();
  if (!tranId && !explicitMd5) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PAYLOAD',
      diagnosticCode: 'NOT_FOUND',
      message: 'tran_id or md5 is required.',
    };
  }

  // Step 1: Look up stored payment locally, hydrating from Supabase on cold starts / other instances.
  let snapshotStore = loadLedger();
  let snapshot =
    (tranId ? findPaymentById(snapshotStore, tranId) : undefined) ||
    (explicitMd5 ? findPaymentByMd5(snapshotStore, explicitMd5) : undefined);
  if (!snapshot) {
    snapshot = (await hydratePaymentFromSupabase({ tranId, md5: explicitMd5 })) ?? undefined;
    snapshotStore = loadLedger();
  }
  if (!snapshot) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      diagnosticCode: 'RECORD_NOT_FOUND',
      message: 'Payment record not found in server database.',
    };
  }

  const lookupTranId = snapshot.tranId || snapshot.uniquePaymentId;
  const lookupMd5 = (snapshot.qrMd5 || explicitMd5 || '').trim().toLowerCase() || null;

  let gatewayVerifiedStatus: 'paid' | 'failed' | 'pending' | null =
    params.trustedWebhookStatus ?? null;
  let gatewayPaidAmount: number | undefined = params.trustedWebhookAmount;
  let gatewayPaidCurrency: string | undefined = params.trustedWebhookCurrency;
  let gatewayRef: string | null = params.gatewayRef ?? null;
  let gatewayRecipientId: string | null = params.trustedRecipientAccountId ?? null;
  let gatewayNotFound = false;
  let gatewayMessage: string | null = null;
  let gatewayErrorCode: number | string | null = null;
  let rawGatewayPayload: Record<string, unknown> | null = params.webhookPayload ?? null;
  let verificationError: string | null = null;

  // Step 2: If payment is still pending (or verifying_manual) and a live gateway is selected, verify server-to-server.
  if (
    (snapshot.status === 'pending' || snapshot.status === 'verifying_manual') &&
    params.allowGatewayQuery !== false &&
    !params.trustedWebhookStatus &&
    (snapshot.provider === 'payway' || snapshot.provider === 'bakong')
  ) {
    const readiness = getGatewayReadiness();
    if (
      (snapshot.provider === 'bakong' && readiness.provider === 'bakong' && !readiness.configured) ||
      (snapshot.provider === 'payway' && readiness.provider === 'payway' && !readiness.configured)
    ) {
      const snapshotUser = snapshotStore.users[snapshot.userId];
      const remoteBal = await hydrateUserBalanceFromSupabase(snapshot.userId);
      const currentCredit = remoteBal ? remoteBal.credit : (snapshotUser?.credit ?? 0);
      const currentBalance = remoteBal ? remoteBal.balance : (snapshotUser?.balance ?? 0);
      return {
        ok: true,
        status: 200,
        code: 'GATEWAY_NOT_CONFIGURED',
        diagnosticCode: 'GATEWAY_NOT_CONFIGURED',
        canonicalStatus: snapshot.status === 'verifying_manual' ? 'VERIFYING_MANUAL' : 'PENDING',
        paymentStatus: snapshot.status === 'verifying_manual' ? 'VERIFYING_MANUAL' : 'PENDING',
        alreadyProcessed: false,
        tran_id: lookupTranId,
        md5: lookupMd5,
        missingEnvVars: readiness.missingEnvVars,
        message: readiness.message || `${snapshot.provider} is awaiting server configuration.`,
        balance: currentBalance,
        balanceUsd: currentBalance,
        credit: currentCredit,
        credits: currentCredit,
        creditsAdded: 0,
      };
    }

    const check =
      snapshot.provider === 'payway'
        ? await checkPayWayTransaction(lookupTranId)
        : lookupMd5
          ? await checkBakongTransactionByMd5(lookupMd5)
          : null;

    if (check && check.verified) {
      gatewayVerifiedStatus =
        check.status === 'PAID' ? 'paid' : check.status === 'FAILED' ? 'failed' : 'pending';
      if (check.amount !== null) gatewayPaidAmount = check.amount;
      if (check.currency) gatewayPaidCurrency = check.currency;
      if (check.gatewayRef) gatewayRef = check.gatewayRef;
      if (check.recipientAccountId) gatewayRecipientId = check.recipientAccountId;
      if (check.notFound) gatewayNotFound = true;
      if (check.gatewayMessage) gatewayMessage = check.gatewayMessage;
      if (check.errorCode !== undefined && check.errorCode !== null) gatewayErrorCode = check.errorCode;
      rawGatewayPayload = check.raw;
    } else if (check && !check.verified) {
      gatewayVerifiedStatus = 'pending';
      verificationError = check.error || 'Unable to verify payment with gateway right now.';
    }
  }

  // Step 3: Atomic locked settlement (also checks Supabase for cross-instance idempotency).
  const remoteConflict =
    gatewayVerifiedStatus === 'paid' && (lookupMd5 || gatewayRef)
      ? await findPaidConflictInSupabase({
          excludeTranId: lookupTranId,
          qrMd5: lookupMd5,
          gatewayRef,
        })
      : false;

  return withTxLock(async () => {
    const store = loadLedger();
    const payment =
      findPaymentById(store, lookupTranId) || (lookupMd5 ? findPaymentByMd5(store, lookupMd5) : undefined);
    if (!payment) {
      return {
        ok: false,
        status: 404,
        code: 'PAYMENT_NOT_FOUND',
        diagnosticCode: 'NOT_FOUND',
        message: 'Payment record not found.',
      };
    }

    const user = ensureUserRecord(store, payment.userId, {
      accountName: payment.userName,
      email: payment.userEmail,
    });
    const now = new Date().toISOString();
    const canonicalTranId = payment.tranId || payment.uniquePaymentId;
    const effectiveMd5 = payment.qrMd5 || explicitMd5 || null;
    const cleanEventId = typeof params.eventId === 'string' ? params.eventId.trim() : '';
    const cleanReferenceCode = typeof params.referenceCode === 'string' ? params.referenceCode.trim() : '';
    const resolvedVerifiedBy = (
      params.verifiedBy ||
      (params.trustedWebhookStatus
        ? 'WEBHOOK'
        : payment.provider === 'bakong'
          ? 'BAKONG_API'
          : payment.provider === 'payway'
            ? 'PAYWAY_API'
            : 'SYSTEM')
    ).trim();

    if (!Array.isArray(store.processedEventIds)) {
      store.processedEventIds = [];
    }

    const isSettledPaid = payment.status === 'paid' || payment.status === 'credited';
    const isAlreadyProcessedEvent = cleanEventId.length > 0 && store.processedEventIds.includes(cleanEventId);

    // Idempotency guard: already PAID/CREDITED, FAILED, or replay of same event_id -> return 200 without double-crediting.
    if (isSettledPaid || payment.status === 'failed' || isAlreadyProcessedEvent) {
      let duplicateAlert: AdminAlertRecord | undefined;
      if (params.logDuplicateAlert === true) {
        duplicateAlert = {
          id: crypto.randomUUID(),
          type: 'webhook_duplicate',
          paymentId: canonicalTranId,
          userId: payment.userId,
          userName: user.accountName,
          message: `Duplicate callback blocked for ${canonicalTranId} (already ${payment.status}).`,
          isRead: false,
          createdAt: now,
        };
        payment.webhookStatus = 'duplicate_blocked';
        store.alerts.unshift(duplicateAlert);
        if (store.alerts.length > 200) store.alerts.length = 200;
        saveLedger(store);
        await mirrorAlertToSupabase(duplicateAlert);
      }

      return {
        ok: true,
        status: 200,
        code: 'DUPLICATE_BLOCKED',
        diagnosticCode: isSettledPaid ? 'ALREADY_CREDITED' : 'FAILED',
        canonicalStatus: isSettledPaid ? 'CREDITED' : 'FAILED',
        paymentStatus: isSettledPaid ? 'PAID' : 'FAILED',
        alreadyProcessed: true,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        verifiedBy: payment.verifiedBy ?? null,
        referenceCode: payment.referenceCode ?? null,
        case_id: payment.manualCaseId ?? null,
        rejectedReason: payment.rejectedReason ?? null,
        message: isSettledPaid
          ? 'Payment already verified and credited; no additional credits issued.'
          : 'Duplicate callback blocked; payment was already recorded as failed.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
        ...(duplicateAlert ? { alert: duplicateAlert } : {}),
      };
    }

    // Cross-record idempotency by unique md5, gatewayRef, or referenceCode
    const localConflict = store.payments.some(
      (other) =>
        (other.status === 'paid' || other.status === 'credited') &&
        (other.tranId || other.uniquePaymentId) !== canonicalTranId &&
        ((effectiveMd5 && other.qrMd5 === effectiveMd5) ||
          (gatewayRef && other.gatewayRef && other.gatewayRef === gatewayRef) ||
          (cleanReferenceCode &&
            other.referenceCode &&
            other.referenceCode.trim().toLowerCase() === cleanReferenceCode.toLowerCase()))
    );
    if (gatewayVerifiedStatus === 'paid' && (localConflict || remoteConflict)) {
      let duplicateAlert: AdminAlertRecord | undefined;
      if (params.logDuplicateAlert !== false) {
        duplicateAlert = {
          id: crypto.randomUUID(),
          type: 'webhook_duplicate',
          paymentId: canonicalTranId,
          userId: payment.userId,
          userName: user.accountName,
          message: `Duplicate transaction (md5/hash) blocked for ${canonicalTranId}.`,
          isRead: false,
          createdAt: now,
        };
        payment.webhookStatus = 'duplicate_blocked';
        store.alerts.unshift(duplicateAlert);
        if (store.alerts.length > 200) store.alerts.length = 200;
        saveLedger(store);
        await mirrorAlertToSupabase(duplicateAlert);
      }

      return {
        ok: true,
        status: 200,
        code: 'DUPLICATE_BLOCKED',
        diagnosticCode: 'ALREADY_CREDITED',
        canonicalStatus: 'CREDITED',
        paymentStatus: 'PAID',
        alreadyProcessed: true,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        message: 'This Bakong transaction (md5/hash) has already been credited.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
        ...(duplicateAlert ? { alert: duplicateAlert } : {}),
      };
    }

    // If awaiting manual verification and gateway hasn't confirmed paid yet, preserve VERIFYING_MANUAL
    if ((!gatewayVerifiedStatus || gatewayVerifiedStatus === 'pending') && payment.status === 'verifying_manual') {
      const linkedCase = (store.manualCases ?? []).find(
        (c) =>
          (payment.manualCaseId && c.caseId === payment.manualCaseId) ||
          (c.tranId === canonicalTranId && c.status === 'open')
      );
      return {
        ok: true,
        status: 200,
        code: 'VERIFYING_MANUAL',
        diagnosticCode: 'VERIFYING_MANUAL',
        canonicalStatus: 'VERIFYING_MANUAL',
        paymentStatus: 'VERIFYING_MANUAL',
        alreadyProcessed: false,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        case_id: payment.manualCaseId ?? linkedCase?.caseId ?? null,
        referenceCode: payment.referenceCode ?? linkedCase?.referenceCode ?? null,
        has_receipt_image: Boolean(linkedCase?.hasReceiptImage),
        guidance: 'Your receipt has been submitted and is currently awaiting Admin confirmation.',
        message: 'Payment is awaiting manual verification.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
      };
    }

    // Check expiration if still awaiting payment
    if (
      (!gatewayVerifiedStatus || gatewayVerifiedStatus === 'pending') &&
      payment.expiresAt &&
      Date.now() > Date.parse(payment.expiresAt)
    ) {
      return {
        ok: true,
        status: 200,
        code: 'EXPIRED',
        diagnosticCode: 'EXPIRED',
        canonicalStatus: 'EXPIRED',
        paymentStatus: 'EXPIRED',
        alreadyProcessed: false,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        retryOrManual: true,
        guidance: 'QR code has expired. If you already transferred, submit your receipt for manual verification.',
        message: 'Payment QR code has expired.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
      };
    }

    // Still pending at gateway (or waiting for signed webhook)
    if (!gatewayVerifiedStatus || gatewayVerifiedStatus === 'pending') {
      const bakongCfg = getGatewayConfig();
      const usingGenericAbaHandle =
        payment.provider === 'bakong' &&
        bakongCfg.bakongAccountId.trim().toLowerCase() === DEFAULT_BAKONG_ACCOUNT_ID.toLowerCase();
      const bakongDetailParts: string[] = [];
      if (gatewayNotFound) {
        bakongDetailParts.push(
          gatewayMessage
            ? `Bakong: ${gatewayMessage}${gatewayErrorCode !== null ? ` (errorCode ${gatewayErrorCode})` : ''}.`
            : `Transaction not yet found on Bakong${gatewayErrorCode !== null ? ` (errorCode ${gatewayErrorCode})` : ''}.`
        );
        if (usingGenericAbaHandle) {
          bakongDetailParts.push(
            'Note: BAKONG_ACCOUNT_ID is set to the generic ABA handle (abaakhppxxx@abaa), which may settle internally without Bakong MD5 lookup.'
          );
        }
      }
      return {
        ok: true,
        status: 200,
        code: 'PENDING',
        diagnosticCode: gatewayNotFound ? 'BAKONG_NOT_FOUND' : 'PENDING',
        canonicalStatus: 'PENDING',
        paymentStatus: 'PENDING',
        alreadyProcessed: false,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        retryOrManual: true,
        guidance:
          'Payment not confirmed yet. Wait a few seconds and tap Check Again, or upload your transfer receipt for Admin verification.',
        message:
          verificationError ||
          (gatewayNotFound
            ? bakongDetailParts.join(' ')
            : 'Payment is still pending confirmation.'),
        verificationError,
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
      };
    }

    const expectedCurrency = normalizeBakongCurrency(payment.currency || 'USD') || 'USD';
    const actualCurrency =
      normalizeBakongCurrency(gatewayPaidCurrency || expectedCurrency) || expectedCurrency;

    // Strict recipient, amount & currency matching before crediting wallet
    if (gatewayVerifiedStatus === 'paid') {
      if (payment.provider === 'bakong' && gatewayRecipientId) {
        const cfg = getGatewayConfig();
        const bankInfo = store.bankInfo || DEFAULT_BANK_RECEIVING_INFO;
        const recipientOk = doesBakongRecipientMatch({
          recipientAccountId: gatewayRecipientId,
          expectedAccountId: cfg.bakongAccountId,
          expectedAccountInfo: cfg.bakongAccountInformation,
          fallbackAccountId: bankInfo.bakongAccountId,
          fallbackAccountNumber: bankInfo.accountNumber,
        });
        if (!recipientOk) {
          payment.status = 'failed';
          payment.webhookStatus = 'recipient_mismatch';
          payment.verifiedBy = resolvedVerifiedBy;
          payment.rejectedReason = 'recipient_mismatch';
          payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
          payment.webhookVerifiedAt = now;
          payment.updatedAt = now;
          payment.webhookPayload = {
            ...(rawGatewayPayload ?? {}),
            rejectedReason: 'recipient_mismatch',
          };
          const mismatchAlert: AdminAlertRecord = {
            id: crypto.randomUUID(),
            type: 'payment_failed',
            paymentId: canonicalTranId,
            userId: payment.userId,
            userName: user.accountName,
            message: `Payment ${canonicalTranId} rejected: recipient account mismatch.`,
            isRead: false,
            createdAt: now,
          };
          store.alerts.unshift(mismatchAlert);
          saveLedger(store);
          await mirrorPaymentToSupabase(payment);
          await mirrorAlertToSupabase(mismatchAlert);
          return {
            ok: true,
            status: 200,
            code: 'FAILED_RECORDED',
            diagnosticCode: 'RECIPIENT_MISMATCH',
            canonicalStatus: 'FAILED',
            paymentStatus: 'FAILED',
            alreadyProcessed: false,
            tran_id: canonicalTranId,
            md5: effectiveMd5,
            verifiedBy: resolvedVerifiedBy,
            mismatchReason: 'recipient_mismatch',
            message: 'Payment verification failed: recipient account does not match merchant account.',
            payment,
            balance: user.balance,
            balanceUsd: user.balance,
            credit: user.credit,
            credits: user.credit,
            creditsAdded: 0,
            alert: mismatchAlert,
          };
        }
      }

      const amountCheck = evaluatePaidAmountAndCurrency({
        expectedAmount: payment.amountUsd,
        expectedCurrency,
        paidAmount: gatewayPaidAmount,
        paidCurrency: actualCurrency,
      });

      if (!amountCheck.ok) {
        if (amountCheck.mismatchKind === 'underpayment') {
          payment.webhookStatus = 'underpayment';
          payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
          payment.updatedAt = now;
          payment.webhookPayload = {
            ...(rawGatewayPayload ?? {}),
            underpayment: true,
            paidAmount: gatewayPaidAmount,
            paidCurrency: actualCurrency,
          };
          saveLedger(store);
          await mirrorPaymentToSupabase(payment);
          return {
            ok: true,
            status: 200,
            code: 'PENDING',
            diagnosticCode: 'PARTIAL_PAYMENT',
            canonicalStatus: 'PENDING',
            paymentStatus: 'PENDING',
            alreadyProcessed: false,
            tran_id: canonicalTranId,
            md5: effectiveMd5,
            verifiedBy: resolvedVerifiedBy,
            mismatchReason: 'underpayment',
            message: 'Partial underpayment detected — awaiting full payment amount.',
            payment,
            balance: user.balance,
            balanceUsd: user.balance,
            credit: user.credit,
            credits: user.credit,
            creditsAdded: 0,
          };
        }

        const mismatchReason =
          amountCheck.mismatchKind === 'overpayment' ? 'overpayment' : amountCheck.reason;
        const diagnosticCode =
          amountCheck.mismatchKind === 'overpayment'
            ? 'OVERPAYMENT_REVIEW'
            : mismatchReason === 'amount_mismatch'
              ? 'AMOUNT_MISMATCH'
              : 'CURRENCY_MISMATCH';

        payment.status = 'failed';
        payment.webhookStatus = mismatchReason;
        payment.verifiedBy = resolvedVerifiedBy;
        payment.rejectedReason = mismatchReason;
        payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
        payment.webhookVerifiedAt = now;
        payment.updatedAt = now;
        payment.webhookPayload = {
          ...(rawGatewayPayload ?? {}),
          rejectedReason: mismatchReason,
        };
        const mismatchAlert: AdminAlertRecord = {
          id: crypto.randomUUID(),
          type: 'payment_failed',
          paymentId: canonicalTranId,
          userId: payment.userId,
          userName: user.accountName,
          message: `Payment ${canonicalTranId} failed: gateway ${mismatchReason} mismatch.`,
          isRead: false,
          createdAt: now,
        };
        store.alerts.unshift(mismatchAlert);
        saveLedger(store);
        await mirrorPaymentToSupabase(payment);
        await mirrorAlertToSupabase(mismatchAlert);
        return {
          ok: true,
          status: 200,
          code: 'FAILED_RECORDED',
          diagnosticCode,
          canonicalStatus: 'FAILED',
          paymentStatus: 'FAILED',
          alreadyProcessed: false,
          tran_id: canonicalTranId,
          md5: effectiveMd5,
          verifiedBy: resolvedVerifiedBy,
          mismatchReason,
          message:
            mismatchReason === 'overpayment'
              ? 'Overpayment detected — held for admin review without auto-crediting.'
              : 'Payment verification failed due to amount/currency mismatch.',
          payment,
          balance: user.balance,
          balanceUsd: user.balance,
          credit: user.credit,
          credits: user.credit,
          creditsAdded: 0,
          alert: mismatchAlert,
        };
      }
    }

    payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
    payment.verifiedBy = resolvedVerifiedBy;
    if (cleanEventId) {
      payment.eventId = cleanEventId;
      if (!store.processedEventIds.includes(cleanEventId)) {
        store.processedEventIds.unshift(cleanEventId);
        if (store.processedEventIds.length > 1000) store.processedEventIds.length = 1000;
      }
    }
    if (cleanReferenceCode || payment.gatewayRef) {
      payment.referenceCode = cleanReferenceCode || payment.referenceCode || payment.gatewayRef || null;
    }
    payment.webhookPayload = {
      status: gatewayVerifiedStatus,
      gateway_ref: payment.gatewayRef,
      received_at: now,
      ...(payment.planId ? { planId: payment.planId } : {}),
      ...(payment.billingCycle ? { planBillingCycle: payment.billingCycle } : {}),
      ...(payment.toolSlug ? { toolSlug: payment.toolSlug } : {}),
      ...(rawGatewayPayload ? { gateway: rawGatewayPayload } : {}),
    };
    payment.webhookVerifiedAt = now;
    payment.updatedAt = now;

    if (gatewayVerifiedStatus === 'failed') {
      payment.status = 'failed';
      payment.webhookStatus = 'failed';
      const failedAlert: AdminAlertRecord = {
        id: crypto.randomUUID(),
        type: 'payment_failed',
        paymentId: canonicalTranId,
        userId: payment.userId,
        userName: user.accountName,
        message: `Payment ${canonicalTranId} (${payment.currency === 'KHR' ? `${payment.amountUsd} KHR` : `$${payment.amountUsd.toFixed(2)}`}) failed via ${payment.method}.`,
        isRead: false,
        createdAt: now,
      };
      store.alerts.unshift(failedAlert);
      saveLedger(store);
      await mirrorPaymentToSupabase(payment);
      await mirrorAlertToSupabase(failedAlert);

      return {
        ok: true,
        status: 200,
        code: 'FAILED_RECORDED',
        diagnosticCode: 'FAILED',
        canonicalStatus: 'FAILED',
        paymentStatus: 'FAILED',
        alreadyProcessed: false,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        verifiedBy: resolvedVerifiedBy,
        message: 'Payment failure recorded.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
        alert: failedAlert,
      };
    }

    const planIdForUpgrade: 'pro' | null =
      payment.planId === 'pro' ||
      (payment.webhookPayload &&
        typeof payment.webhookPayload === 'object' &&
        payment.webhookPayload.planId === 'pro')
        ? 'pro'
        : null;

    const billingCycleForUpgrade: '1m' | '1y' | null =
      payment.billingCycle === '1m' || payment.billingCycle === '1y'
        ? payment.billingCycle
        : payment.webhookPayload &&
            typeof payment.webhookPayload === 'object' &&
            (payment.webhookPayload.planBillingCycle === '1m' || payment.webhookPayload.planBillingCycle === '1y')
          ? (payment.webhookPayload.planBillingCycle as '1m' | '1y')
          : planIdForUpgrade === 'pro'
            ? '1m'
            : null;

    const unlockedToolSlugForOrder: string | null =
      payment.toolSlug ||
      (payment.webhookPayload &&
      typeof payment.webhookPayload === 'object' &&
      typeof payment.webhookPayload.toolSlug === 'string'
        ? payment.webhookPayload.toolSlug
        : null);

    // Verified PAID: try DB-side atomic RPC first (true multi-instance locking on Vercel),
    // then fall back to local locked settlement + mirrored Supabase updates.
    const rate = getCreditPerUsd();
    if (actualCurrency === expectedCurrency) {
      const rpc = await trySettlePaymentViaSupabaseRpc({
        tranId: canonicalTranId,
        verifiedStatus: 'PAID',
        paidAmount: gatewayPaidAmount ?? payment.amountUsd,
        paidCurrency: expectedCurrency,
        gatewayRef: payment.gatewayRef,
        webhookPayload: payment.webhookPayload,
        rate,
      });
      if (rpc.handled && rpc.ok) {
        const isDup = rpc.code === 'DUPLICATE_BLOCKED' || Boolean(rpc.alreadyProcessed);
        payment.status = rpc.paymentStatus === 'FAILED' ? 'failed' : 'paid';
        payment.webhookStatus = isDup ? 'duplicate_blocked' : 'verified_paid';
        payment.rejectedReason = null;
        if (typeof rpc.credit === 'number' && typeof rpc.balance === 'number') {
          user.credit = rpc.credit;
          user.balance = rpc.balance;
        } else {
          const remoteBal = await hydrateUserBalanceFromSupabase(payment.userId);
          if (remoteBal) {
            user.credit = remoteBal.credit;
            user.balance = remoteBal.balance;
          }
        }
        user.updatedAt = now;

        if (!isDup) {
          const expiryDays = getCreditExpiryDays();
          const overrideDays =
            billingCycleForUpgrade === '1y' && expiryDays > 0 ? Math.max(expiryDays, 365) : expiryDays;
          user.creditExpiresAt = computeGrantedCreditExpiryIso(
            user.creditExpiresAt,
            false,
            Date.now(),
            overrideDays
          );
          if (unlockedToolSlugForOrder) {
            const unlocked = Array.isArray(user.unlockedTools) ? [...user.unlockedTools] : [];
            if (!unlocked.includes(unlockedToolSlugForOrder)) {
              unlocked.push(unlockedToolSlugForOrder);
            }
            user.unlockedTools = unlocked;
          }
          if (billingCycleForUpgrade) {
            user.plan = 'pro';
            user.proExpiresAt = addSubscriptionDurationIso(billingCycleForUpgrade, user.proExpiresAt ?? null);
            await activateProSubscriptionOnSupabase(payment.userId, billingCycleForUpgrade);
          }

          if (Array.isArray(store.manualCases)) {
            for (const mc of store.manualCases) {
              if (mc.tranId === canonicalTranId && mc.status === 'open') {
                mc.status = 'approved';
                mc.reviewedBy = resolvedVerifiedBy;
                mc.reviewedAt = now;
                mc.updatedAt = now;
                attachManualCaseSnapshotToPayment(payment, mc);
              }
            }
          }

          emitPaymentSettledBotNotice({
            store,
            user,
            paidUsd: toNormalizedUsd(payment.amountUsd, payment.currency),
            creditsAdded: rpc.creditsAdded ?? payment.credits,
            method: payment.method,
            refId: canonicalTranId,
            billingCycle: billingCycleForUpgrade,
            now,
          });

          publishPaymentEvent({
            type: 'payment_approved',
            userId: user.userId,
            tranId: canonicalTranId,
            caseId: payment.manualCaseId ?? null,
            amountUsd: payment.amountUsd,
            currency: (payment.currency || 'USD') as 'USD' | 'KHR',
            credits: payment.credits,
            creditsAdded: rpc.creditsAdded ?? payment.credits,
            newBalance: user.balance,
            newCredit: user.credit,
            plan: resolveActiveWalletPlan(user) ?? user.plan,
            proExpiresAt: user.proExpiresAt ?? null,
            verifiedBy: resolvedVerifiedBy,
            updatedAt: now,
          });
          publishPaymentEvent({
            type: 'wallet_updated',
            userId: user.userId,
            userEmail: user.email || '',
            credit: user.credit,
            balance: user.balance,
            creditDelta: rpc.creditsAdded ?? payment.credits,
            plan: resolveActiveWalletPlan(user) ?? user.plan,
            proExpiresAt: user.proExpiresAt ?? null,
            creditExpiresAt: user.creditExpiresAt ?? null,
            updatedAt: now,
          });
        }

        let duplicateAlert: AdminAlertRecord | undefined;
        if (isDup && rpc.needsDuplicateAlert && params.logDuplicateAlert !== false) {
          duplicateAlert = {
            id: crypto.randomUUID(),
            type: 'webhook_duplicate',
            paymentId: canonicalTranId,
            userId: payment.userId,
            userName: user.accountName,
            message: `Duplicate callback blocked for ${canonicalTranId} (23505/ALREADY_PAID).`,
            isRead: false,
            createdAt: now,
          };
          store.alerts.unshift(duplicateAlert);
          if (store.alerts.length > 200) store.alerts.length = 200;
          await mirrorAlertToSupabase(duplicateAlert);
        }

        saveLedger(store);

        return {
          ok: true,
          status: 200,
          code: isDup ? 'DUPLICATE_BLOCKED' : 'CREDITED',
          diagnosticCode: isDup ? 'ALREADY_CREDITED' : 'PAID',
          canonicalStatus: 'CREDITED',
          paymentStatus: 'PAID',
          alreadyProcessed: isDup,
          tran_id: canonicalTranId,
          md5: effectiveMd5,
          verifiedBy: payment.verifiedBy ?? resolvedVerifiedBy,
          referenceCode: payment.referenceCode ?? null,
          case_id: payment.manualCaseId ?? null,
          ...(billingCycleForUpgrade
            ? { unlockedPlan: 'pro' as const, proExpiresAt: user.proExpiresAt ?? null }
            : {}),
          ...(unlockedToolSlugForOrder ? { unlockedToolSlug: unlockedToolSlugForOrder } : {}),
          message: isDup
            ? 'Payment already verified and credited; no additional credits issued.'
            : `Payment verified and +${rpc.creditsAdded ?? payment.credits} Credit added.`,
          payment,
          balance: user.balance,
          balanceUsd: user.balance,
          credit: user.credit,
          credits: user.credit,
          creditsAdded: isDup ? 0 : (rpc.creditsAdded ?? payment.credits),
          ...(duplicateAlert ? { alert: duplicateAlert } : {}),
        };
      }
    }

    payment.status = 'paid';
    payment.webhookStatus = 'verified_paid';
    payment.rejectedReason = null;
    const effBeforeTopup = resolveEffectiveCreditState(user);
    const hadActiveCredit = effBeforeTopup.credit > 0 && !effBeforeTopup.creditsExpired;
    user.credit = (effBeforeTopup.creditsExpired ? 0 : Math.max(0, Number(user.credit) || 0)) + payment.credits;
    const paidUsd = toNormalizedUsd(payment.amountUsd, payment.currency);
    const baseUsd = effBeforeTopup.creditsExpired ? 0 : Math.max(0, Number(user.balance) || 0);
    user.balance = Math.round((baseUsd + paidUsd) * 100) / 100;
    const expiryDays = getCreditExpiryDays();
    const overrideDays = billingCycleForUpgrade === '1y' && expiryDays > 0 ? Math.max(expiryDays, 365) : expiryDays;
    user.creditExpiresAt = computeGrantedCreditExpiryIso(
      user.creditExpiresAt,
      hadActiveCredit,
      Date.now(),
      overrideDays
    );
    if (unlockedToolSlugForOrder) {
      const unlocked = Array.isArray(user.unlockedTools) ? [...user.unlockedTools] : [];
      if (!unlocked.includes(unlockedToolSlugForOrder)) {
        unlocked.push(unlockedToolSlugForOrder);
      }
      user.unlockedTools = unlocked;
    }
    if (billingCycleForUpgrade) {
      user.plan = 'pro';
      user.proExpiresAt = addSubscriptionDurationIso(billingCycleForUpgrade, user.proExpiresAt ?? null);
    }
    user.updatedAt = now;

    if (Array.isArray(store.manualCases)) {
      for (const mc of store.manualCases) {
        if (mc.tranId === canonicalTranId && mc.status === 'open') {
          mc.status = 'approved';
          mc.reviewedBy = resolvedVerifiedBy;
          mc.reviewedAt = now;
          mc.updatedAt = now;
          attachManualCaseSnapshotToPayment(payment, mc);
        }
      }
    }

    const amountLabel =
      payment.currency === 'KHR'
        ? `${payment.amountUsd.toLocaleString()} KHR`
        : `$${payment.amountUsd.toFixed(2)}`;

    const tx: WalletTransactionRecord = {
      id: crypto.randomUUID(),
      userId: user.userId,
      type: 'topup',
      description: `Top up ${amountLabel} (${payment.method})`,
      creditDelta: payment.credits,
      amountUsd: payment.currency === 'KHR' ? Math.round((payment.amountUsd / 4000) * 100) / 100 : payment.amountUsd,
      createdAt: now,
    };
    store.transactions.unshift(tx);

    const successAlert: AdminAlertRecord = {
      id: crypto.randomUUID(),
      type: 'payment_success',
      paymentId: canonicalTranId,
      userId: user.userId,
      userName: user.accountName,
      message: `${user.accountName} paid ${amountLabel} (+${payment.credits} Credit) via ${payment.method}.`,
      isRead: false,
      createdAt: now,
    };
    store.alerts.unshift(successAlert);
    if (store.alerts.length > 200) store.alerts.length = 200;

    emitPaymentSettledBotNotice({
      store,
      user,
      paidUsd,
      creditsAdded: payment.credits,
      method: payment.method,
      refId: canonicalTranId,
      billingCycle: billingCycleForUpgrade,
      now,
    });

    saveLedger(store);
    await Promise.all([
      mirrorProfileToSupabase(user),
      mirrorTransactionToSupabase(tx),
      mirrorPaymentToSupabase(payment),
      mirrorAlertToSupabase(successAlert),
      ...(billingCycleForUpgrade
        ? [activateProSubscriptionOnSupabase(user.userId, billingCycleForUpgrade)]
        : []),
    ]);

    publishPaymentEvent({
      type: 'payment_approved',
      userId: user.userId,
      tranId: canonicalTranId,
      caseId: payment.manualCaseId ?? null,
      amountUsd: payment.amountUsd,
      currency: (payment.currency || 'USD') as 'USD' | 'KHR',
      credits: payment.credits,
      creditsAdded: payment.credits,
      newBalance: user.balance,
      newCredit: user.credit,
      plan: resolveActiveWalletPlan(user) ?? user.plan,
      proExpiresAt: user.proExpiresAt ?? null,
      verifiedBy: resolvedVerifiedBy,
      updatedAt: now,
    });
    publishPaymentEvent({
      type: 'wallet_updated',
      userId: user.userId,
      userEmail: user.email || '',
      credit: user.credit,
      balance: user.balance,
      creditDelta: payment.credits,
      plan: resolveActiveWalletPlan(user) ?? user.plan,
      proExpiresAt: user.proExpiresAt ?? null,
      creditExpiresAt: user.creditExpiresAt ?? null,
      updatedAt: now,
    });

    return {
      ok: true,
      status: 200,
      code: 'CREDITED',
      diagnosticCode: 'PAID',
      canonicalStatus: 'CREDITED',
      paymentStatus: 'PAID',
      alreadyProcessed: false,
      tran_id: canonicalTranId,
      md5: effectiveMd5,
      verifiedBy: resolvedVerifiedBy,
      referenceCode: payment.referenceCode ?? null,
      case_id: payment.manualCaseId ?? null,
      ...(billingCycleForUpgrade
        ? { unlockedPlan: 'pro' as const, proExpiresAt: user.proExpiresAt ?? null }
        : {}),
      ...(unlockedToolSlugForOrder ? { unlockedToolSlug: unlockedToolSlugForOrder } : {}),
      message: `Payment verified and +${payment.credits} Credit added.`,
      payment,
      balance: user.balance,
      balanceUsd: user.balance,
      credit: user.credit,
      credits: user.credit,
      creditsAdded: payment.credits,
      alert: successAlert,
    };
  });
}

export async function creditOnce(params: {
  tranId: string;
  paidAmount?: number;
  paidCurrency?: string;
  referenceCode?: string;
  gatewayRef?: string;
  eventId?: string;
  verifiedBy?: string;
  webhookPayload?: Record<string, unknown>;
  trustedRecipientAccountId?: string | null;
  logDuplicateAlert?: boolean;
}): Promise<WebhookProcessResult> {
  return verifyAndSettlePayment({
    tranId: params.tranId,
    trustedWebhookStatus: 'paid',
    trustedWebhookAmount: params.paidAmount,
    trustedWebhookCurrency: params.paidCurrency,
    trustedRecipientAccountId: params.trustedRecipientAccountId,
    gatewayRef: params.gatewayRef ?? params.referenceCode,
    eventId: params.eventId,
    referenceCode: params.referenceCode,
    verifiedBy: params.verifiedBy ?? 'WEBHOOK',
    webhookPayload: params.webhookPayload,
    allowGatewayQuery: false,
    logDuplicateAlert: params.logDuplicateAlert ?? false,
  });
}

export async function processVerifiedPaymentWebhook(payload: {
  tran_id?: string;
  tranId?: string;
  unique_payment_id?: string;
  uniquePaymentId?: string;
  status?: string;
  amount_usd?: number;
  paidAmountUsd?: number;
  amount?: number;
  currency?: string;
  paidCurrency?: string;
  gateway_ref?: string;
  gatewayRef?: string;
  event_id?: string;
  eventId?: string;
  reference_code?: string;
  referenceCode?: string;
  verifiedBy?: string;
  trustedSignature?: boolean;
  logDuplicateAlert?: boolean;
}): Promise<WebhookProcessResult> {
  const tranId = String(
    payload.tran_id ?? payload.tranId ?? payload.unique_payment_id ?? payload.uniquePaymentId ?? ''
  ).trim();
  const rawStatus = String(payload.status ?? '').trim().toLowerCase();
  if (!tranId || (rawStatus !== 'paid' && rawStatus !== 'failed' && rawStatus !== 'success')) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PAYLOAD',
      message: 'Webhook requires tran_id (or unique_payment_id) and status (paid | failed).',
    };
  }
  const normalizedStatus: 'paid' | 'failed' = rawStatus === 'failed' ? 'failed' : 'paid';
  const rawAmount = payload.paidAmountUsd ?? payload.amount_usd ?? payload.amount;
  const cleanEventId =
    typeof (payload.event_id ?? payload.eventId) === 'string'
      ? String(payload.event_id ?? payload.eventId).trim()
      : '';
  const cleanReferenceCode =
    typeof (payload.reference_code ?? payload.referenceCode ?? payload.gateway_ref ?? payload.gatewayRef) ===
    'string'
      ? String(payload.reference_code ?? payload.referenceCode ?? payload.gateway_ref ?? payload.gatewayRef).trim()
      : '';

  return verifyAndSettlePayment({
    tranId,
    trustedWebhookStatus: normalizedStatus,
    trustedWebhookAmount: rawAmount !== undefined ? Number(rawAmount) : undefined,
    trustedWebhookCurrency: payload.paidCurrency ?? payload.currency,
    gatewayRef: (payload.gateway_ref ?? payload.gatewayRef) || cleanReferenceCode || undefined,
    eventId: cleanEventId || undefined,
    referenceCode: cleanReferenceCode || undefined,
    verifiedBy: payload.verifiedBy || 'WEBHOOK',
    allowGatewayQuery: false,
    logDuplicateAlert: payload.logDuplicateAlert ?? (cleanEventId ? false : true),
  });
}

export async function getPaymentStatusForOwner(params: {
  userId: string;
  tranId?: string;
  md5?: string;
}): Promise<WebhookProcessResult> {
  const cleanTranId = String(params.tranId || '').trim();
  const cleanMd5 = String(params.md5 || '').trim();
  let store = loadLedger();
  let payment =
    (cleanTranId ? findPaymentById(store, cleanTranId) : undefined) ||
    (cleanMd5 ? findPaymentByMd5(store, cleanMd5) : undefined);

  if (!payment || payment.status === 'pending' || payment.status === 'verifying_manual') {
    const hydrated = await hydratePaymentFromSupabase({ tranId: cleanTranId, md5: cleanMd5 });
    if (hydrated) {
      payment = hydrated;
    }
    store = loadLedger();
  }
  if (!payment) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      diagnosticCode: 'NOT_FOUND',
      message: 'Payment record not found.',
    };
  }
  if (payment.userId !== params.userId) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message: 'You can only check status for your own payment.',
    };
  }
  const result = await verifyAndSettlePayment({
    tranId: payment.tranId || payment.uniquePaymentId,
    md5: cleanMd5 || payment.qrMd5 || undefined,
    allowGatewayQuery: true,
    logDuplicateAlert: false,
  });

  if (result.ok) {
    const remoteBal = await hydrateUserBalanceFromSupabase(params.userId);
    if (remoteBal) {
      const latestStore = loadLedger();
      const latestUser = latestStore.users[params.userId];
      if (latestUser) {
        latestUser.credit = remoteBal.credit;
        latestUser.balance = remoteBal.balance;
        saveLedger(latestStore);
      }
      result.credit = remoteBal.credit;
      result.credits = remoteBal.credit;
      result.balance = remoteBal.balance;
      result.balanceUsd = remoteBal.balance;
    }
  }
  return result;
}

export async function verifyPaymentActiveForOwner(params: {
  userId: string;
  tranId?: string;
  md5?: string;
  providerChecker?: ExternalPaymentProviderChecker;
}): Promise<WebhookProcessResult> {
  const cleanTranId = String(params.tranId || '').trim();
  const cleanMd5 = String(params.md5 || '').trim();
  let store = loadLedger();
  let payment =
    (cleanTranId ? findPaymentById(store, cleanTranId) : undefined) ||
    (cleanMd5 ? findPaymentByMd5(store, cleanMd5) : undefined);

  if (!payment) {
    const hydrated = await hydratePaymentFromSupabase({ tranId: cleanTranId, md5: cleanMd5 });
    if (hydrated) payment = hydrated;
    store = loadLedger();
  }

  if (!payment) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      diagnosticCode: 'NOT_FOUND',
      message: 'Payment record not found.',
    };
  }
  if (payment.userId !== params.userId) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message: 'You can only verify your own payment.',
    };
  }

  if (params.providerChecker) {
    const canonicalTranId = payment.tranId || payment.uniquePaymentId;
    if (payment.status === 'paid' || payment.status === 'credited') {
      return creditOnce({ tranId: canonicalTranId, verifiedBy: 'ACTIVE_VERIFY' });
    }
    if (payment.status === 'verifying_manual') {
      const check = await params.providerChecker(payment);
      if (check.verified && check.status === 'PAID') {
        return creditOnce({
          tranId: canonicalTranId,
          paidAmount: check.amount ?? payment.amountUsd,
          paidCurrency: check.currency ?? payment.currency ?? 'USD',
          referenceCode: check.gatewayRef ?? undefined,
          gatewayRef: check.gatewayRef ?? undefined,
          verifiedBy: 'ACTIVE_VERIFY',
          webhookPayload: check.raw ?? undefined,
        });
      }
      return verifyAndSettlePayment({
        tranId: canonicalTranId,
        allowGatewayQuery: false,
        logDuplicateAlert: false,
      });
    }
    const check = await params.providerChecker(payment);
    if (check.verified && check.status === 'PAID') {
      return creditOnce({
        tranId: canonicalTranId,
        paidAmount: check.amount ?? payment.amountUsd,
        paidCurrency: check.currency ?? payment.currency ?? 'USD',
        referenceCode: check.gatewayRef ?? undefined,
        gatewayRef: check.gatewayRef ?? undefined,
        verifiedBy: 'ACTIVE_VERIFY',
        webhookPayload: check.raw ?? undefined,
      });
    }
    if (check.verified && check.status === 'FAILED') {
      return verifyAndSettlePayment({
        tranId: canonicalTranId,
        trustedWebhookStatus: 'failed',
        verifiedBy: 'ACTIVE_VERIFY',
        webhookPayload: check.raw ?? undefined,
        allowGatewayQuery: false,
        logDuplicateAlert: false,
      });
    }
    const user = ensureUserRecord(store, payment.userId, {
      accountName: payment.userName,
      email: payment.userEmail,
    });
    return {
      ok: true,
      status: 200,
      code: 'PENDING',
      diagnosticCode: 'PENDING',
      canonicalStatus: 'PENDING',
      paymentStatus: 'PENDING',
      alreadyProcessed: false,
      tran_id: canonicalTranId,
      md5: payment.qrMd5 ?? null,
      retryOrManual: true,
      guidance:
        check.error ||
        'Payment not confirmed yet. Wait a few seconds and tap Check Again, or upload your transfer receipt for Admin verification.',
      message: check.error || 'Payment is still pending confirmation.',
      payment,
      balance: user.balance,
      balanceUsd: user.balance,
      credit: user.credit,
      credits: user.credit,
      creditsAdded: 0,
    };
  }

  const res = await getPaymentStatusForOwner({
    userId: params.userId,
    tranId: cleanTranId || payment.tranId || payment.uniquePaymentId,
    md5: cleanMd5 || payment.qrMd5 || undefined,
  });
  if (res.canonicalStatus === 'PENDING') {
    res.retryOrManual = true;
    res.guidance =
      res.guidance ||
      'Payment not confirmed yet. Wait a few seconds and tap Check Again, or upload your transfer receipt for Admin verification.';
  }
  return res;
}

export async function checkBakongStatusForOwner(params: {
  userId: string;
  md5?: string;
  tranId?: string;
}): Promise<WebhookProcessResult> {
  return getPaymentStatusForOwner(params);
}

export async function verifySandboxPaymentForOwner(params: {
  userId: string;
  uniquePaymentId: string;
}): Promise<WebhookProcessResult | { ok: false; status: number; code: string; message: string }> {
  if (!isSandboxVerificationEnabled() || isLiveGatewayConfigured()) {
    return {
      ok: false,
      status: 403,
      code: 'SANDBOX_DISABLED',
      message: 'Sandbox verification is disabled when a live gateway, webhook secret, or production mode is active.',
    };
  }

  const store = loadLedger();
  const payment = findPaymentById(store, params.uniquePaymentId);
  if (!payment) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      message: 'Payment record not found.',
    };
  }
  if (payment.userId !== params.userId) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message: 'You can only verify your own pending payment.',
    };
  }

  // Invoke the exact same HMAC-verified idempotent webhook processor on the server.
  const payload = {
    tran_id: payment.tranId || payment.uniquePaymentId,
    unique_payment_id: payment.uniquePaymentId,
    status: 'paid',
    amount_usd: payment.amountUsd,
    currency: payment.currency || 'USD',
    gateway_ref: `SANDBOX-${Date.now()}`,
  };
  const rawBody = JSON.stringify(payload);
  const sig = signWebhookPayload(rawBody);
  if (!verifyWebhookSignature(rawBody, sig)) {
    return {
      ok: false,
      status: 500,
      code: 'SIGNATURE_ERROR',
      message: 'Failed to verify sandbox webhook signature.',
    };
  }
  return processVerifiedPaymentWebhook(payload);
}

export function getServerToolBySlug(
  slug?: string | null,
  settings?: ServerToolSettingsLike | null
): ServerToolDefinition | null {
  const clean = String(slug || '').trim();
  if (!clean) return null;
  const base = SERVER_TOOL_MAP.get(clean) ?? null;
  const override = settings?.toolPlanOverrides?.[clean];
  if (!base && !override) return null;

  const fallback: ServerToolDefinition = base ?? {
    slug: clean,
    name: clean,
    description: '',
    is_pro: false,
    cost: 0,
    active: true,
    route: `/tools/${clean}`,
  };

  if (!override) {
    return fallback;
  }

  if (!override.is_pro) {
    return {
      ...fallback,
      is_pro: false,
      cost: 0,
    };
  }

  const rate = Math.max(1, getCreditPerUsd());
  const resolvedCost =
    typeof override.cost === 'number' && override.cost > 0
      ? Math.round(override.cost)
      : typeof override.price === 'number' && override.price > 0
        ? Math.max(1, Math.round(override.price * rate))
        : fallback.cost > 0
          ? fallback.cost
          : 1;

  return {
    ...fallback,
    is_pro: true,
    cost: resolvedCost,
  };
}

export async function checkUserProCreditsForTool(params: {
  userId?: string | null;
  toolSlug?: string | null;
  accountName?: string | null;
  email?: string | null;
  settings?: ServerToolSettingsLike | null;
}): Promise<
  | {
      ok: true;
      requiresCredits: boolean;
      tool: ServerToolDefinition | null;
      required: number;
      credit: number;
      balance: number;
      creditPerUsd: number;
    }
  | {
      ok: false;
      status: number;
      code: 'AUTH_REQUIRED' | 'INSUFFICIENT_CREDIT';
      error: string;
      required: number;
      credit: number;
      balance: number;
      toolName: string;
      toolSlug: string;
    }
> {
  const slug = String(params.toolSlug || '').trim();
  const tool = slug ? getServerToolBySlug(slug, params.settings) : null;
  const rate = getCreditPerUsd();

  if (!tool || !tool.active || !tool.is_pro || tool.cost <= 0) {
    return {
      ok: true,
      requiresCredits: false,
      tool,
      required: 0,
      credit: 0,
      balance: 0,
      creditPerUsd: rate,
    };
  }

  const cleanUserId = typeof params.userId === 'string' ? params.userId.trim() : '';
  if (!cleanUserId) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: `Please sign in to use ${tool.name} (${tool.cost} Credit = $${(tool.cost / rate).toFixed(2)} per generated output).`,
      required: tool.cost,
      credit: 0,
      balance: 0,
      toolName: tool.name,
      toolSlug: tool.slug,
    };
  }

  if (!loadLedger().users[cleanUserId]) {
    await hydrateUserWalletFromSupabase(cleanUserId, {
      accountName: params.accountName,
      email: params.email,
    });
  }

  const store = loadLedger();
  const user = ensureUserRecord(store, cleanUserId, {
    accountName: params.accountName,
    email: params.email,
  });

  const eff = resolveEffectiveCreditState(user);
  if (eff.credit < tool.cost) {
    return {
      ok: false,
      status: 409,
      code: 'INSUFFICIENT_CREDIT',
      error: eff.creditsExpired
        ? `Your credits expired on ${eff.creditExpiresAt?.slice(0, 10) || 'the expiry date'}. Please top up to continue using ${tool.name}.`
        : `Not enough credit for ${tool.name}. ${tool.cost} Credit ($${(tool.cost / rate).toFixed(2)}) required, ${eff.credit} available.`,
      required: tool.cost,
      balance: eff.balance,
      credit: eff.credit,
      toolName: tool.name,
      toolSlug: tool.slug,
    };
  }

  return {
    ok: true,
    requiresCredits: true,
    tool,
    required: tool.cost,
    credit: eff.credit,
    balance: eff.balance,
    creditPerUsd: rate,
  };
}

export async function consumeProToolAtomically(params: {
  userId: string;
  toolSlug: string;
  accountName?: string | null;
  email?: string | null;
  settings?: ServerToolSettingsLike | null;
}): Promise<
  | {
      ok: true;
      tool: ServerToolDefinition;
      charged: number;
      balance: number;
      credit: number;
      creditPerUsd: number;
      transaction: WalletTransactionRecord | null;
    }
  | {
      ok: false;
      status: number;
      code: 'TOOL_NOT_FOUND' | 'INSUFFICIENT_CREDIT';
      error: string;
      required?: number;
      balance?: number;
      credit?: number;
      toolName?: string;
    }
> {
  const slug = String(params.toolSlug || '').trim();
  const tool = getServerToolBySlug(slug, params.settings);
  if (!tool || !tool.active) {
    return {
      ok: false,
      status: 404,
      code: 'TOOL_NOT_FOUND',
      error: 'Requested tool was not found or is inactive.',
    };
  }

  if (tool.is_pro && tool.cost > 0 && params.userId && !loadLedger().users[params.userId]) {
    await hydrateUserWalletFromSupabase(params.userId, {
      accountName: params.accountName,
      email: params.email,
    });
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const user = ensureUserRecord(store, params.userId, {
      accountName: params.accountName,
      email: params.email,
    });
    const rate = getCreditPerUsd();

    const eff = resolveEffectiveCreditState(user);
    if (!tool.is_pro || tool.cost <= 0) {
      return {
        ok: true,
        tool,
        charged: 0,
        balance: eff.balance,
        credit: eff.credit,
        creditPerUsd: rate,
        transaction: null,
      };
    }

    // Atomic check-before-deduct (prevents negative balances, expired-credit spend, and double spending under concurrency).
    if (eff.credit < tool.cost) {
      if (eff.creditsExpired && (user.credit > 0 || user.balance > 0)) {
        const nowExp = new Date().toISOString();
        const expiredAmt = Math.max(0, Number(user.credit) || 0);
        user.credit = 0;
        user.balance = 0;
        user.updatedAt = nowExp;
        if (expiredAmt > 0) {
          store.transactions.unshift({
            id: crypto.randomUUID(),
            userId: user.userId,
            type: 'admin_adjust',
            description: `Expired unused credits (-${expiredAmt} Credit)`,
            creditDelta: -expiredAmt,
            amountUsd: 0,
            createdAt: nowExp,
          });
        }
        saveLedger(store);
      }
      return {
        ok: false,
        status: 409,
        code: 'INSUFFICIENT_CREDIT',
        error: eff.creditsExpired
          ? `Your credits expired on ${eff.creditExpiresAt?.slice(0, 10) || 'the expiry date'}. Please top up to continue.`
          : `Not enough credit. ${tool.cost} Credit required, ${eff.credit} available.`,
        required: tool.cost,
        balance: eff.balance,
        credit: eff.credit,
        toolName: tool.name,
      };
    }

    const now = new Date().toISOString();
    const beforeBalance = eff.balance;
    user.credit = eff.credit - tool.cost;
    user.balance =
      user.credit <= 0
        ? 0
        : Math.max(0, Math.round(Math.min(beforeBalance, creditsToUsd(user.credit, rate)) * 100) / 100);
    user.updatedAt = now;

    const tx: WalletTransactionRecord = {
      id: crypto.randomUUID(),
      userId: user.userId,
      type: 'tool_use',
      description: `Used ${tool.name}`,
      creditDelta: -tool.cost,
      amountUsd: null,
      createdAt: now,
    };
    store.transactions.unshift(tx);

    if (user.credit <= 5) {
      const userEmailLabel = user.email || user.accountName || user.userId;
      const isEmpty = user.credit <= 0;
      const lowMsg = appendUserInboxMessage(
        store,
        {
          userId: user.userId,
          userEmail: user.email || '',
          category: 'low_credit',
          titleKm: isEmpty ? 'Credit របស់អ្នកអស់ហើយ' : 'Credit ជិតអស់ហើយ',
          titleEn: isEmpty ? 'Credits Depleted' : 'Low Credit Balance',
          messageKm: isEmpty
            ? `ជូនដំណឹងពី Bot · គណនី ${userEmailLabel} នៅសល់ 0 Credits។ សូមបញ្ចូល Credit បន្ថែមដើម្បីបន្តប្រើប្រាស់ AI។`
            : `ជូនដំណឹងពី Bot · គណនី ${userEmailLabel} នៅសល់តែ ${user.credit} Credits ប៉ុណ្ណោះ។ សូមត្រៀមបញ្ចូលបន្ថែម។`,
          messageEn: isEmpty
            ? `Bot Notice · ${userEmailLabel} has 0 Credits left. Please top up to continue using Pro AI tools.`
            : `Bot Notice · ${userEmailLabel} has only ${user.credit} Credits left. Consider topping up soon.`,
          creditsDelta: -tool.cost,
          creditsAfter: user.credit,
          plan: resolveActiveWalletPlan(user) ?? 'free',
          expiresAt: user.creditExpiresAt ?? null,
          dedupeKey: `low-credit:${user.userId}:${isEmpty ? 'zero' : 'low'}`,
        },
        12 * 60 * 60_000
      );
      if (lowMsg) {
        void pushSystemAndTelegramAlert({
          category: 'user_activity',
          severity: isEmpty ? 'warning' : 'info',
          title: isEmpty ? 'User Out of Credits (0 CR)' : `User Low Credits (${user.credit} CR)`,
          message: `Account: ${userEmailLabel} · Remaining: ${user.credit} Credits after using ${tool.name}`,
          userEmail: user.email || undefined,
          userName: user.accountName || undefined,
          source: 'Bot Credit Monitor',
          dedupeKey: `tg-low:${user.userId}:${isEmpty ? 'zero' : 'low'}`,
          dedupeWindowMs: 12 * 60 * 60_000,
        });
      }
    }

    saveLedger(store);

    await Promise.all([
      mirrorProfileToSupabase(user),
      mirrorTransactionToSupabase(tx),
    ]);

    return {
      ok: true,
      tool,
      charged: tool.cost,
      balance: user.balance,
      credit: user.credit,
      creditPerUsd: rate,
      transaction: tx,
    };
  });
}

function toNormalizedUsd(amount: number, currency?: string | null): number {
  if (String(currency || 'USD').toUpperCase() === 'KHR') {
    return Math.round((amount / 4000) * 100) / 100;
  }
  return Math.round(amount * 100) / 100;
}

export function getAdminPaymentsAndAlerts() {
  const store = loadLedger();
  const nowMs = Date.now();

  const payments = [...store.payments]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 150)
    .map((p) => {
      const expiresMs = p.expiresAt ? Date.parse(p.expiresAt) : NaN;
      const isExpired = p.status === 'pending' && Number.isFinite(expiresMs) && nowMs > expiresMs;
      return {
        id: p.id,
        uniquePaymentId: p.uniquePaymentId,
        tran_id: p.tranId || p.uniquePaymentId,
        userId: p.userId,
        userName: p.userName || store.users[p.userId]?.accountName || 'Student',
        userEmail: p.userEmail || store.users[p.userId]?.email || '',
        amountUsd: p.amountUsd,
        currency: p.currency || 'USD',
        provider: p.provider || 'sandbox',
        qrMd5: p.qrMd5 ?? null,
        gatewayRef: p.gatewayRef ?? null,
        expiresAt: p.expiresAt ?? null,
        isExpired,
        credits: p.credits,
        creditsExpected: p.credits,
        method: p.method,
        status: p.status,
        verifiedBy: p.verifiedBy ?? null,
        rejectedReason: p.rejectedReason ?? null,
        referenceCode: p.referenceCode ?? null,
        manualCaseId: p.manualCaseId ?? null,
        billingCycle: p.billingCycle ?? null,
        planId: p.planId ?? null,
        toolSlug: p.toolSlug ?? null,
        webhookStatus: isExpired && p.webhookStatus === 'awaiting_webhook' ? 'expired' : p.webhookStatus,
        webhookVerifiedAt: p.webhookVerifiedAt,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt ?? p.webhookVerifiedAt ?? p.createdAt,
      };
    });

  const alerts = [...store.alerts]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 100);

  const manualCases = [...(store.manualCases ?? [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 100);

  const adminActionLogs = [...(store.adminActionLogs ?? [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 100);

  const expiredCount = store.payments.filter((p) => {
    if (p.status !== 'pending' || !p.expiresAt) return false;
    const ms = Date.parse(p.expiresAt);
    return Number.isFinite(ms) && nowMs > ms;
  }).length;

  const isPaidStatus = (status: PaymentStatus) => status === 'paid' || status === 'credited';

  const summary = {
    totalRevenueUsd:
      Math.round(
        store.payments
          .filter((p) => isPaidStatus(p.status))
          .reduce((acc, p) => acc + toNormalizedUsd(p.amountUsd, p.currency), 0) * 100
      ) / 100,
    totalCreditsIssued: store.payments
      .filter((p) => isPaidStatus(p.status))
      .reduce((acc, p) => acc + p.credits, 0),
    pendingCount: store.payments.filter((p) => p.status === 'pending').length - expiredCount,
    verifyingManualCount: store.payments.filter((p) => p.status === 'verifying_manual').length,
    expiredCount,
    paidCount: store.payments.filter((p) => isPaidStatus(p.status)).length,
    failedCount: store.payments.filter((p) => p.status === 'failed').length,
    duplicateBlockedCount: store.alerts.filter((a) => a.type === 'webhook_duplicate').length,
    unreadAlertsCount: store.alerts.filter((a) => !a.isRead).length,
  };

  return {
    payments,
    alerts,
    manualCases,
    adminActionLogs,
    summary,
    creditPerUsd: getCreditPerUsd(),
  };
}

export async function getAdminPaymentsAndAlertsAsync(options?: { reconcile?: boolean }) {
  await hydrateAllPaymentsAndAlertsFromSupabase();
  if (options?.reconcile !== false) {
    await reconcilePendingBakongPayments({ maxChecks: 5 });
  }
  return getAdminPaymentsAndAlerts();
}

export async function recheckPaymentByAdmin(params: {
  tranId?: string;
  md5?: string;
}): Promise<WebhookProcessResult> {
  const cleanTranId = String(params.tranId || '').trim();
  const cleanMd5 = String(params.md5 || '').trim();
  if (!cleanTranId && !cleanMd5) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PAYLOAD',
      diagnosticCode: 'NOT_FOUND',
      message: 'tranId or md5 is required to re-check payment status.',
    };
  }

  let store = loadLedger();
  let payment =
    (cleanTranId ? findPaymentById(store, cleanTranId) : undefined) ||
    (cleanMd5 ? findPaymentByMd5(store, cleanMd5) : undefined);

  if (!payment) {
    payment = (await hydratePaymentFromSupabase({ tranId: cleanTranId, md5: cleanMd5 })) ?? undefined;
    store = loadLedger();
  }
  if (!payment) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      diagnosticCode: 'NOT_FOUND',
      message: 'Payment record not found.',
    };
  }

  return verifyAndSettlePayment({
    tranId: payment.tranId || payment.uniquePaymentId,
    md5: cleanMd5 || payment.qrMd5 || undefined,
    allowGatewayQuery: true,
    logDuplicateAlert: false,
  });
}

export async function markAdminAlertsRead(alertIds?: string[]) {
  return withTxLock(async () => {
    const store = loadLedger();
    const idSet = Array.isArray(alertIds) && alertIds.length > 0 ? new Set(alertIds) : null;
    for (const alert of store.alerts) {
      if (!idSet || idSet.has(alert.id)) {
        alert.isRead = true;
      }
    }
    saveLedger(store);

    const supa = getSupabaseServiceEnv();
    if (supa) {
      try {
        const filter = idSet
          ? `id=in.(${[...idSet].map((id) => encodeURIComponent(id)).join(',')})`
          : 'is_read=eq.false';
        await fetch(`${supa.url}/rest/v1/admin_alerts?${filter}`, {
          method: 'PATCH',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({ is_read: true }),
          signal: AbortSignal.timeout(3500),
        });
      } catch {
        // Non-blocking remote update
      }
    }

    return {
      ok: true,
      unreadAlertsCount: store.alerts.filter((a) => !a.isRead).length,
    };
  });
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function deleteAdminPaymentsByIds(
  rawIds: string[]
): Promise<{ ok: true; deletedCount: number; deletedIds: string[] }> {
  const cleanIds = Array.from(
    new Set(
      rawIds
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter((id) => id.length > 0)
    )
  ).slice(0, 200);

  if (cleanIds.length === 0) {
    return { ok: true, deletedCount: 0, deletedIds: [] };
  }

  const targetSet = new Set(cleanIds);

  return withTxLock(async () => {
    const store = loadLedger();
    const removedPayments = store.payments.filter(
      (p) => targetSet.has(p.id) || targetSet.has(p.uniquePaymentId)
    );
    const removedUniqueIds = new Set(removedPayments.map((p) => p.uniquePaymentId));
    const removedUuids = new Set(
      removedPayments.map((p) => p.id).filter((id) => UUID_PATTERN.test(id))
    );
    for (const id of cleanIds) {
      if (UUID_PATTERN.test(id)) removedUuids.add(id);
      removedUniqueIds.add(id);
    }

    store.payments = store.payments.filter(
      (p) => !targetSet.has(p.id) && !targetSet.has(p.uniquePaymentId)
    );
    saveLedger(store);

    const supa = getSupabaseServiceEnv();
    if (supa) {
      const headers = {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        Prefer: 'return=minimal',
      };
      try {
        const uniqueList = Array.from(removedUniqueIds).filter(Boolean);
        if (uniqueList.length > 0) {
          const filter = `unique_payment_id=in.(${uniqueList.map((id) => encodeURIComponent(id)).join(',')})`;
          await fetch(`${supa.url}/rest/v1/payments?${filter}`, {
            method: 'DELETE',
            headers,
            signal: AbortSignal.timeout(4000),
          });
        }
        const uuidList = Array.from(removedUuids);
        if (uuidList.length > 0) {
          const filter = `id=in.(${uuidList.map((id) => encodeURIComponent(id)).join(',')})`;
          await fetch(`${supa.url}/rest/v1/payments?${filter}`, {
            method: 'DELETE',
            headers,
            signal: AbortSignal.timeout(4000),
          });
        }
      } catch {
        // Non-blocking remote delete
      }
    }

    return {
      ok: true,
      deletedCount: removedPayments.length,
      deletedIds: cleanIds,
    };
  });
}

export { deleteAdminPaymentsByIds as deleteAdminPayments };

export async function deleteAdminPurchasesByIds(
  rawIds: string[]
): Promise<{ ok: true; deletedCount: number; deletedIds: string[] }> {
  const cleanIds = Array.from(
    new Set(
      rawIds
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter((id) => id.length > 0)
    )
  ).slice(0, 200);

  if (cleanIds.length === 0) {
    return { ok: true, deletedCount: 0, deletedIds: [] };
  }

  const supa = getSupabaseServiceEnv();
  const uuidList = cleanIds.filter((id) => UUID_PATTERN.test(id));
  if (supa && uuidList.length > 0) {
    const filter = `id=in.(${uuidList.map((id) => encodeURIComponent(id)).join(',')})`;
    const res = await fetch(`${supa.url}/rest/v1/purchases?${filter}`, {
      method: 'DELETE',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        Prefer: 'return=minimal',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      throw new Error(`Supabase delete failed (${res.status})`);
    }
  }

  return {
    ok: true,
    deletedCount: cleanIds.length,
    deletedIds: cleanIds,
  };
}

export function getBankReceivingInfo(): BankReceivingInfo {
  const store = loadLedger();
  const info = store.bankInfo ?? DEFAULT_BANK_RECEIVING_INFO;
  return {
    bankName: info.bankName || DEFAULT_BANK_RECEIVING_INFO.bankName,
    accountNumber: info.accountNumber || DEFAULT_BANK_RECEIVING_INFO.accountNumber,
    accountHolder: info.accountHolder || '',
    bakongAccountId: info.bakongAccountId || '',
    note: info.note || '',
    updatedAt: info.updatedAt || '',
  };
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}

export async function updateBankReceivingInfo(input: {
  bankName?: unknown;
  accountNumber?: unknown;
  accountHolder?: unknown;
  bakongAccountId?: unknown;
  note?: unknown;
}): Promise<{ ok: true; bankInfo: BankReceivingInfo } | { ok: false; status: number; error: string }> {
  const bankName = sanitizeText(input.bankName, 80);
  const accountNumber = sanitizeText(input.accountNumber, 48);
  const accountHolder = sanitizeText(input.accountHolder, 100);
  const bakongAccountId = sanitizeText(input.bakongAccountId, 80);
  const note = sanitizeText(input.note, 240);

  if (!bankName) {
    return { ok: false, status: 400, error: 'Bank name is required.' };
  }
  if (!accountNumber || !/^[0-9A-Za-z\-\s]{4,48}$/.test(accountNumber)) {
    return {
      ok: false,
      status: 400,
      error: 'Please enter a valid account number (4–48 digits/letters).',
    };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const updated: BankReceivingInfo = {
      bankName,
      accountNumber,
      accountHolder,
      bakongAccountId,
      note,
      updatedAt: new Date().toISOString(),
    };
    store.bankInfo = updated;
    saveLedger(store);
    return { ok: true, bankInfo: updated };
  });
}

function addSubscriptionDurationIso(cycle: '1m' | '1y', existingExpiry?: string | null): string {
  const nowMs = Date.now();
  const baseMs = existingExpiry ? Math.max(nowMs, Date.parse(existingExpiry) || nowMs) : nowMs;
  const days = cycle === '1y' ? 365 : 30;
  return new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
}

async function activateProSubscriptionOnSupabase(
  userId: string,
  cycle: '1m' | '1y'
): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa || !userId || userId.startsWith('email:')) return;
  try {
    let existingExpiry: string | null = null;
    const readRes = await fetch(
      `${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=pro_expires_at&limit=1`,
      {
        headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
        signal: AbortSignal.timeout(3500),
      }
    );
    if (readRes.ok) {
      const rows = (await readRes.json()) as Array<{ pro_expires_at?: string | null }>;
      existingExpiry = rows?.[0]?.pro_expires_at ?? null;
    }
    const nextExpiry = addSubscriptionDurationIso(cycle, existingExpiry);
    const patchRes = await fetch(`${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ plan: 'pro', pro_expires_at: nextExpiry }),
      signal: AbortSignal.timeout(3500),
    });
    if (!patchRes.ok) {
      await fetch(`${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({ plan: 'pro' }),
        signal: AbortSignal.timeout(3500),
      });
    }
  } catch {
    // Non-blocking best-effort Pro sync after payment settlement
  }
}

export interface AdminManagedUserRecord {
  userId: string;
  email: string;
  accountName: string;
  credit: number;
  balance: number;
  creditExpiresAt?: string | null;
  creditsExpired?: boolean;
  totalPurchasedUsd?: number;
  purchasesCount?: number;
  plan?: 'free' | 'pro';
  pro_expires_at?: string | null;
  pro_daily_limit?: number | null;
  role?: 'user' | 'teacher' | 'admin';
  updatedAt: string;
}

interface SupabaseAuthUserSummary {
  id: string;
  email?: string | null;
  user_metadata?: { full_name?: string | null; name?: string | null } | null;
}

async function fetchSupabaseAdminAuthUsersMap(): Promise<{
  byId: Map<string, SupabaseAuthUserSummary>;
  byEmail: Map<string, SupabaseAuthUserSummary>;
}> {
  const byId = new Map<string, SupabaseAuthUserSummary>();
  const byEmail = new Map<string, SupabaseAuthUserSummary>();
  const supa = getSupabaseServiceEnv();
  if (!supa) return { byId, byEmail };
  try {
    const res = await fetch(`${supa.url}/auth/v1/admin/users?page=1&per_page=1000`, {
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return { byId, byEmail };
    const payload = (await res.json()) as { users?: SupabaseAuthUserSummary[] } | SupabaseAuthUserSummary[];
    const list = Array.isArray(payload) ? payload : Array.isArray(payload?.users) ? payload.users : [];
    for (const u of list) {
      if (!u?.id) continue;
      byId.set(u.id, u);
      const cleanEmail = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
      if (cleanEmail) {
        byEmail.set(cleanEmail, u);
      }
    }
  } catch {
    // Non-blocking lookup fallback
  }
  return { byId, byEmail };
}

export async function listAdminUserWallets(): Promise<{
  ok: true;
  creditPerUsd: number;
  defaultCreditExpiryDays: number;
  users: AdminManagedUserRecord[];
}> {
  const rate = getCreditPerUsd();
  const store = loadLedger();
  const byUserId = new Map<string, AdminManagedUserRecord>();

  for (const user of Object.values(store.users)) {
    const activePlan = resolveActiveWalletPlan(user);
    const eff = resolveEffectiveCreditState(user);
    byUserId.set(user.userId, {
      userId: user.userId,
      email: user.email || '',
      accountName: user.accountName || 'Student',
      credit: eff.credit,
      balance: eff.balance,
      creditExpiresAt: eff.creditExpiresAt,
      creditsExpired: eff.creditsExpired,
      ...(activePlan ? { plan: activePlan } : {}),
      ...(user.proExpiresAt !== undefined ? { pro_expires_at: user.proExpiresAt } : {}),
      updatedAt: user.updatedAt || user.createdAt || new Date().toISOString(),
    });
  }

  const supa = getSupabaseServiceEnv();
  if (supa) {
    try {
      const [{ byId: authById }, profRes] = await Promise.all([
        fetchSupabaseAdminAuthUsersMap(),
        fetch(
          `${supa.url}/rest/v1/profiles?select=id,full_name,credit,balance,plan,pro_expires_at,pro_daily_limit,role&limit=1000`,
          {
            headers: {
              apikey: supa.serviceKey,
              Authorization: `Bearer ${supa.serviceKey}`,
            },
            signal: AbortSignal.timeout(4500),
          }
        ),
      ]);
      if (profRes.ok) {
        const rows = (await profRes.json()) as Array<{
          id: string;
          full_name?: string | null;
          credit?: number | string | null;
          balance?: number | string | null;
          plan?: string | null;
          pro_expires_at?: string | null;
          pro_daily_limit?: number | null;
          role?: string | null;
        }>;
        if (Array.isArray(rows)) {
          for (const row of rows) {
            if (!row?.id) continue;
            const local = byUserId.get(row.id);
            const authUser = authById.get(row.id);
            const remoteCredit = Number(row.credit);
            const resolvedCredit = Number.isFinite(remoteCredit)
              ? Math.max(0, Math.round(remoteCredit))
              : (local?.credit ?? 0);
            const remoteBalance = Number(row.balance);
            const resolvedBalance = Number.isFinite(remoteBalance)
              ? Math.max(0, Math.round(remoteBalance * 100) / 100)
              : (local?.balance ?? creditsToUsd(resolvedCredit, rate));
            const effMerged = resolveEffectiveCreditState({
              credit: resolvedCredit,
              balance: resolvedBalance,
              creditExpiresAt: local?.creditExpiresAt ?? null,
            });
            byUserId.set(row.id, {
              userId: row.id,
              email: authUser?.email || local?.email || '',
              accountName:
                row.full_name ||
                authUser?.user_metadata?.full_name ||
                authUser?.user_metadata?.name ||
                local?.accountName ||
                'Student',
              credit: effMerged.credit,
              balance: effMerged.balance,
              creditExpiresAt: effMerged.creditExpiresAt,
              creditsExpired: effMerged.creditsExpired,
              plan: row.plan === 'pro' ? 'pro' : 'free',
              pro_expires_at: row.pro_expires_at ?? null,
              pro_daily_limit:
                typeof row.pro_daily_limit === 'number' ? row.pro_daily_limit : null,
              role:
                row.role === 'admin' || row.role === 'teacher' ? row.role : 'user',
              updatedAt: local?.updatedAt || new Date().toISOString(),
            });
          }
        }
      }
    } catch {
      // Return local store records gracefully
    }
  }

  const purchaseTotals = new Map<string, { usd: number; count: number }>();
  for (const p of store.payments) {
    if (p.status !== 'paid' && p.status !== 'credited') continue;
    const prev = purchaseTotals.get(p.userId) ?? { usd: 0, count: 0 };
    prev.usd = Math.round((prev.usd + toNormalizedUsd(p.amountUsd, p.currency)) * 100) / 100;
    prev.count += 1;
    purchaseTotals.set(p.userId, prev);
  }

  for (const [uid, rec] of byUserId.entries()) {
    const totals = purchaseTotals.get(uid);
    rec.totalPurchasedUsd = totals ? totals.usd : 0;
    rec.purchasesCount = totals ? totals.count : 0;
  }

  return {
    ok: true,
    creditPerUsd: rate,
    defaultCreditExpiryDays: getCreditExpiryDays(),
    users: Array.from(byUserId.values()),
  };
}

export async function adminManageUserProAndCredits(input: {
  adminId?: unknown;
  userId?: unknown;
  email?: unknown;
  fullName?: unknown;
  creditMode?: unknown;
  creditAmount?: unknown;
  preserveUsd?: unknown;
  creditExpiresAt?: unknown;
  creditExpiryMode?: unknown;
  plan?: unknown;
  proDuration?: unknown;
  proExpiresAt?: unknown;
  proDailyLimit?: unknown;
  role?: unknown;
  note?: unknown;
}): Promise<
  | {
      ok: true;
      status: number;
      creditPerUsd: number;
      creditDelta: number;
      user: AdminManagedUserRecord;
      transaction: WalletTransactionRecord | null;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const rawUserId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const rawEmail = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!rawUserId && !rawEmail) {
    return {
      ok: false,
      status: 400,
      code: 'USER_IDENTIFIER_REQUIRED',
      error: 'Please provide a user Email or User ID.',
    };
  }
  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_EMAIL',
      error: 'Please enter a valid user email address.',
    };
  }

  const creditMode: 'none' | 'add' | 'set' =
    input.creditMode === 'add' || input.creditMode === 'set' ? input.creditMode : 'none';
  const rawCreditAmount =
    input.creditAmount !== undefined && input.creditAmount !== null && input.creditAmount !== ''
      ? Number(input.creditAmount)
      : 0;
  if (creditMode !== 'none' && (!Number.isFinite(rawCreditAmount) || Math.abs(rawCreditAmount) > 10_000_000)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_CREDIT_AMOUNT',
      error: 'Credit amount must be a valid finite number.',
    };
  }
  const roundedCreditAmount = Math.round(rawCreditAmount);
  if (creditMode === 'set' && roundedCreditAmount < 0) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_CREDIT_AMOUNT',
      error: 'Exact credit balance cannot be negative.',
    };
  }

  // Resolve userId outside lock when querying Supabase Admin Auth
  let resolvedUserId = rawUserId;
  let resolvedEmail = rawEmail;
  let resolvedName = typeof input.fullName === 'string' ? input.fullName.trim().slice(0, 80) : '';

  const preStore = loadLedger();
  if (!resolvedUserId && resolvedEmail) {
    const matchedLocal = Object.values(preStore.users).find(
      (u) => u.email && u.email.trim().toLowerCase() === resolvedEmail
    );
    if (matchedLocal) {
      resolvedUserId = matchedLocal.userId;
      resolvedName = resolvedName || matchedLocal.accountName;
    }
  }

  const supa = getSupabaseServiceEnv();
  if (supa) {
    const { byId, byEmail } = await fetchSupabaseAdminAuthUsersMap();
    if (!resolvedUserId && resolvedEmail) {
      const matchedAuth = byEmail.get(resolvedEmail);
      if (matchedAuth) {
        resolvedUserId = matchedAuth.id;
        resolvedName =
          resolvedName ||
          matchedAuth.user_metadata?.full_name ||
          matchedAuth.user_metadata?.name ||
          '';
      }
    } else if (resolvedUserId && !resolvedEmail) {
      const matchedAuth = byId.get(resolvedUserId);
      if (matchedAuth?.email) {
        resolvedEmail = matchedAuth.email.trim().toLowerCase();
      }
    }
    if (resolvedUserId) {
      const remoteBal = await hydrateUserBalanceFromSupabase(resolvedUserId);
      if (remoteBal) {
        const localRec = preStore.users[resolvedUserId];
        if (localRec) {
          localRec.credit = remoteBal.credit;
          localRec.balance = remoteBal.balance;
        }
      }
    }
  }

  if (!resolvedUserId) {
    if (supa && resolvedEmail) {
      return {
        ok: false,
        status: 404,
        code: 'USER_NOT_FOUND',
        error: `No registered account found for email "${resolvedEmail}".`,
      };
    }
    resolvedUserId = `email:${resolvedEmail}`;
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const rate = getCreditPerUsd();
    const user = ensureUserRecord(store, resolvedUserId, {
      accountName: resolvedName || undefined,
      email: resolvedEmail || undefined,
    });
    if (resolvedName) {
      user.accountName = resolvedName;
    }
    if (resolvedEmail && !user.email) {
      user.email = resolvedEmail;
    }

    const effBefore = resolveEffectiveCreditState(user);
    const beforeCredit = effBefore.credit;
    const beforeBalance = effBefore.balance;
    let afterCredit = beforeCredit;
    if (creditMode === 'set') {
      afterCredit = Math.max(0, roundedCreditAmount);
    } else if (creditMode === 'add') {
      afterCredit = Math.max(0, beforeCredit + roundedCreditAmount);
    }

    const preserveUsd = input.preserveUsd === true || input.preserveUsd === 'true';
    const creditDelta = afterCredit - beforeCredit;
    const now = new Date().toISOString();
    user.credit = afterCredit;
    if (preserveUsd || creditMode === 'none') {
      user.balance = Math.round(beforeBalance * 100) / 100;
    } else {
      user.balance = creditsToUsd(afterCredit, rate);
    }
    const creditExpiryMode =
      input.creditExpiryMode === 'custom' ||
      input.creditExpiryMode === 'none' ||
      input.creditExpiryMode === 'default' ||
      input.creditExpiryMode === 'keep'
        ? input.creditExpiryMode
        : undefined;
    if (creditExpiryMode === 'none') {
      user.creditExpiresAt = null;
    } else if (creditExpiryMode === 'custom' && typeof input.creditExpiresAt === 'string') {
      const trimmed = input.creditExpiresAt.trim();
      user.creditExpiresAt = trimmed
        ? trimmed.includes('T')
          ? trimmed
          : new Date(`${trimmed}T23:59:59.000Z`).toISOString()
        : null;
    } else if (
      creditExpiryMode === 'default' ||
      (creditExpiryMode === undefined && creditDelta > 0)
    ) {
      user.creditExpiresAt = computeGrantedCreditExpiryIso(
        user.creditExpiresAt,
        beforeCredit > 0 && !effBefore.creditsExpired
      );
    }
    user.updatedAt = now;

    let tx: WalletTransactionRecord | null = null;
    if (creditDelta !== 0) {
      const note = sanitizeText(input.note, 140);
      const description =
        note ||
        (preserveUsd
          ? creditMode === 'set'
            ? `Admin Promo/VIP set credit to ${afterCredit} Credit (USD preserved)`
            : creditDelta > 0
              ? `Admin Promo/VIP granted +${creditDelta} Credit (no USD charge)`
              : `Admin deducted ${Math.abs(creditDelta)} Credit`
          : creditMode === 'set'
            ? `Admin set credit to ${afterCredit} Credit`
            : creditDelta > 0
              ? `Admin granted +${creditDelta} Credit`
              : `Admin deducted ${Math.abs(creditDelta)} Credit`);
      tx = {
        id: crypto.randomUUID(),
        userId: user.userId,
        type: 'admin_adjust',
        description,
        creditDelta,
        amountUsd: preserveUsd ? 0 : creditsToUsd(creditDelta, rate),
        createdAt: now,
      };
      store.transactions.unshift(tx);
    }

    saveLedger(store);

    const requestedPlan: 'free' | 'pro' | undefined =
      input.plan === 'pro' ? 'pro' : input.plan === 'free' ? 'free' : undefined;
    const proDuration: 'none' | '1m' | '1y' | 'permanent' | 'clear' | 'custom' =
      input.proDuration === '1m' ||
      input.proDuration === '1y' ||
      input.proDuration === 'permanent' ||
      input.proDuration === 'clear' ||
      input.proDuration === 'custom'
        ? input.proDuration
        : 'none';

    let finalPlan: 'free' | 'pro' | undefined = requestedPlan;
    let finalExpiry: string | null | undefined;
    let currentRemotePlan: 'free' | 'pro' = 'free';
    let currentRemoteExpiry: string | null = null;
    let currentRemoteCap: number | null = null;
    let currentRemoteRole: 'user' | 'teacher' | 'admin' = 'user';

    if (supa && !user.userId.startsWith('email:')) {
      try {
        const readProf = await fetch(
          `${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.userId)}&select=plan,pro_expires_at,pro_daily_limit,role&limit=1`,
          {
            headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
            signal: AbortSignal.timeout(3500),
          }
        );
        if (readProf.ok) {
          const rows = (await readProf.json()) as Array<{
            plan?: string | null;
            pro_expires_at?: string | null;
            pro_daily_limit?: number | null;
            role?: string | null;
          }>;
          const p = rows?.[0];
          if (p) {
            currentRemotePlan = p.plan === 'pro' ? 'pro' : 'free';
            currentRemoteExpiry = p.pro_expires_at ?? null;
            currentRemoteCap =
              typeof p.pro_daily_limit === 'number' ? p.pro_daily_limit : null;
            currentRemoteRole =
              p.role === 'admin' || p.role === 'teacher' ? p.role : 'user';
          }
        }
      } catch {
        // Ignore remote profile pre-read failure
      }
    }

    if (proDuration === '1m' || proDuration === '1y') {
      finalPlan = 'pro';
      finalExpiry = addSubscriptionDurationIso(proDuration, currentRemoteExpiry ?? user.proExpiresAt ?? null);
    } else if (proDuration === 'permanent') {
      finalPlan = 'pro';
      finalExpiry = null;
    } else if (proDuration === 'clear' || finalPlan === 'free') {
      finalPlan = 'free';
      finalExpiry = null;
    } else if (proDuration === 'custom' && typeof input.proExpiresAt === 'string') {
      finalPlan = finalPlan ?? 'pro';
      const trimmed = input.proExpiresAt.trim();
      finalExpiry = trimmed
        ? trimmed.includes('T')
          ? trimmed
          : new Date(`${trimmed}T23:59:59.000Z`).toISOString()
        : null;
    }

    if (finalPlan) {
      user.plan = finalPlan;
    }
    if (finalExpiry !== undefined) {
      user.proExpiresAt = finalExpiry;
    }
    if (finalPlan || finalExpiry !== undefined) {
      user.updatedAt = now;
      saveLedger(store);
    }

    const parsedRole: 'user' | 'teacher' | 'admin' | undefined =
      input.role === 'admin' || input.role === 'teacher' || input.role === 'user'
        ? input.role
        : undefined;
    const parsedDailyCap: number | null | undefined =
      input.proDailyLimit === null
        ? null
        : typeof input.proDailyLimit === 'number' && Number.isFinite(input.proDailyLimit) && input.proDailyLimit >= 0
          ? Math.floor(input.proDailyLimit)
          : undefined;

    if (supa && !user.userId.startsWith('email:')) {
      const profilePatch: Record<string, unknown> = {
        full_name: user.accountName,
        credit: user.credit,
        balance: user.balance,
      };
      if (finalPlan) profilePatch.plan = finalPlan;
      if (finalExpiry !== undefined) profilePatch.pro_expires_at = finalExpiry;
      if (parsedDailyCap !== undefined) profilePatch.pro_daily_limit = parsedDailyCap;
      if (parsedRole) profilePatch.role = parsedRole;

      try {
        const patchRes = await fetch(
          `${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.userId)}`,
          {
            method: 'PATCH',
            headers: {
              apikey: supa.serviceKey,
              Authorization: `Bearer ${supa.serviceKey}`,
              'Content-Type': 'application/json',
              Prefer: 'return=minimal',
            },
            body: JSON.stringify(profilePatch),
            signal: AbortSignal.timeout(4000),
          }
        );
        if (!patchRes.ok) {
          const fallbackPatch: Record<string, unknown> = {
            full_name: user.accountName,
            credit: user.credit,
            balance: user.balance,
            ...(finalPlan ? { plan: finalPlan } : {}),
            ...(parsedRole ? { role: parsedRole } : {}),
          };
          await fetch(
            `${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.userId)}`,
            {
              method: 'PATCH',
              headers: {
                apikey: supa.serviceKey,
                Authorization: `Bearer ${supa.serviceKey}`,
                'Content-Type': 'application/json',
                Prefer: 'return=minimal',
              },
              body: JSON.stringify(fallbackPatch),
              signal: AbortSignal.timeout(4000),
            }
          );
        }
      } catch {
        // Non-blocking remote update
      }
      if (tx) {
        await mirrorTransactionToSupabase(tx);
      }
    }

    const effectivePlan = finalPlan ?? resolveActiveWalletPlan(user) ?? currentRemotePlan;
    const effectiveExpiry =
      finalExpiry !== undefined ? finalExpiry : (user.proExpiresAt ?? currentRemoteExpiry);

    const effAfter = resolveEffectiveCreditState(user);

    const hasMeaningfulChange =
      creditDelta !== 0 ||
      Boolean(finalPlan) ||
      finalExpiry !== undefined ||
      parsedDailyCap !== undefined ||
      creditExpiryMode === 'custom' ||
      creditExpiryMode === 'none';

    if (hasMeaningfulChange) {
      const targetEmail = user.email || resolvedEmail || user.accountName || user.userId;
      const chargedUsd =
        creditDelta !== 0 && !preserveUsd ? Math.abs(creditsToUsd(creditDelta, rate)) : 0;
      const creditPartKm =
        creditDelta > 0
          ? `+${creditDelta.toLocaleString('en-US')} Credits`
          : creditDelta < 0
            ? `${creditDelta.toLocaleString('en-US')} Credits`
            : '';
      const creditPartEn =
        creditDelta > 0
          ? `+${creditDelta.toLocaleString('en-US')} Credits`
          : creditDelta < 0
            ? `${creditDelta.toLocaleString('en-US')} Credits`
            : '';
      const usdPart = chargedUsd > 0 ? ` ($${chargedUsd.toFixed(2)})` : '';
      const planPartKm =
        effectivePlan === 'pro'
          ? finalPlan
            ? ` · គម្រោង Pro`
            : ''
          : finalPlan === 'free'
            ? ` · គម្រោង Free`
            : '';
      const planPartEn =
        effectivePlan === 'pro'
          ? finalPlan
            ? ` · Pro Plan`
            : ''
          : finalPlan === 'free'
            ? ` · Free Plan`
            : '';
      const accessPartKm =
        parsedDailyCap === 0
          ? ' · បិទសិទ្ធិប្រើប្រាស់'
          : parsedDailyCap !== undefined
            ? ` · កម្រិត ${parsedDailyCap}/ថ្ងៃ`
            : '';
      const accessPartEn =
        parsedDailyCap === 0
          ? ' · Access Paused'
          : parsedDailyCap !== undefined
            ? ` · Cap ${parsedDailyCap}/day`
            : '';
      const activeExpiry = effectiveExpiry || effAfter.creditExpiresAt || null;
      const expLabel = activeExpiry ? activeExpiry.slice(0, 10) : null;

      appendUserInboxMessage(store, {
        userId: user.userId,
        userEmail: user.email || resolvedEmail || '',
        category: 'admin_credit',
        titleKm:
          creditDelta > 0
            ? 'បានបញ្ចូល Credit ដោយស្វ័យប្រវត្តិ'
            : parsedDailyCap === 0
              ? 'ការកែប្រែសិទ្ធិគណនី'
              : 'បានធ្វើបច្ចុប្បន្នភាពគណនី & Credit',
        titleEn:
          creditDelta > 0
            ? 'Credits Added to Your Account'
            : parsedDailyCap === 0
              ? 'Account Access Updated'
              : 'Account & Credit Updated',
        messageKm: `ជូនដំណឹងពី Bot · Email៖ ${targetEmail}${creditPartKm ? ` · ${creditPartKm}${usdPart}` : ''} · សមតុល្យថ្មី៖ ${effAfter.credit.toLocaleString('en-US')} Credits${planPartKm}${accessPartKm}${expLabel ? ` · ផុតកំណត់ ${expLabel}` : ''}`,
        messageEn: `Bot Notice · Email: ${targetEmail}${creditPartEn ? ` · ${creditPartEn}${usdPart}` : ''} · New Balance: ${effAfter.credit.toLocaleString('en-US')} Credits${planPartEn}${accessPartEn}${expLabel ? ` · Expires ${expLabel}` : ''}`,
        amountUsd: chargedUsd > 0 ? chargedUsd : null,
        creditsDelta: creditDelta !== 0 ? creditDelta : null,
        creditsAfter: effAfter.credit,
        plan: effectivePlan,
        expiresAt: activeExpiry,
      });
      saveLedger(store);

      void pushSystemAndTelegramAlert({
        category: 'user_activity',
        severity: parsedDailyCap === 0 ? 'warning' : 'info',
        title: `Auto Bot Update (${creditDelta >= 0 ? `+${creditDelta}` : creditDelta} CR · ${effectivePlan.toUpperCase()})`,
        message: `Email: ${targetEmail} | USD: $${chargedUsd.toFixed(2)} | Credits: ${effAfter.credit.toLocaleString('en-US')} CR${expLabel ? ` | Exp: ${expLabel}` : ''}`,
        userEmail: (user.email || resolvedEmail) || undefined,
        userName: user.accountName || undefined,
        source: 'Admin Control Bot',
      });
    }

    const effAfterCheck = evaluateAutoBotNotifications(store, user, effAfter, Date.now());
    if (effAfterCheck) {
      saveLedger(store);
    }

    publishPaymentEvent({
      type: 'wallet_updated',
      userId: user.userId,
      userEmail: user.email || resolvedEmail || '',
      credit: effAfter.credit,
      balance: effAfter.balance,
      creditDelta,
      plan: effectivePlan,
      proExpiresAt: effectiveExpiry ?? null,
      creditExpiresAt: effAfter.creditExpiresAt ?? null,
      updatedAt: user.updatedAt,
    });

    return {
      ok: true,
      status: 200,
      creditPerUsd: rate,
      creditDelta,
      user: {
        userId: user.userId,
        email: user.email || resolvedEmail,
        accountName: user.accountName,
        credit: effAfter.credit,
        balance: effAfter.balance,
        creditExpiresAt: effAfter.creditExpiresAt,
        creditsExpired: effAfter.creditsExpired,
        plan: effectivePlan,
        pro_expires_at: effectiveExpiry,
        pro_daily_limit: parsedDailyCap !== undefined ? parsedDailyCap : currentRemoteCap,
        role: parsedRole ?? currentRemoteRole,
        updatedAt: user.updatedAt,
      },
      transaction: tx,
    };
  });
}

function appendUserInboxMessage(
  store: WalletLedgerStore,
  msg: Omit<WalletInboxMessage, 'id' | 'isRead' | 'createdAt'> & { createdAt?: string },
  dedupeWindowMs = 0
): WalletInboxMessage | null {
  if (!Array.isArray(store.inbox)) {
    store.inbox = [];
  }
  const nowMs = Date.now();
  if (msg.dedupeKey) {
    const existing = store.inbox.find((item) => {
      if (item.dedupeKey !== msg.dedupeKey) return false;
      if (dedupeWindowMs <= 0) return true;
      const itemMs = Date.parse(item.createdAt);
      return Number.isFinite(itemMs) && nowMs - itemMs < dedupeWindowMs;
    });
    if (existing) return null;
  }
  const entry: WalletInboxMessage = {
    id: crypto.randomUUID(),
    userId: msg.userId,
    userEmail: msg.userEmail,
    category: msg.category,
    titleKm: msg.titleKm,
    titleEn: msg.titleEn,
    messageKm: msg.messageKm,
    messageEn: msg.messageEn,
    ...(msg.amountUsd !== undefined ? { amountUsd: msg.amountUsd } : {}),
    ...(msg.creditsDelta !== undefined ? { creditsDelta: msg.creditsDelta } : {}),
    ...(msg.creditsAfter !== undefined ? { creditsAfter: msg.creditsAfter } : {}),
    ...(msg.plan !== undefined ? { plan: msg.plan } : {}),
    ...(msg.expiresAt !== undefined ? { expiresAt: msg.expiresAt } : {}),
    ...(msg.dedupeKey ? { dedupeKey: msg.dedupeKey } : {}),
    isRead: false,
    createdAt: msg.createdAt ?? new Date().toISOString(),
  };
  store.inbox.unshift(entry);
  if (store.inbox.length > 400) {
    store.inbox.length = 400;
  }
  return entry;
}

function emitPaymentSettledBotNotice(params: {
  store: WalletLedgerStore;
  user: WalletUserRecord;
  paidUsd: number;
  creditsAdded: number;
  method: PaymentMethod | string;
  refId: string;
  billingCycle: '1m' | '1y' | null;
  now: string;
}): void {
  const { store, user, paidUsd, creditsAdded, method, refId, billingCycle, now } = params;
  const emailLabel = user.email || user.accountName || user.userId;
  const expIso = billingCycle ? (user.proExpiresAt ?? user.creditExpiresAt ?? null) : (user.creditExpiresAt ?? null);
  const expSuffix = expIso ? ` · ផុតកំណត់ ${expIso.slice(0, 10)}` : '';
  const expSuffixEn = expIso ? ` · Expires ${expIso.slice(0, 10)}` : '';
  const proNoteKm = billingCycle ? ' · បើកសមាជិក Pro ស្វ័យប្រវត្តិ' : '';
  const proNoteEn = billingCycle ? ' · Pro Activated' : '';

  appendUserInboxMessage(
    store,
    {
      userId: user.userId,
      userEmail: user.email || '',
      category: 'payment',
      titleKm: 'ការទូទាត់ជោគជ័យ & ទទួលបាន Credit',
      titleEn: 'Payment Verified & Credits Added',
      messageKm: `ជូនដំណឹងពី Bot · Email៖ ${emailLabel} · ទឹកប្រាក់៖ $${paidUsd.toFixed(2)} (${method}) · ទទួលបាន +${creditsAdded.toLocaleString('en-US')} Credits · សមតុល្យសរុប៖ ${user.credit.toLocaleString('en-US')} Credits${proNoteKm}${expSuffix}`,
      messageEn: `Bot Notice · Email: ${emailLabel} · Paid: $${paidUsd.toFixed(2)} (${method}) · Credited: +${creditsAdded.toLocaleString('en-US')} Credits · Total: ${user.credit.toLocaleString('en-US')} Credits${proNoteEn}${expSuffixEn}`,
      amountUsd: paidUsd,
      creditsDelta: creditsAdded,
      creditsAfter: user.credit,
      plan: resolveActiveWalletPlan(user) ?? (billingCycle ? 'pro' : 'free'),
      expiresAt: expIso,
      dedupeKey: `payment:${refId}`,
      createdAt: now,
    },
    365 * 86_400_000
  );

  void pushSystemAndTelegramAlert({
    category: 'payment',
    severity: 'info',
    title: `ការទូទាត់ជោគជ័យ ($${paidUsd.toFixed(2)} · +${creditsAdded.toLocaleString('en-US')} CR)`,
    message: `Email: ${emailLabel} | Method: ${method} | Credits Added: +${creditsAdded.toLocaleString('en-US')} | Balance: ${user.credit.toLocaleString('en-US')} CR | Ref: ${refId}`,
    userEmail: user.email || undefined,
    userName: user.accountName || undefined,
    source: `${method} Auto-Bot`,
    dedupeKey: `tg-pay:${refId}`,
    dedupeWindowMs: 365 * 86_400_000,
  });
}

export async function markUserInboxRead(params: {
  userId: string;
  email?: string | null;
  messageIds?: string[];
}): Promise<{ ok: true; unreadInboxCount: number }> {
  return withTxLock(async () => {
    const store = loadLedger();
    if (!Array.isArray(store.inbox)) {
      return { ok: true, unreadInboxCount: 0 };
    }
    const idSet =
      Array.isArray(params.messageIds) && params.messageIds.length > 0
        ? new Set(params.messageIds)
        : null;
    const normEmail = (params.email || '').trim().toLowerCase();
    let changed = false;
    let unread = 0;
    for (const msg of store.inbox) {
      const belongs =
        msg.userId === params.userId ||
        (normEmail.length > 0 && msg.userEmail.trim().toLowerCase() === normEmail);
      if (!belongs) continue;
      if (!msg.isRead && (!idSet || idSet.has(msg.id))) {
        msg.isRead = true;
        changed = true;
      }
      if (!msg.isRead) unread++;
    }
    if (changed) saveLedger(store);
    return { ok: true, unreadInboxCount: unread };
  });
}

export async function recordClientVisaPurchaseNotification(params: {
  userId: string;
  email?: string | null;
  accountName?: string | null;
  purchaseId: string;
  invoiceNumber?: string | null;
  amountUsd: number;
  method?: string | null;
  itemName?: string | null;
  creditsAdded?: number;
  expiresAt?: string | null;
  billingCycle?: '1m' | '1y' | null;
}): Promise<{ ok: true; inboxMessage: WalletInboxMessage | null }> {
  return withTxLock(async () => {
    const store = loadLedger();
    const user = ensureUserRecord(store, params.userId, {
      accountName: params.accountName,
      email: params.email,
    });
    const refId = (params.invoiceNumber || params.purchaseId || crypto.randomUUID()).trim();
    const paidUsd = Math.max(0, Math.round((Number(params.amountUsd) || 0) * 100) / 100);
    const rate = getCreditPerUsd();
    const creditsAdded =
      typeof params.creditsAdded === 'number' && params.creditsAdded >= 0
        ? Math.round(params.creditsAdded)
        : Math.round(paidUsd * rate);
    const emailLabel = user.email || params.email || user.accountName || user.userId;
    const methodLabel = (params.method || 'Visa').trim() || 'Visa';
    const itemDesc = params.itemName ? ` (${params.itemName})` : '';
    const expIso = params.expiresAt ?? user.proExpiresAt ?? user.creditExpiresAt ?? null;
    const expLabel = expIso ? expIso.slice(0, 10) : null;

    const inserted = appendUserInboxMessage(
      store,
      {
        userId: user.userId,
        userEmail: user.email || (params.email || '').trim().toLowerCase(),
        category: 'payment',
        titleKm: `ទិញគម្រោងជោគជ័យ${itemDesc}`,
        titleEn: `Purchase Completed${itemDesc}`,
        messageKm: `ជូនដំណឹងពី Bot · Email៖ ${emailLabel} · ទឹកប្រាក់៖ $${paidUsd.toFixed(2)} (${methodLabel})${creditsAdded > 0 ? ` · +${creditsAdded.toLocaleString('en-US')} Credits` : ''}${expLabel ? ` · ផុតកំណត់ ${expLabel}` : ''} · វិក្កយបត្រ ${refId}`,
        messageEn: `Bot Notice · Email: ${emailLabel} · Paid: $${paidUsd.toFixed(2)} (${methodLabel})${creditsAdded > 0 ? ` · +${creditsAdded.toLocaleString('en-US')} Credits` : ''}${expLabel ? ` · Expires ${expLabel}` : ''} · Invoice ${refId}`,
        amountUsd: paidUsd,
        creditsDelta: creditsAdded > 0 ? creditsAdded : null,
        creditsAfter: user.credit,
        plan: params.billingCycle ? 'pro' : resolveActiveWalletPlan(user) ?? null,
        expiresAt: expIso,
        dedupeKey: `visa-notify:${refId}`,
      },
      365 * 86_400_000
    );

    if (inserted) {
      saveLedger(store);
      void pushSystemAndTelegramAlert({
        category: 'payment',
        severity: 'info',
        title: `ការទិញថ្មី (${methodLabel} · $${paidUsd.toFixed(2)})`,
        message: `Email: ${emailLabel}${itemDesc} | Amount: $${paidUsd.toFixed(2)} | Credits: +${creditsAdded} | Ref: ${refId}`,
        userEmail: (user.email || params.email) || undefined,
        userName: (user.accountName || params.accountName) || undefined,
        source: `${methodLabel} Auto-Bot`,
        dedupeKey: `tg-visa:${refId}`,
        dedupeWindowMs: 365 * 86_400_000,
      });
    }

    return { ok: true, inboxMessage: inserted };
  });
}

export function resetWalletStoreForTests(): void {
  cachedLedger = null;
  txChain = Promise.resolve();
  try {
    if (fs.existsSync(LEDGER_FILE_PATH)) fs.unlinkSync(LEDGER_FILE_PATH);
  } catch {
    // Ignore cleanup errors
  }
}

const MAX_MANUAL_RECEIPT_BYTES = 5 * 1024 * 1024;
const ALLOWED_MANUAL_RECEIPT_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const BLOCKED_RECEIPT_EXTENSIONS = /\.(exe|msi|bat|cmd|sh|ps1|js|mjs|cjs|html|htm|svg|php|py|rb|dll|so|apk)$/i;

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    const d = Number(ipv4Match[4]);
    if ([a, b, c, d].some((octet) => octet > 255)) return true;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function detectImageMimeFromMagicBytes(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function sanitizeReceiptFileName(rawName: unknown, fallbackExt: string): string {
  const base = path.basename(typeof rawName === 'string' ? rawName : '').replace(/\.\./g, '');
  const safe = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+/, '').slice(0, 80);
  if (!safe || safe === '.' || safe === '..') {
    return `receipt.${fallbackExt}`;
  }
  return safe;
}

export interface ManualReceiptInput {
  referenceCode?: unknown;
  reference_code?: unknown;
  receiptUrl?: unknown;
  receipt_url?: unknown;
  receiptImageData?: unknown;
  receipt_image_data?: unknown;
  receiptFileName?: unknown;
  receipt_file_name?: unknown;
  receiptMimeType?: unknown;
  receipt_mime?: unknown;
  receiptSizeBytes?: unknown;
  receipt_size?: unknown;
  notes?: unknown;
}

export type ManualReceiptValidationResult =
  | {
      ok: true;
      referenceCode: string | null;
      receiptUrl: string | null;
      receiptImageData: string | null;
      receiptImageBuffer: Buffer | null;
      receiptFileName: string | null;
      receiptMime: string | null;
      receiptSize: number | null;
      notes: string | null;
    }
  | {
      ok: false;
      status: number;
      code: string;
      error: string;
    };

export function validateManualReceiptInput(input: ManualReceiptInput): ManualReceiptValidationResult {
  const rawRef = input.referenceCode ?? input.reference_code;
  const rawUrl = input.receiptUrl ?? input.receipt_url;
  const rawImg = input.receiptImageData ?? input.receipt_image_data;
  const rawFileName = input.receiptFileName ?? input.receipt_file_name;
  const rawMime = input.receiptMimeType ?? input.receipt_mime;
  const rawSize = input.receiptSizeBytes ?? input.receipt_size;
  const rawNotes = input.notes;

  const referenceCode = typeof rawRef === 'string' ? sanitizeText(rawRef, 80) || null : null;
  const receiptUrl = typeof rawUrl === 'string' ? rawUrl.trim().slice(0, 1000) || null : null;
  const receiptImageData = typeof rawImg === 'string' ? rawImg.trim() || null : null;
  const notes = typeof rawNotes === 'string' ? sanitizeText(rawNotes, 300) || null : null;

  if (!referenceCode && !receiptUrl && !receiptImageData) {
    return {
      ok: false,
      status: 400,
      code: 'MANUAL_PROOF_REQUIRED',
      error: 'Please upload a receipt photo, enter a transfer reference code, or provide a receipt link.',
    };
  }

  if (referenceCode && referenceCode.length < 3) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_REFERENCE_CODE',
      error: 'Reference code must be at least 3 characters.',
    };
  }

  if (rawSize !== undefined && rawSize !== null && rawSize !== '') {
    const sizeNum = Number(rawSize);
    if (!Number.isFinite(sizeNum) || sizeNum <= 0 || sizeNum > MAX_MANUAL_RECEIPT_BYTES) {
      return {
        ok: false,
        status: 400,
        code: 'RECEIPT_TOO_LARGE',
        error: 'Receipt file exceeds the 5 MB maximum size limit.',
      };
    }
  }

  let validatedMime: string | null = null;
  if (typeof rawMime === 'string' && rawMime.trim()) {
    const normMime = rawMime.trim().toLowerCase() === 'image/jpg' ? 'image/jpeg' : rawMime.trim().toLowerCase();
    if (!ALLOWED_MANUAL_RECEIPT_MIMES.has(normMime)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_MIME',
        error: 'Only PNG, JPG, and WEBP receipt images are allowed.',
      };
    }
    validatedMime = normMime;
  }

  if (receiptUrl) {
    let parsed: URL;
    try {
      parsed = new URL(receiptUrl);
    } catch {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_URL',
        error: 'Please provide a valid http or https receipt URL.',
      };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_URL',
        error: 'Only http and https receipt URLs are permitted.',
      };
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return {
        ok: false,
        status: 400,
        code: 'UNSAFE_RECEIPT_URL',
        error: 'Local or private network URLs are not allowed.',
      };
    }
    if (BLOCKED_RECEIPT_EXTENSIONS.test(parsed.pathname)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_MIME',
        error: 'Receipt URL points to an unsupported file type.',
      };
    }
  }

  let receiptImageBuffer: Buffer | null = null;
  let receiptFileName: string | null = null;
  let receiptSize: number | null =
    typeof rawSize === 'number' && Number.isFinite(rawSize) ? Math.round(rawSize) : null;

  if (receiptImageData) {
    const match = receiptImageData.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_IMAGE',
        error: 'Invalid receipt image format. Upload a PNG, JPG, or WEBP photo.',
      };
    }
    const declaredMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const base64Clean = match[2].replace(/\s+/g, '');
    const buf = Buffer.from(base64Clean, 'base64');
    if (buf.length === 0 || buf.length > MAX_MANUAL_RECEIPT_BYTES) {
      return {
        ok: false,
        status: 400,
        code: 'RECEIPT_TOO_LARGE',
        error: 'Receipt image must be non-empty and under 5 MB.',
      };
    }
    const detectedMime = detectImageMimeFromMagicBytes(buf);
    if (!detectedMime || detectedMime !== declaredMime) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_IMAGE',
        error: 'Receipt file contents do not match a valid PNG, JPG, or WEBP image.',
      };
    }
    receiptImageBuffer = buf;
    validatedMime = detectedMime;
    receiptSize = buf.length;
    const ext = detectedMime === 'image/png' ? 'png' : detectedMime === 'image/webp' ? 'webp' : 'jpg';
    receiptFileName = sanitizeReceiptFileName(rawFileName, ext);
  }

  return {
    ok: true,
    referenceCode,
    receiptUrl,
    receiptImageData:
      receiptImageBuffer && validatedMime
        ? `data:${validatedMime};base64,${receiptImageBuffer.toString('base64')}`
        : null,
    receiptImageBuffer,
    receiptFileName,
    receiptMime: validatedMime,
    receiptSize,
    notes,
  };
}

function appendAdminActionLog(
  store: WalletLedgerStore,
  entry: Omit<AdminActionLogRecord, 'id' | 'createdAt'> & { createdAt?: string }
): AdminActionLogRecord {
  if (!Array.isArray(store.adminActionLogs)) store.adminActionLogs = [];
  const rec: AdminActionLogRecord = {
    id: crypto.randomUUID(),
    ...entry,
    createdAt: entry.createdAt ?? new Date().toISOString(),
  };
  store.adminActionLogs.unshift(rec);
  if (store.adminActionLogs.length > 300) store.adminActionLogs.length = 300;
  return rec;
}

function markPaymentAlertsReadInStore(store: WalletLedgerStore, tranId: string): void {
  if (!Array.isArray(store.alerts)) return;
  for (const a of store.alerts) {
    if (a.paymentId === tranId && !a.isRead) {
      a.isRead = true;
    }
  }
}

function appendUserNotificationRecord(
  store: WalletLedgerStore,
  entry: Omit<UserNotificationRecord, 'id' | 'isRead' | 'createdAt'> & { createdAt?: string }
): UserNotificationRecord {
  if (!Array.isArray(store.userNotifications)) store.userNotifications = [];
  const rec: UserNotificationRecord = {
    id: crypto.randomUUID(),
    ...entry,
    userEmail: entry.userEmail.trim().toLowerCase(),
    isRead: false,
    createdAt: entry.createdAt ?? new Date().toISOString(),
  };
  store.userNotifications.unshift(rec);
  if (store.userNotifications.length > 500) store.userNotifications.length = 500;
  return rec;
}

export async function submitManualVerificationForOwner(params: {
  userId: string;
  tranId: string;
  referenceCode?: unknown;
  reference_code?: unknown;
  receiptUrl?: unknown;
  receipt_url?: unknown;
  receiptImageData?: unknown;
  receipt_image_data?: unknown;
  receiptFileName?: unknown;
  receipt_file_name?: unknown;
  receiptMimeType?: unknown;
  receipt_mime?: unknown;
  receiptSizeBytes?: unknown;
  receipt_size?: unknown;
  notes?: unknown;
  providerChecker?: ExternalPaymentProviderChecker;
  onCaseCreated?: (
    caseRecord: ManualVerificationCaseRecord,
    payment: PaymentRecord,
    receiptImage: { buffer: Buffer; mime: string; fileName: string } | null
  ) => Promise<void> | void;
}): Promise<WebhookProcessResult> {
  const validated = validateManualReceiptInput(params);
  if (!validated.ok) {
    return {
      ok: false,
      status: validated.status,
      code: 'INVALID_PAYLOAD',
      message: validated.error,
      error: validated.error,
    };
  }

  const cleanTranId = String(params.tranId || '').trim();
  let store = loadLedger();
  let payment = cleanTranId ? findPaymentById(store, cleanTranId) : undefined;
  if (!payment && cleanTranId) {
    payment = (await hydratePaymentFromSupabase({ tranId: cleanTranId })) ?? undefined;
    store = loadLedger();
  }
  if (!payment) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      diagnosticCode: 'NOT_FOUND',
      message: 'Payment record not found.',
    };
  }
  if (payment.userId !== params.userId) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message: 'You can only submit verification for your own payment.',
    };
  }

  const canonicalTranId = payment.tranId || payment.uniquePaymentId;
  if (payment.status === 'paid' || payment.status === 'credited') {
    return creditOnce({ tranId: canonicalTranId, verifiedBy: 'SYSTEM' });
  }

  // Reject duplicate reference codes across other transactions or manual cases
  if (validated.referenceCode) {
    const cleanRefLower = validated.referenceCode.toLowerCase();
    const dupPay = store.payments.find(
      (p) =>
        (p.tranId || p.uniquePaymentId) !== canonicalTranId &&
        p.referenceCode &&
        p.referenceCode.trim().toLowerCase() === cleanRefLower
    );
    const dupCase = (store.manualCases ?? []).find(
      (c) =>
        c.tranId !== canonicalTranId &&
        c.status !== 'rejected' &&
        c.referenceCode &&
        c.referenceCode.trim().toLowerCase() === cleanRefLower
    );
    if (dupPay || dupCase) {
      return {
        ok: false,
        status: 409,
        code: 'DUPLICATE_REFERENCE',
        message: 'This bank reference code has already been submitted for another transaction.',
        error: 'This bank reference code has already been submitted for another transaction.',
      };
    }
  }

  // Before opening a manual review case, check with gateway first so real settled payments auto-credit immediately.
  if (params.providerChecker) {
    const check = await params.providerChecker(payment);
    if (check.verified && check.status === 'PAID') {
      return creditOnce({
        tranId: canonicalTranId,
        paidAmount: check.amount ?? payment.amountUsd,
        paidCurrency: check.currency ?? payment.currency ?? 'USD',
        referenceCode: check.gatewayRef ?? validated.referenceCode ?? undefined,
        gatewayRef: check.gatewayRef ?? undefined,
        verifiedBy: 'ACTIVE_VERIFY',
        webhookPayload: check.raw ?? undefined,
      });
    }
  } else if (
    (payment.provider === 'bakong' || payment.provider === 'payway') &&
    isLiveGatewayConfigured()
  ) {
    try {
      const check =
        payment.provider === 'payway'
          ? await checkPayWayTransaction(canonicalTranId)
          : payment.qrMd5
            ? await checkBakongTransactionByMd5(payment.qrMd5)
            : null;
      if (check && check.verified && check.status === 'PAID') {
        return verifyAndSettlePayment({
          tranId: canonicalTranId,
          md5: payment.qrMd5 || undefined,
          trustedWebhookStatus: 'paid',
          trustedWebhookAmount: check.amount ?? undefined,
          trustedWebhookCurrency: check.currency ?? undefined,
          trustedRecipientAccountId: check.recipientAccountId ?? null,
          gatewayRef: check.gatewayRef ?? undefined,
          referenceCode: validated.referenceCode ?? check.gatewayRef ?? undefined,
          verifiedBy: payment.provider === 'bakong' ? 'BAKONG_API' : 'PAYWAY_API',
          webhookPayload: check.raw ?? undefined,
          allowGatewayQuery: false,
          logDuplicateAlert: false,
        });
      }
    } catch {
      // Gateway unreachable -> proceed cleanly to manual case creation
    }
  }

  let createdCase!: ManualVerificationCaseRecord;
  let updatedPayment!: PaymentRecord;
  let createdAlert!: AdminAlertRecord;

  const lockOutcome = await withTxLock(async () => {
    const lockedStore = loadLedger();
    const pay = findPaymentById(lockedStore, canonicalTranId);
    if (!pay) {
      return { ok: false as const, status: 404, code: 'PAYMENT_NOT_FOUND' as const };
    }
    if (pay.status === 'paid' || pay.status === 'credited') {
      return { ok: true as const, alreadyPaid: true as const, pay };
    }
    if (!Array.isArray(lockedStore.manualCases)) {
      lockedStore.manualCases = [];
    }

    const now = new Date().toISOString();
    const user = ensureUserRecord(lockedStore, pay.userId, {
      accountName: pay.userName,
      email: pay.userEmail,
    });
    const caseId = `CASE-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    // Close/replace any prior open case on this same payment cleanly
    for (const prev of lockedStore.manualCases) {
      if (prev.tranId === canonicalTranId && prev.status === 'open') {
        prev.status = 'rejected';
        prev.rejectedReason = 'Superseded by new receipt submission';
        prev.updatedAt = now;
      }
    }

    const caseRecord: ManualVerificationCaseRecord = {
      caseId,
      tranId: canonicalTranId,
      userId: pay.userId,
      userName: pay.userName || user.accountName,
      userEmail: pay.userEmail || user.email || '',
      amountUsd: pay.amountUsd,
      currency: (pay.currency || 'USD') as 'USD' | 'KHR',
      credits: pay.credits,
      provider: pay.provider || 'bakong',
      referenceCode: validated.referenceCode,
      receiptUrl: validated.receiptUrl,
      receiptImageData: validated.receiptImageData,
      receiptFileName: validated.receiptFileName,
      receiptMime: validated.receiptMime,
      receiptSize: validated.receiptSize,
      hasReceiptImage: Boolean(validated.receiptImageBuffer),
      notes: validated.notes,
      status: 'open',
      reviewedBy: null,
      reviewedAt: null,
      rejectedReason: null,
      createdAt: now,
      updatedAt: now,
    };

    lockedStore.manualCases.unshift(caseRecord);
    if (lockedStore.manualCases.length > 300) lockedStore.manualCases.length = 300;

    pay.status = 'verifying_manual';
    pay.webhookStatus = 'manual_verification';
    pay.manualCaseId = caseId;
    if (validated.referenceCode) pay.referenceCode = validated.referenceCode;
    pay.rejectedReason = null;
    pay.updatedAt = now;

    const amtDisplay =
      pay.currency === 'KHR' ? `${pay.amountUsd.toLocaleString()} KHR` : `$${pay.amountUsd.toFixed(2)}`;
    const alert: AdminAlertRecord = {
      id: crypto.randomUUID(),
      type: 'manual_verification',
      paymentId: canonicalTranId,
      userId: pay.userId,
      userName: pay.userName || user.accountName,
      message: `${pay.userName || user.accountName} submitted receipt ${caseId} for ${amtDisplay} (${canonicalTranId}).`,
      isRead: false,
      createdAt: now,
    };
    lockedStore.alerts.unshift(alert);
    if (lockedStore.alerts.length > 200) lockedStore.alerts.length = 200;

    attachManualCaseSnapshotToPayment(pay, caseRecord);
    saveLedger(lockedStore);
    await Promise.all([mirrorPaymentToSupabase(pay), mirrorAlertToSupabase(alert)]);

    createdCase = caseRecord;
    updatedPayment = pay;
    createdAlert = alert;
    return { ok: true as const, alreadyPaid: false as const, user };
  });

  if (!lockOutcome.ok) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      diagnosticCode: 'NOT_FOUND',
      message: 'Payment record not found.',
    };
  }
  if (lockOutcome.alreadyPaid) {
    return creditOnce({ tranId: canonicalTranId, verifiedBy: 'SYSTEM' });
  }

  publishPaymentEvent({
    type: 'manual_case_created',
    caseId: createdCase.caseId,
    tranId: createdCase.tranId,
    userId: createdCase.userId,
    userName: createdCase.userName,
    userEmail: createdCase.userEmail,
    amountUsd: createdCase.amountUsd,
    currency: createdCase.currency,
    credits: createdCase.credits,
    hasReceiptImage: createdCase.hasReceiptImage,
    referenceCode: createdCase.referenceCode,
    notes: createdCase.notes,
    createdAt: createdCase.createdAt,
  });

  if (params.onCaseCreated) {
    const imageObj =
      validated.receiptImageBuffer && validated.receiptMime
        ? {
            buffer: validated.receiptImageBuffer,
            mime: validated.receiptMime,
            fileName: validated.receiptFileName || 'receipt.jpg',
          }
        : null;
    await params.onCaseCreated(createdCase, updatedPayment, imageObj);
  }

  const userAfter = lockOutcome.user;
  return {
    ok: true,
    status: 200,
    code: 'VERIFYING_MANUAL',
    diagnosticCode: 'VERIFYING_MANUAL',
    canonicalStatus: 'VERIFYING_MANUAL',
    paymentStatus: 'VERIFYING_MANUAL',
    alreadyProcessed: false,
    tran_id: canonicalTranId,
    md5: updatedPayment.qrMd5 ?? null,
    case_id: createdCase.caseId,
    referenceCode: createdCase.referenceCode,
    has_receipt_image: createdCase.hasReceiptImage,
    guidance: 'Receipt submitted! Admin is verifying it now — your balance will update automatically.',
    message: 'Manual verification request submitted to Admin.',
    payment: updatedPayment,
    balance: userAfter.balance,
    balanceUsd: userAfter.balance,
    credit: userAfter.credit,
    credits: userAfter.credit,
    creditsAdded: 0,
    alert: createdAlert,
  };
}

export function listManualVerificationCases(): ManualVerificationCaseRecord[] {
  const store = loadLedger();
  return [...(store.manualCases ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getManualCaseReceiptImage(
  caseId: string
): { buffer: Buffer; mime: string; fileName: string } | null {
  const cleanId = String(caseId || '').trim();
  if (!cleanId) return null;
  const store = loadLedger();
  const c = (store.manualCases ?? []).find((item) => item.caseId === cleanId);
  if (!c || !c.receiptImageData) return null;
  const match = c.receiptImageData.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0) return null;
  const mime = match[1].toLowerCase();
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  return {
    buffer,
    mime,
    fileName: c.receiptFileName || `receipt-${cleanId}.${ext}`,
  };
}

export async function getManualCaseReceiptImageAsync(
  caseId: string
): Promise<{ buffer: Buffer; mime: string; fileName: string } | null> {
  const direct = getManualCaseReceiptImage(caseId);
  if (direct) return direct;
  await hydrateAllPaymentsAndAlertsFromSupabase();
  return getManualCaseReceiptImage(caseId);
}

export async function updateManualCaseTelegramMetadata(params: {
  caseId: string;
  chatId: string;
  messageId: number;
  hasPhoto?: boolean;
  caption?: string;
}): Promise<boolean> {
  return withTxLock(async () => {
    const store = loadLedger();
    const mc = (store.manualCases ?? []).find((item) => item.caseId === params.caseId);
    if (!mc) return false;
    mc.telegramChatId = params.chatId;
    mc.telegramMessageId = params.messageId;
    mc.telegramHasPhoto = Boolean(params.hasPhoto);
    if (typeof params.caption === 'string') {
      mc.telegramCaption = params.caption;
    }
    mc.updatedAt = new Date().toISOString();
    const payment = findPaymentById(store, mc.tranId);
    if (payment) {
      attachManualCaseSnapshotToPayment(payment, mc);
      payment.updatedAt = mc.updatedAt;
    }
    saveLedger(store);
    if (payment) {
      await mirrorPaymentToSupabase(payment);
    }
    return true;
  });
}

export async function attachTelegramMessageMetaToCase(
  caseId: string,
  meta: {
    chatId: string;
    messageId: number;
    hasPhoto?: boolean;
    caption?: string;
  }
): Promise<boolean> {
  return updateManualCaseTelegramMetadata({
    caseId,
    chatId: meta.chatId,
    messageId: meta.messageId,
    hasPhoto: meta.hasPhoto,
    caption: meta.caption,
  });
}

function buildCaseTelegramMeta(mc: ManualVerificationCaseRecord):
  | {
      chatId: string;
      messageId: number;
      hasPhoto: boolean;
      caption?: string;
    }
  | undefined {
  if (!mc.telegramChatId || typeof mc.telegramMessageId !== 'number') return undefined;
  return {
    chatId: mc.telegramChatId,
    messageId: mc.telegramMessageId,
    hasPhoto: Boolean(mc.telegramHasPhoto),
    ...(mc.telegramCaption !== undefined && mc.telegramCaption !== null
      ? { caption: mc.telegramCaption }
      : {}),
  };
}

export async function approveManualVerificationCase(params: {
  caseId: string;
  actor: string;
  channel: 'admin_dashboard' | 'telegram_bot' | string;
}): Promise<
  | {
      ok: true;
      status: 200;
      caseId: string;
      alreadyProcessed: boolean;
      creditsAdded: number;
      balance: number;
      credit: number;
      caseRecord: ManualVerificationCaseRecord;
      telegramMeta?: {
        chatId: string;
        messageId: number;
        hasPhoto: boolean;
        caption?: string;
      };
      message: string;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanCaseId = String(params.caseId || '').trim();
  const cleanActor = sanitizeText(params.actor, 80) || 'Admin';
  const cleanChannel = sanitizeText(params.channel, 40) || 'admin_dashboard';

  let initialStore = loadLedger();
  let initialCase = (initialStore.manualCases ?? []).find((c) => c.caseId === cleanCaseId);
  if (!initialCase) {
    await hydrateAllPaymentsAndAlertsFromSupabase();
    initialStore = loadLedger();
    initialCase = (initialStore.manualCases ?? []).find((c) => c.caseId === cleanCaseId);
  }
  if (!initialCase) {
    return { ok: false, status: 404, code: 'CASE_NOT_FOUND', error: 'Manual verification case not found.' };
  }
  if (initialCase.status === 'rejected') {
    return {
      ok: false,
      status: 409,
      code: 'ALREADY_REJECTED',
      error: 'This manual verification case has already been rejected.',
    };
  }
  if (initialCase.status === 'approved') {
    const user = initialStore.users[initialCase.userId];
    return {
      ok: true,
      status: 200,
      caseId: initialCase.caseId,
      alreadyProcessed: true,
      creditsAdded: 0,
      balance: user?.balance ?? 0,
      credit: user?.credit ?? 0,
      caseRecord: initialCase,
      telegramMeta: buildCaseTelegramMeta(initialCase),
      message: `Case ${cleanCaseId} was already approved.`,
    };
  }

  const verifiedBy = cleanChannel === 'telegram_bot' ? 'TELEGRAM_ADMIN' : 'ADMIN_DASHBOARD';
  const settle = await creditOnce({
    tranId: initialCase.tranId,
    paidAmount: initialCase.amountUsd,
    paidCurrency: initialCase.currency,
    referenceCode: initialCase.referenceCode ?? undefined,
    verifiedBy,
    logDuplicateAlert: false,
  });
  if (!settle.ok) {
    return {
      ok: false,
      status: settle.status || 400,
      code: settle.code,
      error: settle.error || settle.message || 'Unable to settle payment.',
    };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const mc = (store.manualCases ?? []).find((c) => c.caseId === cleanCaseId)!;
    const now = new Date().toISOString();
    const creditsAdded = settle.creditsAdded ?? 0;

    mc.status = 'approved';
    mc.reviewedBy = cleanActor;
    mc.reviewedAt = now;
    mc.updatedAt = now;

    const linkedPayment = findPaymentById(store, mc.tranId);
    if (linkedPayment) {
      attachManualCaseSnapshotToPayment(linkedPayment, mc);
      linkedPayment.updatedAt = now;
    }

    markPaymentAlertsReadInStore(store, mc.tranId);
    appendAdminActionLog(store, {
      action: 'approve_manual_case',
      tranId: mc.tranId,
      caseId: mc.caseId,
      userId: mc.userId,
      actor: cleanActor,
      channel: cleanChannel,
      amountUsd: toNormalizedUsd(mc.amountUsd, mc.currency),
      creditsAdded,
    });

    if (!settle.alreadyProcessed) {
      const notif = appendUserNotificationRecord(store, {
        userId: mc.userId,
        userEmail: mc.userEmail,
        tranId: mc.tranId,
        status: 'success',
        amountUsd: toNormalizedUsd(mc.amountUsd, mc.currency),
        currency: mc.currency,
        credits: creditsAdded,
        title: 'ការទូទាត់ត្រូវបានអនុម័ត!',
        message: `ការទូទាត់ ${mc.tranId} ត្រូវបានបញ្ជាក់ (+${creditsAdded.toLocaleString()} Credits)។`,
        senderEmail: cleanActor,
      });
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

    saveLedger(store);
    if (linkedPayment) {
      await mirrorPaymentToSupabase(linkedPayment);
    }

    publishPaymentEvent({
      type: 'manual_case_resolved',
      caseId: mc.caseId,
      tranId: mc.tranId,
      status: 'approved',
      actor: cleanActor,
      channel: cleanChannel,
      creditsAdded,
      reason: null,
      resolvedAt: now,
    });

    return {
      ok: true as const,
      status: 200 as const,
      caseId: mc.caseId,
      alreadyProcessed: Boolean(settle.alreadyProcessed),
      creditsAdded,
      balance: settle.balance ?? 0,
      credit: settle.credit ?? 0,
      caseRecord: mc,
      telegramMeta: buildCaseTelegramMeta(mc),
      message: settle.alreadyProcessed
        ? `Case ${cleanCaseId} was already approved.`
        : `Approved ${cleanCaseId} (+${creditsAdded} Credits).`,
    };
  });
}

export async function rejectManualVerificationCase(params: {
  caseId: string;
  actor: string;
  channel: 'admin_dashboard' | 'telegram_bot' | string;
  reason: string;
}): Promise<
  | {
      ok: true;
      status: 200;
      caseId: string;
      alreadyProcessed: boolean;
      caseRecord: ManualVerificationCaseRecord;
      telegramMeta?: {
        chatId: string;
        messageId: number;
        hasPhoto: boolean;
        caption?: string;
      };
      message: string;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanCaseId = String(params.caseId || '').trim();
  const cleanReason = sanitizeText(params.reason, 240);
  if (!cleanReason) {
    return {
      ok: false,
      status: 400,
      code: 'REASON_REQUIRED',
      error: 'A rejection reason is required.',
    };
  }
  const cleanActor = sanitizeText(params.actor, 80) || 'Admin';
  const cleanChannel = sanitizeText(params.channel, 40) || 'admin_dashboard';

  if (!(loadLedger().manualCases ?? []).some((c) => c.caseId === cleanCaseId)) {
    await hydrateAllPaymentsAndAlertsFromSupabase();
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const mc = (store.manualCases ?? []).find((c) => c.caseId === cleanCaseId);
    if (!mc) {
      return { ok: false as const, status: 404, code: 'CASE_NOT_FOUND', error: 'Case not found.' };
    }
    if (mc.status === 'approved') {
      return {
        ok: false as const,
        status: 409,
        code: 'ALREADY_APPROVED',
        error: 'Cannot reject an already-approved case.',
      };
    }
    if (mc.status === 'rejected') {
      return {
        ok: true as const,
        status: 200 as const,
        caseId: mc.caseId,
        alreadyProcessed: true,
        caseRecord: mc,
        telegramMeta: buildCaseTelegramMeta(mc),
        message: `Case ${cleanCaseId} was already rejected.`,
      };
    }

    const now = new Date().toISOString();
    const verifiedBy = cleanChannel === 'telegram_bot' ? 'TELEGRAM_ADMIN' : 'ADMIN_DASHBOARD';
    mc.status = 'rejected';
    mc.reviewedBy = cleanActor;
    mc.reviewedAt = now;
    mc.rejectedReason = cleanReason;
    mc.updatedAt = now;

    const payment = findPaymentById(store, mc.tranId);
    if (payment) {
      if (payment.status !== 'paid' && payment.status !== 'credited') {
        payment.status = 'failed';
        payment.webhookStatus = 'manual_rejected';
        payment.rejectedReason = cleanReason;
        payment.verifiedBy = verifiedBy;
        payment.webhookVerifiedAt = now;
      }
      payment.updatedAt = now;
      attachManualCaseSnapshotToPayment(payment, mc);
      await mirrorPaymentToSupabase(payment);
    }

    markPaymentAlertsReadInStore(store, mc.tranId);
    appendAdminActionLog(store, {
      action: 'reject_manual_case',
      tranId: mc.tranId,
      caseId: mc.caseId,
      userId: mc.userId,
      actor: cleanActor,
      channel: cleanChannel,
      reason: cleanReason,
      amountUsd: toNormalizedUsd(mc.amountUsd, mc.currency),
      creditsAdded: 0,
    });

    const notif = appendUserNotificationRecord(store, {
      userId: mc.userId,
      userEmail: mc.userEmail,
      tranId: mc.tranId,
      status: 'failed',
      amountUsd: toNormalizedUsd(mc.amountUsd, mc.currency),
      currency: mc.currency,
      credits: 0,
      title: 'ការទូទាត់មិនត្រូវបានអនុម័ត',
      message: cleanReason,
      senderEmail: cleanActor,
    });

    saveLedger(store);

    publishPaymentEvent({
      type: 'payment_rejected',
      userId: mc.userId,
      tranId: mc.tranId,
      caseId: mc.caseId,
      amountUsd: mc.amountUsd,
      currency: mc.currency,
      credits: mc.credits,
      rejectedReason: cleanReason,
      verifiedBy,
      updatedAt: now,
    });
    publishPaymentEvent({
      type: 'manual_case_resolved',
      caseId: mc.caseId,
      tranId: mc.tranId,
      status: 'rejected',
      actor: cleanActor,
      channel: cleanChannel,
      creditsAdded: 0,
      reason: cleanReason,
      resolvedAt: now,
    });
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

    return {
      ok: true as const,
      status: 200 as const,
      caseId: mc.caseId,
      alreadyProcessed: false,
      caseRecord: mc,
      telegramMeta: buildCaseTelegramMeta(mc),
      message: `Rejected ${cleanCaseId}: ${cleanReason}`,
    };
  });
}

export async function confirmPendingPaymentByAdmin(params: {
  tranId: string;
  actor: string;
  channel?: string;
  expectedAmountUsd?: number;
  adminMessage?: string;
  sendMessageToUser?: boolean;
}): Promise<
  | {
      ok: true;
      status: 200;
      alreadyProcessed: boolean;
      creditsAdded: number;
      balance: number;
      credit: number;
      plan: 'free' | 'pro';
      proExpiresAt: string | null;
      amountUsd: number;
      currency: 'USD' | 'KHR';
      paymentMethod: PaymentMethod;
      userId: string;
      userEmail: string;
      userName: string;
      caseRecord: ManualVerificationCaseRecord | null;
      notification: UserNotificationRecord | null;
      message: string;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanTranId = String(params.tranId || '').trim();
  const cleanActor = sanitizeText(params.actor, 80) || 'Admin';
  const cleanChannel = sanitizeText(params.channel || 'admin_dashboard', 40) || 'admin_dashboard';
  if (!cleanTranId) {
    return { ok: false, status: 400, code: 'TRAN_ID_REQUIRED', error: 'tranId is required.' };
  }

  let store = loadLedger();
  let payment = findPaymentById(store, cleanTranId);
  if (!payment) {
    payment = (await hydratePaymentFromSupabase({ tranId: cleanTranId })) ?? undefined;
    store = loadLedger();
  }
  if (!payment) {
    return { ok: false, status: 404, code: 'PAYMENT_NOT_FOUND', error: 'Payment record not found.' };
  }

  const normalizedUsd = toNormalizedUsd(payment.amountUsd, payment.currency);
  if (params.expectedAmountUsd !== undefined && params.expectedAmountUsd !== null) {
    const exp = Number(params.expectedAmountUsd);
    if (!Number.isFinite(exp) || Math.abs(exp - normalizedUsd) > 0.01) {
      return {
        ok: false,
        status: 400,
        code: 'AMOUNT_MISMATCH',
        error: `Amount mismatch: expected $${normalizedUsd.toFixed(2)} USD, got $${Number.isFinite(exp) ? exp.toFixed(2) : params.expectedAmountUsd}.`,
      };
    }
  }

  const canonicalTranId = payment.tranId || payment.uniquePaymentId;
  const settle = await creditOnce({
    tranId: canonicalTranId,
    paidAmount: payment.amountUsd,
    paidCurrency: payment.currency || 'USD',
    verifiedBy: 'ADMIN_DASHBOARD',
    logDuplicateAlert: false,
  });

  if (!settle.ok) {
    return {
      ok: false,
      status: settle.status || 400,
      code: settle.code,
      error: settle.error || settle.message || 'Unable to confirm payment.',
    };
  }

  return withTxLock(async () => {
    const lockedStore = loadLedger();
    const lockedPay = findPaymentById(lockedStore, canonicalTranId) ?? payment!;
    const now = new Date().toISOString();
    const creditsAdded = settle.creditsAdded ?? 0;

    let linkedCase: ManualVerificationCaseRecord | null = null;
    let resolvedOpenCase = false;
    if (Array.isArray(lockedStore.manualCases)) {
      for (const mc of lockedStore.manualCases) {
        if (mc.tranId === canonicalTranId || (lockedPay.manualCaseId && mc.caseId === lockedPay.manualCaseId)) {
          if (!linkedCase) linkedCase = mc;
          if (mc.status === 'open') {
            mc.status = 'approved';
            mc.reviewedBy = cleanActor;
            mc.reviewedAt = now;
            mc.updatedAt = now;
            linkedCase = mc;
            resolvedOpenCase = true;
            attachManualCaseSnapshotToPayment(lockedPay, mc);
            lockedPay.updatedAt = now;
          }
        }
      }
    }

    markPaymentAlertsReadInStore(lockedStore, canonicalTranId);
    appendAdminActionLog(lockedStore, {
      action: 'confirm_payment',
      tranId: canonicalTranId,
      caseId: linkedCase?.caseId ?? lockedPay.manualCaseId ?? null,
      userId: lockedPay.userId,
      actor: cleanActor,
      channel: cleanChannel,
      amountUsd: normalizedUsd,
      creditsAdded,
      message: params.adminMessage ? sanitizeText(params.adminMessage, 300) : null,
    });

    let notification: UserNotificationRecord | null = null;
    if (params.sendMessageToUser !== false) {
      const msg =
        (typeof params.adminMessage === 'string' && params.adminMessage.trim().slice(0, 500)) ||
        `Payment ${canonicalTranId} ($${normalizedUsd.toFixed(2)}) confirmed! +${creditsAdded.toLocaleString()} Credits added.`;
      notification = appendUserNotificationRecord(lockedStore, {
        userId: lockedPay.userId,
        userEmail: lockedPay.userEmail || lockedStore.users[lockedPay.userId]?.email || '',
        tranId: canonicalTranId,
        status: 'success',
        amountUsd: normalizedUsd,
        currency: (lockedPay.currency || 'USD') as 'USD' | 'KHR',
        credits: creditsAdded,
        title: 'ការទូទាត់ត្រូវបានបញ្ជាក់ជោគជ័យ!',
        message: msg,
        senderEmail: cleanActor,
      });
      publishPaymentEvent({
        type: 'user_notification',
        id: notification.id,
        userId: notification.userId,
        userEmail: notification.userEmail,
        tranId: notification.tranId,
        status: notification.status,
        amountUsd: notification.amountUsd,
        currency: notification.currency,
        credits: notification.credits,
        title: notification.title,
        message: notification.message,
        senderEmail: notification.senderEmail,
        createdAt: notification.createdAt,
      });
    }

    saveLedger(lockedStore);
    if (resolvedOpenCase) {
      await mirrorPaymentToSupabase(lockedPay);
      if (linkedCase) {
        publishPaymentEvent({
          type: 'manual_case_resolved',
          caseId: linkedCase.caseId,
          tranId: linkedCase.tranId,
          status: 'approved',
          actor: cleanActor,
          channel: cleanChannel,
          creditsAdded,
          reason: null,
          resolvedAt: now,
        });
      }
    }

    const updatedUser = lockedStore.users[lockedPay.userId];
    const resolvedPlan = (updatedUser ? resolveActiveWalletPlan(updatedUser) : undefined) ?? 'free';
    const resolvedProExpiresAt = updatedUser?.proExpiresAt ?? null;
    return {
      ok: true as const,
      status: 200 as const,
      alreadyProcessed: Boolean(settle.alreadyProcessed),
      creditsAdded,
      balance: settle.balance ?? 0,
      credit: settle.credit ?? 0,
      plan: resolvedPlan,
      proExpiresAt: resolvedProExpiresAt,
      amountUsd: lockedPay.amountUsd,
      currency: (lockedPay.currency || 'USD') as 'USD' | 'KHR',
      paymentMethod: lockedPay.method,
      userId: lockedPay.userId,
      userEmail: lockedPay.userEmail || updatedUser?.email || '',
      userName: lockedPay.userName || updatedUser?.accountName || 'Student',
      caseRecord: linkedCase,
      notification,
      message: settle.alreadyProcessed
        ? `Payment ${canonicalTranId} was already confirmed.`
        : `Confirmed ${canonicalTranId} (+${creditsAdded} Credits).`,
    };
  });
}

export { confirmPendingPaymentByAdmin as confirmAdminPaymentByTranId };

export async function rejectPendingPaymentByAdmin(params: {
  tranId: string;
  actor: string;
  reason: string;
  adminMessage?: string;
  sendMessageToUser?: boolean;
}): Promise<
  | {
      ok: true;
      status: 200;
      amountUsd: number;
      currency: 'USD' | 'KHR';
      userId: string;
      userEmail: string;
      userName: string;
      caseRecord: ManualVerificationCaseRecord | null;
      notification: UserNotificationRecord | null;
      message: string;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanTranId = String(params.tranId || '').trim();
  const cleanReason = sanitizeText(params.reason, 240);
  const cleanActor = sanitizeText(params.actor, 80) || 'Admin';
  if (!cleanTranId) {
    return { ok: false, status: 400, code: 'TRAN_ID_REQUIRED', error: 'tranId is required.' };
  }
  if (!cleanReason) {
    return { ok: false, status: 400, code: 'REASON_REQUIRED', error: 'Rejection reason is required.' };
  }

  if (!findPaymentById(loadLedger(), cleanTranId)) {
    await hydratePaymentFromSupabase({ tranId: cleanTranId });
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const payment = findPaymentById(store, cleanTranId);
    if (!payment) {
      return { ok: false as const, status: 404, code: 'PAYMENT_NOT_FOUND', error: 'Payment record not found.' };
    }
    if (payment.status === 'paid' || payment.status === 'credited') {
      return {
        ok: false as const,
        status: 409,
        code: 'ALREADY_PAID',
        error: 'Cannot reject a payment that has already been credited.',
      };
    }

    const now = new Date().toISOString();
    const canonicalTranId = payment.tranId || payment.uniquePaymentId;
    const normalizedUsd = toNormalizedUsd(payment.amountUsd, payment.currency);

    payment.status = 'failed';
    payment.webhookStatus = 'admin_rejected';
    payment.rejectedReason = cleanReason;
    payment.verifiedBy = 'ADMIN_DASHBOARD';
    payment.webhookVerifiedAt = now;
    payment.updatedAt = now;

    let linkedCase: ManualVerificationCaseRecord | null = null;
    const resolvedCases: ManualVerificationCaseRecord[] = [];
    if (Array.isArray(store.manualCases)) {
      for (const mc of store.manualCases) {
        if (mc.tranId === canonicalTranId || (payment.manualCaseId && mc.caseId === payment.manualCaseId)) {
          if (!linkedCase) linkedCase = mc;
          if (mc.status === 'open') {
            mc.status = 'rejected';
            mc.reviewedBy = cleanActor;
            mc.reviewedAt = now;
            mc.rejectedReason = cleanReason;
            mc.updatedAt = now;
            linkedCase = mc;
            resolvedCases.push(mc);
            attachManualCaseSnapshotToPayment(payment, mc);
          }
        }
      }
    }

    markPaymentAlertsReadInStore(store, canonicalTranId);
    appendAdminActionLog(store, {
      action: 'reject_payment',
      tranId: canonicalTranId,
      caseId: linkedCase?.caseId ?? payment.manualCaseId ?? null,
      userId: payment.userId,
      actor: cleanActor,
      channel: 'admin_dashboard',
      reason: cleanReason,
      amountUsd: normalizedUsd,
      creditsAdded: 0,
    });

    let notification: UserNotificationRecord | null = null;
    if (params.sendMessageToUser !== false) {
      const msg =
        (typeof params.adminMessage === 'string' && params.adminMessage.trim().slice(0, 500)) ||
        cleanReason;
      notification = appendUserNotificationRecord(store, {
        userId: payment.userId,
        userEmail: payment.userEmail || store.users[payment.userId]?.email || '',
        tranId: canonicalTranId,
        status: 'failed',
        amountUsd: normalizedUsd,
        currency: (payment.currency || 'USD') as 'USD' | 'KHR',
        credits: 0,
        title: 'ការទូទាត់ត្រូវបានបដិសេធ',
        message: msg,
        senderEmail: cleanActor,
      });
      publishPaymentEvent({
        type: 'user_notification',
        id: notification.id,
        userId: notification.userId,
        userEmail: notification.userEmail,
        tranId: notification.tranId,
        status: notification.status,
        amountUsd: notification.amountUsd,
        currency: notification.currency,
        credits: notification.credits,
        title: notification.title,
        message: notification.message,
        senderEmail: notification.senderEmail,
        createdAt: notification.createdAt,
      });
    }

    saveLedger(store);
    await mirrorPaymentToSupabase(payment);

    publishPaymentEvent({
      type: 'payment_rejected',
      userId: payment.userId,
      tranId: canonicalTranId,
      caseId: linkedCase?.caseId ?? payment.manualCaseId ?? null,
      amountUsd: payment.amountUsd,
      currency: (payment.currency || 'USD') as 'USD' | 'KHR',
      credits: payment.credits,
      rejectedReason: cleanReason,
      verifiedBy: 'ADMIN_DASHBOARD',
      updatedAt: now,
    });

    for (const resolved of resolvedCases) {
      publishPaymentEvent({
        type: 'manual_case_resolved',
        caseId: resolved.caseId,
        tranId: resolved.tranId,
        status: 'rejected',
        actor: cleanActor,
        channel: 'admin_dashboard',
        creditsAdded: 0,
        reason: cleanReason,
        resolvedAt: now,
      });
    }

    const existingUser = store.users[payment.userId];
    return {
      ok: true as const,
      status: 200 as const,
      amountUsd: payment.amountUsd,
      currency: (payment.currency || 'USD') as 'USD' | 'KHR',
      userId: payment.userId,
      userEmail: payment.userEmail || existingUser?.email || '',
      userName: payment.userName || existingUser?.accountName || 'Student',
      caseRecord: linkedCase,
      notification,
      message: `Rejected ${canonicalTranId}: ${cleanReason}`,
    };
  });
}

export { rejectPendingPaymentByAdmin as rejectAdminPaymentByTranId };

export async function sendAdminUserNotification(params: {
  userId?: string | null;
  userEmail?: string | null;
  tranId?: string | null;
  status?: 'success' | 'failed' | 'info' | string;
  amountUsd?: number | null;
  currency?: string | null;
  credits?: number;
  title?: string | null;
  message: string;
  actor: string;
}): Promise<
  | { ok: true; status: 200; notification: UserNotificationRecord }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanMessage = typeof params.message === 'string' ? params.message.trim().slice(0, 600) : '';
  if (!cleanMessage) {
    return { ok: false, status: 400, code: 'MESSAGE_REQUIRED', error: 'Message text is required.' };
  }
  const cleanEmail = typeof params.userEmail === 'string' ? params.userEmail.trim().toLowerCase() : '';
  const cleanUserId = typeof params.userId === 'string' ? params.userId.trim() : '';
  if (!cleanEmail && !cleanUserId) {
    return {
      ok: false,
      status: 400,
      code: 'RECIPIENT_REQUIRED',
      error: 'User ID or email is required.',
    };
  }
  const cleanActor = sanitizeText(params.actor, 80) || 'Admin';
  const normStatus: 'success' | 'failed' | 'info' =
    params.status === 'success' || params.status === 'failed' ? params.status : 'info';
  const normCurrency: 'USD' | 'KHR' =
    String(params.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD';
  const cleanTranId = typeof params.tranId === 'string' && params.tranId.trim() ? params.tranId.trim() : null;

  return withTxLock(async () => {
    const store = loadLedger();
    let targetUserId = cleanUserId;
    let targetEmail = cleanEmail;

    if (!targetUserId && targetEmail) {
      const matchedUser = Object.values(store.users).find(
        (u) => u.email && u.email.trim().toLowerCase() === targetEmail
      );
      if (matchedUser) targetUserId = matchedUser.userId;
    } else if (targetUserId && !targetEmail) {
      targetEmail = (store.users[targetUserId]?.email || '').trim().toLowerCase();
    }

    const notification = appendUserNotificationRecord(store, {
      userId: targetUserId || (targetEmail ? `email:${targetEmail}` : ''),
      userEmail: targetEmail,
      tranId: cleanTranId,
      status: normStatus,
      amountUsd:
        typeof params.amountUsd === 'number' && Number.isFinite(params.amountUsd)
          ? Math.round(params.amountUsd * 100) / 100
          : null,
      currency: normCurrency,
      credits: typeof params.credits === 'number' && Number.isFinite(params.credits) ? Math.round(params.credits) : 0,
      title:
        (typeof params.title === 'string' && params.title.trim().slice(0, 120)) ||
        (normStatus === 'success'
          ? 'ការជូនដំណឹងពី Admin'
          : normStatus === 'failed'
            ? 'ការជូនដំណឹងអំពីការទូទាត់'
            : 'សារពីអ្នកគ្រប់គ្រងប្រព័ន្ធ'),
      message: cleanMessage,
      senderEmail: cleanActor,
    });

    appendAdminActionLog(store, {
      action: 'notify_user',
      tranId: cleanTranId,
      caseId: null,
      userId: notification.userId || null,
      actor: cleanActor,
      channel: 'admin_dashboard',
      amountUsd: notification.amountUsd,
      creditsAdded: notification.credits,
      message: cleanMessage,
    });

    saveLedger(store);
    publishPaymentEvent({
      type: 'user_notification',
      id: notification.id,
      userId: notification.userId,
      userEmail: notification.userEmail,
      tranId: notification.tranId,
      status: notification.status,
      amountUsd: notification.amountUsd,
      currency: notification.currency,
      credits: notification.credits,
      title: notification.title,
      message: notification.message,
      senderEmail: notification.senderEmail,
      createdAt: notification.createdAt,
    });

    return { ok: true as const, status: 200 as const, notification };
  });
}

export function getUserNotificationsForCaller(params: {
  userId?: string | null;
  email?: string | null;
  userEmail?: string | null;
}): { notifications: UserNotificationRecord[]; unreadCount: number } {
  const store = loadLedger();
  const cleanId = typeof params.userId === 'string' ? params.userId.trim() : '';
  const rawEmail = params.email ?? params.userEmail;
  const cleanEmail = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (!cleanId && !cleanEmail) {
    return { notifications: [], unreadCount: 0 };
  }
  const matched = (store.userNotifications ?? [])
    .filter(
      (n) =>
        (cleanId && n.userId === cleanId) ||
        (cleanEmail && n.userEmail && n.userEmail.trim().toLowerCase() === cleanEmail)
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 60);

  return {
    notifications: matched,
    unreadCount: matched.filter((n) => !n.isRead).length,
  };
}

export { getUserNotificationsForCaller as listUserNotificationsForOwner };

export async function markUserNotificationsRead(params: {
  userId?: string | null;
  email?: string | null;
  ids?: string[];
}): Promise<{ ok: true; unreadCount: number }> {
  const cleanId = typeof params.userId === 'string' ? params.userId.trim() : '';
  const cleanEmail = typeof params.email === 'string' ? params.email.trim().toLowerCase() : '';
  const idSet = Array.isArray(params.ids) && params.ids.length > 0 ? new Set(params.ids) : null;

  return withTxLock(async () => {
    const store = loadLedger();
    if (!Array.isArray(store.userNotifications)) {
      return { ok: true as const, unreadCount: 0 };
    }
    let changed = false;
    let unread = 0;
    for (const n of store.userNotifications) {
      const belongs =
        (cleanId && n.userId === cleanId) ||
        (cleanEmail && n.userEmail && n.userEmail.trim().toLowerCase() === cleanEmail);
      if (!belongs) continue;
      if (!n.isRead && (!idSet || idSet.has(n.id))) {
        n.isRead = true;
        changed = true;
      }
      if (!n.isRead) unread++;
    }
    if (changed) saveLedger(store);
    return { ok: true as const, unreadCount: unread };
  });
}

export function checkUserProToolEntitlement(params: {
  userId?: string | null;
  role?: string | null;
  profile?: { plan?: string | null; role?: string | null; pro_expires_at?: string | null } | null;
  toolSlug?: string | null;
  settings?: ServerToolSettingsLike | null;
}): {
  entitled: boolean;
  reason: 'ADMIN' | 'FREE_TOOL' | 'UNAUTHENTICATED' | 'PRO_PLAN' | 'TOOL_UNLOCKED' | 'CREDITS' | 'PRO_ENTITLEMENT_REQUIRED';
} {
  const slug = String(params.toolSlug || '').trim();
  if (!slug) return { entitled: true, reason: 'FREE_TOOL' };

  const tool = getServerToolBySlug(slug, params.settings);
  if (!tool || !tool.is_pro || tool.cost <= 0) {
    return { entitled: true, reason: 'FREE_TOOL' };
  }

  if (params.role === 'admin' || params.profile?.role === 'admin') {
    return { entitled: true, reason: 'ADMIN' };
  }

  const cleanUserId = typeof params.userId === 'string' ? params.userId.trim() : '';
  if (!cleanUserId) {
    return { entitled: false, reason: 'UNAUTHENTICATED' };
  }

  if (params.profile?.plan === 'pro') {
    const expMs = params.profile.pro_expires_at ? Date.parse(params.profile.pro_expires_at) : NaN;
    if (!params.profile.pro_expires_at || !Number.isFinite(expMs) || expMs > Date.now()) {
      return { entitled: true, reason: 'PRO_PLAN' };
    }
  }

  const store = loadLedger();
  const user = store.users[cleanUserId];
  if (user) {
    if (resolveActiveWalletPlan(user) === 'pro') {
      return { entitled: true, reason: 'PRO_PLAN' };
    }
    if (Array.isArray(user.unlockedTools) && user.unlockedTools.includes(slug)) {
      return { entitled: true, reason: 'TOOL_UNLOCKED' };
    }
    const eff = resolveEffectiveCreditState(user);
    if (eff.credit >= tool.cost) {
      return { entitled: true, reason: 'CREDITS' };
    }
  }

  return { entitled: false, reason: 'PRO_ENTITLEMENT_REQUIRED' };
}

export async function resolveServerToolEntitlement(params: {
  slug?: string | null;
  userId?: string | null;
  role?: string | null;
  profile?: { plan?: string | null; role?: string | null; pro_expires_at?: string | null } | null;
  bearerToken?: string | null;
  settings?: ServerToolSettingsLike | null;
}): Promise<
  | {
      entitled: true;
      reason: 'ADMIN' | 'FREE_TOOL' | 'UNAUTHENTICATED' | 'PRO_PLAN' | 'TOOL_UNLOCKED' | 'CREDITS' | 'PRO_ENTITLEMENT_REQUIRED';
    }
  | {
      entitled: false;
      status: number;
      code: 'AUTHENTICATION_REQUIRED' | 'PRO_ENTITLEMENT_REQUIRED';
      error: string;
    }
> {
  let check = checkUserProToolEntitlement({
    userId: params.userId,
    role: params.role,
    profile: params.profile,
    toolSlug: params.slug,
    settings: params.settings,
  });

  if (!check.entitled && check.reason === 'PRO_ENTITLEMENT_REQUIRED' && params.userId) {
    await hydrateUserWalletFromSupabase(params.userId);
    check = checkUserProToolEntitlement({
      userId: params.userId,
      role: params.role,
      profile: params.profile,
      toolSlug: params.slug,
      settings: params.settings,
    });
  }

  if (check.entitled) {
    return { entitled: true, reason: check.reason };
  }

  if (check.reason === 'UNAUTHENTICATED') {
    return {
      entitled: false,
      status: 401,
      code: 'AUTHENTICATION_REQUIRED',
      error: 'Please sign in to access this Pro AI tool.',
    };
  }

  return {
    entitled: false,
    status: 403,
    code: 'PRO_ENTITLEMENT_REQUIRED',
    error: 'This AI tool requires a Pro plan or sufficient Wallet Credits.',
  };
}

export async function grantManualEntitlement(params: {
  adminId: string;
  userId: string;
  toolSlug?: string | null;
  plan?: 'free' | 'pro' | null;
  proExpiresAt?: string | null;
  note?: string | null;
}): Promise<
  | {
      ok: true;
      grant: ManualGrantAuditLog;
      user: ReturnType<typeof safePublicUser> & { unlockedTools: string[] };
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const adminId = String(params.adminId || '').trim() || 'admin';
  const userId = String(params.userId || '').trim();
  const toolSlug = typeof params.toolSlug === 'string' && params.toolSlug.trim() ? params.toolSlug.trim() : null;
  const plan: 'free' | 'pro' | null =
    params.plan === 'pro' ? 'pro' : params.plan === 'free' ? 'free' : null;
  const proExpiresAt = typeof params.proExpiresAt === 'string' && params.proExpiresAt.trim() ? params.proExpiresAt.trim() : null;
  const note = typeof params.note === 'string' ? sanitizeText(params.note, 200) || null : null;

  if (!userId) {
    return { ok: false, status: 400, code: 'USER_REQUIRED', error: 'userId is required.' };
  }
  if (!toolSlug && !plan) {
    return { ok: false, status: 400, code: 'GRANT_REQUIRED', error: 'Provide toolSlug or plan to grant.' };
  }
  if (toolSlug && !SERVER_TOOL_MAP.has(toolSlug)) {
    return { ok: false, status: 404, code: 'TOOL_NOT_FOUND', error: `Tool "${toolSlug}" was not found.` };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const user = ensureUserRecord(store, userId);
    const now = new Date().toISOString();

    if (toolSlug) {
      const unlocked = Array.isArray(user.unlockedTools) ? [...user.unlockedTools] : [];
      if (!unlocked.includes(toolSlug)) unlocked.push(toolSlug);
      user.unlockedTools = unlocked;
    }
    if (plan) {
      user.plan = plan;
      user.proExpiresAt = plan === 'pro' ? proExpiresAt : null;
    }
    user.updatedAt = now;

    if (!Array.isArray(store.manualGrantLogs)) store.manualGrantLogs = [];
    const grant: ManualGrantAuditLog = {
      id: crypto.randomUUID(),
      adminId,
      userId,
      toolSlug,
      plan,
      proExpiresAt,
      note,
      createdAt: now,
    };
    store.manualGrantLogs.unshift(grant);
    if (store.manualGrantLogs.length > 200) store.manualGrantLogs.length = 200;

    saveLedger(store);
    await mirrorProfileToSupabase(user);

    const publicUser = safePublicUser(user);
    return {
      ok: true as const,
      grant,
      user: {
        ...publicUser,
        unlockedTools: Array.isArray(user.unlockedTools) ? [...user.unlockedTools] : [],
      },
    };
  });
}

export function getManualGrantAuditLogs(): ManualGrantAuditLog[] {
  const store = loadLedger();
  return [...(store.manualGrantLogs ?? [])];
}

export async function createUnmatchedPaymentReviewAlert(params: {
  provider?: string | null;
  tranId?: string | null;
  md5?: string | null;
  amount?: number | null;
  currency?: string | null;
  gatewayRef?: string | null;
}): Promise<AdminAlertRecord> {
  return withTxLock(async () => {
    const store = loadLedger();
    const now = new Date().toISOString();
    const ref = (params.tranId || params.md5 || 'UNKNOWN').trim();
    const amtPart =
      typeof params.amount === 'number' && Number.isFinite(params.amount)
        ? ` · ${params.amount} ${params.currency || 'USD'}`
        : '';
    const gwPart = params.gatewayRef ? ` (Ref: ${params.gatewayRef})` : '';
    const alert: AdminAlertRecord = {
      id: crypto.randomUUID(),
      type: 'payment_failed',
      paymentId: ref,
      userId: null,
      userName: 'Unmatched Webhook',
      message: `[UNMATCHED_PAYMENT] ${params.provider || 'gateway'} callback for unknown payment ${ref}${amtPart}${gwPart}.`,
      isRead: false,
      createdAt: now,
    };
    store.alerts.unshift(alert);
    if (store.alerts.length > 200) store.alerts.length = 200;
    saveLedger(store);
    await mirrorAlertToSupabase(alert);
    return alert;
  });
}

export async function updateAdminPaymentOverride(input: {
  id?: unknown;
  amount?: unknown;
  status?: unknown;
  payment_method?: unknown;
  created_at?: unknown;
  expires_at?: unknown;
  note?: unknown;
  invoice_number?: unknown;
}): Promise<
  | { ok: true; updatedLocal: boolean }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanId = typeof input.id === 'string' ? input.id.trim() : '';
  if (!cleanId) {
    return { ok: false, status: 400, code: 'PAYMENT_ID_REQUIRED', error: 'Payment id is required.' };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const payment = store.payments.find(
      (p) => p.id === cleanId || p.uniquePaymentId === cleanId || p.tranId === cleanId
    );
    if (!payment) {
      return { ok: true as const, updatedLocal: false };
    }

    if (input.amount !== undefined && input.amount !== null && input.amount !== '') {
      const parsedAmount = Number(input.amount);
      if (Number.isFinite(parsedAmount) && parsedAmount >= 0) {
        payment.amountUsd = Math.round(parsedAmount * 100) / 100;
      }
    }

    if (typeof input.status === 'string' && input.status.trim()) {
      const st = input.status.trim().toLowerCase();
      if (st === 'completed' || st === 'paid' || st === 'credited') {
        payment.status = payment.status === 'credited' ? 'credited' : 'paid';
      } else if (st === 'failed') {
        payment.status = 'failed';
      } else if (st === 'pending') {
        payment.status = 'pending';
      }
    }

    if (typeof input.payment_method === 'string' && input.payment_method.trim()) {
      const rawMethod = input.payment_method.trim() as PaymentMethod;
      if (ALLOWED_PAYMENT_METHODS.has(rawMethod)) {
        payment.method = rawMethod;
      }
    }

    if (typeof input.created_at === 'string' && input.created_at.trim()) {
      payment.createdAt = input.created_at.trim();
    }

    if (input.expires_at === null) {
      payment.expiresAt = null;
    } else if (typeof input.expires_at === 'string' && input.expires_at.trim()) {
      payment.expiresAt = input.expires_at.trim();
    }

    if (input.note === null) {
      payment.adminNote = null;
    } else if (typeof input.note === 'string') {
      payment.adminNote = sanitizeText(input.note, 240) || null;
    }

    if (input.invoice_number === null) {
      payment.invoiceNumber = null;
    } else if (typeof input.invoice_number === 'string') {
      payment.invoiceNumber = sanitizeText(input.invoice_number, 80) || null;
    }

    payment.updatedAt = new Date().toISOString();
    saveLedger(store);
    await mirrorPaymentToSupabase(payment);
    return { ok: true as const, updatedLocal: true };
  });
}

function evaluateAutoBotNotifications(
  store: WalletLedgerStore,
  user: WalletUserRecord,
  eff: { credit: number; balance: number; creditsExpired: boolean; creditExpiresAt: string | null },
  nowMs: number
): boolean {
  let changed = false;
  const dedupeWindowMs = 24 * 60 * 60_000;
  const targetEmail = (user.email || '').trim().toLowerCase();
  const hasRecentTranNotif = (tranKey: string) =>
    (store.userNotifications ?? []).some((n) => {
      if (n.tranId !== tranKey) return false;
      const belongs =
        n.userId === user.userId || (targetEmail && n.userEmail.trim().toLowerCase() === targetEmail);
      if (!belongs) return false;
      const createdMs = Date.parse(n.createdAt);
      return Number.isFinite(createdMs) && nowMs - createdMs < dedupeWindowMs;
    });

  if (eff.credit > 0 && eff.credit <= 10 && !eff.creditsExpired && !hasRecentTranNotif('auto:low-credit')) {
    appendUserNotificationRecord(store, {
      userId: user.userId,
      userEmail: user.email || '',
      tranId: 'auto:low-credit',
      status: 'info',
      amountUsd: null,
      currency: 'USD',
      credits: eff.credit,
      title: 'សមតុល្យ Credit ជិតអស់',
      message: `ជូនដំណឹងពី Bot · គណនី ${user.email || user.accountName || user.userId} នៅសល់តែ ${eff.credit.toLocaleString('en-US')} Credits ប៉ុណ្ណោះ។ សូមបញ្ចូល Credit បន្ថែមដើម្បីបន្តប្រើប្រាស់ដោយរលូន។`,
      senderEmail: 'Auto-Bot',
    });
    changed = true;
  }

  if (user.plan === 'pro' && user.proExpiresAt) {
    const msLeft = Date.parse(user.proExpiresAt) - nowMs;
    if (Number.isFinite(msLeft) && msLeft > 0 && msLeft <= 3 * 86_400_000) {
      const dateStr = user.proExpiresAt.slice(0, 10);
      const tranKey = `auto:expiring-pro:${dateStr}`;
      if (!hasRecentTranNotif(tranKey)) {
        const daysLeft = Math.max(1, Math.ceil(msLeft / 86_400_000));
        appendUserNotificationRecord(store, {
          userId: user.userId,
          userEmail: user.email || '',
          tranId: tranKey,
          status: 'info',
          amountUsd: null,
          currency: 'USD',
          credits: eff.credit,
          title: 'គម្រោង Pro ជិតផុតកំណត់',
          message: `ជូនដំណឹងពី Bot · គម្រោង Pro របស់ ${user.email || user.accountName || user.userId} នឹងផុតកំណត់ក្នុង ${daysLeft} ថ្ងៃទៀត (${dateStr})។`,
          senderEmail: 'Auto-Bot',
        });
        changed = true;
      }
    }
  }

  return changed;
}

export { createUnmatchedPaymentReviewAlert as recordUnmatchedPaymentReview };
