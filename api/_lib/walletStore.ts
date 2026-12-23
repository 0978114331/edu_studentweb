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
  isBakongDailyLimitPaused,
  isExplicitLiveProvider,
  isLiveGatewayConfigured,
  normalizeBakongCurrency,
  type PaymentGatewayProvider,
} from './paymentGateway';
import {
  resolveEffectiveToolPlan,
  type AdminPlatformSettings,
} from './toolPermissions';

export type WalletLanguage = 'km' | 'en';
export type WalletTheme = 'dark' | 'light';
export type PaymentMethod = 'ABA Pay' | 'KHQR' | 'Wing' | 'Visa';
export type PaymentStatus =
  | 'pending'
  | 'verifying_manual'
  | 'paid'
  | 'credited'
  | 'failed'
  | 'expired';
export type PaymentVerificationSource =
  | 'WEBHOOK'
  | 'ACTIVE_VERIFY'
  | 'MANUAL_VERIFY'
  | 'CRON_RECONCILE'
  | 'ADMIN_APPROVAL'
  | 'SANDBOX';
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
  verifiedBy?: PaymentVerificationSource | null;
  eventId?: string | null;
  referenceCode?: string | null;
  manualCaseId?: string | null;
  webhookStatus: string;
  webhookPayload: Record<string, unknown> | null;
  webhookVerifiedAt: string | null;
  rejectedReason?: string | null;
  createdAt: string;
  updatedAt?: string | null;
}

export interface ManualVerificationCaseRecord {
  id: string;
  caseId: string;
  paymentId: string;
  tranId: string;
  userId: string;
  provider: PaymentGatewayProvider;
  referenceCode: string | null;
  receiptUrl: string | null;
  receiptImageData?: string | null;
  receiptFileName?: string | null;
  receiptMime: string | null;
  receiptSize: number | null;
  notes: string | null;
  status: 'open' | 'approved' | 'rejected';
  rejectedReason?: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminActionLogEntry {
  id: string;
  caseId: string;
  tranId: string;
  action: 'approve' | 'reject';
  actor: string;
  channel: 'admin_dashboard' | 'telegram_bot';
  reason: string | null;
  creditsAdded: number;
  createdAt: string;
}

export interface ProcessedWebhookEventRecord {
  provider: string;
  eventId: string;
  tranId: string | null;
  referenceCode: string | null;
  status: string;
  createdAt: string;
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

interface WalletLedgerStore {
  users: Record<string, WalletUserRecord>;
  transactions: WalletTransactionRecord[];
  payments: PaymentRecord[];
  alerts: AdminAlertRecord[];
  manualVerificationCases?: ManualVerificationCaseRecord[];
  adminActionLogs?: AdminActionLogEntry[];
  processedWebhookEvents?: ProcessedWebhookEventRecord[];
  bankInfo?: BankReceivingInfo;
  creditPerUsd?: number;
  creditExpiryDays?: number;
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
    typeof store.creditExpiryDays === 'number' &&
    Number.isFinite(store.creditExpiryDays) &&
    store.creditExpiryDays >= 0 &&
    store.creditExpiryDays <= 3650
  ) {
    return Math.round(store.creditExpiryDays);
  }
  const raw = Number(process.env.CREDIT_EXPIRY_DAYS);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 3650) {
    return Math.round(raw);
  }
  return SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS;
}

export async function hydrateCreditExpiryDaysFromSupabase(): Promise<number> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return getCreditExpiryDays();
  try {
    const res = await fetch(
      `${supa.url}/rest/v1/site_content?id=eq.wallet.credit_expiry_days&select=value_en&limit=1`,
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
      const val = rows?.[0]?.value_en;
      if (val !== null && val !== undefined && String(val).trim() !== '') {
        const raw = Number(val);
        if (Number.isFinite(raw) && raw >= 0 && raw <= 3650) {
          const rounded = Math.round(raw);
          const store = loadLedger();
          if (store.creditExpiryDays !== rounded) {
            store.creditExpiryDays = rounded;
            saveLedger(store);
          }
          return rounded;
        }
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
      isCustomExpiry: boolean;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const isReset =
    daysInput === null ||
    daysInput === undefined ||
    String(daysInput).trim() === '' ||
    String(daysInput).trim().toLowerCase() === 'default';

  let nextCustomDays: number | undefined;
  if (!isReset) {
    const parsed = Number(daysInput);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 3650) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_EXPIRY_DAYS',
        error: 'Credit expiry days must be a number between 0 (never) and 3,650.',
      };
    }
    nextCustomDays = Math.round(parsed);
  }

  return withTxLock(async () => {
    const store = loadLedger();
    if (nextCustomDays !== undefined) {
      store.creditExpiryDays = nextCustomDays;
    } else {
      delete store.creditExpiryDays;
    }
    saveLedger(store);

    const effectiveDays = nextCustomDays ?? SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS;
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
              id: 'wallet.credit_expiry_days',
              section: 'wallet',
              value_en: String(effectiveDays),
              value_km: String(effectiveDays),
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
      defaultCreditExpiryDays: effectiveDays,
      systemDefaultCreditExpiryDays: SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS,
      isCustomExpiry: effectiveDays !== SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS,
    };
  });
}

function resolveDefaultCreditExpiryIso(fromMs = Date.now()): string | null {
  const days = getCreditExpiryDays();
  if (days <= 0) return null;
  return new Date(fromMs + days * 86_400_000).toISOString();
}

function parseCreditExpiryIso(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('T') ? trimmed : `${trimmed}T23:59:59.000Z`;
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function evaluateUserCreditExpiry(
  user: Pick<WalletUserRecord, 'credit' | 'balance' | 'creditExpiresAt'>,
  nowMs = Date.now()
): {
  effectiveCredit: number;
  effectiveBalance: number;
  creditsExpired: boolean;
  expiredCreditAmount: number;
  creditExpiresAt: string | null;
} {
  const storedCredit = Math.max(0, Number(user.credit) || 0);
  const storedBalance = Math.max(0, Number(user.balance) || 0);
  const creditExpiresAt = user.creditExpiresAt ?? null;
  if (creditExpiresAt) {
    const expMs = Date.parse(creditExpiresAt);
    if (Number.isFinite(expMs) && expMs <= nowMs) {
      return {
        effectiveCredit: 0,
        effectiveBalance: 0,
        creditsExpired: storedCredit > 0,
        expiredCreditAmount: storedCredit > 0 ? storedCredit : 0,
        creditExpiresAt,
      };
    }
  }
  return {
    effectiveCredit: storedCredit,
    effectiveBalance: storedBalance,
    creditsExpired: false,
    expiredCreditAmount: 0,
    creditExpiresAt,
  };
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
  verified_by?: string | null;
  event_id?: string | null;
  reference_code?: string | null;
  manual_case_id?: string | null;
  webhook_payload?: Record<string, unknown> | null;
  webhook_verified_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

function isCreditedStatus(status: PaymentStatus | string | null | undefined): boolean {
  const s = String(status || '').toLowerCase();
  return s === 'paid' || s === 'credited';
}

function isTerminalStatus(status: PaymentStatus | string | null | undefined): boolean {
  const s = String(status || '').toLowerCase();
  return s === 'paid' || s === 'credited' || s === 'failed';
}

function normalizeStoredStatus(raw: string | null | undefined): PaymentStatus {
  const s = String(raw || 'pending').toLowerCase();
  if (s === 'paid') return 'paid';
  if (s === 'credited') return 'credited';
  if (s === 'verifying_manual') return 'verifying_manual';
  if (s === 'expired') return 'expired';
  if (s === 'failed') return 'failed';
  return 'pending';
}

function normalizeVerificationSource(
  raw: string | null | undefined
): PaymentVerificationSource | null {
  const s = String(raw || '').trim().toUpperCase();
  if (
    s === 'WEBHOOK' ||
    s === 'ACTIVE_VERIFY' ||
    s === 'MANUAL_VERIFY' ||
    s === 'CRON_RECONCILE' ||
    s === 'ADMIN_APPROVAL' ||
    s === 'SANDBOX'
  ) {
    return s;
  }
  return null;
}

function mapSupabasePaymentRow(row: SupabasePaymentRow): PaymentRecord {
  const status = normalizeStoredStatus(row.status);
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
  return {
    id: row.id || crypto.randomUUID(),
    userId: row.user_id,
    userName: 'Student',
    userEmail: '',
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
    verifiedBy: normalizeVerificationSource(row.verified_by),
    eventId: row.event_id ?? null,
    referenceCode: row.reference_code ?? null,
    manualCaseId: row.manual_case_id ?? null,
    webhookStatus: isCreditedStatus(status)
      ? 'verified_paid'
      : status === 'verifying_manual'
        ? 'verifying_manual'
        : status === 'failed'
          ? 'failed'
          : status === 'expired'
            ? 'expired'
            : 'awaiting_webhook',
    webhookPayload: row.webhook_payload ?? null,
    webhookVerifiedAt: row.webhook_verified_at ?? null,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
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
    isCreditedStatus(existing.status) || isCreditedStatus(incoming.status)
      ? 'paid'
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
    verifiedBy: incoming.verifiedBy ?? existing.verifiedBy ?? null,
    eventId: incoming.eventId ?? existing.eventId ?? null,
    referenceCode: incoming.referenceCode ?? existing.referenceCode ?? null,
    manualCaseId: incoming.manualCaseId ?? existing.manualCaseId ?? null,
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
  verifiedBy?: PaymentVerificationSource;
  eventId?: string | null;
  referenceCode?: string | null;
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
    // Prefer the new credit_once RPC; fall back seamlessly to settle_payment_atomic on older schemas.
    let res = await fetch(`${supa.url}/rest/v1/rpc/credit_once`, {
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
        p_verified_by: params.verifiedBy || 'WEBHOOK',
        p_event_id: params.eventId ?? null,
        p_reference_code: params.referenceCode ?? params.gatewayRef ?? null,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 404) {
      res = await fetch(`${supa.url}/rest/v1/rpc/settle_payment_atomic`, {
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
    }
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
        `${supa.url}/rest/v1/payments?user_id=eq.${encUser}&status=eq.pending&order=created_at.desc&limit=5`,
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
          upsertPaymentInStore(store, mapSupabasePaymentRow(row));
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
            row.type === 'payment_success' || row.type === 'webhook_duplicate'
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

export interface ProviderStatusCheckResult {
  verified: boolean;
  status: 'PENDING' | 'PAID' | 'FAILED';
  amount?: number | null;
  currency?: string | null;
  gatewayRef?: string | null;
  recipientAccountId?: string | null;
  notFound?: boolean;
  gatewayMessage?: string | null;
  errorCode?: number | string | null;
  error?: string | null;
  raw?: Record<string, unknown> | null;
}

export type ProviderStatusChecker = (payment: PaymentRecord, lookupRef?: string) => Promise<ProviderStatusCheckResult>;

async function hydrateReconcilablePaymentsFromSupabase(windowHours: number): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
  const sinceIso = new Date(Date.now() - windowHours * 60 * 60 * 1000).toISOString();
  try {
    const res = await fetch(
      `${supa.url}/rest/v1/payments?status=in.(pending,verifying_manual)&created_at=gte.${encodeURIComponent(sinceIso)}&order=created_at.desc&limit=50`,
      {
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
        },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) return;
    const rows = (await res.json()) as SupabasePaymentRow[];
    if (!Array.isArray(rows) || rows.length === 0) return;
    const store = loadLedger();
    for (const row of rows) {
      upsertPaymentInStore(store, mapSupabasePaymentRow(row));
    }
    saveLedger(store);
  } catch {
    // Non-blocking hydration fallback
  }
}

const lastAutoReconcileMsByKey = new Map<string, number>();

export async function reconcilePendingBakongPayments(params?: {
  userId?: string;
  maxChecks?: number;
  windowHours?: number;
  nowMs?: number;
  minIntervalMs?: number;
  skipExpired?: boolean;
  providerChecker?: ProviderStatusChecker;
  onSettled?: (result: WebhookProcessResult) => Promise<void> | void;
}): Promise<{ checked: number; settled: number; settledTranIds: string[] }> {
  if (!params?.providerChecker) {
    if (!isLiveGatewayConfigured()) {
      return { checked: 0, settled: 0, settledTranIds: [] };
    }
    const readiness = getGatewayReadiness();
    if (readiness.provider === 'bakong' && (!readiness.configured || isBakongDailyLimitPaused())) {
      return { checked: 0, settled: 0, settledTranIds: [] };
    }
  }

  const nowMs = params?.nowMs ?? Date.now();
  const minIntervalMs = Math.max(0, Number(params?.minIntervalMs ?? 0) || 0);
  if (!params?.providerChecker && minIntervalMs > 0) {
    const scopeKey = params?.userId ? `user:${params.userId}` : 'global';
    const lastMs = lastAutoReconcileMsByKey.get(scopeKey) ?? 0;
    if (nowMs - lastMs < minIntervalMs) {
      return { checked: 0, settled: 0, settledTranIds: [] };
    }
    lastAutoReconcileMsByKey.set(scopeKey, nowMs);
    if (lastAutoReconcileMsByKey.size > 500) {
      const oldestKey = lastAutoReconcileMsByKey.keys().next().value;
      if (oldestKey) lastAutoReconcileMsByKey.delete(oldestKey);
    }
  }

  const configuredWindow = Number(process.env.PAYMENT_RECONCILE_WINDOW_HOURS || 24);
  const windowHours = Math.max(
    1,
    Math.min(
      Number(params?.windowHours ?? (Number.isFinite(configuredWindow) ? configuredWindow : 24)) || 24,
      168
    )
  );
  const maxChecks = Math.max(1, Math.min(Number(params?.maxChecks ?? 10) || 10, 50));
  const cutoffMs = nowMs - windowHours * 60 * 60 * 1000;

  if (!params?.providerChecker) {
    await hydrateReconcilablePaymentsFromSupabase(windowHours);
  }

  const store = loadLedger();

  const candidates = store.payments
    .filter((p) => {
      if (p.status !== 'pending' && p.status !== 'verifying_manual') return false;
      if (params?.userId && p.userId !== params.userId) return false;
      const createdMs = Date.parse(p.createdAt || '');
      if (Number.isFinite(createdMs) && createdMs < cutoffMs) return false;
      if (params?.skipExpired && p.expiresAt) {
        const expMs = Date.parse(p.expiresAt);
        // Give a 10-minute grace window after QR expiry for late bank scans, then stop auto-polling
        if (Number.isFinite(expMs) && nowMs > expMs + 10 * 60_000) return false;
      }
      if (params?.providerChecker) return true;
      if (p.provider === 'bakong') return Boolean(p.qrMd5 && p.qrMd5.trim());
      if (p.provider === 'payway') return Boolean((p.tranId || p.uniquePaymentId || '').trim());
      return false;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, maxChecks);

  let checked = 0;
  let settled = 0;
  const settledTranIds: string[] = [];
  for (const p of candidates) {
    checked += 1;
    try {
      let res: WebhookProcessResult;
      if (params?.providerChecker) {
        const check = await params.providerChecker(p, p.referenceCode || p.tranId || p.uniquePaymentId);
        if (check.verified && check.status === 'PAID') {
          res = await creditOnce({
            tranId: p.tranId || p.uniquePaymentId,
            md5: p.qrMd5 || undefined,
            paidAmount: check.amount ?? p.amountUsd,
            paidCurrency: check.currency ?? p.currency ?? 'USD',
            recipientAccountId: check.recipientAccountId ?? null,
            gatewayRef: check.gatewayRef ?? undefined,
            referenceCode: check.gatewayRef ?? p.referenceCode ?? undefined,
            verifiedBy: 'CRON_RECONCILE',
            webhookPayload: check.raw ?? undefined,
          });
        } else if (check.verified && check.status === 'FAILED') {
          res = await verifyAndSettlePayment({
            tranId: p.tranId || p.uniquePaymentId,
            md5: p.qrMd5 || undefined,
            trustedWebhookStatus: 'failed',
            verifiedBy: 'CRON_RECONCILE',
            gatewayRef: check.gatewayRef ?? undefined,
            allowGatewayQuery: false,
            logDuplicateAlert: false,
          });
        } else {
          continue;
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
        settledTranIds.push(res.tran_id || p.tranId || p.uniquePaymentId);
        if (params?.onSettled) {
          await params.onSettled(res);
        }
      } else if (
        res.diagnosticCode === 'BAKONG_DAILY_LIMIT' ||
        /daily request limit|errorCode 17|HTTP 429/i.test(String(res.verificationError || res.message || ''))
      ) {
        // Stop sweeping immediately so we do not waste remaining Bakong quota
        break;
      }
    } catch {
      // Reconciliation is best-effort and must never break wallet/admin loads
    }
  }
  return { checked, settled, settledTranIds };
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
        manualVerificationCases: Array.isArray(parsed.manualVerificationCases)
          ? parsed.manualVerificationCases
          : [],
        adminActionLogs: Array.isArray(parsed.adminActionLogs) ? parsed.adminActionLogs : [],
        processedWebhookEvents: Array.isArray(parsed.processedWebhookEvents)
          ? parsed.processedWebhookEvents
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
        ...(typeof parsed.creditExpiryDays === 'number' &&
        Number.isFinite(parsed.creditExpiryDays) &&
        parsed.creditExpiryDays >= 0 &&
        parsed.creditExpiryDays <= 3650
          ? { creditExpiryDays: Math.round(parsed.creditExpiryDays) }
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
    manualVerificationCases: [],
    adminActionLogs: [],
    processedWebhookEvents: [],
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
  const exp = evaluateUserCreditExpiry(user);
  return {
    userId: user.userId,
    accountName: user.accountName,
    email: user.email,
    credit: exp.effectiveCredit,
    balance: exp.effectiveBalance,
    creditExpiresAt: exp.creditExpiresAt,
    creditsExpired: exp.creditsExpired,
    expiredCreditAmount: exp.expiredCreditAmount,
    ...(activePlan ? { plan: activePlan } : {}),
    ...(user.proExpiresAt !== undefined ? { proExpiresAt: user.proExpiresAt } : {}),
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
  const basePayload = {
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
    status: payment.status === 'credited' ? 'paid' : payment.status,
    webhook_payload: payment.webhookPayload,
    webhook_verified_at: payment.webhookVerifiedAt,
    created_at: payment.createdAt,
  };
  const extendedPayload = {
    ...basePayload,
    verified_by: payment.verifiedBy ?? null,
    event_id: payment.eventId ?? null,
    reference_code: payment.referenceCode ?? null,
    manual_case_id: payment.manualCaseId ?? null,
    updated_at: payment.updatedAt ?? new Date().toISOString(),
  };
  try {
    let res = await fetch(`${supa.url}/rest/v1/payments?on_conflict=unique_payment_id`, {
      method: 'POST',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([extendedPayload]),
      signal: AbortSignal.timeout(3500),
    });
    // Retry with legacy base columns if the latest migration has not been applied yet.
    if (res.status === 400) {
      res = await fetch(`${supa.url}/rest/v1/payments?on_conflict=unique_payment_id`, {
        method: 'POST',
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify([
          {
            ...basePayload,
            status:
              basePayload.status === 'verifying_manual' || basePayload.status === 'expired'
                ? 'pending'
                : basePayload.status,
          },
        ]),
        signal: AbortSignal.timeout(3500),
      });
    }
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

export function getServerToolBySlug(
  slug: string,
  settings?: Pick<AdminPlatformSettings, 'toolPlanOverrides'> | null
): ServerToolDefinition | null {
  const cleanSlug = String(slug || '').trim();
  if (!cleanSlug) return null;
  const base = SERVER_TOOL_MAP.get(cleanSlug);
  if (!base || !base.active) return null;
  const rate = getCreditPerUsd();
  const plan = resolveEffectiveToolPlan(base, settings, rate);
  return {
    ...base,
    is_pro: plan.is_pro,
    cost: plan.creditCost,
  };
}

export function getPublicToolCatalog(
  settings?: Pick<AdminPlatformSettings, 'toolPlanOverrides'> | null
) {
  const rate = getCreditPerUsd();
  return {
    creditPerUsd: rate,
    defaultCreditPerUsd: getDefaultCreditPerUsd(),
    defaultCreditExpiryDays: getCreditExpiryDays(),
    tools: SERVER_TOOLS.filter((tool) => tool.active).map((tool) => {
      const plan = resolveEffectiveToolPlan(tool, settings, rate);
      return {
        ...tool,
        is_pro: plan.is_pro,
        cost: plan.creditCost,
      };
    }),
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
    .filter((p) => p.userId === params.userId && (p.status === 'pending' || p.status === 'verifying_manual'))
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
      verified_by: p.verifiedBy ?? null,
      createdAt: p.createdAt,
    }));

  const recentPaymentUpdates = store.payments
    .filter((p) => p.userId === params.userId)
    .sort((a, b) => (b.webhookVerifiedAt || b.createdAt).localeCompare(a.webhookVerifiedAt || a.createdAt))
    .slice(0, 8)
    .map((p) => ({
      tranId: p.tranId || p.uniquePaymentId,
      status: p.status,
      amountUsd: p.amountUsd,
      currency: p.currency || 'USD',
      credits: p.credits,
      verifiedBy: p.verifiedBy ?? null,
      rejectedReason: p.rejectedReason ?? null,
      manualCaseId: p.manualCaseId ?? null,
    }));

  const exp = evaluateUserCreditExpiry(user);

  return {
    user: safePublicUser(user),
    balance: exp.effectiveBalance,
    balanceUsd: exp.effectiveBalance,
    credit: exp.effectiveCredit,
    credits: exp.effectiveCredit,
    creditExpiresAt: exp.creditExpiresAt,
    creditsExpired: exp.creditsExpired,
    expiredCreditAmount: exp.expiredCreditAmount,
    creditPerUsd: getCreditPerUsd(),
    defaultCreditExpiryDays: getCreditExpiryDays(),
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
    await reconcilePendingBakongPayments({
      userId: params.userId,
      maxChecks: 2,
      minIntervalMs: 30_000,
      skipExpired: true,
    });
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
        createdAt: string;
      };
      creditPerUsd: number;
      sandboxAvailable: boolean;
      balance: number;
      credit: number;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const numericAmount = Number(params.amountUsd);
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

    const billingCycle: '1m' | '1y' | null =
      params.billingCycle === '1y' ? '1y' : params.billingCycle === '1m' ? '1m' : null;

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
      webhookStatus: gatewayInit.configured ? 'awaiting_webhook' : 'gateway_not_configured',
      webhookPayload: billingCycle ? { planBillingCycle: billingCycle } : null,
      webhookVerifiedAt: null,
      createdAt: now,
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
  | 'NOT_FOUND'
  | 'RECORD_NOT_FOUND'
  | 'BAKONG_NOT_FOUND'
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
    | 'DUPLICATE_REFERENCE'
    | 'PAYMENT_NOT_FOUND'
    | 'GATEWAY_NOT_CONFIGURED'
    | 'INVALID_PAYLOAD'
    | 'FORBIDDEN';
  diagnosticCode?: PaymentDiagnosticCode | 'VERIFYING_MANUAL' | 'DUPLICATE_REFERENCE';
  paymentStatus?: 'PENDING' | 'VERIFYING_MANUAL' | 'PAID' | 'CREDITED' | 'FAILED' | 'EXPIRED';
  canonicalStatus?: 'PENDING' | 'VERIFYING_MANUAL' | 'CREDITED' | 'FAILED' | 'EXPIRED';
  verifiedBy?: PaymentVerificationSource | null;
  alreadyProcessed?: boolean;
  retryOrManual?: boolean;
  guidance?: string | null;
  case_id?: string | null;
  has_receipt_image?: boolean;
  rejectedReason?: string | null;
  missingEnvVars?: string[];
  tran_id?: string;
  md5?: string | null;
  message: string;
  verificationError?: string | null;
  mismatchReason?: 'amount_mismatch' | 'currency_mismatch' | 'recipient_mismatch' | null;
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
 * Used by GET /api/payments/status/:tranId, POST /api/payments/:txId/verify,
 * POST /api/payments/webhook, cron reconciliation, and sandbox verify.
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
  verifiedBy?: PaymentVerificationSource;
  webhookPayload?: Record<string, unknown>;
  allowGatewayQuery?: boolean;
  logDuplicateAlert?: boolean;
}): Promise<WebhookProcessResult> {
  const verifiedBy: PaymentVerificationSource =
    params.verifiedBy ?? (params.trustedWebhookStatus ? 'WEBHOOK' : 'ACTIVE_VERIFY');
  const cleanEventId = String(params.eventId || '').trim() || null;
  const cleanRefCode = String(params.referenceCode || params.gatewayRef || '').trim() || null;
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

  // Step 2: If payment is still pending and a live gateway is selected, verify server-to-server.
  if (
    snapshot.status === 'pending' &&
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
        paymentStatus: 'PENDING',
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
      if (check.errorCode !== undefined && check.errorCode !== null) gatewayErrorCode = check.errorCode;
      if (check.gatewayMessage) gatewayMessage = check.gatewayMessage;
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
    const payment = findPaymentById(store, lookupTranId) || (lookupMd5 ? findPaymentByMd5(store, lookupMd5) : undefined);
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

    const effectiveProvider = resolvePersistedPaymentProvider(payment);
    const events = store.processedWebhookEvents ?? (store.processedWebhookEvents = []);

    // Idempotency guard 1: event_id already processed for this provider
    if (
      cleanEventId &&
      events.some((ev) => ev.provider === effectiveProvider && ev.eventId === cleanEventId)
    ) {
      let duplicateAlert: AdminAlertRecord | undefined;
      if (params.logDuplicateAlert !== false) {
        duplicateAlert = {
          id: crypto.randomUUID(),
          type: 'webhook_duplicate',
          paymentId: canonicalTranId,
          userId: payment.userId,
          userName: user.accountName,
          message: `Duplicate event_id ${cleanEventId} blocked for ${canonicalTranId}.`,
          isRead: false,
          createdAt: now,
        };
        payment.webhookStatus = 'duplicate_blocked';
        store.alerts.unshift(duplicateAlert);
        if (store.alerts.length > 200) store.alerts.length = 200;
        saveLedger(store);
        await mirrorAlertToSupabase(duplicateAlert);
      }
      const alreadyCredited = isCreditedStatus(payment.status);
      return {
        ok: true,
        status: 200,
        code: 'DUPLICATE_BLOCKED',
        diagnosticCode: alreadyCredited ? 'ALREADY_CREDITED' : payment.status === 'failed' ? 'FAILED' : 'PENDING',
        paymentStatus: alreadyCredited ? 'PAID' : payment.status === 'failed' ? 'FAILED' : 'PENDING',
        canonicalStatus: alreadyCredited ? 'CREDITED' : payment.status === 'failed' ? 'FAILED' : 'PENDING',
        verifiedBy: payment.verifiedBy ?? null,
        alreadyProcessed: true,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        message: 'Duplicate webhook event ignored; already processed.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
        alert: duplicateAlert,
      };
    }

    // Idempotency guard 2: already PAID/CREDITED or FAILED -> return 200 without double-crediting.
    if (isTerminalStatus(payment.status)) {
      const alreadyCredited = isCreditedStatus(payment.status);
      let duplicateAlert: AdminAlertRecord | undefined;
      if (params.logDuplicateAlert !== false) {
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
        diagnosticCode: alreadyCredited ? 'ALREADY_CREDITED' : 'FAILED',
        paymentStatus: alreadyCredited ? 'PAID' : 'FAILED',
        canonicalStatus: alreadyCredited ? 'CREDITED' : 'FAILED',
        verifiedBy: payment.verifiedBy ?? null,
        alreadyProcessed: true,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        message: alreadyCredited
          ? 'Payment already verified and credited; no additional credits issued.'
          : 'Duplicate callback blocked; payment was already recorded as failed.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
        alert: duplicateAlert,
      };
    }

    // Cross-record idempotency by unique md5, gatewayRef, or (provider, reference_code)
    const lowerRefCode = cleanRefCode ? cleanRefCode.toLowerCase() : null;
    const localConflict = store.payments.some(
      (other) =>
        isCreditedStatus(other.status) &&
        (other.tranId || other.uniquePaymentId) !== canonicalTranId &&
        ((effectiveMd5 && other.qrMd5 === effectiveMd5) ||
          (gatewayRef && other.gatewayRef && other.gatewayRef === gatewayRef) ||
          (lowerRefCode &&
            resolvePersistedPaymentProvider(other) === effectiveProvider &&
            other.referenceCode &&
            other.referenceCode.toLowerCase() === lowerRefCode))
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
          message: `Duplicate transaction (md5/reference) blocked for ${canonicalTranId}.`,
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
        paymentStatus: 'PAID',
        canonicalStatus: 'CREDITED',
        verifiedBy: payment.verifiedBy ?? null,
        alreadyProcessed: true,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        message: 'This transaction reference has already been credited.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
        alert: duplicateAlert,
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
        paymentStatus: 'EXPIRED',
        alreadyProcessed: false,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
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
      const isBakongDailyLimit =
        gatewayErrorCode === 17 ||
        String(gatewayErrorCode ?? '') === '17' ||
        /daily request limit|errorCode 17/i.test(String(verificationError || gatewayMessage || ''));
      return {
        ok: true,
        status: 200,
        code: 'PENDING',
        diagnosticCode: isBakongDailyLimit
          ? 'BAKONG_DAILY_LIMIT'
          : gatewayNotFound
            ? 'BAKONG_NOT_FOUND'
            : 'PENDING',
        paymentStatus: 'PENDING',
        alreadyProcessed: false,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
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
          payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
          payment.webhookVerifiedAt = now;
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
            paymentStatus: 'FAILED',
            alreadyProcessed: false,
            tran_id: canonicalTranId,
            md5: effectiveMd5,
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
        const mismatchReason = amountCheck.reason;
        payment.status = 'failed';
        payment.webhookStatus = mismatchReason;
        payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
        payment.webhookVerifiedAt = now;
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
          message: `Payment ${canonicalTranId} failed: gateway ${mismatchReason === 'amount_mismatch' ? 'amount' : 'currency'} mismatch.`,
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
          diagnosticCode: mismatchReason === 'amount_mismatch' ? 'AMOUNT_MISMATCH' : 'CURRENCY_MISMATCH',
          paymentStatus: 'FAILED',
          alreadyProcessed: false,
          tran_id: canonicalTranId,
          md5: effectiveMd5,
          mismatchReason,
          message: 'Payment verification failed due to amount/currency mismatch.',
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
    payment.webhookPayload = {
      status: gatewayVerifiedStatus,
      gateway_ref: payment.gatewayRef,
      received_at: now,
      ...(rawGatewayPayload ? { gateway: rawGatewayPayload } : {}),
    };
    payment.webhookVerifiedAt = now;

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
        paymentStatus: 'FAILED',
        alreadyProcessed: false,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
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

    const billingCycleForUpgrade: '1m' | '1y' | null =
      payment.billingCycle === '1m' || payment.billingCycle === '1y'
        ? payment.billingCycle
        : payment.webhookPayload &&
            typeof payment.webhookPayload === 'object' &&
            (payment.webhookPayload.planBillingCycle === '1m' || payment.webhookPayload.planBillingCycle === '1y')
          ? (payment.webhookPayload.planBillingCycle as '1m' | '1y')
          : null;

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
        verifiedBy,
        eventId: cleanEventId,
        referenceCode: cleanRefCode,
      });
      if (rpc.handled && rpc.ok) {
        const isDup = rpc.code === 'DUPLICATE_BLOCKED' || Boolean(rpc.alreadyProcessed);
        payment.status = rpc.paymentStatus === 'FAILED' ? 'failed' : 'paid';
        payment.webhookStatus = isDup ? 'duplicate_blocked' : 'verified_paid';
        if (!isDup) {
          payment.verifiedBy = verifiedBy;
          if (cleanEventId) payment.eventId = cleanEventId;
          if (cleanRefCode) payment.referenceCode = cleanRefCode;
          payment.updatedAt = now;
          if (cleanEventId) {
            events.push({
              provider: effectiveProvider,
              eventId: cleanEventId,
              tranId: canonicalTranId,
              referenceCode: cleanRefCode,
              status: 'credited',
              createdAt: now,
            });
          }
          for (const mc of store.manualVerificationCases ?? []) {
            if (mc.tranId === canonicalTranId && mc.status === 'open') {
              mc.status = 'approved';
              mc.reviewedBy = verifiedBy;
              mc.reviewedAt = now;
              mc.updatedAt = now;
            }
          }
        }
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

        if (!isDup && billingCycleForUpgrade) {
          user.plan = 'pro';
          user.proExpiresAt = addSubscriptionDurationIso(billingCycleForUpgrade, user.proExpiresAt ?? null);
          await activateProSubscriptionOnSupabase(payment.userId, billingCycleForUpgrade);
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
          paymentStatus: 'PAID',
          alreadyProcessed: isDup,
          tran_id: canonicalTranId,
          md5: effectiveMd5,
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
    payment.verifiedBy = verifiedBy;
    if (cleanEventId) payment.eventId = cleanEventId;
    if (cleanRefCode) payment.referenceCode = cleanRefCode;
    payment.webhookStatus = 'verified_paid';
    payment.updatedAt = now;
    if (cleanEventId) {
      events.push({
        provider: effectiveProvider,
        eventId: cleanEventId,
        tranId: canonicalTranId,
        referenceCode: cleanRefCode,
        status: 'credited',
        createdAt: now,
      });
      if (events.length > 500) events.splice(0, events.length - 500);
    }
    for (const mc of store.manualVerificationCases ?? []) {
      if (mc.tranId === canonicalTranId && mc.status === 'open') {
        mc.status = 'approved';
        mc.reviewedBy = verifiedBy;
        mc.reviewedAt = now;
        mc.updatedAt = now;
      }
    }
    user.credit += payment.credits;
    const paidUsd = toNormalizedUsd(payment.amountUsd, payment.currency);
    user.balance = Math.round((Math.max(0, Number(user.balance) || 0) + paidUsd) * 100) / 100;
    if (billingCycleForUpgrade) {
      user.plan = 'pro';
      user.proExpiresAt = addSubscriptionDurationIso(billingCycleForUpgrade, user.proExpiresAt ?? null);
    }
    user.updatedAt = now;

    const amountLabel =
      payment.currency === 'KHR'
        ? `${payment.amountUsd.toLocaleString()} KHR`
        : `$${payment.amountUsd.toFixed(2)}`;

    const tx: WalletTransactionRecord = {
      id: crypto.randomUUID(),
      userId: user.userId,
      type: 'topup',
      description: `Top up ${amountLabel} (${payment.method} · ${verifiedBy})`,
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
      message: `${user.accountName} paid ${amountLabel} (+${payment.credits} Credit) via ${payment.method} [${verifiedBy}].`,
      isRead: false,
      createdAt: now,
    };
    store.alerts.unshift(successAlert);
    if (store.alerts.length > 200) store.alerts.length = 200;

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

    return {
      ok: true,
      status: 200,
      code: 'CREDITED',
      diagnosticCode: 'PAID',
      paymentStatus: 'PAID',
      canonicalStatus: 'CREDITED',
      verifiedBy,
      alreadyProcessed: false,
      tran_id: canonicalTranId,
      md5: effectiveMd5,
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

/**
 * Atomic, idempotent creditOnce helper.
 * Wraps status transition, event_id/reference_code uniqueness, and balance update
 * behind withTxLock locally and the credit_once FOR UPDATE RPC in Postgres.
 */
export async function creditOnce(params: {
  tranId: string;
  md5?: string;
  paidAmount?: number;
  paidCurrency?: string;
  recipientAccountId?: string | null;
  gatewayRef?: string;
  referenceCode?: string;
  eventId?: string;
  verifiedBy: PaymentVerificationSource;
  webhookPayload?: Record<string, unknown>;
  logDuplicateAlert?: boolean;
}): Promise<WebhookProcessResult> {
  return verifyAndSettlePayment({
    tranId: params.tranId,
    md5: params.md5,
    trustedWebhookStatus: 'paid',
    trustedWebhookAmount: params.paidAmount,
    trustedWebhookCurrency: params.paidCurrency,
    trustedRecipientAccountId: params.recipientAccountId,
    gatewayRef: params.gatewayRef,
    referenceCode: params.referenceCode,
    eventId: params.eventId,
    verifiedBy: params.verifiedBy,
    webhookPayload: params.webhookPayload,
    allowGatewayQuery: false,
    logDuplicateAlert: params.logDuplicateAlert,
  });
}

const ALLOWED_RECEIPT_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

const ALLOWED_RECEIPT_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const RECEIPTS_DIR = path.resolve(DATA_DIR, 'receipts');

function detectImageMimeFromMagicBytes(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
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

function extForImageMime(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function sanitizeSafeCaseFileId(caseId: string): string {
  return caseId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

function persistReceiptImageLocally(caseId: string, mime: string, buffer: Buffer): void {
  const safeId = sanitizeSafeCaseFileId(caseId);
  if (!safeId) return;
  try {
    if (!fs.existsSync(RECEIPTS_DIR)) {
      fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
    }
    const target = path.resolve(RECEIPTS_DIR, `${safeId}.${extForImageMime(mime)}`);
    if (!target.startsWith(RECEIPTS_DIR + path.sep)) return;
    fs.writeFileSync(target, buffer);
  } catch {
    // Ephemeral/read-only filesystem fallback relies on stored compact data URL
  }
}

export function getManualCaseReceiptImage(caseId: string): { buffer: Buffer; mime: string; fileName: string } | null {
  const cleanCaseId = String(caseId || '').trim();
  if (!cleanCaseId) return null;
  const store = loadLedger();
  const record = (store.manualVerificationCases ?? []).find((c) => c.caseId === cleanCaseId);
  if (!record) return null;

  if (record.receiptImageData) {
    const parsed = parseAndValidateReceiptImageDataUrl(record.receiptImageData);
    if (parsed.ok) {
      return {
        buffer: parsed.buffer,
        mime: parsed.mime,
        fileName: record.receiptFileName || `${cleanCaseId}.${extForImageMime(parsed.mime)}`,
      };
    }
  }

  const safeId = sanitizeSafeCaseFileId(cleanCaseId);
  if (!safeId) return null;
  for (const [ext, mime] of [
    ['jpg', 'image/jpeg'],
    ['png', 'image/png'],
    ['webp', 'image/webp'],
  ] as const) {
    const candidate = path.resolve(RECEIPTS_DIR, `${safeId}.${ext}`);
    if (!candidate.startsWith(RECEIPTS_DIR + path.sep)) continue;
    try {
      if (fs.existsSync(candidate)) {
        return {
          buffer: fs.readFileSync(candidate),
          mime,
          fileName: record.receiptFileName || `${safeId}.${ext}`,
        };
      }
    } catch {
      // Try next extension
    }
  }
  return null;
}

export function parseAndValidateReceiptImageDataUrl(
  rawDataUrl: unknown
):
  | { ok: true; mime: 'image/jpeg' | 'image/png' | 'image/webp'; size: number; buffer: Buffer; dataUrl: string }
  | { ok: false; status: number; code: string; error: string } {
  if (typeof rawDataUrl !== 'string' || !rawDataUrl.trim()) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FILE_TYPE',
      error: 'Receipt image data is required.',
    };
  }
  const trimmed = rawDataUrl.trim();
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FILE_TYPE',
      error: 'Receipt photo must be a JPEG, PNG, or WebP image.',
    };
  }
  const claimedRaw = match[1].toLowerCase();
  const claimedMime = claimedRaw === 'image/jpg' ? 'image/jpeg' : claimedRaw;
  if (!ALLOWED_RECEIPT_IMAGE_MIMES.has(claimedMime)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FILE_TYPE',
      error: 'Receipt photo must be a JPEG, PNG, or WebP image.',
    };
  }
  const b64Clean = match[2].replace(/\s+/g, '');
  if (!b64Clean || b64Clean.length > Math.ceil((MAX_RECEIPT_BYTES * 4) / 3) + 16) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FILE_SIZE',
      error: 'Receipt photo must be 5 MB or smaller.',
    };
  }
  const buffer = Buffer.from(b64Clean, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_RECEIPT_BYTES) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FILE_SIZE',
      error: 'Receipt photo must be 5 MB or smaller.',
    };
  }
  const detectedMime = detectImageMimeFromMagicBytes(buffer);
  if (!detectedMime) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FILE_TYPE',
      error: 'Invalid image file content. Please upload a real JPEG, PNG, or WebP photo.',
    };
  }
  return {
    ok: true,
    mime: detectedMime,
    size: buffer.length,
    buffer,
    dataUrl: `data:${detectedMime};base64,${buffer.toString('base64')}`,
  };
}

function sanitizeReceiptFileName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const base = raw.replace(/^.*[/\\]/, '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  return base || null;
}

export function validateManualReceiptInput(input: {
  referenceCode?: unknown;
  receiptUrl?: unknown;
  receiptImageData?: unknown;
  receiptFileName?: unknown;
  receiptMimeType?: unknown;
  receiptSizeBytes?: unknown;
  notes?: unknown;
}):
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
  | { ok: false; status: number; code: string; error: string } {
  const rawRef = typeof input.referenceCode === 'string' ? input.referenceCode.trim() : '';
  const rawUrl = typeof input.receiptUrl === 'string' ? input.receiptUrl.trim() : '';
  const rawImageData = typeof input.receiptImageData === 'string' ? input.receiptImageData.trim() : '';
  const rawMime = typeof input.receiptMimeType === 'string' ? input.receiptMimeType.trim().toLowerCase() : '';
  const rawNotes = typeof input.notes === 'string' ? input.notes.trim().slice(0, 500) : '';

  if (!rawRef && !rawUrl && !rawImageData) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PAYLOAD',
      error: 'Please upload a receipt photo or enter a bank reference code.',
    };
  }

  let referenceCode: string | null = null;
  if (rawRef) {
    if (rawRef.length < 3 || rawRef.length > 100 || !/^[A-Za-z0-9._\-/\s]+$/.test(rawRef)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_REFERENCE_CODE',
        error: 'Reference code must be 3–100 characters (letters, numbers, dash, dot, slash).',
      };
    }
    referenceCode = rawRef;
  }

  let receiptUrl: string | null = null;
  if (rawUrl) {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_URL',
        error: 'Receipt URL must be a valid http:// or https:// address.',
      };
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_URL',
        error: 'Only http:// and https:// receipt URLs are allowed.',
      };
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_URL',
        error: 'Receipt URL cannot point to a local or private network address.',
      };
    }
    receiptUrl = parsed.toString();
  }

  let receiptImageData: string | null = null;
  let receiptImageBuffer: Buffer | null = null;
  let receiptMime: string | null = null;
  let receiptSize: number | null = null;
  const receiptFileName = sanitizeReceiptFileName(input.receiptFileName);

  if (rawImageData) {
    const imgCheck = parseAndValidateReceiptImageDataUrl(rawImageData);
    if (!imgCheck.ok) {
      return imgCheck;
    }
    receiptImageData = imgCheck.dataUrl;
    receiptImageBuffer = imgCheck.buffer;
    receiptMime = imgCheck.mime;
    receiptSize = imgCheck.size;
  } else {
    if (rawMime) {
      if (!ALLOWED_RECEIPT_MIMES.has(rawMime)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_FILE_TYPE',
          error: 'Receipt file must be JPEG, PNG, WebP, or PDF.',
        };
      }
      receiptMime = rawMime;
    }

    if (input.receiptSizeBytes !== undefined && input.receiptSizeBytes !== null && input.receiptSizeBytes !== '') {
      const parsedSize = Number(input.receiptSizeBytes);
      if (!Number.isFinite(parsedSize) || parsedSize <= 0 || parsedSize > MAX_RECEIPT_BYTES) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_FILE_SIZE',
          error: 'Receipt file size must be 5 MB or smaller.',
        };
      }
      receiptSize = Math.floor(parsedSize);
    }
  }

  return {
    ok: true,
    referenceCode,
    receiptUrl,
    receiptImageData,
    receiptImageBuffer,
    receiptFileName,
    receiptMime,
    receiptSize,
    notes: rawNotes || null,
  };
}

async function mirrorManualCaseToSupabase(record: ManualVerificationCaseRecord): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
  try {
    await fetch(`${supa.url}/rest/v1/manual_verification_cases?on_conflict=case_id`, {
      method: 'POST',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([
        {
          case_id: record.caseId,
          tran_id: record.tranId,
          user_id: record.userId,
          provider: record.provider,
          reference_code: record.referenceCode,
          receipt_url: record.receiptUrl,
          receipt_mime: record.receiptMime,
          receipt_size: record.receiptSize,
          notes: record.notes,
          status: record.status,
          reviewed_by: record.reviewedBy,
          reviewed_at: record.reviewedAt,
          created_at: record.createdAt,
          updated_at: record.updatedAt,
        },
      ]),
      signal: AbortSignal.timeout(3500),
    });
  } catch {
    // Non-blocking remote mirror
  }
}

/**
 * Active status check endpoint handler ("I have paid / Check Payment Again").
 * Never trusts client claims: always checks the provider API on the backend
 * and calls creditOnce(txId) only on confirmed PAID status.
 */
export async function verifyPaymentActiveForOwner(params: {
  userId: string;
  tranId: string;
  md5?: string;
  providerChecker?: ProviderStatusChecker;
}): Promise<WebhookProcessResult> {
  const cleanTranId = String(params.tranId || '').trim();
  const cleanMd5 = String(params.md5 || '').trim();
  if (!cleanTranId && !cleanMd5) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PAYLOAD',
      diagnosticCode: 'NOT_FOUND',
      message: 'Payment transaction ID is required.',
    };
  }

  let store = loadLedger();
  let payment =
    (cleanTranId ? findPaymentById(store, cleanTranId) : undefined) ||
    (cleanMd5 ? findPaymentByMd5(store, cleanMd5) : undefined);
  if (!payment || payment.status === 'pending' || payment.status === 'verifying_manual') {
    const hydrated = await hydratePaymentFromSupabase({ tranId: cleanTranId, md5: cleanMd5 });
    if (hydrated) payment = hydrated;
    store = loadLedger();
  }
  if (!payment) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      diagnosticCode: 'RECORD_NOT_FOUND',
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

  if (isCreditedStatus(payment.status)) {
    const user = ensureUserRecord(store, payment.userId);
    return {
      ok: true,
      status: 200,
      code: 'DUPLICATE_BLOCKED',
      diagnosticCode: 'ALREADY_CREDITED',
      paymentStatus: 'PAID',
      canonicalStatus: 'CREDITED',
      verifiedBy: payment.verifiedBy ?? null,
      alreadyProcessed: true,
      tran_id: payment.tranId || payment.uniquePaymentId,
      md5: payment.qrMd5 ?? null,
      message: 'Payment is already verified and credited.',
      payment,
      balance: user.balance,
      balanceUsd: user.balance,
      credit: user.credit,
      credits: user.credit,
      creditsAdded: 0,
    };
  }

  let result: WebhookProcessResult;
  if (params.providerChecker) {
    const check = await params.providerChecker(payment, payment.referenceCode || payment.tranId || payment.uniquePaymentId);
    if (check.verified && check.status === 'PAID') {
      result = await creditOnce({
        tranId: payment.tranId || payment.uniquePaymentId,
        md5: cleanMd5 || payment.qrMd5 || undefined,
        paidAmount: check.amount ?? payment.amountUsd,
        paidCurrency: check.currency ?? payment.currency ?? 'USD',
        recipientAccountId: check.recipientAccountId ?? null,
        gatewayRef: check.gatewayRef ?? undefined,
        referenceCode: check.gatewayRef ?? payment.referenceCode ?? undefined,
        verifiedBy: 'ACTIVE_VERIFY',
        webhookPayload: check.raw ?? undefined,
        logDuplicateAlert: false,
      });
    } else if (check.verified && check.status === 'FAILED') {
      result = await verifyAndSettlePayment({
        tranId: payment.tranId || payment.uniquePaymentId,
        md5: cleanMd5 || payment.qrMd5 || undefined,
        trustedWebhookStatus: 'failed',
        verifiedBy: 'ACTIVE_VERIFY',
        allowGatewayQuery: false,
        logDuplicateAlert: false,
      });
    } else {
      const user = ensureUserRecord(store, payment.userId);
      result = {
        ok: true,
        status: 200,
        code: payment.status === 'verifying_manual' ? 'VERIFYING_MANUAL' : 'PENDING',
        diagnosticCode: payment.status === 'verifying_manual' ? 'VERIFYING_MANUAL' : 'PENDING',
        paymentStatus: payment.status === 'verifying_manual' ? 'VERIFYING_MANUAL' : 'PENDING',
        canonicalStatus: payment.status === 'verifying_manual' ? 'VERIFYING_MANUAL' : 'PENDING',
        case_id: payment.manualCaseId ?? null,
        alreadyProcessed: false,
        retryOrManual: true,
        guidance:
          'Payment is not confirmed yet by the bank. Retry in a few seconds or submit your bank receipt/reference code for verification.',
        tran_id: payment.tranId || payment.uniquePaymentId,
        md5: payment.qrMd5 ?? null,
        message: check.error || 'Payment is still pending confirmation.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
      };
    }
  } else {
    result = await verifyAndSettlePayment({
      tranId: payment.tranId || payment.uniquePaymentId,
      md5: cleanMd5 || payment.qrMd5 || undefined,
      verifiedBy: 'ACTIVE_VERIFY',
      allowGatewayQuery: true,
      logDuplicateAlert: false,
    });
  }

  if (result.paymentStatus === 'PENDING' || result.paymentStatus === 'EXPIRED') {
    result.retryOrManual = true;
    result.guidance =
      result.guidance ||
      'If money was already deducted from your bank app, click "Submit Receipt / Reference" so we can verify and credit your account.';
  }
  return result;
}

/**
 * Manual receipt / reference fallback submission.
 * 1) Validates reference_code, receipt_url, MIME type, size (<= 5MB), and duplicate references.
 * 2) Runs an immediate backend status check against the provider; credits right away if PAID.
 * 3) Otherwise creates a manual verification case, sets payment status to verifying_manual, and returns case_id.
 */
export async function submitManualVerificationForOwner(params: {
  userId: string;
  tranId: string;
  referenceCode?: unknown;
  receiptUrl?: unknown;
  receiptImageData?: unknown;
  receiptFileName?: unknown;
  receiptMimeType?: unknown;
  receiptSizeBytes?: unknown;
  notes?: unknown;
  providerChecker?: ProviderStatusChecker;
  onCaseCreated?: (
    record: ManualVerificationCaseRecord,
    payment: PaymentRecord,
    receiptImage?: { buffer: Buffer; mime: string; fileName: string } | null
  ) => Promise<void> | void;
}): Promise<WebhookProcessResult> {
  const cleanTranId = String(params.tranId || '').trim();
  if (!cleanTranId) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PAYLOAD',
      message: 'Transaction ID is required.',
    };
  }

  const validation = validateManualReceiptInput({
    referenceCode: params.referenceCode,
    receiptUrl: params.receiptUrl,
    receiptImageData: params.receiptImageData,
    receiptFileName: params.receiptFileName,
    receiptMimeType: params.receiptMimeType,
    receiptSizeBytes: params.receiptSizeBytes,
    notes: params.notes,
  });
  if (!validation.ok) {
    return {
      ok: false,
      status: validation.status,
      code: 'INVALID_PAYLOAD',
      message: validation.error,
    };
  }

  let store = loadLedger();
  let payment = findPaymentById(store, cleanTranId);
  if (!payment) {
    payment = (await hydratePaymentFromSupabase({ tranId: cleanTranId })) ?? undefined;
    store = loadLedger();
  }
  if (!payment) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      diagnosticCode: 'RECORD_NOT_FOUND',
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
  const effectiveProvider = resolvePersistedPaymentProvider(payment);
  const lowerRef = validation.referenceCode ? validation.referenceCode.toLowerCase() : null;

  if (isCreditedStatus(payment.status)) {
    const user = ensureUserRecord(store, payment.userId);
    return {
      ok: true,
      status: 200,
      code: 'CREDITED',
      diagnosticCode: 'ALREADY_CREDITED',
      paymentStatus: 'PAID',
      canonicalStatus: 'CREDITED',
      verifiedBy: payment.verifiedBy ?? null,
      alreadyProcessed: true,
      tran_id: canonicalTranId,
      message: 'This payment has already been verified and credited.',
      balance: user.balance,
      balanceUsd: user.balance,
      credit: user.credit,
      credits: user.credit,
      creditsAdded: 0,
    };
  }

  // Reject duplicate reference_code already used on another payment/case for this provider
  if (lowerRef) {
    const existingCase = (store.manualVerificationCases ?? []).find(
      (c) =>
        c.provider === effectiveProvider &&
        c.status !== 'rejected' &&
        c.tranId !== canonicalTranId &&
        c.referenceCode &&
        c.referenceCode.toLowerCase() === lowerRef
    );
    const existingPaid = store.payments.find(
      (p) =>
        resolvePersistedPaymentProvider(p) === effectiveProvider &&
        isCreditedStatus(p.status) &&
        (p.tranId || p.uniquePaymentId) !== canonicalTranId &&
        ((p.referenceCode && p.referenceCode.toLowerCase() === lowerRef) ||
          (p.gatewayRef && p.gatewayRef.toLowerCase() === lowerRef))
    );
    if (existingCase || existingPaid) {
      return {
        ok: false,
        status: 409,
        code: 'DUPLICATE_REFERENCE',
        diagnosticCode: 'DUPLICATE_REFERENCE',
        message: 'This reference code has already been submitted or used for another payment.',
      };
    }
  }

  // First try an immediate server-side provider check before opening a manual case
  if (params.providerChecker) {
    const check = await params.providerChecker(payment, validation.referenceCode || canonicalTranId);
    if (check.verified && check.status === 'PAID') {
      return creditOnce({
        tranId: canonicalTranId,
        md5: payment.qrMd5 || undefined,
        paidAmount: check.amount ?? payment.amountUsd,
        paidCurrency: check.currency ?? payment.currency ?? 'USD',
        recipientAccountId: check.recipientAccountId ?? null,
        gatewayRef: check.gatewayRef ?? undefined,
        referenceCode: validation.referenceCode ?? check.gatewayRef ?? undefined,
        verifiedBy: 'MANUAL_VERIFY',
        webhookPayload: check.raw ?? undefined,
        logDuplicateAlert: false,
      });
    }
  } else if (isLiveGatewayConfigured()) {
    const liveCheck = await verifyAndSettlePayment({
      tranId: canonicalTranId,
      md5: payment.qrMd5 || undefined,
      referenceCode: validation.referenceCode ?? undefined,
      verifiedBy: 'MANUAL_VERIFY',
      allowGatewayQuery: true,
      logDuplicateAlert: false,
    });
    if (liveCheck.ok && (liveCheck.code === 'CREDITED' || liveCheck.paymentStatus === 'PAID')) {
      return liveCheck;
    }
  }

  // Not yet confirmed by provider -> open manual review case & transition status to verifying_manual
  return withTxLock(async () => {
    const latestStore = loadLedger();
    const latestPayment = findPaymentById(latestStore, canonicalTranId);
    if (!latestPayment) {
      return {
        ok: false,
        status: 404,
        code: 'PAYMENT_NOT_FOUND',
        message: 'Payment record not found.',
      };
    }
    const user = ensureUserRecord(latestStore, latestPayment.userId);
    if (isCreditedStatus(latestPayment.status)) {
      return {
        ok: true,
        status: 200,
        code: 'CREDITED',
        diagnosticCode: 'ALREADY_CREDITED',
        paymentStatus: 'PAID',
        canonicalStatus: 'CREDITED',
        verifiedBy: latestPayment.verifiedBy ?? null,
        alreadyProcessed: true,
        tran_id: canonicalTranId,
        message: 'This payment has already been verified and credited.',
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
      };
    }

    const cases = latestStore.manualVerificationCases ?? (latestStore.manualVerificationCases = []);
    const now = new Date().toISOString();
    const existingOpen = cases.find((c) => c.tranId === canonicalTranId && c.status === 'open');
    let caseRecord: ManualVerificationCaseRecord;

    if (existingOpen) {
      existingOpen.referenceCode = validation.referenceCode ?? existingOpen.referenceCode;
      existingOpen.receiptUrl = validation.receiptUrl ?? existingOpen.receiptUrl;
      if (validation.receiptImageData) {
        existingOpen.receiptImageData = validation.receiptImageData;
        existingOpen.receiptFileName = validation.receiptFileName ?? existingOpen.receiptFileName ?? null;
      }
      existingOpen.receiptMime = validation.receiptMime ?? existingOpen.receiptMime;
      existingOpen.receiptSize = validation.receiptSize ?? existingOpen.receiptSize;
      existingOpen.notes = validation.notes ?? existingOpen.notes;
      existingOpen.updatedAt = now;
      caseRecord = existingOpen;
    } else {
      const caseId = `CASE-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      caseRecord = {
        id: crypto.randomUUID(),
        caseId,
        paymentId: latestPayment.id,
        tranId: canonicalTranId,
        userId: latestPayment.userId,
        provider: effectiveProvider,
        referenceCode: validation.referenceCode,
        receiptUrl: validation.receiptUrl,
        receiptImageData: validation.receiptImageData,
        receiptFileName: validation.receiptFileName,
        receiptMime: validation.receiptMime,
        receiptSize: validation.receiptSize,
        notes: validation.notes,
        status: 'open',
        rejectedReason: null,
        reviewedBy: null,
        reviewedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      cases.unshift(caseRecord);
    }

    if (validation.receiptImageBuffer && validation.receiptMime) {
      persistReceiptImageLocally(caseRecord.caseId, validation.receiptMime, validation.receiptImageBuffer);
    }

    latestPayment.status = 'verifying_manual';
    latestPayment.webhookStatus = 'verifying_manual';
    latestPayment.manualCaseId = caseRecord.caseId;
    latestPayment.rejectedReason = null;
    if (validation.referenceCode) {
      latestPayment.referenceCode = validation.referenceCode;
    }
    latestPayment.updatedAt = now;

    const alert: AdminAlertRecord = {
      id: crypto.randomUUID(),
      type: 'manual_verification',
      paymentId: canonicalTranId,
      userId: latestPayment.userId,
      userName: user.accountName,
      message: `Manual verification submitted for ${canonicalTranId} (${caseRecord.caseId})${validation.receiptImageBuffer ? ' · Photo attached' : ''}${validation.referenceCode ? ` · Ref: ${validation.referenceCode}` : ''}.`,
      isRead: false,
      createdAt: now,
    };
    latestStore.alerts.unshift(alert);
    if (latestStore.alerts.length > 200) latestStore.alerts.length = 200;

    saveLedger(latestStore);
    await Promise.all([
      mirrorPaymentToSupabase(latestPayment),
      mirrorManualCaseToSupabase(caseRecord),
      mirrorAlertToSupabase(alert),
    ]);

    if (params.onCaseCreated) {
      const receiptImagePayload =
        validation.receiptImageBuffer && validation.receiptMime
          ? {
              buffer: validation.receiptImageBuffer,
              mime: validation.receiptMime,
              fileName:
                validation.receiptFileName ||
                `${caseRecord.caseId}.${extForImageMime(validation.receiptMime)}`,
            }
          : null;
      await params.onCaseCreated(caseRecord, latestPayment, receiptImagePayload);
    }

    return {
      ok: true,
      status: 200,
      code: 'VERIFYING_MANUAL',
      diagnosticCode: 'VERIFYING_MANUAL',
      paymentStatus: 'VERIFYING_MANUAL',
      canonicalStatus: 'VERIFYING_MANUAL',
      case_id: caseRecord.caseId,
      has_receipt_image: Boolean(caseRecord.receiptImageData),
      alreadyProcessed: false,
      tran_id: canonicalTranId,
      md5: latestPayment.qrMd5 ?? null,
      message: 'Your receipt has been sent to Admin for verification. Credits will be applied once approved.',
      guidance: 'You can safely close this window. Once Admin confirms your receipt, your credits will appear automatically.',
      payment: latestPayment,
      balance: user.balance,
      balanceUsd: user.balance,
      credit: user.credit,
      credits: user.credit,
      creditsAdded: 0,
      alert,
    };
  });
}

export function listManualVerificationCases(): ManualVerificationCaseRecord[] {
  const store = loadLedger();
  return [...(store.manualVerificationCases ?? [])].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
}

export async function approveManualVerificationCase(params: {
  caseId: string;
  actor: string;
  channel: 'admin_dashboard' | 'telegram_bot';
  note?: string;
}): Promise<
  | {
      ok: true;
      status: 200;
      alreadyProcessed: boolean;
      caseRecord: ManualVerificationCaseRecord;
      payment: PaymentRecord;
      creditsAdded: number;
      credit: number;
      balance: number;
      logEntry: AdminActionLogEntry;
      message: string;
    }
  | { ok: false; status: number; code: string; message: string }
> {
  const cleanCaseId = String(params.caseId || '').trim();
  const actor = String(params.actor || 'admin').trim().slice(0, 120) || 'admin';
  if (!cleanCaseId) {
    return { ok: false, status: 400, code: 'INVALID_CASE_ID', message: 'Case ID is required.' };
  }

  const preStore = loadLedger();
  const preCase = (preStore.manualVerificationCases ?? []).find((c) => c.caseId === cleanCaseId);
  if (!preCase) {
    return { ok: false, status: 404, code: 'CASE_NOT_FOUND', message: 'Verification case not found.' };
  }
  const prePayment = findPaymentById(preStore, preCase.tranId);
  if (!prePayment) {
    return { ok: false, status: 404, code: 'PAYMENT_NOT_FOUND', message: 'Linked payment not found.' };
  }
  if (preCase.status === 'rejected') {
    return {
      ok: false,
      status: 409,
      code: 'CASE_ALREADY_REJECTED',
      message: `This case was already rejected${preCase.rejectedReason ? `: ${preCase.rejectedReason}` : '.'}`,
    };
  }

  const creditRes = await creditOnce({
    tranId: prePayment.tranId || prePayment.uniquePaymentId,
    md5: prePayment.qrMd5 || undefined,
    paidAmount: prePayment.amountUsd,
    paidCurrency: prePayment.currency ?? 'USD',
    referenceCode: preCase.referenceCode ?? prePayment.referenceCode ?? undefined,
    verifiedBy: 'ADMIN_APPROVAL',
    allowGatewayQuery: false,
    logDuplicateAlert: false,
  });

  if (!creditRes.ok && creditRes.code !== 'DUPLICATE_BLOCKED') {
    return {
      ok: false,
      status: creditRes.status || 400,
      code: creditRes.code,
      message: creditRes.message || 'Unable to credit payment.',
    };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const caseRecord = (store.manualVerificationCases ?? []).find((c) => c.caseId === cleanCaseId);
    const payment = caseRecord ? findPaymentById(store, caseRecord.tranId) : undefined;
    if (!caseRecord || !payment) {
      return { ok: false, status: 404, code: 'CASE_NOT_FOUND', message: 'Verification case not found.' };
    }
    const now = new Date().toISOString();
    const alreadyApproved = caseRecord.status === 'approved' || Boolean(creditRes.alreadyProcessed);

    caseRecord.status = 'approved';
    caseRecord.rejectedReason = null;
    caseRecord.reviewedBy = caseRecord.reviewedBy || actor;
    caseRecord.reviewedAt = caseRecord.reviewedAt || now;
    caseRecord.updatedAt = now;
    payment.rejectedReason = null;
    payment.updatedAt = now;

    const logs = store.adminActionLogs ?? (store.adminActionLogs = []);
    const logEntry: AdminActionLogEntry = {
      id: crypto.randomUUID(),
      caseId: caseRecord.caseId,
      tranId: caseRecord.tranId,
      action: 'approve',
      actor,
      channel: params.channel,
      reason: params.note ? String(params.note).trim().slice(0, 300) : null,
      creditsAdded: creditRes.creditsAdded ?? 0,
      createdAt: now,
    };
    if (!alreadyApproved || !logs.some((l) => l.caseId === caseRecord.caseId && l.action === 'approve')) {
      logs.unshift(logEntry);
      if (logs.length > 300) logs.length = 300;
    }

    saveLedger(store);
    await Promise.all([
      mirrorManualCaseToSupabase(caseRecord),
      mirrorPaymentToSupabase(payment),
    ]);

    const user = ensureUserRecord(store, payment.userId);
    return {
      ok: true,
      status: 200,
      alreadyProcessed: alreadyApproved,
      caseRecord,
      payment,
      creditsAdded: creditRes.creditsAdded ?? 0,
      credit: creditRes.credit ?? user.credit,
      balance: creditRes.balance ?? user.balance,
      logEntry,
      message: alreadyApproved
        ? `Case ${caseRecord.caseId} was already approved.`
        : `Approved ${caseRecord.caseId}. +${creditRes.creditsAdded ?? payment.credits} credits added.`,
    };
  });
}

export async function rejectManualVerificationCase(params: {
  caseId: string;
  actor: string;
  channel: 'admin_dashboard' | 'telegram_bot';
  reason: string;
}): Promise<
  | {
      ok: true;
      status: 200;
      alreadyProcessed: boolean;
      caseRecord: ManualVerificationCaseRecord;
      payment: PaymentRecord;
      logEntry: AdminActionLogEntry;
      message: string;
    }
  | { ok: false; status: number; code: string; message: string }
> {
  const cleanCaseId = String(params.caseId || '').trim();
  const actor = String(params.actor || 'admin').trim().slice(0, 120) || 'admin';
  const cleanReason = String(params.reason || '').trim().slice(0, 300);
  if (!cleanCaseId) {
    return { ok: false, status: 400, code: 'INVALID_CASE_ID', message: 'Case ID is required.' };
  }
  if (cleanReason.length < 2) {
    return {
      ok: false,
      status: 400,
      code: 'REASON_REQUIRED',
      message: 'Please provide a rejection reason (at least 2 characters).',
    };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const caseRecord = (store.manualVerificationCases ?? []).find((c) => c.caseId === cleanCaseId);
    if (!caseRecord) {
      return { ok: false, status: 404, code: 'CASE_NOT_FOUND', message: 'Verification case not found.' };
    }
    const payment = findPaymentById(store, caseRecord.tranId);
    if (!payment) {
      return { ok: false, status: 404, code: 'PAYMENT_NOT_FOUND', message: 'Linked payment not found.' };
    }
    if (isCreditedStatus(payment.status) || caseRecord.status === 'approved') {
      return {
        ok: false,
        status: 409,
        code: 'CASE_ALREADY_APPROVED',
        message: 'Cannot reject a payment that has already been approved and credited.',
      };
    }

    const now = new Date().toISOString();
    const alreadyRejected = caseRecord.status === 'rejected';
    caseRecord.status = 'rejected';
    caseRecord.rejectedReason = cleanReason;
    caseRecord.reviewedBy = actor;
    caseRecord.reviewedAt = now;
    caseRecord.updatedAt = now;

    payment.status = 'failed';
    payment.webhookStatus = 'rejected_manual';
    payment.rejectedReason = cleanReason;
    payment.updatedAt = now;

    const logs = store.adminActionLogs ?? (store.adminActionLogs = []);
    const logEntry: AdminActionLogEntry = {
      id: crypto.randomUUID(),
      caseId: caseRecord.caseId,
      tranId: caseRecord.tranId,
      action: 'reject',
      actor,
      channel: params.channel,
      reason: cleanReason,
      creditsAdded: 0,
      createdAt: now,
    };
    if (!alreadyRejected) {
      logs.unshift(logEntry);
      if (logs.length > 300) logs.length = 300;

      const user = ensureUserRecord(store, payment.userId);
      const alert: AdminAlertRecord = {
        id: crypto.randomUUID(),
        type: 'payment_failed',
        paymentId: caseRecord.tranId,
        userId: payment.userId,
        userName: user.accountName,
        message: `Manual case ${caseRecord.caseId} rejected by ${actor}: ${cleanReason}`,
        isRead: false,
        createdAt: now,
      };
      store.alerts.unshift(alert);
      if (store.alerts.length > 200) store.alerts.length = 200;
      await mirrorAlertToSupabase(alert);
    }

    saveLedger(store);
    await Promise.all([
      mirrorManualCaseToSupabase(caseRecord),
      mirrorPaymentToSupabase(payment),
    ]);

    return {
      ok: true,
      status: 200,
      alreadyProcessed: alreadyRejected,
      caseRecord,
      payment,
      logEntry,
      message: alreadyRejected
        ? `Case ${caseRecord.caseId} was already rejected.`
        : `Rejected ${caseRecord.caseId}. Reason: ${cleanReason}`,
    };
  });
}

export async function processVerifiedPaymentWebhook(payload: {
  tran_id?: string;
  tranId?: string;
  unique_payment_id?: string;
  uniquePaymentId?: string;
  event_id?: string;
  eventId?: string;
  reference_code?: string;
  referenceCode?: string;
  status?: string;
  amount_usd?: number;
  amount?: number;
  currency?: string;
  gateway_ref?: string;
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
  const rawAmount = payload.amount_usd ?? payload.amount;

  return verifyAndSettlePayment({
    tranId,
    trustedWebhookStatus: normalizedStatus,
    trustedWebhookAmount: rawAmount !== undefined ? Number(rawAmount) : undefined,
    trustedWebhookCurrency: payload.currency,
    gatewayRef: payload.gateway_ref,
    eventId: payload.event_id ?? payload.eventId,
    referenceCode: payload.reference_code ?? payload.referenceCode ?? payload.gateway_ref,
    verifiedBy: 'WEBHOOK',
    allowGatewayQuery: false,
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

  if (!payment || payment.status === 'pending') {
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
    if (payment.rejectedReason) {
      result.rejectedReason = payment.rejectedReason;
    }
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

export async function checkUserProCreditsForTool(params: {
  userId?: string | null;
  toolSlug?: string | null;
  accountName?: string | null;
  email?: string | null;
  settings?: Pick<AdminPlatformSettings, 'toolPlanOverrides'> | null;
}): Promise<
  | {
      ok: true;
      requiresCredits: boolean;
      tool: ServerToolDefinition | null;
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
  const rate = getCreditPerUsd();
  const slug = String(params.toolSlug || '').trim();
  const tool = slug ? getServerToolBySlug(slug, params.settings) : null;
  if (!tool || !tool.is_pro || tool.cost <= 0) {
    return {
      ok: true,
      requiresCredits: false,
      tool,
      credit: 0,
      balance: 0,
      creditPerUsd: rate,
    };
  }

  const userId = String(params.userId || '').trim();
  if (!userId) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Authentication required to use this Pro tool.',
      required: tool.cost,
      credit: 0,
      balance: 0,
      toolName: tool.name,
      toolSlug: tool.slug,
    };
  }

  const store = loadLedger();
  const user = ensureUserRecord(store, userId, {
    accountName: params.accountName,
    email: params.email,
  });
  const exp = evaluateUserCreditExpiry(user);

  if (exp.effectiveCredit < tool.cost) {
    return {
      ok: false,
      status: 409,
      code: 'INSUFFICIENT_CREDIT',
      error: exp.creditsExpired
        ? `Your credits have expired. ${tool.cost} Credit required, 0 available.`
        : `Not enough credit. ${tool.cost} Credit required, ${exp.effectiveCredit} available.`,
      required: tool.cost,
      credit: exp.effectiveCredit,
      balance: exp.effectiveBalance,
      toolName: tool.name,
      toolSlug: tool.slug,
    };
  }

  return {
    ok: true,
    requiresCredits: true,
    tool,
    credit: exp.effectiveCredit,
    balance: exp.effectiveBalance,
    creditPerUsd: rate,
  };
}

export async function consumeProToolAtomically(params: {
  userId: string;
  toolSlug: string;
  accountName?: string | null;
  email?: string | null;
  settings?: Pick<AdminPlatformSettings, 'toolPlanOverrides'> | null;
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

  return withTxLock(async () => {
    const rate = getCreditPerUsd();
    const store = loadLedger();
    const user = ensureUserRecord(store, params.userId, {
      accountName: params.accountName,
      email: params.email,
    });
    const exp = evaluateUserCreditExpiry(user);

    if (!tool.is_pro || tool.cost <= 0) {
      return {
        ok: true,
        tool,
        charged: 0,
        balance: exp.effectiveBalance,
        credit: exp.effectiveCredit,
        creditPerUsd: rate,
        transaction: null,
      };
    }

    // Atomic check-before-deduct (prevents negative balances and double spending under concurrency).
    if (exp.effectiveCredit < tool.cost) {
      return {
        ok: false,
        status: 409,
        code: 'INSUFFICIENT_CREDIT',
        error: exp.creditsExpired
          ? `Your credits have expired. ${tool.cost} Credit required, 0 available.`
          : `Not enough credit. ${tool.cost} Credit required, ${exp.effectiveCredit} available.`,
        required: tool.cost,
        balance: exp.effectiveBalance,
        credit: exp.effectiveCredit,
        toolName: tool.name,
      };
    }

    const now = new Date().toISOString();
    const beforeBalance = Math.max(0, Number(exp.effectiveBalance) || 0);
    user.credit = exp.effectiveCredit - tool.cost;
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
        manualCaseId: p.manualCaseId ?? null,
        referenceCode: p.referenceCode ?? null,
        rejectedReason: p.rejectedReason ?? null,
        webhookStatus: isExpired && p.webhookStatus === 'awaiting_webhook' ? 'expired' : p.webhookStatus,
        webhookVerifiedAt: p.webhookVerifiedAt,
        createdAt: p.createdAt,
      };
    });

  const alerts = [...store.alerts]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 100);

  const expiredCount = store.payments.filter((p) => {
    if (p.status !== 'pending' || !p.expiresAt) return false;
    const ms = Date.parse(p.expiresAt);
    return Number.isFinite(ms) && nowMs > ms;
  }).length;

  const verifyingManualCount = store.payments.filter((p) => p.status === 'verifying_manual').length;

  const summary = {
    totalRevenueUsd:
      Math.round(
        store.payments
          .filter((p) => isCreditedStatus(p.status))
          .reduce((acc, p) => acc + toNormalizedUsd(p.amountUsd, p.currency), 0) * 100
      ) / 100,
    totalCreditsIssued: store.payments
      .filter((p) => isCreditedStatus(p.status))
      .reduce((acc, p) => acc + p.credits, 0),
    pendingCount: store.payments.filter((p) => p.status === 'pending').length - expiredCount,
    verifyingManualCount,
    expiredCount,
    paidCount: store.payments.filter((p) => isCreditedStatus(p.status)).length,
    failedCount: store.payments.filter((p) => p.status === 'failed').length,
    duplicateBlockedCount: store.alerts.filter((a) => a.type === 'webhook_duplicate').length,
    unreadAlertsCount: store.alerts.filter((a) => !a.isRead).length,
  };

  const manualCases = listManualVerificationCases().map((c) => {
    const linkedPay = findPaymentById(store, c.tranId);
    const linkedUser = store.users[c.userId];
    return {
      ...c,
      userName: linkedPay?.userName || linkedUser?.accountName || 'Student',
      userEmail: linkedPay?.userEmail || linkedUser?.email || '',
      amountUsd: linkedPay?.amountUsd ?? 0,
      currency: linkedPay?.currency || 'USD',
      credits: linkedPay?.credits ?? 0,
      method: linkedPay?.method || 'KHQR',
      hasReceiptImage: Boolean(c.receiptImageData),
      receiptImageData: c.receiptImageData ?? null,
    };
  });

  return {
    payments,
    alerts,
    manualCases,
    adminActionLogs: [...(store.adminActionLogs ?? [])].slice(0, 100),
    summary,
    creditPerUsd: getCreditPerUsd(),
  };
}

export async function getAdminPaymentsAndAlertsAsync(options?: { reconcile?: boolean }) {
  await hydrateAllPaymentsAndAlertsFromSupabase();
  if (options?.reconcile !== false) {
    await reconcilePendingBakongPayments({
      maxChecks: 2,
      minIntervalMs: 60_000,
      skipExpired: true,
    });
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
  expiredCreditAmount?: number;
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
    const exp = evaluateUserCreditExpiry(user);
    const storedBal = Number(exp.effectiveBalance);
    byUserId.set(user.userId, {
      userId: user.userId,
      email: user.email || '',
      accountName: user.accountName || 'Student',
      credit: exp.effectiveCredit,
      balance: Number.isFinite(storedBal)
        ? Math.max(0, Math.round(storedBal * 100) / 100)
        : creditsToUsd(exp.effectiveCredit, rate),
      creditExpiresAt: exp.creditExpiresAt,
      creditsExpired: exp.creditsExpired,
      expiredCreditAmount: exp.expiredCreditAmount,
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
            byUserId.set(row.id, {
              userId: row.id,
              email: authUser?.email || local?.email || '',
              accountName:
                row.full_name ||
                authUser?.user_metadata?.full_name ||
                authUser?.user_metadata?.name ||
                local?.accountName ||
                'Student',
              credit: resolvedCredit,
              balance: resolvedBalance,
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

  return {
    ok: true,
    creditPerUsd: rate,
    defaultCreditExpiryDays: getCreditExpiryDays(),
    users: Array.from(byUserId.values()),
  };
}

export async function adminManageUserProAndCredits(input: {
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

    const beforeCredit = Math.max(0, Number(user.credit) || 0);
    const beforeBalance = Math.max(0, Number(user.balance) || 0);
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
    const rawExpiryMode =
      input.creditExpiryMode === 'custom' ||
      input.creditExpiryMode === 'none' ||
      input.creditExpiryMode === 'keep' ||
      input.creditExpiryMode === 'default'
        ? input.creditExpiryMode
        : undefined;
    if (rawExpiryMode === 'none') {
      user.creditExpiresAt = null;
    } else if (rawExpiryMode === 'custom') {
      user.creditExpiresAt = parseCreditExpiryIso(input.creditExpiresAt);
    } else if (rawExpiryMode === 'default') {
      user.creditExpiresAt = resolveDefaultCreditExpiryIso();
    } else if (rawExpiryMode === 'keep') {
      // keep existing creditExpiresAt
    } else if (typeof input.creditExpiresAt === 'string' && input.creditExpiresAt.trim()) {
      user.creditExpiresAt = parseCreditExpiryIso(input.creditExpiresAt);
    } else if (creditMode !== 'none' && (creditDelta > 0 || (creditMode === 'set' && afterCredit > 0))) {
      user.creditExpiresAt = resolveDefaultCreditExpiryIso();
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

    const effectiveExp = evaluateUserCreditExpiry(user);

    return {
      ok: true,
      status: 200,
      creditPerUsd: rate,
      creditDelta,
      user: {
        userId: user.userId,
        email: user.email || resolvedEmail,
        accountName: user.accountName,
        credit: effectiveExp.effectiveCredit,
        balance: effectiveExp.effectiveBalance,
        creditExpiresAt: effectiveExp.creditExpiresAt,
        creditsExpired: effectiveExp.creditsExpired,
        expiredCreditAmount: effectiveExp.expiredCreditAmount,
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

export function resetWalletStoreForTests(): void {
  cachedLedger = null;
  txChain = Promise.resolve();
  try {
    if (fs.existsSync(LEDGER_FILE_PATH)) fs.unlinkSync(LEDGER_FILE_PATH);
  } catch {
    // Ignore cleanup errors
  }
}
