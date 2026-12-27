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
import { computeProExpiryIso, isProActive, type BillingCycle } from './subscriptionEngine';
import { DEFAULT_PRICING_VALUES } from './pricingConfig';

export type WalletLanguage = 'km' | 'en';
export type WalletTheme = 'dark' | 'light';
export type PaymentMethod = 'ABA Pay' | 'KHQR' | 'Wing' | 'Visa';
export type PaymentStatus = 'pending' | 'verifying_manual' | 'paid' | 'credited' | 'failed' | 'expired';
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
  priceUsd?: number;
  active: boolean;
  route: string;
}

export interface WalletUserRecord {
  userId: string;
  accountName: string;
  email: string;
  credit: number;
  balance: number;
  language: WalletLanguage;
  theme: WalletTheme;
  notificationsEnabled: boolean;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  proDailyLimit?: number | null;
  role?: 'user' | 'teacher' | 'admin';
  creditExpiresAt?: string | null;
  unlockedTools?: string[];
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
  verifiedBy?: string | null;
  eventId?: string | null;
  referenceCode?: string | null;
  manualCaseId?: string | null;
  rejectedReason?: string | null;
  adminNote?: string | null;
  planId?: 'pro' | null;
  billingCycle?: BillingCycle | null;
  toolSlug?: string | null;
  webhookStatus: string;
  webhookPayload: Record<string, unknown> | null;
  webhookVerifiedAt: string | null;
  createdAt: string;
  updatedAt?: string | null;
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

export interface ManualGrantRecord {
  id: string;
  adminId: string;
  userId: string;
  plan: 'free' | 'pro';
  proExpiresAt: string | null;
  toolSlug: string | null;
  note: string;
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
  provider: PaymentGatewayProvider;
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
  createdAt: string;
  updatedAt: string;
}

export interface AdminActionLogRecord {
  id: string;
  caseId?: string;
  tranId?: string;
  adminId?: string;
  adminEmail?: string | null;
  targetUserId?: string;
  action: 'approve' | 'reject' | 'edit' | 'admin_manage_user' | 'delete_credit_grant' | 'delete_user';
  actor?: string;
  channel?: 'admin_dashboard' | 'telegram_bot' | string;
  reason?: string | null;
  note?: string | null;
  createdAt: string;
}

export interface UserNotificationRecord {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  tranId: string | null;
  status: 'success' | 'failed' | 'info';
  amountUsd: number | null;
  currency: 'USD' | 'KHR';
  credits: number;
  title: string;
  message: string;
  verifiedBy: string | null;
  senderEmail: string | null;
  isRead: boolean;
  createdAt: string;
}

interface WalletLedgerStore {
  users: Record<string, WalletUserRecord>;
  transactions: WalletTransactionRecord[];
  payments: PaymentRecord[];
  alerts: AdminAlertRecord[];
  bankInfo?: BankReceivingInfo;
  manualGrants?: ManualGrantRecord[];
  manualCases?: ManualVerificationCaseRecord[];
  adminActionLogs?: AdminActionLogRecord[];
  userNotifications?: UserNotificationRecord[];
  processedEventIds?: Record<string, { tranId: string; provider: string; createdAt: string }>;
  creditPerUsdOverride?: number | null;
  defaultCreditExpiryDaysOverride?: number | null;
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
    is_pro: false,
    cost: 0,
    active: true,
    route: '/photo-studio',
  },
  {
    slug: 'ai-pdf-reader',
    name: 'AI PDF Reader',
    description: 'Extract and understand content from PDF documents.',
    is_pro: true,
    cost: 1,
    priceUsd: 4.99,
    active: true,
    route: '/tools/ai-pdf-reader',
  },
  {
    slug: 'ai-doc-summarizer',
    name: 'AI Document Summarizer',
    description: 'Summarize long documents into key points.',
    is_pro: true,
    cost: 1,
    priceUsd: 4.99,
    active: true,
    route: '/tools/ai-doc-summarizer',
  },
  {
    slug: 'ai-image-generator',
    name: 'AI Image Generator',
    description: 'Create stunning images from text prompts.',
    is_pro: true,
    cost: 1,
    priceUsd: 5.99,
    active: true,
    route: '/tools/ai-image-generator',
  },
  {
    slug: 'ai-logo-generator',
    name: 'AI Logo Generator',
    description: 'Design professional logos in seconds.',
    is_pro: true,
    cost: 1,
    priceUsd: 5.99,
    active: true,
    route: '/tools/ai-logo-generator',
  },
  {
    slug: 'ai-presentation',
    name: 'AI Presentation Generator',
    description: 'Build slide decks from a topic outline.',
    is_pro: true,
    cost: 1,
    priceUsd: 5.99,
    active: true,
    route: '/tools/ai-presentation',
  },
  {
    slug: 'ai-research',
    name: 'AI Research Assistant',
    description: 'Find and organize research sources.',
    is_pro: true,
    cost: 1,
    priceUsd: 4.99,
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

export function getDefaultCreditPerUsd(): number {
  return 20;
}

export function getCreditPerUsd(): number {
  try {
    const store = cachedLedger ?? loadLedger();
    if (
      typeof store.creditPerUsdOverride === 'number' &&
      Number.isFinite(store.creditPerUsdOverride) &&
      store.creditPerUsdOverride >= 1 &&
      store.creditPerUsdOverride <= 10_000
    ) {
      return Math.round(store.creditPerUsdOverride);
    }
  } catch {
    // Fallback cleanly to env/default if ledger is unreadable
  }
  return getDefaultCreditPerUsd();
}

export async function setAdminCreditPerUsd(
  nextRate: number | null
): Promise<
  | { ok: true; creditPerUsd: number; defaultCreditPerUsd: number }
  | { ok: false; status: number; error: string }
> {
  if (nextRate !== null && (!Number.isFinite(nextRate) || nextRate < 1 || nextRate > 10_000)) {
    return {
      ok: false,
      status: 400,
      error: 'Credit per USD rate must be between 1 and 10,000.',
    };
  }
  return withTxLock(async () => {
    const store = loadLedger();
    store.creditPerUsdOverride = nextRate === null ? null : Math.round(nextRate);
    saveLedger(store);
    return {
      ok: true,
      creditPerUsd: getCreditPerUsd(),
      defaultCreditPerUsd: getDefaultCreditPerUsd(),
    };
  });
}

export const SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS = 30;

export function getDefaultCreditExpiryDays(): number {
  try {
    const store = cachedLedger ?? loadLedger();
    if (
      typeof store.defaultCreditExpiryDaysOverride === 'number' &&
      Number.isFinite(store.defaultCreditExpiryDaysOverride) &&
      store.defaultCreditExpiryDaysOverride >= 0 &&
      store.defaultCreditExpiryDaysOverride <= 3650
    ) {
      return Math.round(store.defaultCreditExpiryDaysOverride);
    }
  } catch {
    // Fallback cleanly to default if ledger is unreadable
  }
  return SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS;
}

export async function setAdminCreditExpiryDays(
  days: number | null
): Promise<
  | { ok: true; defaultCreditExpiryDays: number; systemDefaultCreditExpiryDays: number }
  | { ok: false; status: number; error: string }
> {
  if (days !== null && (!Number.isFinite(days) || days < 0 || days > 3650)) {
    return {
      ok: false,
      status: 400,
      error: 'Credit expiry days must be between 0 (never expires) and 3,650.',
    };
  }
  return withTxLock(async () => {
    const store = loadLedger();
    store.defaultCreditExpiryDaysOverride = days === null ? null : Math.round(days);
    saveLedger(store);
    return {
      ok: true,
      defaultCreditExpiryDays: getDefaultCreditExpiryDays(),
      systemDefaultCreditExpiryDays: SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS,
    };
  });
}

export function creditsToUsd(credits: number, rate = getCreditPerUsd()): number {
  return Math.round((credits / Math.max(rate, 1)) * 100) / 100;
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
  reference_code?: string | null;
  manual_case_id?: string | null;
  updated_at?: string | null;
  webhook_payload?: Record<string, unknown> | null;
  webhook_verified_at?: string | null;
  created_at?: string | null;
}

interface SupabaseManualCaseRow {
  case_id: string;
  tran_id: string;
  user_id: string;
  provider?: string | null;
  reference_code?: string | null;
  receipt_url?: string | null;
  receipt_mime?: string | null;
  receipt_size?: number | null;
  notes?: string | null;
  status?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

function extractCheckoutIntentFromPayload(payload: Record<string, unknown> | null | undefined): {
  planId: 'pro' | null;
  billingCycle: BillingCycle | null;
  toolSlug: string | null;
} {
  if (!payload || typeof payload !== 'object') {
    return { planId: null, billingCycle: null, toolSlug: null };
  }
  const intent =
    payload.checkoutIntent && typeof payload.checkoutIntent === 'object' && !Array.isArray(payload.checkoutIntent)
      ? (payload.checkoutIntent as Record<string, unknown>)
      : payload;
  const planId = intent.planId === 'pro' ? 'pro' : null;
  const billingCycle: BillingCycle | null =
    intent.billingCycle === '1y' || intent.billingCycle === '1m' ? intent.billingCycle : null;
  const toolSlug =
    typeof intent.toolSlug === 'string' && intent.toolSlug.trim() ? intent.toolSlug.trim() : null;
  return { planId, billingCycle, toolSlug };
}

function extractManualMetaFromPayload(payload: Record<string, unknown> | null | undefined): {
  manualCaseId: string | null;
  referenceCode: string | null;
  verifiedBy: string | null;
  rejectedReason: string | null;
  adminNote: string | null;
  updatedAt: string | null;
  webhookStatus: string | null;
} {
  if (!payload || typeof payload !== 'object') {
    return {
      manualCaseId: null,
      referenceCode: null,
      verifiedBy: null,
      rejectedReason: null,
      adminNote: null,
      updatedAt: null,
      webhookStatus: null,
    };
  }
  const meta =
    payload.manualMeta && typeof payload.manualMeta === 'object' && !Array.isArray(payload.manualMeta)
      ? (payload.manualMeta as Record<string, unknown>)
      : null;
  const pick = (key: string): string | null => {
    const val = meta?.[key];
    return typeof val === 'string' && val.trim() ? val.trim() : null;
  };
  return {
    manualCaseId: pick('manualCaseId'),
    referenceCode: pick('referenceCode'),
    verifiedBy: pick('verifiedBy'),
    rejectedReason: pick('rejectedReason'),
    adminNote: pick('adminNote'),
    updatedAt: pick('updatedAt'),
    webhookStatus: pick('webhookStatus'),
  };
}

function buildPaymentWebhookPayloadWithMeta(payment: PaymentRecord): Record<string, unknown> | null {
  const base: Record<string, unknown> =
    payment.webhookPayload && typeof payment.webhookPayload === 'object' && !Array.isArray(payment.webhookPayload)
      ? { ...payment.webhookPayload }
      : {};
  const hasMeta = Boolean(
    payment.manualCaseId ||
      payment.referenceCode ||
      payment.verifiedBy ||
      payment.rejectedReason ||
      payment.adminNote ||
      payment.updatedAt ||
      payment.webhookStatus
  );
  if (hasMeta) {
    base.manualMeta = {
      manualCaseId: payment.manualCaseId ?? null,
      referenceCode: payment.referenceCode ?? null,
      verifiedBy: payment.verifiedBy ?? null,
      rejectedReason: payment.rejectedReason ?? null,
      adminNote: payment.adminNote ?? null,
      updatedAt: payment.updatedAt ?? null,
      webhookStatus: payment.webhookStatus ?? null,
    };
  }
  return Object.keys(base).length > 0 ? base : null;
}

function normalizePersistedPaymentStatus(raw: string | null | undefined): PaymentStatus {
  const s = String(raw || 'pending').toLowerCase();
  if (s === 'paid' || s === 'credited') return s;
  if (s === 'failed') return 'failed';
  if (s === 'verifying_manual') return 'verifying_manual';
  if (s === 'expired') return 'expired';
  return 'pending';
}

function pickHigherPriorityPaymentStatus(a: PaymentStatus, b: PaymentStatus): PaymentStatus {
  const rank = (s: PaymentStatus): number => {
    if (s === 'paid' || s === 'credited') return 5;
    if (s === 'failed') return 4;
    if (s === 'verifying_manual') return 3;
    if (s === 'expired') return 2;
    return 1;
  };
  return rank(b) > rank(a) ? b : a;
}

function mapSupabasePaymentRow(row: SupabasePaymentRow): PaymentRecord {
  const status = normalizePersistedPaymentStatus(row.status);
  const rawCurrency = String(row.currency || 'USD').toUpperCase();
  const currency: 'USD' | 'KHR' = rawCurrency === 'KHR' ? 'KHR' : 'USD';
  const rawProvider = String(row.provider || 'sandbox').toLowerCase();
  const provider: PaymentGatewayProvider =
    rawProvider === 'bakong' || rawProvider === 'payway' ? rawProvider : 'sandbox';
  const rawMethod = String(row.method || 'KHQR') as PaymentMethod;
  const method: PaymentMethod = ALLOWED_PAYMENT_METHODS.has(rawMethod) ? rawMethod : 'KHQR';
  const tranId = String(row.tran_id || row.unique_payment_id).trim();
  const checkoutIntent = extractCheckoutIntentFromPayload(row.webhook_payload);
  const manualMeta = extractManualMetaFromPayload(row.webhook_payload);
  const derivedWebhookStatus =
    manualMeta.webhookStatus ||
    (status === 'paid' || status === 'credited'
      ? 'verified_paid'
      : status === 'failed'
        ? 'failed'
        : status === 'verifying_manual'
          ? 'verifying_manual'
          : status === 'expired'
            ? 'expired'
            : 'awaiting_webhook');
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
    verifiedBy: row.verified_by ?? manualMeta.verifiedBy ?? null,
    referenceCode: row.reference_code ?? manualMeta.referenceCode ?? null,
    manualCaseId: row.manual_case_id ?? manualMeta.manualCaseId ?? null,
    rejectedReason: manualMeta.rejectedReason ?? null,
    adminNote: manualMeta.adminNote ?? null,
    updatedAt: row.updated_at ?? manualMeta.updatedAt ?? row.webhook_verified_at ?? row.created_at ?? null,
    planId: checkoutIntent.planId,
    billingCycle: checkoutIntent.billingCycle,
    toolSlug: checkoutIntent.toolSlug,
    webhookStatus: derivedWebhookStatus as PaymentRecord['webhookStatus'],
    webhookPayload: row.webhook_payload ?? null,
    webhookVerifiedAt: row.webhook_verified_at ?? null,
    createdAt: row.created_at || new Date().toISOString(),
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
  const mergedStatus = pickHigherPriorityPaymentStatus(existing.status, incoming.status);
  const merged: PaymentRecord = {
    ...existing,
    ...incoming,
    userName: existing.userName && existing.userName !== 'Student' ? existing.userName : incoming.userName,
    userEmail: existing.userEmail || incoming.userEmail,
    planId: existing.planId ?? incoming.planId ?? null,
    billingCycle: existing.billingCycle ?? incoming.billingCycle ?? null,
    toolSlug: existing.toolSlug ?? incoming.toolSlug ?? null,
    status: mergedStatus,
    manualCaseId: incoming.manualCaseId ?? existing.manualCaseId ?? null,
    referenceCode: incoming.referenceCode ?? existing.referenceCode ?? null,
    verifiedBy: incoming.verifiedBy ?? existing.verifiedBy ?? null,
    rejectedReason: incoming.rejectedReason ?? existing.rejectedReason ?? null,
    adminNote: incoming.adminNote ?? existing.adminNote ?? null,
    updatedAt: incoming.updatedAt ?? existing.updatedAt ?? null,
    webhookStatus:
      mergedStatus === 'paid' || mergedStatus === 'credited'
        ? existing.webhookStatus === 'verified_paid'
          ? existing.webhookStatus
          : incoming.webhookStatus
        : mergedStatus === 'verifying_manual'
          ? 'verifying_manual'
          : incoming.webhookStatus || existing.webhookStatus,
    gatewayRef: incoming.gatewayRef ?? existing.gatewayRef ?? null,
    qrMd5: incoming.qrMd5 ?? existing.qrMd5 ?? null,
    qrString: incoming.qrString ?? existing.qrString ?? null,
  };
  store.payments[idx] = merged;
  return merged;
}

function mapSupabaseManualCaseRow(
  row: SupabaseManualCaseRow,
  userHint?: { userName?: string; userEmail?: string; amountUsd?: number; currency?: 'USD' | 'KHR'; credits?: number }
): ManualVerificationCaseRecord {
  const rawReceipt = typeof row.receipt_url === 'string' ? row.receipt_url.trim() : '';
  const isDataUri = /^data:image\//i.test(rawReceipt);
  const rawStatus = String(row.status || 'open').toLowerCase();
  const status: 'open' | 'approved' | 'rejected' =
    rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'open';
  const rawProvider = String(row.provider || 'bakong').toLowerCase();
  const provider: PaymentGatewayProvider =
    rawProvider === 'bakong' || rawProvider === 'payway' ? rawProvider : 'sandbox';
  return {
    caseId: String(row.case_id || '').trim(),
    tranId: String(row.tran_id || '').trim(),
    userId: String(row.user_id || '').trim(),
    userName: userHint?.userName || 'Student',
    userEmail: userHint?.userEmail || '',
    amountUsd: userHint?.amountUsd ?? 0,
    currency: userHint?.currency || 'USD',
    credits: userHint?.credits ?? 0,
    provider,
    referenceCode: row.reference_code ?? null,
    receiptUrl: isDataUri ? null : rawReceipt || null,
    receiptImageData: isDataUri ? rawReceipt : null,
    receiptFileName: null,
    receiptMime: row.receipt_mime ?? null,
    receiptSize: typeof row.receipt_size === 'number' ? row.receipt_size : null,
    hasReceiptImage: isDataUri,
    notes: row.notes ?? null,
    status,
    reviewedBy: row.reviewed_by ?? null,
    reviewedAt: row.reviewed_at ?? null,
    rejectedReason: null,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
}

function upsertManualCaseInStore(
  store: WalletLedgerStore,
  incoming: ManualVerificationCaseRecord
): ManualVerificationCaseRecord {
  store.manualCases = store.manualCases ?? [];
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
    userName: existing.userName && existing.userName !== 'Student' ? existing.userName : incoming.userName,
    userEmail: existing.userEmail || incoming.userEmail,
    amountUsd: incoming.amountUsd > 0 ? incoming.amountUsd : existing.amountUsd,
    credits: incoming.credits > 0 ? incoming.credits : existing.credits,
    currency: incoming.currency || existing.currency,
    receiptImageData: incoming.receiptImageData || existing.receiptImageData || null,
    receiptFileName: existing.receiptFileName || incoming.receiptFileName || null,
    hasReceiptImage: Boolean(incoming.hasReceiptImage || existing.hasReceiptImage || incoming.receiptImageData || existing.receiptImageData),
    status: mergedStatus,
    reviewedBy: incoming.reviewedBy ?? existing.reviewedBy ?? null,
    reviewedAt: incoming.reviewedAt ?? existing.reviewedAt ?? null,
    rejectedReason: incoming.rejectedReason ?? existing.rejectedReason ?? null,
  };
  store.manualCases[idx] = merged;
  return merged;
}

async function mirrorManualCaseToSupabase(record: ManualVerificationCaseRecord): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
  const maxInlineReceiptLen = 2_000_000;
  const receiptUrlPayload =
    record.receiptUrl ||
    (record.receiptImageData && record.receiptImageData.length <= maxInlineReceiptLen
      ? record.receiptImageData
      : null);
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
          provider: record.provider || 'bakong',
          reference_code: record.referenceCode ?? null,
          receipt_url: receiptUrlPayload,
          receipt_mime: record.receiptMime ?? null,
          receipt_size: record.receiptSize ?? null,
          notes: record.notes ?? null,
          status: record.status,
          reviewed_by: record.reviewedBy ?? null,
          reviewed_at: record.reviewedAt ?? null,
          created_at: record.createdAt,
          updated_at: record.updatedAt,
        },
      ]),
      signal: AbortSignal.timeout(4500),
    });
  } catch {
    // Non-blocking mirror (payment.webhook_payload.manualMeta remains as backup)
  }
}

async function hydrateManualCaseFromSupabase(
  caseId: string
): Promise<ManualVerificationCaseRecord | null> {
  const supa = getSupabaseServiceEnv();
  const cleanCaseId = String(caseId || '').trim();
  if (!supa || !cleanCaseId) return null;
  const headers = {
    apikey: supa.serviceKey,
    Authorization: `Bearer ${supa.serviceKey}`,
  };
  try {
    const res = await fetch(
      `${supa.url}/rest/v1/manual_verification_cases?case_id=eq.${encodeURIComponent(cleanCaseId)}&limit=1`,
      { headers, signal: AbortSignal.timeout(4000) }
    );
    if (res.ok) {
      const rows = (await res.json()) as SupabaseManualCaseRow[];
      if (Array.isArray(rows) && rows.length > 0) {
        const row = rows[0];
        const payment = await hydratePaymentFromSupabase({ tranId: row.tran_id });
        const store = loadLedger();
        const user = store.users[row.user_id];
        const mapped = mapSupabaseManualCaseRow(row, {
          userName: payment?.userName || user?.accountName,
          userEmail: payment?.userEmail || user?.email,
          amountUsd: payment?.amountUsd,
          currency: payment?.currency,
          credits: payment?.credits,
        });
        if (payment?.rejectedReason && !mapped.rejectedReason) {
          mapped.rejectedReason = payment.rejectedReason;
        }
        const merged = upsertManualCaseInStore(store, mapped);
        saveLedger(store);
        return merged;
      }
    }
  } catch {
    // Fallback below checks payments table directly
  }

  // Fallback: synthesize manual case from authoritative Supabase payments record
  try {
    let payment: PaymentRecord | null = null;
    const directRes = await fetch(
      `${supa.url}/rest/v1/payments?manual_case_id=eq.${encodeURIComponent(cleanCaseId)}&order=created_at.desc&limit=1`,
      { headers, signal: AbortSignal.timeout(4000) }
    );
    if (directRes.ok) {
      const rows = (await directRes.json()) as SupabasePaymentRow[];
      if (Array.isArray(rows) && rows.length > 0) {
        payment = mapSupabasePaymentRow(rows[0]);
      }
    }
    if (!payment) {
      const recentRes = await fetch(
        `${supa.url}/rest/v1/payments?order=created_at.desc&limit=100`,
        { headers, signal: AbortSignal.timeout(4000) }
      );
      if (recentRes.ok) {
        const rows = (await recentRes.json()) as SupabasePaymentRow[];
        const found = rows.find((r) => {
          const meta = extractManualMetaFromPayload(r.webhook_payload);
          return r.manual_case_id === cleanCaseId || meta.manualCaseId === cleanCaseId;
        });
        if (found) payment = mapSupabasePaymentRow(found);
      }
    }
    if (!payment) return null;

    const store = loadLedger();
    const mergedPay = upsertPaymentInStore(store, payment);
    const owner = store.users[mergedPay.userId];
    const synthesizedStatus: 'open' | 'approved' | 'rejected' =
      mergedPay.status === 'paid' || mergedPay.status === 'credited'
        ? 'approved'
        : mergedPay.status === 'failed'
          ? 'rejected'
          : 'open';
    const synthesized: ManualVerificationCaseRecord = {
      caseId: cleanCaseId,
      tranId: mergedPay.tranId || mergedPay.uniquePaymentId,
      userId: mergedPay.userId,
      userName: mergedPay.userName || owner?.accountName || 'Student',
      userEmail: mergedPay.userEmail || owner?.email || '',
      amountUsd: mergedPay.amountUsd,
      currency: mergedPay.currency || 'USD',
      credits: mergedPay.credits,
      provider: mergedPay.provider || 'bakong',
      referenceCode: mergedPay.referenceCode ?? null,
      receiptUrl: null,
      receiptImageData: null,
      receiptFileName: null,
      receiptMime: null,
      receiptSize: null,
      hasReceiptImage: false,
      notes: null,
      status: synthesizedStatus,
      reviewedBy: mergedPay.verifiedBy ?? null,
      reviewedAt: mergedPay.webhookVerifiedAt ?? null,
      rejectedReason: mergedPay.rejectedReason ?? null,
      createdAt: mergedPay.createdAt,
      updatedAt: mergedPay.updatedAt || mergedPay.createdAt,
    };
    const merged = upsertManualCaseInStore(store, synthesized);
    saveLedger(store);
    return merged;
  } catch {
    return null;
  }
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
        `${supa.url}/rest/v1/profiles?id=eq.${encUser}&select=id,full_name,credit,balance,language,theme,notifications_enabled&limit=1`,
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
        language?: string | null;
        theme?: string | null;
        notifications_enabled?: boolean | null;
      }>;
      const prof = rows?.[0];
      if (prof) {
        let hasRemoteCredit = false;
        let hasRemoteBalance = false;
        if (typeof prof.credit === 'number' || (typeof prof.credit === 'string' && prof.credit !== '')) {
          const remoteCredit = Number(prof.credit);
          if (Number.isFinite(remoteCredit)) {
            user.credit = remoteCredit;
            hasRemoteCredit = true;
            dirty = true;
          }
        }
        if (typeof prof.balance === 'number' || (typeof prof.balance === 'string' && prof.balance !== '')) {
          const remoteBalance = Number(prof.balance);
          if (Number.isFinite(remoteBalance)) {
            user.balance = Math.round(remoteBalance * 100) / 100;
            hasRemoteBalance = true;
            dirty = true;
          }
        }
        if (hasRemoteCredit && !hasRemoteBalance) {
          user.balance = creditsToUsd(user.credit, getCreditPerUsd());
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
    const [payRes, alertRes, profRes, caseRes] = await Promise.all([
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
      fetch(
        `${supa.url}/rest/v1/manual_verification_cases?select=case_id,tran_id,user_id,provider,reference_code,receipt_url,receipt_mime,receipt_size,notes,status,reviewed_by,reviewed_at,created_at,updated_at&order=created_at.desc&limit=100`,
        {
          headers,
          signal: AbortSignal.timeout(4000),
        }
      ),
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

    if (caseRes.ok) {
      const remoteCases = (await caseRes.json()) as SupabaseManualCaseRow[];
      if (Array.isArray(remoteCases)) {
        for (const row of remoteCases) {
          if (!row?.case_id) continue;
          const linkedPayment = findPaymentById(store, row.tran_id);
          const mapped = mapSupabaseManualCaseRow(row, {
            userName:
              profileNames.get(row.user_id) ||
              linkedPayment?.userName ||
              store.users[row.user_id]?.accountName,
            userEmail: linkedPayment?.userEmail || store.users[row.user_id]?.email,
            amountUsd: linkedPayment?.amountUsd,
            currency: linkedPayment?.currency,
            credits: linkedPayment?.credits,
          });
          if (linkedPayment?.rejectedReason && !mapped.rejectedReason) {
            mapped.rejectedReason = linkedPayment.rejectedReason;
          }
          upsertManualCaseInStore(store, mapped);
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

export type ReconcileProviderCheckResult = {
  verified: boolean;
  status: 'PAID' | 'PENDING' | 'FAILED';
  amount?: number;
  currency?: string;
  gatewayRef?: string;
  recipientAccountId?: string | null;
  error?: string;
  raw?: Record<string, unknown>;
};

export async function reconcilePendingBakongPayments(params?: {
  userId?: string;
  maxChecks?: number;
  windowHours?: number;
  skipExpired?: boolean;
  nowMs?: number;
  providerChecker?: (p: PaymentRecord) => Promise<ReconcileProviderCheckResult>;
  onSettled?: (result: WebhookProcessResult) => Promise<void> | void;
}): Promise<{ checked: number; settled: number }> {
  const hasCustomChecker = typeof params?.providerChecker === 'function';
  if (!hasCustomChecker) {
    if (!isLiveGatewayConfigured()) {
      return { checked: 0, settled: 0 };
    }
    const readiness = getGatewayReadiness();
    if (readiness.provider === 'bakong' && !readiness.configured) {
      return { checked: 0, settled: 0 };
    }
  }

  const maxChecks = Math.max(1, Math.min(Number(params?.maxChecks ?? 5) || 5, 25));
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
      if (params?.skipExpired && p.expiresAt) {
        const expMs = Date.parse(p.expiresAt);
        if (Number.isFinite(expMs) && nowMs > expMs) return false;
      }
      if (hasCustomChecker) return true;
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
      if (hasCustomChecker) {
        const check = await params!.providerChecker!(p);
        if (check.verified && (check.status === 'PAID' || check.status === 'FAILED')) {
          res = await verifyAndSettlePayment({
            tranId: p.tranId || p.uniquePaymentId,
            md5: p.qrMd5 || undefined,
            trustedWebhookStatus: check.status === 'PAID' ? 'paid' : 'failed',
            trustedWebhookAmount: check.amount,
            trustedWebhookCurrency: check.currency,
            trustedRecipientAccountId: check.recipientAccountId ?? null,
            gatewayRef: check.gatewayRef,
            verifiedBy: 'CRON_RECONCILE',
            webhookPayload: check.raw,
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
      if (res.ok && res.code === 'CREDITED' && !res.alreadyProcessed) {
        settled += 1;
        await params?.onSettled?.(res);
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
        manualGrants: Array.isArray(parsed.manualGrants) ? parsed.manualGrants : [],
        manualCases: Array.isArray(parsed.manualCases) ? parsed.manualCases : [],
        adminActionLogs: Array.isArray(parsed.adminActionLogs) ? parsed.adminActionLogs : [],
        userNotifications: Array.isArray(parsed.userNotifications) ? parsed.userNotifications : [],
        processedEventIds:
          parsed.processedEventIds && typeof parsed.processedEventIds === 'object'
            ? parsed.processedEventIds
            : {},
        creditPerUsdOverride:
          typeof parsed.creditPerUsdOverride === 'number' && Number.isFinite(parsed.creditPerUsdOverride)
            ? parsed.creditPerUsdOverride
            : null,
        defaultCreditExpiryDaysOverride:
          typeof parsed.defaultCreditExpiryDaysOverride === 'number' &&
          Number.isFinite(parsed.defaultCreditExpiryDaysOverride)
            ? parsed.defaultCreditExpiryDaysOverride
            : null,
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
    manualGrants: [],
    manualCases: [],
    adminActionLogs: [],
    userNotifications: [],
    processedEventIds: {},
    creditPerUsdOverride: null,
    defaultCreditExpiryDaysOverride: null,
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

function ensureUserRecord(
  store: WalletLedgerStore,
  userId: string,
  defaults?: { accountName?: string | null; email?: string | null }
): WalletUserRecord {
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
    if (changed) {
      existing.updatedAt = new Date().toISOString();
      saveLedger(store);
    }
    return existing;
  }

  const now = new Date().toISOString();
  const created: WalletUserRecord = {
    userId,
    accountName: (defaults?.accountName || '').trim().slice(0, 80) || 'Student',
    email: (defaults?.email || '').trim().slice(0, 160),
    credit: 0,
    balance: 0,
    language: 'km',
    theme: 'dark',
    notificationsEnabled: true,
    plan: 'free',
    proExpiresAt: null,
    unlockedTools: [],
    createdAt: now,
    updatedAt: now,
  };
  store.users[userId] = created;
  saveLedger(store);
  return created;
}

function safePublicUser(user: WalletUserRecord) {
  return {
    userId: user.userId,
    accountName: user.accountName,
    email: user.email,
    credit: user.credit,
    balance: user.balance,
    language: user.language,
    theme: user.theme,
    notificationsEnabled: user.notificationsEnabled,
    plan: user.plan ?? 'free',
    proExpiresAt: user.proExpiresAt ?? null,
    unlockedTools: user.unlockedTools ?? [],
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
  const enrichedWebhookPayload = buildPaymentWebhookPayloadWithMeta(payment);
  const coreRow: Record<string, unknown> = {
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
    webhook_payload: enrichedWebhookPayload,
    webhook_verified_at: payment.webhookVerifiedAt,
    created_at: payment.createdAt,
  };
  const extendedRow: Record<string, unknown> = {
    ...coreRow,
    verified_by: payment.verifiedBy ?? null,
    reference_code: payment.referenceCode ?? null,
    manual_case_id: payment.manualCaseId ?? null,
    updated_at: payment.updatedAt ?? new Date().toISOString(),
  };
  const postRow = async (payloadRow: Record<string, unknown>) =>
    fetch(`${supa.url}/rest/v1/payments?on_conflict=unique_payment_id`, {
      method: 'POST',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([payloadRow]),
      signal: AbortSignal.timeout(3500),
    });
  try {
    let res = await postRow(extendedRow);
    if (!res.ok && res.status === 400) {
      let detail = '';
      try {
        detail = (await res.text()).trim().slice(0, 240);
      } catch {
        // ignore body read error
      }
      if (/PGRST204|column .* does not exist|schema cache/i.test(detail)) {
        res = await postRow(coreRow);
      } else {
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

export function getPublicToolCatalog(settings?: unknown) {
  return {
    creditPerUsd: getCreditPerUsd(),
    defaultCreditExpiryDays: getDefaultCreditExpiryDays(),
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
      createdAt: p.createdAt,
    }));

  const recentPaymentUpdates = store.payments
    .filter((p) => p.userId === params.userId && (p.status === 'paid' || p.status === 'credited' || p.status === 'failed' || p.status === 'verifying_manual'))
    .sort((a, b) => (b.updatedAt || b.webhookVerifiedAt || b.createdAt).localeCompare(a.updatedAt || a.webhookVerifiedAt || a.createdAt))
    .slice(0, 10)
    .map((p) => ({
      tranId: p.tranId || p.uniquePaymentId,
      status: p.status === 'paid' ? 'credited' : p.status,
      amountUsd: p.amountUsd,
      currency: p.currency || 'USD',
      credits: p.credits,
      verifiedBy: p.verifiedBy ?? null,
      rejectedReason: p.rejectedReason ?? null,
      manualCaseId: p.manualCaseId ?? null,
    }));

  const normalizedCallerEmail = (params.email || user.email || '').trim().toLowerCase();
  const matchedNotifications = (store.userNotifications ?? [])
    .filter(
      (n) =>
        (n.userId && n.userId === params.userId) ||
        (normalizedCallerEmail && n.userEmail && n.userEmail.trim().toLowerCase() === normalizedCallerEmail)
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    user: safePublicUser(user),
    balance: user.balance,
    balanceUsd: user.balance,
    credit: user.credit,
    credits: user.credit,
    creditPerUsd: getCreditPerUsd(),
    defaultCreditExpiryDays: getDefaultCreditExpiryDays(),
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
    unreadNotificationsCount: matchedNotifications.filter((n) => !n.isRead).length,
    recentNotifications: matchedNotifications.slice(0, 10),
  };
}

export async function getWalletSummaryAsync(params: {
  userId: string;
  page?: number;
  pageSize?: number;
  accountName?: string | null;
  email?: string | null;
}) {
  await hydrateUserWalletFromSupabase(params.userId, {
    accountName: params.accountName,
    email: params.email,
  });
  await reconcilePendingBakongPayments({ userId: params.userId, maxChecks: 3 });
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

function resolveCheckoutCatalogUsd(params: {
  planId?: unknown;
  billingCycle?: unknown;
  toolSlug?: unknown;
  requestedAmountUsd: unknown;
  currency: 'USD' | 'KHR';
}):
  | {
      ok: true;
      amount: number;
      amountUsdEquivalent: number;
      credits: number;
      planId: 'pro' | null;
      billingCycle: BillingCycle | null;
      toolSlug: string | null;
    }
  | { ok: false; status: number; code: string; error: string } {
  const rate = getCreditPerUsd();
  const rawPlanId = typeof params.planId === 'string' ? params.planId.trim().toLowerCase() : '';
  const rawCycle = typeof params.billingCycle === 'string' ? params.billingCycle.trim().toLowerCase() : '';
  const rawToolSlug = typeof params.toolSlug === 'string' ? params.toolSlug.trim() : '';

  if (rawPlanId === 'pro') {
    if (params.currency !== 'USD') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_CURRENCY',
        error: 'Pro plan checkout requires USD currency.',
      };
    }
    const billingCycle: BillingCycle = rawCycle === '1y' ? '1y' : '1m';
    const authoritativeUsd =
      billingCycle === '1y' ? DEFAULT_PRICING_VALUES.proPrice1y : DEFAULT_PRICING_VALUES.proPrice1m;
    const credits = Math.max(1, Math.round(authoritativeUsd * rate));
    return {
      ok: true,
      amount: authoritativeUsd,
      amountUsdEquivalent: authoritativeUsd,
      credits,
      planId: 'pro',
      billingCycle,
      toolSlug: null,
    };
  }

  if (rawToolSlug) {
    const tool = SERVER_TOOL_MAP.get(rawToolSlug);
    if (!tool || !tool.active || !tool.is_pro || tool.cost <= 0) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_TOOL',
        error: 'Invalid or non-billable Pro tool.',
      };
    }
    if (params.currency !== 'USD') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_CURRENCY',
        error: 'Tool checkout requires USD currency.',
      };
    }
    const authoritativeUsd =
      typeof tool.priceUsd === 'number' && tool.priceUsd > 0
        ? Math.round(tool.priceUsd * 100) / 100
        : Math.max(0.01, creditsToUsd(tool.cost, rate));
    return {
      ok: true,
      amount: authoritativeUsd,
      amountUsdEquivalent: authoritativeUsd,
      credits: Math.max(1, Math.round(authoritativeUsd * rate)),
      planId: null,
      billingCycle: null,
      toolSlug: tool.slug,
    };
  }

  const numericAmount = Number(params.requestedAmountUsd);
  if (params.currency === 'USD') {
    if (!Number.isFinite(numericAmount) || numericAmount < 0.01 || numericAmount > 10_000) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_AMOUNT',
        error: 'Amount must be between $0.01 and $10,000 USD.',
      };
    }
    const roundedAmount = Math.round(numericAmount * 100) / 100;
    return {
      ok: true,
      amount: roundedAmount,
      amountUsdEquivalent: roundedAmount,
      credits: Math.max(1, Math.round(roundedAmount * rate)),
      planId: null,
      billingCycle: null,
      toolSlug: null,
    };
  }

  if (!Number.isFinite(numericAmount) || numericAmount < 100 || numericAmount > 40_000_000) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_AMOUNT',
      error: 'Amount must be between 100 and 40,000,000 KHR.',
    };
  }
  const roundedAmount = Math.round(numericAmount);
  const amountUsdEquivalent = Math.round((roundedAmount / 4000) * 100) / 100;
  return {
    ok: true,
    amount: roundedAmount,
    amountUsdEquivalent,
    credits: Math.max(1, Math.round(amountUsdEquivalent * rate)),
    planId: null,
    billingCycle: null,
    toolSlug: null,
  };
}

export async function createPendingPayment(params: {
  userId: string;
  amountUsd: unknown;
  currency?: unknown;
  method: unknown;
  planId?: unknown;
  billingCycle?: unknown;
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
      planId?: 'pro' | null;
      billingCycle?: BillingCycle | null;
      toolSlug?: string | null;
      payment: {
        tran_id: string;
        tranId: string;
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
        billingCycle?: BillingCycle | null;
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

  const resolvedCatalog = resolveCheckoutCatalogUsd({
    planId: params.planId,
    billingCycle: params.billingCycle,
    toolSlug: params.toolSlug,
    requestedAmountUsd: params.amountUsd,
    currency,
  });
  if (!resolvedCatalog.ok) {
    return resolvedCatalog;
  }

  const roundedAmount = resolvedCatalog.amount;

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
    // Server resolves catalog USD price & credits — never trusts client pricing claims.
    const credits = resolvedCatalog.credits;
    const checkoutIntent =
      resolvedCatalog.planId || resolvedCatalog.toolSlug
        ? {
            planId: resolvedCatalog.planId,
            billingCycle: resolvedCatalog.billingCycle,
            toolSlug: resolvedCatalog.toolSlug,
          }
        : null;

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
      planId: resolvedCatalog.planId,
      billingCycle: resolvedCatalog.billingCycle,
      toolSlug: resolvedCatalog.toolSlug,
      webhookStatus: gatewayInit.configured ? 'awaiting_webhook' : 'gateway_not_configured',
      webhookPayload: checkoutIntent ? { checkoutIntent } : null,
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
      planId: payment.planId ?? null,
      billingCycle: payment.billingCycle ?? null,
      toolSlug: payment.toolSlug ?? null,
      payment: {
        tran_id: tranId,
        tranId,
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
        planId: payment.planId ?? null,
        billingCycle: payment.billingCycle ?? null,
        toolSlug: payment.toolSlug ?? null,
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
  | 'PARTIAL_PAYMENT'
  | 'UNDERPAYMENT'
  | 'OVERPAYMENT_REVIEW'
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
  diagnosticCode?: PaymentDiagnosticCode;
  paymentStatus?: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED';
  canonicalStatus?: 'PENDING' | 'VERIFYING_MANUAL' | 'CREDITED' | 'FAILED' | 'EXPIRED';
  verifiedBy?: string | null;
  retryOrManual?: boolean;
  guidance?: string | null;
  case_id?: string | null;
  has_receipt_image?: boolean;
  rejectedReason?: string | null;
  referenceCode?: string | null;
  alreadyProcessed?: boolean;
  missingEnvVars?: string[];
  tran_id?: string;
  md5?: string | null;
  message: string;
  verificationError?: string | null;
  unavailable?: boolean;
  retryAfterMs?: number;
  mismatchReason?: 'amount_mismatch' | 'currency_mismatch' | 'recipient_mismatch' | 'underpayment' | 'overpayment' | null;
  payment?: PaymentRecord;
  balance?: number;
  balanceUsd?: number;
  credit?: number;
  credits?: number;
  creditsAdded?: number;
  unlockedPlan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  unlockedToolSlug?: string | null;
  alert?: AdminAlertRecord;
  notification?: UserNotificationRecord | null;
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
  suppressUserNotification?: boolean;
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
  let gatewayUnavailable = false;
  let gatewayRetryAfterMs: number | undefined;

  // Step 2: If payment is still pending (or awaiting manual verification) and a live gateway is selected, verify server-to-server.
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
      verificationError = check.error || 'Unable to verify payment with gateway right now.';
      gatewayUnavailable = Boolean(check.unavailable);
      gatewayRetryAfterMs = check.retryAfterMs;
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
    const cleanEventId = typeof params.eventId === 'string' && params.eventId.trim() ? params.eventId.trim() : null;
    const cleanRefCode =
      typeof params.referenceCode === 'string' && params.referenceCode.trim()
        ? params.referenceCode.trim()
        : null;
    const cleanVerifiedBy =
      typeof params.verifiedBy === 'string' && params.verifiedBy.trim()
        ? params.verifiedBy.trim()
        : 'WEBHOOK';
    const providerKey = String(payment.provider || 'bakong').toLowerCase();
    const eventLedgerKey = cleanEventId ? `${providerKey}:${cleanEventId}` : null;

    if (eventLedgerKey && store.processedEventIds?.[eventLedgerKey]) {
      return {
        ok: true,
        status: 200,
        code: 'DUPLICATE_BLOCKED',
        diagnosticCode: payment.status === 'failed' ? 'FAILED' : 'ALREADY_CREDITED',
        paymentStatus: payment.status === 'failed' ? 'FAILED' : 'PAID',
        canonicalStatus: payment.status === 'failed' ? 'FAILED' : 'CREDITED',
        verifiedBy: payment.verifiedBy ?? null,
        alreadyProcessed: true,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        message: 'Duplicate webhook event_id ignored safely.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
      };
    }

    // Idempotency guard: already PAID/CREDITED or FAILED -> return 200 without double-crediting.
    if (payment.status === 'paid' || payment.status === 'credited' || payment.status === 'failed') {
      const isAlreadyCredited = payment.status === 'paid' || payment.status === 'credited';
      let duplicateAlert: AdminAlertRecord | undefined;
      if (params.logDuplicateAlert === true) {
        const alreadyHasDupAlert = store.alerts.some(
          (a) => a.type === 'webhook_duplicate' && a.paymentId === canonicalTranId
        );
        if (!alreadyHasDupAlert) {
          duplicateAlert = {
            id: crypto.randomUUID(),
            type: 'webhook_duplicate',
            paymentId: canonicalTranId,
            userId: payment.userId,
            userName: user.accountName,
            message: `Duplicate callback blocked for ${canonicalTranId} (already ${payment.status}).`,
            isRead: true,
            createdAt: now,
          };
          payment.webhookStatus = 'duplicate_blocked';
          store.alerts.unshift(duplicateAlert);
          if (store.alerts.length > 200) store.alerts.length = 200;
          saveLedger(store);
          await mirrorAlertToSupabase(duplicateAlert);
        }
      }

      return {
        ok: true,
        status: 200,
        code: 'DUPLICATE_BLOCKED',
        diagnosticCode: isAlreadyCredited ? 'ALREADY_CREDITED' : 'FAILED',
        paymentStatus: isAlreadyCredited ? 'PAID' : 'FAILED',
        canonicalStatus: isAlreadyCredited ? 'CREDITED' : 'FAILED',
        verifiedBy: payment.verifiedBy ?? null,
        rejectedReason: payment.rejectedReason ?? null,
        case_id: payment.manualCaseId ?? null,
        alreadyProcessed: true,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        message: isAlreadyCredited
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

    // Cross-record idempotency by unique md5 or gatewayRef (Bakong transaction hash)
    const localConflict = store.payments.some(
      (other) =>
        other.status === 'paid' &&
        (other.tranId || other.uniquePaymentId) !== canonicalTranId &&
        ((effectiveMd5 && other.qrMd5 === effectiveMd5) ||
          (gatewayRef && other.gatewayRef && other.gatewayRef === gatewayRef))
    );
    if (gatewayVerifiedStatus === 'paid' && (localConflict || remoteConflict)) {
      let duplicateAlert: AdminAlertRecord | undefined;
      if (params.logDuplicateAlert === true) {
        const alreadyHasDupAlert = store.alerts.some(
          (a) => a.type === 'webhook_duplicate' && a.paymentId === canonicalTranId
        );
        if (!alreadyHasDupAlert) {
          duplicateAlert = {
            id: crypto.randomUUID(),
            type: 'webhook_duplicate',
            paymentId: canonicalTranId,
            userId: payment.userId,
            userName: user.accountName,
            message: `Duplicate transaction (md5/hash) blocked for ${canonicalTranId}.`,
            isRead: true,
            createdAt: now,
          };
          payment.webhookStatus = 'duplicate_blocked';
          store.alerts.unshift(duplicateAlert);
          if (store.alerts.length > 200) store.alerts.length = 200;
          saveLedger(store);
          await mirrorAlertToSupabase(duplicateAlert);
        }
      }

      return {
        ok: true,
        status: 200,
        code: 'DUPLICATE_BLOCKED',
        diagnosticCode: 'ALREADY_CREDITED',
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
        alert: duplicateAlert,
      };
    }

    // Check expiration if still awaiting payment
    if (
      (!gatewayVerifiedStatus || gatewayVerifiedStatus === 'pending') &&
      payment.status !== 'verifying_manual' &&
      payment.expiresAt &&
      Date.now() > Date.parse(payment.expiresAt)
    ) {
      return {
        ok: true,
        status: 200,
        code: 'EXPIRED',
        diagnosticCode: 'EXPIRED',
        paymentStatus: 'EXPIRED',
        canonicalStatus: 'EXPIRED',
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

    // Still pending at gateway (or awaiting manual verification / signed webhook)
    if (!gatewayVerifiedStatus || gatewayVerifiedStatus === 'pending') {
      if (payment.status === 'verifying_manual') {
        const linkedCase = (store.manualCases ?? []).find(
          (c) => (payment.manualCaseId && c.caseId === payment.manualCaseId) || c.tranId === canonicalTranId
        );
        return {
          ok: true,
          status: 200,
          code: 'VERIFYING_MANUAL',
          diagnosticCode: 'PENDING',
          paymentStatus: 'PENDING',
          canonicalStatus: 'VERIFYING_MANUAL',
          case_id: payment.manualCaseId ?? linkedCase?.caseId ?? null,
          has_receipt_image: Boolean(linkedCase?.hasReceiptImage),
          referenceCode: payment.referenceCode ?? linkedCase?.referenceCode ?? null,
          alreadyProcessed: false,
          tran_id: canonicalTranId,
          md5: effectiveMd5,
          message: 'Your receipt is under manual verification by an administrator.',
          guidance: 'Our team is verifying your transfer receipt and will credit your account shortly.',
          payment,
          balance: user.balance,
          balanceUsd: user.balance,
          credit: user.credit,
          credits: user.credit,
          creditsAdded: 0,
        };
      }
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
        paymentStatus: 'PENDING',
        canonicalStatus: 'PENDING',
        retryOrManual: true,
        guidance: 'Still awaiting confirmation from bank. Wait a few seconds and retry, or submit your receipt for manual verification.',
        alreadyProcessed: false,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        message:
          verificationError ||
          (gatewayNotFound
            ? bakongDetailParts.join(' ')
            : 'Payment is still pending confirmation.'),
        verificationError,
        ...(gatewayUnavailable ? { unavailable: true } : {}),
        ...(typeof gatewayRetryAfterMs === 'number' && gatewayRetryAfterMs > 0
          ? { retryAfterMs: gatewayRetryAfterMs }
          : {}),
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

      const preservedCheckoutIntent =
        payment.planId || payment.toolSlug
          ? {
              planId: payment.planId ?? null,
              billingCycle: payment.billingCycle ?? null,
              toolSlug: payment.toolSlug ?? null,
            }
          : extractCheckoutIntentFromPayload(payment.webhookPayload);
      const hasCheckoutIntent = Boolean(preservedCheckoutIntent.planId || preservedCheckoutIntent.toolSlug);

      if (!amountCheck.ok) {
        const mismatchReason = amountCheck.reason;
        const mismatchKind = amountCheck.mismatchKind;
        payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;

        if (mismatchKind === 'underpayment') {
          payment.webhookStatus = 'partial_underpayment';
          payment.webhookPayload = {
            ...(payment.webhookPayload ?? {}),
            ...(rawGatewayPayload ?? {}),
            ...(hasCheckoutIntent ? { checkoutIntent: preservedCheckoutIntent } : {}),
            mismatchKind: 'underpayment',
            paidAmount: gatewayPaidAmount ?? null,
            expectedAmount: payment.amountUsd,
          };
          const partialAlert: AdminAlertRecord = {
            id: crypto.randomUUID(),
            type: 'payment_failed',
            paymentId: canonicalTranId,
            userId: payment.userId,
            userName: user.accountName,
            message: `[UNDERPAYMENT] Payment ${canonicalTranId}: paid ${gatewayPaidAmount ?? 0} ${actualCurrency} < expected ${payment.amountUsd} ${expectedCurrency}. Order remains pending.`,
            isRead: false,
            createdAt: now,
          };
          store.alerts.unshift(partialAlert);
          if (store.alerts.length > 200) store.alerts.length = 200;
          saveLedger(store);
          await mirrorPaymentToSupabase(payment);
          await mirrorAlertToSupabase(partialAlert);
          void pushSystemAndTelegramAlert({
            category: 'payment',
            severity: 'warning',
            title: `Underpayment on ${canonicalTranId}`,
            message: partialAlert.message,
            userEmail: payment.userEmail || undefined,
            userName: user.accountName,
            source: 'Payment Settlement',
            dedupeKey: `underpay:${canonicalTranId}`,
            dedupeWindowMs: 30_000,
          });
          return {
            ok: true,
            status: 200,
            code: 'PENDING',
            diagnosticCode: 'PARTIAL_PAYMENT',
            paymentStatus: 'PENDING',
            alreadyProcessed: false,
            tran_id: canonicalTranId,
            md5: effectiveMd5,
            mismatchReason: 'underpayment',
            message: `Partial underpayment detected (${gatewayPaidAmount ?? 0} vs expected ${payment.amountUsd} ${expectedCurrency}). Order stays pending without unlock.`,
            payment,
            balance: user.balance,
            balanceUsd: user.balance,
            credit: user.credit,
            credits: user.credit,
            creditsAdded: 0,
            alert: partialAlert,
          };
        }

        if (mismatchKind === 'overpayment') {
          payment.status = 'failed';
          payment.webhookStatus = 'overpaid_review';
          payment.webhookVerifiedAt = now;
          payment.webhookPayload = {
            ...(payment.webhookPayload ?? {}),
            ...(rawGatewayPayload ?? {}),
            ...(hasCheckoutIntent ? { checkoutIntent: preservedCheckoutIntent } : {}),
            overpaidReview: true,
            mismatchKind: 'overpayment',
            paidAmount: gatewayPaidAmount ?? null,
            expectedAmount: payment.amountUsd,
          };
          const overpayAlert: AdminAlertRecord = {
            id: crypto.randomUUID(),
            type: 'payment_failed',
            paymentId: canonicalTranId,
            userId: payment.userId,
            userName: user.accountName,
            message: `[OVERPAYMENT_REVIEW] Payment ${canonicalTranId}: paid ${gatewayPaidAmount ?? 0} ${actualCurrency} > expected ${payment.amountUsd} ${expectedCurrency}. Held for admin review.`,
            isRead: false,
            createdAt: now,
          };
          store.alerts.unshift(overpayAlert);
          if (store.alerts.length > 200) store.alerts.length = 200;
          saveLedger(store);
          await mirrorPaymentToSupabase(payment);
          await mirrorAlertToSupabase(overpayAlert);
          void pushSystemAndTelegramAlert({
            category: 'payment',
            severity: 'warning',
            title: `Overpayment Review Needed (${canonicalTranId})`,
            message: overpayAlert.message,
            userEmail: payment.userEmail || undefined,
            userName: user.accountName,
            source: 'Payment Settlement',
            dedupeKey: `overpay:${canonicalTranId}`,
            dedupeWindowMs: 30_000,
          });
          return {
            ok: true,
            status: 200,
            code: 'FAILED_RECORDED',
            diagnosticCode: 'OVERPAYMENT_REVIEW',
            paymentStatus: 'FAILED',
            alreadyProcessed: false,
            tran_id: canonicalTranId,
            md5: effectiveMd5,
            mismatchReason: 'overpayment',
            message: `Overpayment detected (${gatewayPaidAmount ?? 0} vs expected ${payment.amountUsd} ${expectedCurrency}). Flagged for admin review before crediting.`,
            payment,
            balance: user.balance,
            balanceUsd: user.balance,
            credit: user.credit,
            credits: user.credit,
            creditsAdded: 0,
            alert: overpayAlert,
          };
        }

        payment.status = 'failed';
        payment.webhookStatus = mismatchReason;
        payment.webhookVerifiedAt = now;
        payment.webhookPayload = {
          ...(rawGatewayPayload ?? {}),
          ...(hasCheckoutIntent ? { checkoutIntent: preservedCheckoutIntent } : {}),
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

    const checkoutIntent =
      payment.planId || payment.toolSlug
        ? {
            planId: payment.planId ?? null,
            billingCycle: payment.billingCycle ?? null,
            toolSlug: payment.toolSlug ?? null,
          }
        : extractCheckoutIntentFromPayload(payment.webhookPayload);
    const hasIntent = Boolean(checkoutIntent.planId || checkoutIntent.toolSlug);

    payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
    payment.webhookPayload = {
      status: gatewayVerifiedStatus,
      gateway_ref: payment.gatewayRef,
      received_at: now,
      ...(hasIntent ? { checkoutIntent } : {}),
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

        let unlockInfo: {
          unlockedPlan?: 'free' | 'pro';
          proExpiresAt?: string | null;
          unlockedToolSlug?: string | null;
        } = {};
        if (!isDup) {
          unlockInfo = await applyCheckoutEntitlementUnlock({
            user,
            payment,
            intent: checkoutIntent,
          });
          // Resolve any prior pending/manual alerts for this payment to keep the bell calm
          for (const existingAlert of store.alerts) {
            if (existingAlert.paymentId === canonicalTranId) {
              existingAlert.isRead = true;
            }
          }
          if (!params.suppressUserNotification) {
            const addedCr = rpc.creditsAdded ?? payment.credits;
            const amountText =
              payment.currency === 'KHR'
                ? `${payment.amountUsd.toLocaleString()} KHR`
                : `$${payment.amountUsd.toFixed(2)}`;
            store.userNotifications = store.userNotifications ?? [];
            const alreadyNotified = store.userNotifications.some(
              (n) => n.tranId === canonicalTranId && n.status === 'success'
            );
            if (!alreadyNotified) {
              store.userNotifications.unshift({
                id: crypto.randomUUID(),
                userId: payment.userId,
                userEmail: (payment.userEmail || user.email || '').trim().toLowerCase(),
                userName: user.accountName || payment.userName || 'Student',
                tranId: canonicalTranId,
                status: 'success',
                amountUsd: payment.currency === 'KHR' ? Math.round((payment.amountUsd / 4000) * 100) / 100 : payment.amountUsd,
                currency: payment.currency || 'USD',
                credits: addedCr,
                title: 'ការទូទាត់ត្រូវបានបញ្ជាក់ជោគជ័យ (Payment Confirmed)',
                message: `ការទូទាត់ចំនួន ${amountText} សម្រាប់លេខបញ្ជាទិញ ${canonicalTranId} បានជោគជ័យ (+${addedCr} Credit)។`,
                verifiedBy: cleanVerifiedBy,
                senderEmail: null,
                isRead: false,
                createdAt: now,
              });
              if (store.userNotifications.length > 300) store.userNotifications.length = 300;
            }
          }
        }

        let duplicateAlert: AdminAlertRecord | undefined;
        if (isDup && rpc.needsDuplicateAlert && params.logDuplicateAlert === true) {
          const alreadyHasDup = store.alerts.some(
            (a) => a.type === 'webhook_duplicate' && a.paymentId === canonicalTranId
          );
          if (!alreadyHasDup) {
            duplicateAlert = {
              id: crypto.randomUUID(),
              type: 'webhook_duplicate',
              paymentId: canonicalTranId,
              userId: payment.userId,
              userName: user.accountName,
              message: `Duplicate callback blocked for ${canonicalTranId} (23505/ALREADY_PAID).`,
              isRead: true,
              createdAt: now,
            };
            store.alerts.unshift(duplicateAlert);
            if (store.alerts.length > 200) store.alerts.length = 200;
            await mirrorAlertToSupabase(duplicateAlert);
          }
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
          ...unlockInfo,
          ...(duplicateAlert ? { alert: duplicateAlert } : {}),
        };
      }
    }

    payment.status = 'paid';
    payment.verifiedBy = cleanVerifiedBy;
    if (cleanEventId) payment.eventId = cleanEventId;
    if (cleanRefCode || gatewayRef) {
      payment.referenceCode = cleanRefCode || gatewayRef || payment.referenceCode || null;
    }
    payment.updatedAt = now;
    payment.webhookStatus = 'verified_paid';
    user.credit += payment.credits;
    user.balance = creditsToUsd(user.credit, rate);
    user.updatedAt = now;

    if (eventLedgerKey) {
      store.processedEventIds = store.processedEventIds || {};
      store.processedEventIds[eventLedgerKey] = {
        tranId: canonicalTranId,
        provider: providerKey,
        createdAt: now,
      };
    }

    // Auto-approve any open manual verification cases for this payment
    if (Array.isArray(store.manualCases)) {
      for (const mc of store.manualCases) {
        if (mc.tranId === canonicalTranId && mc.status === 'open') {
          mc.status = 'approved';
          mc.reviewedBy = cleanVerifiedBy;
          mc.reviewedAt = now;
          mc.updatedAt = now;
        }
      }
    }

    const unlockInfo = await applyCheckoutEntitlementUnlock({
      user,
      payment,
      intent: checkoutIntent,
    });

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

    // Calm alert flooding: resolve prior unread alerts for this payment, and avoid duplicate success alerts
    for (const existingAlert of store.alerts) {
      if (existingAlert.paymentId === canonicalTranId) {
        existingAlert.isRead = true;
      }
    }
    const isAdminInitiatedConfirm =
      cleanVerifiedBy === 'ADMIN_MANUAL_CONFIRM' || cleanVerifiedBy === 'ADMIN_MANUAL_APPROVE';
    const hasExistingSuccessAlert = store.alerts.some(
      (a) => a.type === 'payment_success' && a.paymentId === canonicalTranId
    );
    let successAlert: AdminAlertRecord | undefined;
    if (!hasExistingSuccessAlert) {
      successAlert = {
        id: crypto.randomUUID(),
        type: 'payment_success',
        paymentId: canonicalTranId,
        userId: user.userId,
        userName: user.accountName,
        message: `${user.accountName} paid ${amountLabel} (+${payment.credits} Credit) via ${payment.method}.`,
        isRead: isAdminInitiatedConfirm,
        createdAt: now,
      };
      store.alerts.unshift(successAlert);
      if (store.alerts.length > 200) store.alerts.length = 200;
    }

    if (!params.suppressUserNotification) {
      store.userNotifications = store.userNotifications ?? [];
      const alreadyNotified = store.userNotifications.some(
        (n) => n.tranId === canonicalTranId && n.status === 'success'
      );
      if (!alreadyNotified) {
        store.userNotifications.unshift({
          id: crypto.randomUUID(),
          userId: payment.userId,
          userEmail: (payment.userEmail || user.email || '').trim().toLowerCase(),
          userName: user.accountName || payment.userName || 'Student',
          tranId: canonicalTranId,
          status: 'success',
          amountUsd: tx.amountUsd,
          currency: payment.currency || 'USD',
          credits: payment.credits,
          title: 'ការទូទាត់ត្រូវបានបញ្ជាក់ជោគជ័យ (Payment Confirmed)',
          message: `ការទូទាត់ចំនួន ${amountLabel} សម្រាប់លេខបញ្ជាទិញ ${canonicalTranId} បានជោគជ័យ (+${payment.credits} Credit)។`,
          verifiedBy: cleanVerifiedBy,
          senderEmail: null,
          isRead: false,
          createdAt: now,
        });
        if (store.userNotifications.length > 300) store.userNotifications.length = 300;
      }
    }

    saveLedger(store);
    await Promise.all([
      mirrorProfileToSupabase(user),
      mirrorTransactionToSupabase(tx),
      mirrorPaymentToSupabase(payment),
      ...(successAlert ? [mirrorAlertToSupabase(successAlert)] : []),
    ]);

    return {
      ok: true,
      status: 200,
      code: 'CREDITED',
      diagnosticCode: 'PAID',
      paymentStatus: 'PAID',
      canonicalStatus: 'CREDITED',
      verifiedBy: cleanVerifiedBy,
      referenceCode: payment.referenceCode ?? null,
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
      ...unlockInfo,
      ...(successAlert ? { alert: successAlert } : {}),
    };
  });
}

async function applyCheckoutEntitlementUnlock(params: {
  user: WalletUserRecord;
  payment: PaymentRecord;
  intent: {
    planId: 'pro' | null;
    billingCycle: BillingCycle | null;
    toolSlug: string | null;
  };
}): Promise<{
  unlockedPlan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  unlockedToolSlug?: string | null;
}> {
  const { user, payment, intent } = params;
  let unlockedPlan: 'free' | 'pro' | undefined;
  let proExpiresAt: string | null | undefined;
  let unlockedToolSlug: string | null | undefined;

  if (intent.planId === 'pro') {
    const cycle: BillingCycle = intent.billingCycle === '1y' ? '1y' : '1m';
    const nextExpiry = computeProExpiryIso(cycle, new Date(), user.proExpiresAt);
    user.plan = 'pro';
    user.proExpiresAt = nextExpiry;
    unlockedPlan = 'pro';
    proExpiresAt = nextExpiry;
  }

  if (intent.toolSlug) {
    const nextSet = new Set(user.unlockedTools ?? []);
    nextSet.add(intent.toolSlug);
    user.unlockedTools = Array.from(nextSet);
    unlockedToolSlug = intent.toolSlug;
  }

  const supa = getSupabaseServiceEnv();
  if (supa) {
    try {
      if (intent.planId === 'pro' && proExpiresAt) {
        await fetch(`${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.userId)}`, {
          method: 'PATCH',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({
            plan: 'pro',
            pro_expires_at: proExpiresAt,
          }),
          signal: AbortSignal.timeout(3500),
        });
      }

      if (intent.planId === 'pro' || intent.toolSlug) {
        const cycle: BillingCycle | null =
          intent.planId === 'pro' ? (intent.billingCycle === '1y' ? '1y' : '1m') : null;
        await fetch(`${supa.url}/rest/v1/purchases`, {
          method: 'POST',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({
            user_id: user.userId,
            item_type: intent.planId === 'pro' ? 'plan' : 'tool',
            item_id: intent.planId === 'pro' ? 'pro' : intent.toolSlug,
            amount: payment.amountUsd,
            currency: payment.currency || 'USD',
            payment_method: payment.method === 'Visa' ? 'card' : 'qr',
            status: 'completed',
            billing_cycle: cycle,
            plan_months: cycle ? (cycle === '1y' ? 12 : 1) : null,
            expires_at: proExpiresAt ?? null,
          }),
          signal: AbortSignal.timeout(3500),
        });
      }
    } catch {
      // Non-blocking Supabase profile/purchase mirror
    }
  }

  void pushSystemAndTelegramAlert({
    category: 'payment',
    severity: 'info',
    title:
      intent.planId === 'pro'
        ? `Pro Plan Activated (${payment.amountUsd} ${payment.currency || 'USD'})`
        : intent.toolSlug
          ? `Tool Unlocked (${intent.toolSlug})`
          : `Payment Verified (${payment.amountUsd} ${payment.currency || 'USD'})`,
    message: `${user.accountName} (${payment.tranId || payment.uniquePaymentId}) paid $${payment.amountUsd.toFixed(2)} via ${payment.method}.`,
    userEmail: payment.userEmail || user.email || undefined,
    userName: user.accountName,
    source: 'Auto Payment Verification',
    dedupeKey: `paid:${payment.tranId || payment.uniquePaymentId}`,
    dedupeWindowMs: 60_000,
  });

  return {
    ...(unlockedPlan ? { unlockedPlan, proExpiresAt: proExpiresAt ?? null } : {}),
    ...(unlockedToolSlug ? { unlockedToolSlug } : {}),
  };
}

export async function processVerifiedPaymentWebhook(payload: {
  tran_id?: string;
  tranId?: string;
  unique_payment_id?: string;
  uniquePaymentId?: string;
  status?: string;
  amount_usd?: number;
  amount?: number;
  paidAmountUsd?: number;
  currency?: string;
  paidCurrency?: string;
  gateway_ref?: string;
  referenceCode?: string;
  eventId?: string;
  verifiedBy?: string;
  trustedSignature?: boolean;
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

  return verifyAndSettlePayment({
    tranId,
    trustedWebhookStatus: normalizedStatus,
    trustedWebhookAmount: rawAmount !== undefined ? Number(rawAmount) : undefined,
    trustedWebhookCurrency: payload.paidCurrency ?? payload.currency,
    gatewayRef: payload.gateway_ref ?? payload.referenceCode,
    referenceCode: payload.referenceCode,
    eventId: payload.eventId,
    verifiedBy: payload.verifiedBy ?? 'WEBHOOK',
    allowGatewayQuery: false,
    logDuplicateAlert: true,
  });
}

export async function creditOnce(params: {
  tranId: string;
  md5?: string;
  paidAmount?: number;
  paidCurrency?: string;
  gatewayRef?: string | null;
  referenceCode?: string | null;
  eventId?: string | null;
  verifiedBy?: string | null;
  verifiedStatus?: 'PAID' | 'FAILED';
  webhookPayload?: Record<string, unknown>;
  trustedRecipientAccountId?: string | null;
  allowGatewayQuery?: boolean;
  logDuplicateAlert?: boolean;
}): Promise<WebhookProcessResult> {
  return verifyAndSettlePayment({
    tranId: params.tranId,
    md5: params.md5,
    trustedWebhookStatus: params.verifiedStatus === 'FAILED' ? 'failed' : 'paid',
    trustedWebhookAmount: params.paidAmount,
    trustedWebhookCurrency: params.paidCurrency,
    trustedRecipientAccountId: params.trustedRecipientAccountId ?? null,
    gatewayRef: params.gatewayRef ?? params.referenceCode ?? undefined,
    referenceCode: params.referenceCode ?? params.gatewayRef ?? undefined,
    eventId: params.eventId ?? undefined,
    verifiedBy: params.verifiedBy ?? 'WEBHOOK',
    webhookPayload: params.webhookPayload,
    allowGatewayQuery: params.allowGatewayQuery ?? false,
    logDuplicateAlert: params.logDuplicateAlert,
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

export function getServerToolBySlug(
  slug: string | null | undefined,
  settings?: unknown
): ServerToolDefinition | null {
  const cleanSlug = typeof slug === 'string' ? slug.trim() : '';
  if (!cleanSlug) return null;
  const base = SERVER_TOOL_MAP.get(cleanSlug);

  const settingsObj =
    settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : null;
  const overrides =
    settingsObj?.toolPlanOverrides && typeof settingsObj.toolPlanOverrides === 'object'
      ? (settingsObj.toolPlanOverrides as Record<string, { is_pro?: boolean; price?: number; cost?: number }>)
      : null;
  const override = overrides?.[cleanSlug];
  if (!base) {
    if (!override || !override.is_pro) return null;
    const customCost =
      typeof override.cost === 'number' && Number.isFinite(override.cost) && override.cost > 0
        ? Math.round(override.cost)
        : 1;
    const customPrice =
      typeof override.price === 'number' && Number.isFinite(override.price) && override.price > 0
        ? Math.round(override.price * 100) / 100
        : Math.round((customCost / getCreditPerUsd()) * 100) / 100;
    return {
      slug: cleanSlug,
      name: cleanSlug,
      description: '',
      is_pro: true,
      cost: customCost,
      priceUsd: customPrice,
      active: true,
      route: `/tools/${cleanSlug}`,
    };
  }
  if (!override || typeof override.is_pro !== 'boolean') {
    return base;
  }
  const resolvedCost = override.is_pro
    ? typeof override.cost === 'number' && Number.isFinite(override.cost) && override.cost >= 0
      ? Math.round(override.cost)
      : base.cost > 0
        ? base.cost
        : 1
    : 0;
  return {
    ...base,
    is_pro: override.is_pro,
    priceUsd:
      override.is_pro && typeof override.price === 'number' && Number.isFinite(override.price)
        ? override.price
        : override.is_pro
          ? base.priceUsd ?? Math.round((resolvedCost / getCreditPerUsd()) * 100) / 100
          : 0,
    cost: resolvedCost,
  };
}

export async function checkUserProCreditsForTool(params: {
  userId?: string | null;
  toolSlug: string | null | undefined;
  accountName?: string | null;
  email?: string | null;
  settings?: unknown;
}): Promise<
  | {
      ok: true;
      requiresCredits: boolean;
      tool: ServerToolDefinition | null;
      credit: number;
      balance: number;
    }
  | {
      ok: false;
      status: number;
      code: string;
      error: string;
      required?: number;
      credit?: number;
      balance?: number;
      toolName?: string;
      toolSlug?: string;
    }
> {
  const slug = typeof params.toolSlug === 'string' ? params.toolSlug.trim() : '';
  const tool = getServerToolBySlug(slug, params.settings);
  if (!tool || !tool.active || !tool.is_pro || tool.cost <= 0) {
    return {
      ok: true,
      requiresCredits: false,
      tool,
      credit: 0,
      balance: 0,
    };
  }

  const userId = typeof params.userId === 'string' ? params.userId.trim() : '';
  if (!userId) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      error: 'Please log in to use Pro AI tools.',
      required: tool.cost,
      credit: 0,
      balance: 0,
      toolName: tool.name,
      toolSlug: tool.slug,
    };
  }

  await hydrateUserWalletFromSupabase(userId, {
    accountName: params.accountName,
    email: params.email,
  });
  const store = loadLedger();
  const user = ensureUserRecord(store, userId, {
    accountName: params.accountName,
    email: params.email,
  });

  if (user.credit < tool.cost) {
    return {
      ok: false,
      status: 409,
      code: 'INSUFFICIENT_CREDIT',
      error: `Not enough credit. ${tool.cost} Credit required, ${user.credit} available.`,
      required: tool.cost,
      credit: user.credit,
      balance: user.balance,
      toolName: tool.name,
      toolSlug: tool.slug,
    };
  }

  return {
    ok: true,
    requiresCredits: true,
    tool,
    credit: user.credit,
    balance: user.balance,
  };
}

export async function consumeProToolAtomically(params: {
  userId: string;
  toolSlug: string;
  accountName?: string | null;
  email?: string | null;
  settings?: unknown;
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
    const store = loadLedger();
    const user = ensureUserRecord(store, params.userId, {
      accountName: params.accountName,
      email: params.email,
    });
    const rate = getCreditPerUsd();

    if (!tool.is_pro || tool.cost <= 0) {
      return {
        ok: true,
        tool,
        charged: 0,
        balance: user.balance,
        credit: user.credit,
        creditPerUsd: rate,
        transaction: null,
      };
    }

    // Atomic check-before-deduct (prevents negative balances and double spending under concurrency).
    if (user.credit < tool.cost) {
      return {
        ok: false,
        status: 409,
        code: 'INSUFFICIENT_CREDIT',
        error: `Not enough credit. ${tool.cost} Credit required, ${user.credit} available.`,
        required: tool.cost,
        balance: user.balance,
        credit: user.credit,
        toolName: tool.name,
      };
    }

    const now = new Date().toISOString();
    user.credit -= tool.cost;
    user.balance = creditsToUsd(user.credit, rate);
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

export interface DecodedManualReceiptImage {
  buffer: Buffer;
  mime: string;
  fileName: string;
}

const MAX_MANUAL_RECEIPT_BYTES = 5 * 1024 * 1024;
const ALLOWED_RECEIPT_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

function detectImageMagicMime(buffer: Buffer): string | null {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 6 &&
    (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a')
  ) {
    return 'image/gif';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function isBlockedReceiptHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  if (host === '127.0.0.1' || host.startsWith('127.') || host === '0.0.0.0') return true;
  if (host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.')) return true;
  const m = host.match(/^172\.(\d+)\./);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function sanitizeReceiptFileName(rawName: unknown, mime: string): string {
  const base = path.basename(String(rawName || 'receipt').replace(/\\/g, '/')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = mime === 'image/png' ? 'png' : mime === 'image/gif' ? 'gif' : mime === 'image/webp' ? 'webp' : 'jpg';
  if (!base || base === '.' || base === '..') return `receipt.${ext}`;
  return base.slice(0, 80);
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
      receiptFileName: string | null;
      receiptMimeType: string | null;
      receiptSizeBytes: number | null;
      notes: string | null;
      decodedImage: DecodedManualReceiptImage | null;
    }
  | { ok: false; status: number; code: string; error: string } {
  const referenceCode =
    typeof input.referenceCode === 'string' && input.referenceCode.trim()
      ? sanitizeText(input.referenceCode, 100)
      : null;
  const receiptUrlRaw =
    typeof input.receiptUrl === 'string' && input.receiptUrl.trim() ? input.receiptUrl.trim() : null;
  const receiptImageDataRaw =
    typeof input.receiptImageData === 'string' && input.receiptImageData.trim()
      ? input.receiptImageData.trim()
      : null;
  const notes =
    typeof input.notes === 'string' && input.notes.trim() ? sanitizeText(input.notes, 300) : null;

  if (!referenceCode && !receiptUrlRaw && !receiptImageDataRaw) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_MANUAL_RECEIPT',
      error: 'Please enter a bank reference code, receipt image, or receipt URL.',
    };
  }

  let validatedUrl: string | null = null;
  if (receiptUrlRaw) {
    let parsed: URL;
    try {
      parsed = new URL(receiptUrlRaw);
    } catch {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_URL',
        error: 'Receipt URL must be a valid https:// or http:// link.',
      };
    }
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || isBlockedReceiptHostname(parsed.hostname)) {
      return {
        ok: false,
        status: 400,
        code: 'UNSAFE_RECEIPT_URL',
        error: 'Unsafe or private network receipt URL is not allowed.',
      };
    }
    if (/\.(svg|exe|bat|cmd|sh|js|html|htm)(\?|#|$)/i.test(parsed.pathname)) {
      return {
        ok: false,
        status: 400,
        code: 'UNSUPPORTED_RECEIPT_TYPE',
        error: 'Unsupported file type in receipt URL.',
      };
    }
    validatedUrl = parsed.toString();
  }

  const rawMime =
    typeof input.receiptMimeType === 'string' && input.receiptMimeType.trim()
      ? input.receiptMimeType.trim().toLowerCase()
      : null;
  if (rawMime && !ALLOWED_RECEIPT_MIME_TYPES.has(rawMime)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_RECEIPT_MIME',
      error: 'Receipt must be a PNG, JPEG, WEBP, or GIF image.',
    };
  }

  const rawSize = input.receiptSizeBytes !== undefined ? Number(input.receiptSizeBytes) : null;
  if (rawSize !== null && (!Number.isFinite(rawSize) || rawSize <= 0 || rawSize > MAX_MANUAL_RECEIPT_BYTES)) {
    return {
      ok: false,
      status: 400,
      code: 'RECEIPT_TOO_LARGE',
      error: 'Receipt image must be 5 MB or smaller.',
    };
  }

  let decodedImage: DecodedManualReceiptImage | null = null;
  let normalizedImageData: string | null = null;
  let finalMime: string | null = rawMime;
  let finalSize: number | null = rawSize;
  let finalFileName: string | null = null;

  if (receiptImageDataRaw) {
    const dataMatch = receiptImageDataRaw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!dataMatch) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_IMAGE',
        error: 'Invalid base64 image receipt payload.',
      };
    }
    const declaredMime = dataMatch[1].toLowerCase();
    if (!ALLOWED_RECEIPT_MIME_TYPES.has(declaredMime)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_MIME',
        error: 'Only PNG, JPEG, WEBP, or GIF receipt images are allowed.',
      };
    }
    const buf = Buffer.from(dataMatch[2].replace(/\s+/g, ''), 'base64');
    if (buf.length === 0 || buf.length > MAX_MANUAL_RECEIPT_BYTES) {
      return {
        ok: false,
        status: 400,
        code: 'RECEIPT_TOO_LARGE',
        error: 'Receipt image exceeds the 5 MB limit.',
      };
    }
    const detectedMime = detectImageMagicMime(buf);
    if (!detectedMime) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_IMAGE_MAGIC_BYTES',
        error: 'Uploaded file is not a valid PNG, JPEG, WEBP, or GIF image.',
      };
    }
    normalizedImageData = `data:${detectedMime};base64,${buf.toString('base64')}`;
    finalMime = detectedMime;
    finalSize = buf.length;
    finalFileName = sanitizeReceiptFileName(input.receiptFileName, detectedMime);
    decodedImage = {
      buffer: buf,
      mime: detectedMime,
      fileName: finalFileName,
    };
  }

  return {
    ok: true,
    referenceCode,
    receiptUrl: validatedUrl,
    receiptImageData: normalizedImageData,
    receiptFileName: finalFileName,
    receiptMimeType: finalMime,
    receiptSizeBytes: finalSize,
    notes,
    decodedImage,
  };
}

export async function verifyPaymentActiveForOwner(params: {
  userId: string;
  tranId: string;
  md5?: string;
  providerChecker?: (p: PaymentRecord) => Promise<ReconcileProviderCheckResult>;
}): Promise<WebhookProcessResult> {
  const cleanTranId = String(params.tranId || '').trim();
  const cleanMd5 = String(params.md5 || '').trim();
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
  if (payment.userId !== params.userId) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message: 'You can only verify your own payment.',
    };
  }

  if (typeof params.providerChecker === 'function') {
    const check = await params.providerChecker(payment);
    if (check.verified && (check.status === 'PAID' || check.status === 'FAILED')) {
      return verifyAndSettlePayment({
        tranId: payment.tranId || payment.uniquePaymentId,
        md5: cleanMd5 || payment.qrMd5 || undefined,
        trustedWebhookStatus: check.status === 'PAID' ? 'paid' : 'failed',
        trustedWebhookAmount: check.amount,
        trustedWebhookCurrency: check.currency,
        trustedRecipientAccountId: check.recipientAccountId ?? null,
        gatewayRef: check.gatewayRef,
        verifiedBy: 'ACTIVE_VERIFY',
        webhookPayload: check.raw,
        allowGatewayQuery: false,
        logDuplicateAlert: false,
      });
    }
    return verifyAndSettlePayment({
      tranId: payment.tranId || payment.uniquePaymentId,
      md5: cleanMd5 || payment.qrMd5 || undefined,
      verifiedBy: 'ACTIVE_VERIFY',
      allowGatewayQuery: false,
      logDuplicateAlert: false,
    });
  }

  return verifyAndSettlePayment({
    tranId: payment.tranId || payment.uniquePaymentId,
    md5: cleanMd5 || payment.qrMd5 || undefined,
    verifiedBy: 'ACTIVE_VERIFY',
    allowGatewayQuery: true,
    logDuplicateAlert: false,
  });
}

export async function submitManualVerificationForOwner(params: {
  userId: string;
  tranId: string;
  referenceCode?: string;
  receiptUrl?: string;
  receiptImageData?: string;
  receiptFileName?: string;
  receiptMimeType?: string;
  receiptSizeBytes?: number;
  notes?: string;
  providerChecker?: (p: PaymentRecord) => Promise<ReconcileProviderCheckResult>;
  onCaseCreated?: (
    record: ManualVerificationCaseRecord,
    payment: PaymentRecord,
    receiptImage: DecodedManualReceiptImage | null
  ) => Promise<void> | void;
}): Promise<WebhookProcessResult> {
  const cleanTranId = String(params.tranId || '').trim();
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

  // Enforce duplicate reference_code check before calling gateway or opening a case
  if (validation.referenceCode) {
    const normalizedRef = validation.referenceCode.trim().toLowerCase();
    const duplicateInCases = (store.manualCases ?? []).some(
      (c) =>
        c.status !== 'rejected' &&
        c.tranId !== (payment!.tranId || payment!.uniquePaymentId) &&
        c.referenceCode &&
        c.referenceCode.trim().toLowerCase() === normalizedRef
    );
    const duplicateInPayments = store.payments.some(
      (p) =>
        p.status !== 'failed' &&
        (p.tranId || p.uniquePaymentId) !== (payment!.tranId || payment!.uniquePaymentId) &&
        ((p.referenceCode && p.referenceCode.trim().toLowerCase() === normalizedRef) ||
          (p.gatewayRef && p.gatewayRef.trim().toLowerCase() === normalizedRef))
    );
    if (duplicateInCases || duplicateInPayments) {
      return {
        ok: false,
        status: 409,
        code: 'DUPLICATE_REFERENCE',
        message: 'This bank reference number has already been submitted for another order.',
      };
    }
  }

  // Check if provider already confirms PAID before opening a manual review case
  if (typeof params.providerChecker === 'function') {
    const check = await params.providerChecker(payment);
    if (check.verified && check.status === 'PAID') {
      return verifyAndSettlePayment({
        tranId: payment.tranId || payment.uniquePaymentId,
        md5: payment.qrMd5 || undefined,
        trustedWebhookStatus: 'paid',
        trustedWebhookAmount: check.amount,
        trustedWebhookCurrency: check.currency,
        trustedRecipientAccountId: check.recipientAccountId ?? null,
        gatewayRef: check.gatewayRef ?? validation.referenceCode ?? undefined,
        referenceCode: validation.referenceCode ?? check.gatewayRef ?? undefined,
        verifiedBy: 'MANUAL_AUTO_VERIFY',
        webhookPayload: check.raw,
        allowGatewayQuery: false,
        logDuplicateAlert: false,
      });
    }
  } else if (
    isLiveGatewayConfigured() &&
    (payment.provider === 'bakong' || payment.provider === 'payway')
  ) {
    const autoAttempt = await verifyAndSettlePayment({
      tranId: payment.tranId || payment.uniquePaymentId,
      md5: payment.qrMd5 || undefined,
      referenceCode: validation.referenceCode ?? undefined,
      verifiedBy: 'MANUAL_AUTO_VERIFY',
      allowGatewayQuery: true,
      logDuplicateAlert: false,
    });
    if (autoAttempt.ok && autoAttempt.code === 'CREDITED') {
      return autoAttempt;
    }
  }

  const created = await withTxLock(async () => {
    const txStore = loadLedger();
    const targetPayment = findPaymentById(txStore, cleanTranId);
    if (!targetPayment) {
      return { ok: false as const, status: 404, code: 'PAYMENT_NOT_FOUND' as const, message: 'Payment not found.' };
    }
    const user = ensureUserRecord(txStore, targetPayment.userId, {
      accountName: targetPayment.userName,
      email: targetPayment.userEmail,
    });
    const canonicalTranId = targetPayment.tranId || targetPayment.uniquePaymentId;
    const now = new Date().toISOString();
    const caseId = `MC-${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    targetPayment.status = 'verifying_manual';
    targetPayment.manualCaseId = caseId;
    targetPayment.referenceCode = validation.referenceCode ?? targetPayment.referenceCode ?? null;
    targetPayment.rejectedReason = null;
    targetPayment.webhookStatus = 'verifying_manual';
    targetPayment.updatedAt = now;

    const caseRecord: ManualVerificationCaseRecord = {
      caseId,
      tranId: canonicalTranId,
      userId: targetPayment.userId,
      userName: targetPayment.userName || user.accountName,
      userEmail: targetPayment.userEmail || user.email,
      amountUsd: targetPayment.amountUsd,
      currency: targetPayment.currency || 'USD',
      credits: targetPayment.credits,
      provider: targetPayment.provider || 'bakong',
      referenceCode: validation.referenceCode,
      receiptUrl: validation.receiptUrl,
      receiptImageData: validation.receiptImageData,
      receiptFileName: validation.receiptFileName,
      receiptMime: validation.receiptMimeType,
      receiptSize: validation.receiptSizeBytes,
      hasReceiptImage: Boolean(validation.receiptImageData),
      notes: validation.notes,
      status: 'open',
      reviewedBy: null,
      reviewedAt: null,
      rejectedReason: null,
      createdAt: now,
      updatedAt: now,
    };
    txStore.manualCases = [caseRecord, ...(txStore.manualCases ?? [])].slice(0, 300);

    const manualAlert: AdminAlertRecord = {
      id: crypto.randomUUID(),
      type: 'manual_verification',
      paymentId: canonicalTranId,
      userId: targetPayment.userId,
      userName: user.accountName,
      message: `Manual receipt submitted for ${canonicalTranId} (${validation.referenceCode || caseId}). Review and approve/reject.`,
      isRead: false,
      createdAt: now,
    };
    txStore.alerts.unshift(manualAlert);
    if (txStore.alerts.length > 200) txStore.alerts.length = 200;

    const amountUsdValue =
      targetPayment.currency === 'KHR'
        ? Math.round((targetPayment.amountUsd / 4000) * 100) / 100
        : targetPayment.amountUsd;
    const amountText =
      targetPayment.currency === 'KHR'
        ? `${targetPayment.amountUsd.toLocaleString()} KHR`
        : `$${targetPayment.amountUsd.toFixed(2)}`;
    const submittedNotif: UserNotificationRecord = {
      id: crypto.randomUUID(),
      userId: targetPayment.userId,
      userEmail: (targetPayment.userEmail || user.email || '').trim().toLowerCase(),
      userName: targetPayment.userName || user.accountName || 'Student',
      tranId: canonicalTranId,
      status: 'info',
      amountUsd: amountUsdValue,
      currency: targetPayment.currency || 'USD',
      credits: targetPayment.credits,
      title: 'បានផ្ញើសំណើបញ្ជាក់ការទូទាត់ (Pending Admin)',
      message: `សំណើបញ្ជាក់ការទូទាត់ ${amountText} (+${targetPayment.credits} Credit · ${canonicalTranId}) ត្រូវបានផ្ញើទៅ Admin ហើយ។${validation.referenceCode ? ` លេខយោង៖ ${validation.referenceCode}` : ''} សូមរង់ចាំការពិនិត្យបញ្ជាក់។`,
      verifiedBy: null,
      senderEmail: null,
      isRead: false,
      createdAt: now,
    };
    txStore.userNotifications = [submittedNotif, ...(txStore.userNotifications ?? [])].slice(0, 300);

    saveLedger(txStore);
    await Promise.all([
      mirrorPaymentToSupabase(targetPayment),
      mirrorManualCaseToSupabase(caseRecord),
      mirrorAlertToSupabase(manualAlert),
    ]);

    return {
      ok: true as const,
      caseRecord,
      payment: targetPayment,
      user,
      alert: manualAlert,
      notification: submittedNotif,
    };
  });

  if (!created.ok) {
    return {
      ok: false,
      status: created.status,
      code: created.code,
      message: created.message,
    };
  }

  try {
    await params.onCaseCreated?.(created.caseRecord, created.payment, validation.decodedImage);
  } catch {
    // Notification hook is non-blocking once case is persisted
  }

  return {
    ok: true,
    status: 200,
    code: 'VERIFYING_MANUAL',
    diagnosticCode: 'PENDING',
    paymentStatus: 'PENDING',
    canonicalStatus: 'VERIFYING_MANUAL',
    case_id: created.caseRecord.caseId,
    has_receipt_image: created.caseRecord.hasReceiptImage,
    referenceCode: created.caseRecord.referenceCode,
    tran_id: created.caseRecord.tranId,
    md5: created.payment.qrMd5 ?? null,
    message: 'Receipt submitted for manual verification.',
    guidance: 'An administrator will review your receipt shortly.',
    payment: created.payment,
    balance: created.user.balance,
    balanceUsd: created.user.balance,
    credit: created.user.credit,
    credits: created.user.credit,
    creditsAdded: 0,
    alert: created.alert,
    notification: created.notification,
  };
}

export function listManualVerificationCases(): ManualVerificationCaseRecord[] {
  const store = loadLedger();
  return [...(store.manualCases ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getManualCaseReceiptImage(caseId: string): DecodedManualReceiptImage | null {
  const store = loadLedger();
  const mc = (store.manualCases ?? []).find((item) => item.caseId === caseId);
  if (!mc?.receiptImageData) return null;
  const match = mc.receiptImageData.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i);
  if (!match) return null;
  return {
    mime: mc.receiptMime || match[1],
    fileName: sanitizeReceiptFileName(mc.receiptFileName, mc.receiptMime || match[1]),
    buffer: Buffer.from(match[2], 'base64'),
  };
}

export async function getManualCaseReceiptImageAsync(
  caseId: string
): Promise<DecodedManualReceiptImage | null> {
  const local = getManualCaseReceiptImage(caseId);
  if (local) return local;
  const hydrated = await hydrateManualCaseFromSupabase(caseId);
  if (!hydrated?.receiptImageData) return null;
  return getManualCaseReceiptImage(caseId);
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
      tranId: string;
      userId: string;
      amountUsd: number;
      currency: 'USD' | 'KHR';
      creditsAdded: number;
      newBalance: number;
      newCredit: number;
      alreadyProcessed: boolean;
      notification: UserNotificationRecord | null;
    }
  | { ok: false; status: number; error: string }
> {
  let store = loadLedger();
  let mc = (store.manualCases ?? []).find((item) => item.caseId === params.caseId);
  if (!mc) {
    mc = (await hydrateManualCaseFromSupabase(params.caseId)) ?? undefined;
    store = loadLedger();
  }
  if (!mc) {
    return { ok: false, status: 404, error: 'Manual verification case not found.' };
  }
  if (mc.status === 'approved') {
    const existingNotif =
      (store.userNotifications ?? []).find(
        (n) => n.tranId === mc.tranId && n.status === 'success'
      ) ?? null;
    const owner = store.users[mc.userId];
    return {
      ok: true,
      status: 200,
      caseId: mc.caseId,
      tranId: mc.tranId,
      userId: mc.userId,
      amountUsd: mc.amountUsd,
      currency: mc.currency || 'USD',
      creditsAdded: 0,
      newBalance: owner?.balance ?? 0,
      newCredit: owner?.credit ?? 0,
      alreadyProcessed: true,
      notification: existingNotif,
    };
  }
  if (mc.status === 'rejected') {
    return { ok: false, status: 409, error: 'Cannot approve an already rejected case.' };
  }

  const verifiedByLabel =
    params.channel === 'telegram_bot' ? 'TELEGRAM_BOT' : 'ADMIN_MANUAL_APPROVE';
  const settleRes = await verifyAndSettlePayment({
    tranId: mc.tranId,
    trustedWebhookStatus: 'paid',
    trustedWebhookCurrency: mc.currency,
    referenceCode: mc.referenceCode ?? undefined,
    gatewayRef: mc.referenceCode ?? undefined,
    verifiedBy: verifiedByLabel,
    allowGatewayQuery: false,
    logDuplicateAlert: false,
  });

  if (!settleRes.ok) {
    return { ok: false, status: settleRes.status, error: settleRes.message };
  }

  const approveMeta = await withTxLock(async () => {
    const latest = loadLedger();
    const targetCase = (latest.manualCases ?? []).find((item) => item.caseId === mc.caseId);
    const now = new Date().toISOString();
    if (targetCase) {
      targetCase.status = 'approved';
      targetCase.reviewedBy = params.actor;
      targetCase.reviewedAt = now;
      targetCase.updatedAt = now;
    }
    const log: AdminActionLogRecord = {
      id: crypto.randomUUID(),
      caseId: mc.caseId,
      tranId: mc.tranId,
      action: 'approve',
      actor: params.actor,
      channel: params.channel,
      createdAt: now,
    };
    latest.adminActionLogs = [log, ...(latest.adminActionLogs ?? [])].slice(0, 300);

    latest.userNotifications = latest.userNotifications ?? [];
    let notif =
      latest.userNotifications.find((n) => n.tranId === mc.tranId && n.status === 'success') ??
      null;
    const creditsAdded = settleRes.creditsAdded ?? mc.credits;
    if (!notif) {
      const amountLabel =
        mc.currency === 'KHR'
          ? `${mc.amountUsd.toLocaleString()} KHR`
          : `$${mc.amountUsd.toFixed(2)}`;
      notif = {
        id: crypto.randomUUID(),
        userId: mc.userId,
        userEmail: (mc.userEmail || latest.users[mc.userId]?.email || '').trim().toLowerCase(),
        userName: mc.userName || latest.users[mc.userId]?.accountName || 'Student',
        tranId: mc.tranId,
        status: 'success',
        amountUsd: toNormalizedUsd(mc.amountUsd, mc.currency),
        currency: mc.currency || 'USD',
        credits: creditsAdded,
        title: 'Admin បានបញ្ជាក់ការទូទាត់ជោគជ័យ (Credit Added)',
        message: `ការទូទាត់ចំនួន ${amountLabel} (${mc.tranId}) ត្រូវបានអនុម័តដោយ Admin! Credit +${creditsAdded} ត្រូវបានបញ្ចូលក្នុងគណនីរបស់អ្នករួចរាល់។`,
        verifiedBy: params.actor,
        senderEmail: params.actor.includes('@') ? params.actor.trim().toLowerCase() : null,
        isRead: false,
        createdAt: now,
      };
      latest.userNotifications = [notif, ...latest.userNotifications].slice(0, 300);
    }

    const owner = latest.users[mc.userId];
    saveLedger(latest);
    if (targetCase) {
      await mirrorManualCaseToSupabase(targetCase);
    }
    return {
      notification: notif,
      newBalance: settleRes.balance ?? owner?.balance ?? 0,
      newCredit: settleRes.credit ?? owner?.credit ?? 0,
    };
  });

  return {
    ok: true,
    status: 200,
    caseId: mc.caseId,
    tranId: mc.tranId,
    userId: mc.userId,
    amountUsd: mc.amountUsd,
    currency: mc.currency || 'USD',
    creditsAdded: settleRes.creditsAdded ?? 0,
    newBalance: approveMeta.newBalance,
    newCredit: approveMeta.newCredit,
    alreadyProcessed: Boolean(settleRes.alreadyProcessed),
    notification: approveMeta.notification,
  };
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
      tranId: string;
      userId: string;
      amountUsd: number;
      currency: 'USD' | 'KHR';
      credits: number;
      reason: string;
      notification: UserNotificationRecord;
    }
  | { ok: false; status: number; error: string }
> {
  const cleanReason = typeof params.reason === 'string' ? params.reason.trim() : '';
  if (!cleanReason) {
    return { ok: false, status: 400, error: 'Rejection reason is required.' };
  }

  const preStore = loadLedger();
  if (!(preStore.manualCases ?? []).some((item) => item.caseId === params.caseId)) {
    await hydrateManualCaseFromSupabase(params.caseId);
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const mc = (store.manualCases ?? []).find((item) => item.caseId === params.caseId);
    if (!mc) {
      return { ok: false as const, status: 404, error: 'Manual verification case not found.' };
    }
    if (mc.status === 'approved') {
      return { ok: false as const, status: 409, error: 'Cannot reject an already approved case.' };
    }
    if (mc.status === 'rejected') {
      return { ok: false as const, status: 409, error: 'Manual verification case is already rejected.' };
    }

    const now = new Date().toISOString();
    mc.status = 'rejected';
    mc.reviewedBy = params.actor;
    mc.reviewedAt = now;
    mc.rejectedReason = cleanReason;
    mc.updatedAt = now;
    await mirrorManualCaseToSupabase(mc);

    const payment = findPaymentById(store, mc.tranId);
    if (payment) {
      payment.status = 'failed';
      payment.rejectedReason = cleanReason;
      payment.verifiedBy = params.actor;
      payment.webhookStatus = 'manual_rejected';
      payment.webhookVerifiedAt = now;
      payment.updatedAt = now;
      await mirrorPaymentToSupabase(payment);
    }

    const log: AdminActionLogRecord = {
      id: crypto.randomUUID(),
      caseId: mc.caseId,
      tranId: mc.tranId,
      action: 'reject',
      actor: params.actor,
      channel: params.channel,
      reason: cleanReason,
      createdAt: now,
    };
    store.adminActionLogs = [log, ...(store.adminActionLogs ?? [])].slice(0, 300);

    // Mark prior pending alerts for this tranId as read so Admin bell does not pile up
    for (const existingAlert of store.alerts) {
      if (existingAlert.paymentId === mc.tranId) {
        existingAlert.isRead = true;
      }
    }

    const rejectAlert: AdminAlertRecord = {
      id: crypto.randomUUID(),
      type: 'payment_failed',
      paymentId: mc.tranId,
      userId: mc.userId,
      userName: mc.userName,
      message: `Manual case ${mc.caseId} rejected by ${params.actor}: ${cleanReason}`,
      isRead: params.channel === 'admin_dashboard',
      createdAt: now,
    };
    store.alerts.unshift(rejectAlert);
    if (store.alerts.length > 200) store.alerts.length = 200;

    store.userNotifications = store.userNotifications ?? [];
    const amountUsdValue =
      mc.currency === 'KHR' ? Math.round((mc.amountUsd / 4000) * 100) / 100 : mc.amountUsd;
    const amountLabel =
      mc.currency === 'KHR'
        ? `${mc.amountUsd.toLocaleString()} KHR`
        : `$${mc.amountUsd.toFixed(2)}`;
    const rejectNotif: UserNotificationRecord = {
      id: crypto.randomUUID(),
      userId: mc.userId,
      userEmail: (mc.userEmail || payment?.userEmail || store.users[mc.userId]?.email || '')
        .trim()
        .toLowerCase(),
      userName: mc.userName || payment?.userName || 'Student',
      tranId: mc.tranId,
      status: 'failed',
      amountUsd: amountUsdValue,
      currency: mc.currency || 'USD',
      credits: mc.credits,
      title: 'ការផ្ទៀងផ្ទាត់ការទូទាត់បរាជ័យ (Payment Rejected)',
      message: `ការទូទាត់ចំនួន ${amountLabel} (${mc.tranId}) មិនត្រូវបានអនុម័តទេ៖ ${cleanReason}`,
      verifiedBy: params.actor,
      senderEmail: params.actor.includes('@') ? params.actor.trim().toLowerCase() : null,
      isRead: false,
      createdAt: now,
    };
    store.userNotifications.unshift(rejectNotif);
    if (store.userNotifications.length > 300) store.userNotifications.length = 300;

    saveLedger(store);
    await mirrorAlertToSupabase(rejectAlert);

    return {
      ok: true as const,
      status: 200,
      caseId: mc.caseId,
      tranId: mc.tranId,
      userId: mc.userId,
      amountUsd: mc.amountUsd,
      currency: mc.currency || 'USD',
      credits: mc.credits,
      reason: cleanReason,
      notification: rejectNotif,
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
        adminNote: p.adminNote ?? null,
        manualCaseId: p.manualCaseId ?? null,
        referenceCode: p.referenceCode ?? null,
        webhookStatus: isExpired && p.webhookStatus === 'awaiting_webhook' ? 'expired' : p.webhookStatus,
        webhookVerifiedAt: p.webhookVerifiedAt,
        createdAt: p.createdAt,
      };
    });

  const alerts = [...store.alerts]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 100);

  const manualCases = [...(store.manualCases ?? [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 150);

  const adminActionLogs = [...(store.adminActionLogs ?? [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 200);

  const expiredCount = store.payments.filter((p) => {
    if (p.status !== 'pending' || !p.expiresAt) return false;
    const ms = Date.parse(p.expiresAt);
    return Number.isFinite(ms) && nowMs > ms;
  }).length;

  const verifyingManualCount = store.payments.filter((p) => p.status === 'verifying_manual').length;
  const openManualCasesCount = (store.manualCases ?? []).filter((c) => c.status === 'open').length;
  const activePendingCount = Math.max(
    0,
    store.payments.filter((p) => p.status === 'pending').length - expiredCount
  );
  const actionableCount = activePendingCount + Math.max(verifyingManualCount, openManualCasesCount);

  const summary = {
    totalRevenueUsd:
      Math.round(
        store.payments
          .filter((p) => p.status === 'paid' || p.status === 'credited')
          .reduce((acc, p) => acc + toNormalizedUsd(p.amountUsd, p.currency), 0) * 100
      ) / 100,
    totalCreditsIssued: store.payments
      .filter((p) => p.status === 'paid' || p.status === 'credited')
      .reduce((acc, p) => acc + p.credits, 0),
    pendingCount: activePendingCount,
    verifyingManualCount,
    openManualCasesCount,
    actionableCount,
    expiredCount,
    paidCount: store.payments.filter((p) => p.status === 'paid' || p.status === 'credited').length,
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

export async function confirmPendingPaymentByAdmin(params: {
  tranId: string;
  actor: string;
  expectedAmountUsd?: number | null;
  adminMessage?: string | null;
  sendMessageToUser?: boolean;
}): Promise<
  | {
      ok: true;
      status: 200;
      tranId: string;
      caseId: string | null;
      userId: string;
      userEmail: string;
      userName: string;
      amountUsd: number;
      currency: 'USD' | 'KHR';
      creditsAdded: number;
      newBalance: number;
      newCredit: number;
      alreadyProcessed: boolean;
      notification: UserNotificationRecord | null;
      unlockedPlan?: 'free' | 'pro';
      proExpiresAt?: string | null;
      unlockedToolSlug?: string | null;
    }
  | { ok: false; status: number; error: string }
> {
  const cleanTranId = String(params.tranId || '').trim();
  if (!cleanTranId) {
    return { ok: false, status: 400, error: 'tranId is required.' };
  }

  let store = loadLedger();
  let payment = findPaymentById(store, cleanTranId);
  if (!payment) {
    payment = (await hydratePaymentFromSupabase({ tranId: cleanTranId })) ?? undefined;
    store = loadLedger();
  }
  if (!payment) {
    return { ok: false, status: 404, error: 'Payment record not found.' };
  }
  if (payment.status === 'failed') {
    return { ok: false, status: 409, error: 'Cannot confirm a payment that is already marked failed.' };
  }

  if (
    typeof params.expectedAmountUsd === 'number' &&
    Number.isFinite(params.expectedAmountUsd) &&
    params.expectedAmountUsd > 0
  ) {
    const normalizedExpected = Math.round(params.expectedAmountUsd * 100) / 100;
    const orderUsd = toNormalizedUsd(payment.amountUsd, payment.currency);
    if (Math.abs(orderUsd - normalizedExpected) > 0.01) {
      return {
        ok: false,
        status: 400,
        error: `Amount mismatch: order expects $${orderUsd.toFixed(2)}, but confirmed amount is $${normalizedExpected.toFixed(2)}.`,
      };
    }
  }

  const canonicalTranId = payment.tranId || payment.uniquePaymentId;
  const settleRes = await verifyAndSettlePayment({
    tranId: canonicalTranId,
    trustedWebhookStatus: 'paid',
    trustedWebhookAmount: payment.amountUsd,
    trustedWebhookCurrency: payment.currency || 'USD',
    verifiedBy: 'ADMIN_MANUAL_CONFIRM',
    allowGatewayQuery: false,
    logDuplicateAlert: false,
    suppressUserNotification: true,
  });

  if (!settleRes.ok) {
    return { ok: false, status: settleRes.status, error: settleRes.message };
  }

  const now = new Date().toISOString();
  const cleanMsg =
    typeof params.adminMessage === 'string' && params.adminMessage.trim()
      ? params.adminMessage.trim().slice(0, 600)
      : null;

  return withTxLock(async () => {
    const latest = loadLedger();
    const updatedPayment = findPaymentById(latest, canonicalTranId) || payment!;
    const user = latest.users[updatedPayment.userId];
    const resolvedEmail = (
      updatedPayment.userEmail ||
      user?.email ||
      ''
    )
      .trim()
      .toLowerCase();
    const resolvedName = updatedPayment.userName || user?.accountName || 'Student';

    // Ensure all alerts for this tranId are marked read since Admin handled it directly
    for (const a of latest.alerts) {
      if (a.paymentId === canonicalTranId) {
        a.isRead = true;
      }
    }

    if (!settleRes.alreadyProcessed) {
      const log: AdminActionLogRecord = {
        id: crypto.randomUUID(),
        ...(updatedPayment.manualCaseId ? { caseId: updatedPayment.manualCaseId } : {}),
        tranId: canonicalTranId,
        action: 'approve',
        actor: params.actor,
        channel: 'admin_dashboard',
        reason: cleanMsg,
        createdAt: now,
      };
      latest.adminActionLogs = [log, ...(latest.adminActionLogs ?? [])].slice(0, 300);
    }

    let notification: UserNotificationRecord | null = null;
    if (params.sendMessageToUser !== false && (!settleRes.alreadyProcessed || Boolean(cleanMsg))) {
      const amountLabel =
        updatedPayment.currency === 'KHR'
          ? `${updatedPayment.amountUsd.toLocaleString()} KHR`
          : `$${updatedPayment.amountUsd.toFixed(2)}`;
      const creditsAdded = settleRes.alreadyProcessed
        ? updatedPayment.credits
        : (settleRes.creditsAdded ?? updatedPayment.credits);
      notification = {
        id: crypto.randomUUID(),
        userId: updatedPayment.userId,
        userEmail: resolvedEmail,
        userName: resolvedName,
        tranId: canonicalTranId,
        status: 'success',
        amountUsd: toNormalizedUsd(updatedPayment.amountUsd, updatedPayment.currency),
        currency: updatedPayment.currency || 'USD',
        credits: creditsAdded,
        title: 'Admin បានបញ្ជាក់ការទូទាត់ជោគជ័យ',
        message:
          cleanMsg ||
          `ការទូទាត់ចំនួន ${amountLabel} (${canonicalTranId}) ត្រូវបានបញ្ជាក់ជោគជ័យ! Credit +${creditsAdded} ត្រូវបានបញ្ចូលក្នុងគណនីរបស់អ្នករួចរាល់។`,
        verifiedBy: params.actor,
        senderEmail: params.actor.includes('@') ? params.actor.trim().toLowerCase() : null,
        isRead: false,
        createdAt: now,
      };
      latest.userNotifications = [notification, ...(latest.userNotifications ?? [])].slice(0, 300);
    }

    saveLedger(latest);

    return {
      ok: true as const,
      status: 200 as const,
      tranId: canonicalTranId,
      caseId: updatedPayment.manualCaseId ?? null,
      userId: updatedPayment.userId,
      userEmail: resolvedEmail,
      userName: resolvedName,
      amountUsd: toNormalizedUsd(updatedPayment.amountUsd, updatedPayment.currency),
      currency: updatedPayment.currency || 'USD',
      creditsAdded: settleRes.creditsAdded ?? 0,
      newBalance: settleRes.balance ?? user?.balance ?? 0,
      newCredit: settleRes.credit ?? user?.credit ?? 0,
      alreadyProcessed: Boolean(settleRes.alreadyProcessed),
      notification,
      unlockedPlan: settleRes.unlockedPlan,
      proExpiresAt: settleRes.proExpiresAt,
      unlockedToolSlug: settleRes.unlockedToolSlug,
    };
  });
}

export async function rejectPendingPaymentByAdmin(params: {
  tranId: string;
  actor: string;
  reason: string;
  adminMessage?: string | null;
  sendMessageToUser?: boolean;
}): Promise<
  | {
      ok: true;
      status: 200;
      tranId: string;
      caseId: string | null;
      userId: string;
      userEmail: string;
      userName: string;
      amountUsd: number;
      currency: 'USD' | 'KHR';
      credits: number;
      reason: string;
      notification: UserNotificationRecord | null;
    }
  | { ok: false; status: number; error: string }
> {
  const cleanTranId = String(params.tranId || '').trim();
  const cleanReason = typeof params.reason === 'string' ? params.reason.trim() : '';
  if (!cleanTranId) {
    return { ok: false, status: 400, error: 'tranId is required.' };
  }
  if (!cleanReason) {
    return { ok: false, status: 400, error: 'Rejection reason is required.' };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    let payment = findPaymentById(store, cleanTranId);
    if (!payment) {
      payment = (await hydratePaymentFromSupabase({ tranId: cleanTranId })) ?? undefined;
    }
    if (!payment) {
      return { ok: false as const, status: 404, error: 'Payment record not found.' };
    }
    if (payment.status === 'paid' || payment.status === 'credited') {
      return { ok: false as const, status: 409, error: 'Cannot reject a payment that has already been paid.' };
    }

    const canonicalTranId = payment.tranId || payment.uniquePaymentId;
    const now = new Date().toISOString();
    payment.status = 'failed';
    payment.rejectedReason = cleanReason;
    payment.verifiedBy = params.actor;
    payment.webhookStatus = 'admin_rejected';
    payment.webhookVerifiedAt = now;
    payment.updatedAt = now;

    if (Array.isArray(store.manualCases)) {
      for (const mc of store.manualCases) {
        if (mc.tranId === canonicalTranId && mc.status === 'open') {
          mc.status = 'rejected';
          mc.reviewedBy = params.actor;
          mc.reviewedAt = now;
          mc.rejectedReason = cleanReason;
          mc.updatedAt = now;
        }
      }
    }

    for (const a of store.alerts) {
      if (a.paymentId === canonicalTranId) {
        a.isRead = true;
      }
    }

    const log: AdminActionLogRecord = {
      id: crypto.randomUUID(),
      ...(payment.manualCaseId ? { caseId: payment.manualCaseId } : {}),
      tranId: canonicalTranId,
      action: 'reject',
      actor: params.actor,
      channel: 'admin_dashboard',
      reason: cleanReason,
      createdAt: now,
    };
    store.adminActionLogs = [log, ...(store.adminActionLogs ?? [])].slice(0, 300);

    const user = store.users[payment.userId];
    const resolvedEmail = (payment.userEmail || user?.email || '').trim().toLowerCase();
    const resolvedName = payment.userName || user?.accountName || 'Student';
    const cleanMsg =
      typeof params.adminMessage === 'string' && params.adminMessage.trim()
        ? params.adminMessage.trim().slice(0, 600)
        : null;

    let notification: UserNotificationRecord | null = null;
    if (params.sendMessageToUser !== false) {
      const amountLabel =
        payment.currency === 'KHR'
          ? `${payment.amountUsd.toLocaleString()} KHR`
          : `$${payment.amountUsd.toFixed(2)}`;
      notification = {
        id: crypto.randomUUID(),
        userId: payment.userId,
        userEmail: resolvedEmail,
        userName: resolvedName,
        tranId: canonicalTranId,
        status: 'failed',
        amountUsd: toNormalizedUsd(payment.amountUsd, payment.currency),
        currency: payment.currency || 'USD',
        credits: payment.credits,
        title: 'ការទូទាត់ត្រូវបានបដិសេធ (Payment Failed)',
        message:
          cleanMsg ||
          `ការទូទាត់ចំនួន ${amountLabel} (${canonicalTranId}) មិនត្រូវបានអនុម័តទេ៖ ${cleanReason}`,
        verifiedBy: params.actor,
        senderEmail: params.actor.includes('@') ? params.actor.trim().toLowerCase() : null,
        isRead: false,
        createdAt: now,
      };
      store.userNotifications = [notification, ...(store.userNotifications ?? [])].slice(0, 300);
    }

    saveLedger(store);
    await mirrorPaymentToSupabase(payment);

    return {
      ok: true as const,
      status: 200 as const,
      tranId: canonicalTranId,
      caseId: payment.manualCaseId ?? null,
      userId: payment.userId,
      userEmail: resolvedEmail,
      userName: resolvedName,
      amountUsd: toNormalizedUsd(payment.amountUsd, payment.currency),
      currency: payment.currency || 'USD',
      credits: payment.credits,
      reason: cleanReason,
      notification,
    };
  });
}

export async function updateAdminPaymentByAdmin(params: {
  tranId: string;
  actor: string;
  amountUsd?: number | null;
  credits?: number | null;
  status?: PaymentStatus | null;
  method?: string | null;
  userEmail?: string | null;
  userName?: string | null;
  notes?: string | null;
}): Promise<
  | {
      ok: true;
      status: 200;
      tranId: string;
      creditDeltaApplied: number;
      userCredit: number | null;
      userBalance: number | null;
      payment: {
        id: string;
        uniquePaymentId: string;
        tran_id: string;
        userId: string;
        userName: string;
        userEmail: string;
        amountUsd: number;
        currency: 'USD' | 'KHR';
        credits: number;
        creditsExpected: number;
        method: PaymentMethod;
        status: PaymentStatus;
        adminNote: string | null;
        rejectedReason: string | null;
        verifiedBy: string | null;
        webhookStatus: string;
        webhookVerifiedAt: string | null;
        createdAt: string;
      };
    }
  | { ok: false; status: number; error: string }
> {
  const cleanTranId = String(params.tranId || '').trim();
  if (!cleanTranId) {
    return { ok: false, status: 400, error: 'tranId is required.' };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    let payment = findPaymentById(store, cleanTranId);
    if (!payment) {
      payment = (await hydratePaymentFromSupabase({ tranId: cleanTranId })) ?? undefined;
    }
    if (!payment) {
      return { ok: false as const, status: 404, error: 'Payment record not found.' };
    }

    const now = new Date().toISOString();
    const rate = getCreditPerUsd();
    const wasPaid = payment.status === 'paid' || payment.status === 'credited';
    const oldCredits = Math.max(0, Math.round(Number(payment.credits) || 0));

    let nextAmount = payment.amountUsd;
    if (params.amountUsd !== undefined && params.amountUsd !== null) {
      const parsedAmount = Number(params.amountUsd);
      if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
        return { ok: false as const, status: 400, error: 'Invalid payment amount.' };
      }
      nextAmount =
        payment.currency === 'KHR'
          ? Math.round(parsedAmount)
          : Math.round(parsedAmount * 100) / 100;
    }

    let nextCredits = oldCredits;
    if (params.credits !== undefined && params.credits !== null) {
      const parsedCredits = Number(params.credits);
      if (!Number.isFinite(parsedCredits) || parsedCredits < 0) {
        return { ok: false as const, status: 400, error: 'Invalid credits value.' };
      }
      nextCredits = Math.round(parsedCredits);
    }

    const allowedStatuses: ReadonlySet<PaymentStatus> = new Set([
      'pending',
      'verifying_manual',
      'paid',
      'credited',
      'failed',
      'expired',
    ]);
    const nextStatus: PaymentStatus =
      params.status && allowedStatuses.has(params.status) ? params.status : payment.status;
    const isNowPaid = nextStatus === 'paid' || nextStatus === 'credited';

    if (typeof params.method === 'string' && params.method.trim()) {
      const cleanMethod = params.method.trim() as PaymentMethod;
      if (ALLOWED_PAYMENT_METHODS.has(cleanMethod)) {
        payment.method = cleanMethod;
      }
    }

    if (typeof params.userEmail === 'string') {
      payment.userEmail = params.userEmail.trim().toLowerCase();
    }
    if (typeof params.userName === 'string' && params.userName.trim()) {
      payment.userName = params.userName.trim().slice(0, 120);
    }
    if (params.notes !== undefined) {
      const cleanNote = typeof params.notes === 'string' ? params.notes.trim().slice(0, 500) : '';
      payment.adminNote = cleanNote || null;
      if (nextStatus === 'failed' && cleanNote) {
        payment.rejectedReason = cleanNote;
      }
    }

    payment.amountUsd = nextAmount;
    payment.credits = nextCredits;
    payment.status = nextStatus;
    payment.verifiedBy = params.actor;
    payment.updatedAt = now;
    if (isNowPaid) {
      payment.webhookStatus = payment.webhookStatus === 'awaiting_webhook' ? 'admin_edited' : payment.webhookStatus;
      payment.webhookVerifiedAt = payment.webhookVerifiedAt || now;
    }

    let creditDeltaApplied = 0;
    if (!wasPaid && isNowPaid) {
      creditDeltaApplied = nextCredits;
    } else if (wasPaid && isNowPaid) {
      creditDeltaApplied = nextCredits - oldCredits;
    } else if (wasPaid && !isNowPaid) {
      creditDeltaApplied = -oldCredits;
    }

    let user = store.users[payment.userId];
    if (!user && creditDeltaApplied > 0 && payment.userId) {
      user = ensureUserRecord(store, payment.userId, {
        accountName: payment.userName || 'Student',
        email: payment.userEmail || '',
      });
    }

    let userCredit: number | null = user ? user.credit : null;
    let userBalance: number | null = user ? user.balance : null;

    if (user && creditDeltaApplied !== 0) {
      const updatedCredit = Math.max(0, Math.round((Number(user.credit) || 0) + creditDeltaApplied));
      const actualDelta = updatedCredit - (Number(user.credit) || 0);
      user.credit = updatedCredit;
      user.balance = Math.round((updatedCredit / rate) * 100) / 100;
      user.updatedAt = now;
      userCredit = user.credit;
      userBalance = user.balance;

      if (actualDelta !== 0) {
        const canonicalTranId = payment.tranId || payment.uniquePaymentId;
        const tx: WalletTransactionRecord = {
          id: crypto.randomUUID(),
          userId: user.userId,
          type: 'admin_adjust',
          description:
            actualDelta > 0
              ? `Admin payment edit +${actualDelta} CR (${canonicalTranId})`
              : `Admin payment edit ${actualDelta} CR (${canonicalTranId})`,
          creditDelta: actualDelta,
          amountUsd: toNormalizedUsd(payment.amountUsd, payment.currency),
          createdAt: now,
        };
        store.transactions = [tx, ...store.transactions].slice(0, 600);
        creditDeltaApplied = actualDelta;
      } else {
        creditDeltaApplied = 0;
      }
    }

    const canonicalTranId = payment.tranId || payment.uniquePaymentId;
    const log: AdminActionLogRecord = {
      id: crypto.randomUUID(),
      ...(payment.manualCaseId ? { caseId: payment.manualCaseId } : {}),
      tranId: canonicalTranId,
      action: 'edit',
      actor: params.actor,
      channel: 'admin_dashboard',
      reason: payment.adminNote || `status=${nextStatus}, amount=${nextAmount}, credits=${nextCredits}`,
      createdAt: now,
    };
    store.adminActionLogs = [log, ...(store.adminActionLogs ?? [])].slice(0, 300);

    saveLedger(store);
    await mirrorPaymentToSupabase(payment);

    return {
      ok: true as const,
      status: 200 as const,
      tranId: canonicalTranId,
      creditDeltaApplied,
      userCredit,
      userBalance,
      payment: {
        id: payment.id,
        uniquePaymentId: payment.uniquePaymentId,
        tran_id: canonicalTranId,
        userId: payment.userId,
        userName: payment.userName || user?.accountName || 'Student',
        userEmail: payment.userEmail || user?.email || '',
        amountUsd: payment.amountUsd,
        currency: payment.currency || 'USD',
        credits: payment.credits,
        creditsExpected: payment.credits,
        method: payment.method,
        status: payment.status,
        adminNote: payment.adminNote ?? null,
        rejectedReason: payment.rejectedReason ?? null,
        verifiedBy: payment.verifiedBy ?? null,
        webhookStatus: payment.webhookStatus,
        webhookVerifiedAt: payment.webhookVerifiedAt,
        createdAt: payment.createdAt,
      },
    };
  });
}

export async function sendAdminUserNotification(params: {
  userId?: string | null;
  userEmail?: string | null;
  tranId?: string | null;
  status?: 'success' | 'failed' | 'info';
  amountUsd?: number | null;
  currency?: 'USD' | 'KHR';
  credits?: number;
  title?: string | null;
  message: string;
  actor: string;
}): Promise<
  | { ok: true; status: 200; notification: UserNotificationRecord }
  | { ok: false; status: number; error: string }
> {
  const cleanMessage = typeof params.message === 'string' ? params.message.trim().slice(0, 800) : '';
  if (!cleanMessage) {
    return { ok: false, status: 400, error: 'Message text is required.' };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const cleanTranId = typeof params.tranId === 'string' && params.tranId.trim() ? params.tranId.trim() : null;
    const payment = cleanTranId ? findPaymentById(store, cleanTranId) : undefined;
    const cleanEmail = typeof params.userEmail === 'string' ? params.userEmail.trim().toLowerCase() : '';
    let resolvedUserId = typeof params.userId === 'string' && params.userId.trim() ? params.userId.trim() : '';

    if (!resolvedUserId && payment?.userId) {
      resolvedUserId = payment.userId;
    }
    if (!resolvedUserId && cleanEmail) {
      const matchedUser = Object.values(store.users).find(
        (u) => (u.email || '').trim().toLowerCase() === cleanEmail
      );
      if (matchedUser) resolvedUserId = matchedUser.userId;
    }
    const finalEmail =
      cleanEmail ||
      (resolvedUserId ? (store.users[resolvedUserId]?.email || '').trim().toLowerCase() : '') ||
      (payment?.userEmail || '').trim().toLowerCase();

    if (!resolvedUserId && !finalEmail) {
      return { ok: false as const, status: 400, error: 'Target userId or userEmail is required.' };
    }

    const userName =
      (resolvedUserId ? store.users[resolvedUserId]?.accountName : undefined) ||
      payment?.userName ||
      (finalEmail ? finalEmail.split('@')[0] : 'Student');
    const resolvedStatus: 'success' | 'failed' | 'info' =
      params.status === 'success' || params.status === 'failed' ? params.status : 'info';
    const resolvedAmountUsd =
      typeof params.amountUsd === 'number' && Number.isFinite(params.amountUsd)
        ? Math.round(params.amountUsd * 100) / 100
        : payment
          ? toNormalizedUsd(payment.amountUsd, payment.currency)
          : null;
    const resolvedCredits =
      typeof params.credits === 'number' && Number.isFinite(params.credits)
        ? Math.round(params.credits)
        : payment?.credits ?? 0;

    const notification: UserNotificationRecord = {
      id: crypto.randomUUID(),
      userId: resolvedUserId || `email:${finalEmail}`,
      userEmail: finalEmail,
      userName,
      tranId: cleanTranId,
      status: resolvedStatus,
      amountUsd: resolvedAmountUsd,
      currency: params.currency || payment?.currency || 'USD',
      credits: resolvedCredits,
      title:
        typeof params.title === 'string' && params.title.trim()
          ? params.title.trim().slice(0, 120)
          : resolvedStatus === 'success'
            ? 'សារបញ្ជាក់ការទូទាត់ពី Admin'
            : resolvedStatus === 'failed'
              ? 'សារជូនដំណឹងបញ្ហាការទូទាត់ពី Admin'
              : 'សារជូនដំណឹងពី Admin',
      message: cleanMessage,
      verifiedBy: params.actor,
      senderEmail: params.actor.includes('@') ? params.actor.trim().toLowerCase() : null,
      isRead: false,
      createdAt: new Date().toISOString(),
    };

    store.userNotifications = [notification, ...(store.userNotifications ?? [])].slice(0, 300);
    saveLedger(store);

    return { ok: true as const, status: 200 as const, notification };
  });
}

export function getUserNotificationsForCaller(params: {
  userId: string;
  email?: string | null;
}) {
  const store = loadLedger();
  const cleanEmail = (params.email || store.users[params.userId]?.email || '').trim().toLowerCase();
  const notifications = (store.userNotifications ?? [])
    .filter(
      (n) =>
        (n.userId && n.userId === params.userId) ||
        (cleanEmail && n.userEmail && n.userEmail.trim().toLowerCase() === cleanEmail)
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    ok: true as const,
    notifications,
    unreadCount: notifications.filter((n) => !n.isRead).length,
    email: cleanEmail,
  };
}

export async function markUserNotificationsRead(params: {
  userId: string;
  email?: string | null;
  notificationIds?: string[];
}) {
  return withTxLock(async () => {
    const store = loadLedger();
    const cleanEmail = (params.email || store.users[params.userId]?.email || '').trim().toLowerCase();
    const idSet =
      Array.isArray(params.notificationIds) && params.notificationIds.length > 0
        ? new Set(params.notificationIds)
        : null;

    let unreadCount = 0;
    for (const n of store.userNotifications ?? []) {
      const belongsToCaller =
        (n.userId && n.userId === params.userId) ||
        (cleanEmail && n.userEmail && n.userEmail.trim().toLowerCase() === cleanEmail);
      if (!belongsToCaller) continue;
      if (!idSet || idSet.has(n.id)) {
        n.isRead = true;
      }
      if (!n.isRead) {
        unreadCount += 1;
      }
    }
    saveLedger(store);
    return { ok: true as const, unreadCount };
  });
}

export async function deleteAdminPayments(ids: string[]): Promise<{
  ok: true;
  deletedCount: number;
  deletedIds: string[];
}> {
  const cleanIds = Array.from(
    new Set(
      (Array.isArray(ids) ? ids : [])
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter(Boolean)
    )
  );
  if (cleanIds.length === 0) {
    return { ok: true, deletedCount: 0, deletedIds: [] };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const idSet = new Set(cleanIds);
    const deletedIds: string[] = [];
    const removedTranIds = new Set<string>();

    store.payments = store.payments.filter((p) => {
      const canonical = p.tranId || p.uniquePaymentId;
      const matched =
        idSet.has(p.id) || idSet.has(p.uniquePaymentId) || (p.tranId ? idSet.has(p.tranId) : false);
      if (matched) {
        deletedIds.push(canonical);
        removedTranIds.add(canonical);
        return false;
      }
      return true;
    });

    if (removedTranIds.size > 0) {
      for (const a of store.alerts) {
        if (removedTranIds.has(a.paymentId)) {
          a.isRead = true;
        }
      }
    }

    saveLedger(store);

    const supa = getSupabaseServiceEnv();
    if (supa && deletedIds.length > 0) {
      try {
        const quoted = deletedIds.map((id) => encodeURIComponent(id)).join(',');
        await fetch(
          `${supa.url}/rest/v1/payments?or=(tran_id.in.(${quoted}),unique_payment_id.in.(${quoted}))`,
          {
            method: 'DELETE',
            headers: {
              apikey: supa.serviceKey,
              Authorization: `Bearer ${supa.serviceKey}`,
              Prefer: 'return=minimal',
            },
            signal: AbortSignal.timeout(3500),
          }
        );
      } catch {
        // Non-blocking remote cleanup
      }
    }

    return {
      ok: true as const,
      deletedCount: deletedIds.length,
      deletedIds,
    };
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

export function isPaidProToolSlug(slug: string | null | undefined): boolean {
  if (!slug) return false;
  const tool = SERVER_TOOL_MAP.get(slug.trim());
  return Boolean(tool?.is_pro);
}

export function checkUserProToolEntitlement(params: {
  userId: string | null;
  role: string | null;
  profile?: {
    plan?: string | null;
    role?: string | null;
    pro_expires_at?: string | null;
  } | null;
  toolSlug: string | null | undefined;
}): { entitled: boolean; reason?: 'UNAUTHENTICATED' | 'PRO_ENTITLEMENT_REQUIRED' } {
  const slug = params.toolSlug?.trim();
  if (!slug || !isPaidProToolSlug(slug)) {
    return { entitled: true };
  }
  if (!params.userId) {
    return { entitled: false, reason: 'UNAUTHENTICATED' };
  }
  if (params.role === 'admin' || params.role === 'teacher') {
    return { entitled: true };
  }
  if (
    isProActive(
      params.profile
        ? {
            plan: params.profile.plan === 'pro' ? 'pro' : 'free',
            role:
              params.profile.role === 'admin' || params.profile.role === 'teacher'
                ? params.profile.role
                : 'user',
            pro_expires_at: params.profile.pro_expires_at ?? null,
          }
        : null
    )
  ) {
    return { entitled: true };
  }

  const store = loadLedger();
  const localUser = store.users[params.userId];
  if (localUser) {
    if (
      localUser.plan === 'pro' &&
      (!localUser.proExpiresAt || Date.parse(localUser.proExpiresAt) > Date.now())
    ) {
      return { entitled: true };
    }
    if (localUser.unlockedTools?.includes(slug)) {
      return { entitled: true };
    }
    const tool = SERVER_TOOL_MAP.get(slug);
    if (tool && localUser.credit >= tool.cost) {
      return { entitled: true };
    }
  }

  return { entitled: false, reason: 'PRO_ENTITLEMENT_REQUIRED' };
}

export async function grantManualEntitlement(params: {
  adminId: string;
  userId: string;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  toolSlug?: string | null;
  note?: string;
}): Promise<
  | {
      ok: true;
      grant: ManualGrantRecord;
      user: ReturnType<typeof safePublicUser>;
    }
  | { ok: false; status: number; error: string }
> {
  const userId = String(params.userId || '').trim();
  const adminId = String(params.adminId || '').trim();
  if (!userId) {
    return { ok: false, status: 400, error: 'userId is required.' };
  }
  const cleanPlan: 'free' | 'pro' = params.plan === 'pro' ? 'pro' : 'free';
  const cleanToolSlug =
    typeof params.toolSlug === 'string' && params.toolSlug.trim() ? params.toolSlug.trim() : null;
  const cleanExpiry =
    cleanPlan === 'pro' && typeof params.proExpiresAt === 'string' && params.proExpiresAt.trim()
      ? params.proExpiresAt.trim()
      : null;
  const cleanNote = sanitizeText(params.note ?? '', 240);

  return withTxLock(async () => {
    const store = loadLedger();
    const user = ensureUserRecord(store, userId);
    const now = new Date().toISOString();

    if (params.plan !== undefined) {
      user.plan = cleanPlan;
      user.proExpiresAt = cleanPlan === 'pro' ? cleanExpiry : null;
    }
    if (cleanToolSlug) {
      const nextTools = new Set(user.unlockedTools ?? []);
      nextTools.add(cleanToolSlug);
      user.unlockedTools = Array.from(nextTools);
    }
    user.updatedAt = now;

    const grant: ManualGrantRecord = {
      id: crypto.randomUUID(),
      adminId,
      userId,
      plan: user.plan ?? cleanPlan,
      proExpiresAt: user.proExpiresAt ?? null,
      toolSlug: cleanToolSlug,
      note: cleanNote,
      createdAt: now,
    };
    store.manualGrants = [grant, ...(store.manualGrants ?? [])].slice(0, 500);
    saveLedger(store);

    const supa = getSupabaseServiceEnv();
    if (supa) {
      try {
        if (params.plan !== undefined) {
          await fetch(`${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
            method: 'PATCH',
            headers: {
              apikey: supa.serviceKey,
              Authorization: `Bearer ${supa.serviceKey}`,
              'Content-Type': 'application/json',
              Prefer: 'return=minimal',
            },
            body: JSON.stringify({
              plan: grant.plan,
              pro_expires_at: grant.proExpiresAt,
            }),
            signal: AbortSignal.timeout(3500),
          });
        }
        if (grant.plan === 'pro' || grant.toolSlug) {
          await fetch(`${supa.url}/rest/v1/purchases`, {
            method: 'POST',
            headers: {
              apikey: supa.serviceKey,
              Authorization: `Bearer ${supa.serviceKey}`,
              'Content-Type': 'application/json',
              Prefer: 'return=minimal',
            },
            body: JSON.stringify({
              user_id: userId,
              item_type: grant.toolSlug ? 'tool' : 'plan',
              item_id: grant.toolSlug || 'pro',
              amount: 0,
              currency: 'USD',
              payment_method: 'manual_admin',
              status: 'completed',
              expires_at: grant.proExpiresAt,
            }),
            signal: AbortSignal.timeout(3500),
          });
        }
      } catch {
        // Non-blocking remote mirror
      }
    }

    void pushSystemAndTelegramAlert({
      category: 'payment',
      severity: 'info',
      title: `Manual Access Granted (${grant.toolSlug || grant.plan.toUpperCase()})`,
      message: `Admin ${adminId} granted ${grant.toolSlug ? `tool ${grant.toolSlug}` : `plan ${grant.plan}`} to ${userId}${cleanNote ? ` (${cleanNote})` : ''}.`,
      userEmail: user.email || undefined,
      userName: user.accountName,
      source: 'Manual Admin Grant',
    });

    return { ok: true, grant, user: safePublicUser(user) };
  });
}

export function getManualGrantAuditLogs(): ManualGrantRecord[] {
  const store = loadLedger();
  return [...(store.manualGrants ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createUnmatchedPaymentReviewAlert(params: {
  provider: string;
  tranId?: string | null;
  md5?: string | null;
  amount?: number | null;
  currency?: string | null;
  gatewayRef?: string | null;
}): Promise<AdminAlertRecord> {
  return withTxLock(async () => {
    const store = loadLedger();
    const now = new Date().toISOString();
    const refLabel = params.tranId || params.md5 || 'UNKNOWN_REF';
    const amountInfo =
      typeof params.amount === 'number' && Number.isFinite(params.amount)
        ? ` (${params.amount} ${params.currency || 'USD'})`
        : '';
    const gatewayInfo = params.gatewayRef ? ` [ref: ${params.gatewayRef}]` : '';
    const alert: AdminAlertRecord = {
      id: crypto.randomUUID(),
      type: 'payment_failed',
      paymentId: refLabel,
      userId: null,
      userName: 'Unknown Payer',
      message: `[UNMATCHED_PAYMENT] ${params.provider} webhook could not match pending order ${refLabel}${amountInfo}${gatewayInfo}. Review manually.`,
      isRead: false,
      createdAt: now,
    };
    store.alerts.unshift(alert);
    if (store.alerts.length > 200) store.alerts.length = 200;
    saveLedger(store);
    await mirrorAlertToSupabase(alert);
    void pushSystemAndTelegramAlert({
      category: 'payment',
      severity: 'warning',
      title: `Unmatched Payment Webhook (${refLabel})`,
      message: alert.message,
      source: 'Webhook Receiver',
      dedupeKey: `unmatched:${refLabel}`,
      dedupeWindowMs: 30_000,
    });
    return alert;
  });
}

export async function recordUnmatchedPaymentReview(params: {
  provider: string;
  tranId?: string | null;
  md5?: string | null;
  amount?: number | null;
  currency?: string | null;
  gatewayRef?: string | null;
}): Promise<AdminAlertRecord> {
  return createUnmatchedPaymentReviewAlert(params);
}

export async function resolveServerToolEntitlement(params: {
  slug: string | null | undefined;
  userId: string | null;
  role: string | null;
  profile?: {
    plan?: string | null;
    role?: string | null;
    pro_expires_at?: string | null;
  } | null;
  bearerToken?: string | null;
}): Promise<
  | { entitled: true }
  | { entitled: false; status: 401 | 403; error: string; code: 'UNAUTHENTICATED' | 'PRO_ENTITLEMENT_REQUIRED' }
> {
  const slug = params.slug?.trim();
  if (!slug || !isPaidProToolSlug(slug)) {
    return { entitled: true };
  }
  if (!params.userId) {
    return {
      entitled: false,
      status: 401,
      error: 'Please sign in to access this Pro tool.',
      code: 'UNAUTHENTICATED',
    };
  }
  if (typeof hydrateUserWalletFromSupabase === 'function') {
    try {
      await hydrateUserWalletFromSupabase(params.userId);
    } catch {
      // Fall back to local ledger state if remote hydration fails
    }
  }
  const check = checkUserProToolEntitlement({
    userId: params.userId,
    role: params.role,
    profile: params.profile,
    toolSlug: slug,
  });
  if (check.entitled) {
    return { entitled: true };
  }
  if (check.reason === 'UNAUTHENTICATED') {
    return {
      entitled: false,
      status: 401,
      error: 'Please sign in to access this Pro tool.',
      code: 'UNAUTHENTICATED',
    };
  }
  return {
    entitled: false,
    status: 403,
    error: 'This Pro tool requires an active Pro plan, tool unlock, or sufficient credits.',
    code: 'PRO_ENTITLEMENT_REQUIRED',
  };
}

export interface AdminUserWalletItemView {
  userId: string;
  email: string;
  accountName: string;
  credit: number;
  balance: number;
  creditExpiresAt: string | null;
  creditsExpired: boolean;
  plan: 'free' | 'pro';
  pro_expires_at: string | null;
  pro_daily_limit: number | null;
  role: 'user' | 'teacher' | 'admin';
  updatedAt: string;
}

function isCreditExpiredIso(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) && ts < Date.now();
}

function toAdminUserWalletItem(user: WalletUserRecord): AdminUserWalletItemView {
  const rate = getCreditPerUsd();
  const safeCredit = Number.isFinite(Number(user.credit)) ? Number(user.credit) : 0;
  const safeBalance = Number.isFinite(Number(user.balance))
    ? Math.round(Number(user.balance) * 100) / 100
    : creditsToUsd(safeCredit, rate);
  return {
    userId: user.userId,
    email: user.email || '',
    accountName: user.accountName || 'Student',
    credit: safeCredit,
    balance: safeBalance,
    creditExpiresAt: user.creditExpiresAt ?? null,
    creditsExpired: isCreditExpiredIso(user.creditExpiresAt),
    plan: user.plan === 'pro' ? 'pro' : 'free',
    pro_expires_at: user.proExpiresAt ?? null,
    pro_daily_limit:
      typeof user.proDailyLimit === 'number' && Number.isFinite(user.proDailyLimit)
        ? user.proDailyLimit
        : null,
    role:
      user.role === 'admin' || user.role === 'teacher' || user.role === 'user'
        ? user.role
        : 'user',
    updatedAt: user.updatedAt || new Date().toISOString(),
  };
}

function computeCreditExpiryFromMode(
  mode: 'default' | 'custom' | 'none' | 'keep' | undefined,
  customIso: string | null | undefined,
  existingIso: string | null | undefined
): string | null {
  if (mode === 'keep' || mode === undefined) return existingIso ?? null;
  if (mode === 'none') return null;
  if (mode === 'custom') {
    if (!customIso) return null;
    const ts = Date.parse(customIso);
    return Number.isFinite(ts) ? new Date(ts).toISOString() : existingIso ?? null;
  }
  const days = getDefaultCreditExpiryDays();
  if (days <= 0) return null;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export async function getAdminUserWalletsAsync(): Promise<{
  ok: true;
  creditPerUsd: number;
  defaultCreditExpiryDays: number;
  users: AdminUserWalletItemView[];
}> {
  const store = loadLedger();
  const supa = getSupabaseServiceEnv();

  if (supa) {
    try {
      const res = await fetch(
        `${supa.url}/rest/v1/profiles?select=id,email,full_name,role,plan,pro_expires_at,pro_daily_limit,credit,balance,updated_at&limit=500`,
        {
          headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
          signal: AbortSignal.timeout(4000),
        }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<{
          id?: string;
          email?: string | null;
          full_name?: string | null;
          role?: string | null;
          plan?: string | null;
          pro_expires_at?: string | null;
          pro_daily_limit?: number | null;
          credit?: number | string | null;
          balance?: number | string | null;
          updated_at?: string | null;
        }>;
        let dirty = false;
        const rate = getCreditPerUsd();
        for (const row of rows) {
          if (!row?.id) continue;
          const existing = store.users[row.id];
          const remoteCredit =
            row.credit !== null && row.credit !== undefined && row.credit !== ''
              ? Number(row.credit)
              : NaN;
          const remoteBalance =
            row.balance !== null && row.balance !== undefined && row.balance !== ''
              ? Number(row.balance)
              : NaN;
          if (!existing) {
            const credit = Number.isFinite(remoteCredit) ? remoteCredit : 0;
            const balance = Number.isFinite(remoteBalance)
              ? Math.round(remoteBalance * 100) / 100
              : creditsToUsd(credit, rate);
            const nowIso = row.updated_at || new Date().toISOString();
            store.users[row.id] = {
              userId: row.id,
              accountName: (row.full_name || '').trim() || 'Student',
              email: (row.email || '').trim().toLowerCase(),
              credit,
              balance,
              language: 'km',
              theme: 'light',
              notificationsEnabled: true,
              plan: row.plan === 'pro' ? 'pro' : 'free',
              proExpiresAt: row.pro_expires_at ?? null,
              proDailyLimit:
                typeof row.pro_daily_limit === 'number' && Number.isFinite(row.pro_daily_limit)
                  ? row.pro_daily_limit
                  : null,
              role:
                row.role === 'admin' || row.role === 'teacher' || row.role === 'user'
                  ? row.role
                  : 'user',
              creditExpiresAt: null,
              unlockedTools: [],
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            dirty = true;
          } else {
            if (row.full_name && (!existing.accountName || existing.accountName === 'Student')) {
              existing.accountName = row.full_name.trim();
              dirty = true;
            }
            if (row.email && !existing.email) {
              existing.email = row.email.trim().toLowerCase();
              dirty = true;
            }
            if (!existing.role && (row.role === 'admin' || row.role === 'teacher' || row.role === 'user')) {
              existing.role = row.role;
              dirty = true;
            }
            if (!existing.plan && (row.plan === 'pro' || row.plan === 'free')) {
              existing.plan = row.plan;
              dirty = true;
            }
          }
        }
        if (dirty) saveLedger(store);
      }
    } catch {
      // Keep local ledger view if Supabase is unreachable
    }
  }

  const users = Object.values(store.users)
    .map(toAdminUserWalletItem)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    ok: true,
    creditPerUsd: getCreditPerUsd(),
    defaultCreditExpiryDays: getDefaultCreditExpiryDays(),
    users,
  };
}

export async function adminManageUserProAndCreditsInStore(params: {
  adminId: string;
  adminEmail?: string | null;
  userId?: string;
  email?: string;
  fullName?: string;
  creditMode?: 'none' | 'add' | 'set';
  creditAmount?: number;
  preserveUsd?: boolean;
  creditExpiresAt?: string | null;
  creditExpiryMode?: 'default' | 'custom' | 'none' | 'keep';
  plan?: 'free' | 'pro';
  proDuration?: 'none' | '1m' | '1y' | 'permanent' | 'clear' | 'custom';
  proExpiresAt?: string | null;
  proDailyLimit?: number | null;
  role?: 'user' | 'teacher' | 'admin';
  note?: string;
}): Promise<
  | {
      ok: true;
      creditPerUsd: number;
      creditDelta: number;
      user: AdminUserWalletItemView;
      transaction: WalletTransactionRecord | null;
    }
  | { ok: false; status: number; error: string }
> {
  return withTxLock(async () => {
    const store = loadLedger();
    const rate = getCreditPerUsd();
    const targetEmail = (params.email || '').trim().toLowerCase();
    let targetUserId = (params.userId || '').trim();

    if (!targetUserId && targetEmail) {
      const matched = Object.values(store.users).find(
        (u) => (u.email || '').trim().toLowerCase() === targetEmail
      );
      if (matched) targetUserId = matched.userId;
    }
    if (!targetUserId && !targetEmail) {
      return { ok: false, status: 400, error: 'userId or email is required.' };
    }
    if (!targetUserId) {
      targetUserId = `email:${targetEmail}`;
    }

    const user = ensureUserRecord(store, targetUserId, {
      accountName: params.fullName,
      email: targetEmail || undefined,
    });

    const now = new Date().toISOString();
    const prevCredit = Number.isFinite(Number(user.credit)) ? Number(user.credit) : 0;
    let creditDelta = 0;
    let tx: WalletTransactionRecord | null = null;

    if (typeof params.fullName === 'string' && params.fullName.trim()) {
      user.accountName = params.fullName.trim().slice(0, 120);
    }
    if (targetEmail && !user.email) {
      user.email = targetEmail;
    }
    if (params.role === 'user' || params.role === 'teacher' || params.role === 'admin') {
      user.role = params.role;
    }

    const creditMode = params.creditMode ?? 'none';
    const rawAmount = Number(params.creditAmount);
    if (creditMode === 'add' && Number.isFinite(rawAmount) && rawAmount !== 0) {
      const nextCredit = Math.max(0, Math.round((prevCredit + rawAmount) * 100) / 100);
      creditDelta = Math.round((nextCredit - prevCredit) * 100) / 100;
      user.credit = nextCredit;
      if (!params.preserveUsd) {
        user.balance = creditsToUsd(user.credit, rate);
      }
    } else if (creditMode === 'set' && Number.isFinite(rawAmount) && rawAmount >= 0) {
      const nextCredit = Math.max(0, Math.round(rawAmount * 100) / 100);
      creditDelta = Math.round((nextCredit - prevCredit) * 100) / 100;
      user.credit = nextCredit;
      if (!params.preserveUsd) {
        user.balance = creditsToUsd(user.credit, rate);
      }
    } else if (!params.preserveUsd && !Number.isFinite(Number(user.balance))) {
      user.balance = creditsToUsd(user.credit, rate);
    }

    if (params.creditExpiryMode !== undefined) {
      user.creditExpiresAt = computeCreditExpiryFromMode(
        params.creditExpiryMode,
        params.creditExpiresAt,
        user.creditExpiresAt
      );
    }

    if (params.plan === 'pro' || params.plan === 'free') {
      user.plan = params.plan;
    }
    if (params.proDuration === 'clear') {
      user.plan = 'free';
      user.proExpiresAt = null;
    } else if (params.proDuration === 'permanent') {
      user.plan = 'pro';
      user.proExpiresAt = null;
    } else if (params.proDuration === '1m') {
      user.plan = 'pro';
      const d = new Date();
      d.setMonth(d.getMonth() + 1);
      user.proExpiresAt = d.toISOString();
    } else if (params.proDuration === '1y') {
      user.plan = 'pro';
      const d = new Date();
      d.setFullYear(d.getFullYear() + 1);
      user.proExpiresAt = d.toISOString();
    } else if (params.proDuration === 'custom') {
      user.plan = 'pro';
      if (params.proExpiresAt) {
        const ts = Date.parse(params.proExpiresAt);
        user.proExpiresAt = Number.isFinite(ts) ? new Date(ts).toISOString() : null;
      } else {
        user.proExpiresAt = null;
      }
    } else if (params.plan === 'free' && params.proDuration === 'none') {
      user.proExpiresAt = null;
    }

    if (params.proDailyLimit === null) {
      user.proDailyLimit = null;
    } else if (typeof params.proDailyLimit === 'number' && Number.isFinite(params.proDailyLimit)) {
      user.proDailyLimit = Math.max(0, Math.round(params.proDailyLimit));
    }

    user.updatedAt = now;

    if (creditDelta !== 0) {
      const cleanNote = (params.note || '').trim().slice(0, 220);
      const amountUsd = Math.round((Math.abs(creditDelta) / Math.max(rate, 1)) * 100) / 100;
      tx = {
        id: crypto.randomUUID(),
        userId: user.userId,
        type: 'admin_adjust',
        description:
          cleanNote ||
          `Admin ${params.adminEmail || params.adminId} ${creditDelta > 0 ? 'added' : 'deducted'} ${Math.abs(creditDelta)} credits ($${amountUsd.toFixed(2)})`,
        creditDelta,
        amountUsd: creditDelta > 0 ? amountUsd : -amountUsd,
        createdAt: now,
      };
      store.transactions.unshift(tx);
    }

    const log: AdminActionLogRecord = {
      id: crypto.randomUUID(),
      adminId: params.adminId,
      adminEmail: params.adminEmail ?? null,
      action: 'admin_manage_user',
      targetUserId: user.userId,
      note: (params.note || '').trim() || `Updated user (creditDelta=${creditDelta}, plan=${user.plan}, role=${user.role || 'user'})`,
      createdAt: now,
    };
    store.adminActionLogs = [log, ...(store.adminActionLogs ?? [])].slice(0, 300);

    saveLedger(store);
    if (tx) {
      await mirrorTransactionToSupabase(tx);
    }
    await mirrorProfileToSupabase(user);

    const supa = getSupabaseServiceEnv();
    if (supa && !user.userId.startsWith('email:')) {
      try {
        await fetch(`${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.userId)}`, {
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
            plan: user.plan ?? 'free',
            role: user.role ?? 'user',
            pro_expires_at: user.proExpiresAt ?? null,
            pro_daily_limit: user.proDailyLimit ?? null,
            updated_at: now,
          }),
          signal: AbortSignal.timeout(4000),
        });
      } catch {
        // Non-blocking mirror
      }
    }

    return {
      ok: true,
      creditPerUsd: rate,
      creditDelta,
      user: toAdminUserWalletItem(user),
      transaction: tx,
    };
  });
}

export interface AdminCreditGrantItemView {
  id: string;
  userId: string;
  email: string;
  accountName: string;
  type: 'admin_adjust' | 'topup';
  description: string;
  creditDelta: number;
  amountUsd: number | null;
  createdAt: string;
  currentUserCredit: number;
  currentUserBalance: number;
}

export function getAdminCreditGrants(limit = 120): {
  ok: true;
  creditPerUsd: number;
  grants: AdminCreditGrantItemView[];
} {
  const store = loadLedger();
  const safeLimit = Math.min(Math.max(Math.floor(Number(limit) || 120), 1), 500);
  const rate = getCreditPerUsd();
  const grants = store.transactions
    .filter((tx) => tx.type === 'admin_adjust' || tx.type === 'topup')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, safeLimit)
    .map((tx) => {
      const user = store.users[tx.userId];
      const currentCredit = user ? Number(user.credit) || 0 : 0;
      const currentBalance = user
        ? Number.isFinite(Number(user.balance))
          ? Math.round(Number(user.balance) * 100) / 100
          : creditsToUsd(currentCredit, rate)
        : 0;
      return {
        id: tx.id,
        userId: tx.userId,
        email: user?.email || '',
        accountName: user?.accountName || 'Student',
        type: tx.type as 'admin_adjust' | 'topup',
        description: tx.description,
        creditDelta: tx.creditDelta,
        amountUsd: tx.amountUsd,
        createdAt: tx.createdAt,
        currentUserCredit: currentCredit,
        currentUserBalance: currentBalance,
      };
    });
  return { ok: true, creditPerUsd: rate, grants };
}

export async function deleteAdminCreditGrant(params: {
  adminId: string;
  adminEmail?: string | null;
  transactionId: string;
  userId?: string;
}): Promise<
  | {
      ok: true;
      deletedTransactionId: string;
      reversedCreditDelta: number;
      user: AdminUserWalletItemView;
    }
  | { ok: false; status: number; error: string }
> {
  return withTxLock(async () => {
    const store = loadLedger();
    const rate = getCreditPerUsd();
    const idx = store.transactions.findIndex((t) => t.id === params.transactionId);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Credit grant transaction not found.' };
    }
    const targetTx = store.transactions[idx];
    if (targetTx.type !== 'admin_adjust' && targetTx.type !== 'topup') {
      return { ok: false, status: 400, error: 'Only admin adjustment or top-up records can be reversed.' };
    }
    const userId = targetTx.userId || params.userId || '';
    const user = ensureUserRecord(store, userId);
    const reversedDelta = Number(targetTx.creditDelta) || 0;
    user.credit = Math.max(0, Math.round(((Number(user.credit) || 0) - reversedDelta) * 100) / 100);
    user.balance = creditsToUsd(user.credit, rate);
    user.updatedAt = new Date().toISOString();

    store.transactions.splice(idx, 1);

    const log: AdminActionLogRecord = {
      id: crypto.randomUUID(),
      adminId: params.adminId,
      adminEmail: params.adminEmail ?? null,
      action: 'delete_credit_grant',
      targetUserId: user.userId,
      note: `Reversed ${targetTx.type} grant ${targetTx.id} (${reversedDelta} credits)`,
      createdAt: user.updatedAt,
    };
    store.adminActionLogs = [log, ...(store.adminActionLogs ?? [])].slice(0, 300);

    saveLedger(store);
    await mirrorProfileToSupabase(user);

    const supa = getSupabaseServiceEnv();
    if (supa) {
      try {
        await fetch(
          `${supa.url}/rest/v1/transactions?user_id=eq.${encodeURIComponent(user.userId)}&created_at=eq.${encodeURIComponent(targetTx.createdAt)}`,
          {
            method: 'DELETE',
            headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
            signal: AbortSignal.timeout(3500),
          }
        );
      } catch {
        // Non-blocking remote cleanup
      }
    }

    return {
      ok: true,
      deletedTransactionId: targetTx.id,
      reversedCreditDelta: reversedDelta,
      user: toAdminUserWalletItem(user),
    };
  });
}

export async function deleteAdminUserFromStore(params: {
  adminId: string;
  adminEmail?: string | null;
  userId?: string;
  email?: string;
}): Promise<
  | { ok: true; deletedUserId: string; deletedEmail: string; supabaseDeleted: boolean }
  | { ok: false; status: number; error: string }
> {
  return withTxLock(async () => {
    const store = loadLedger();
    let targetUserId = (params.userId || '').trim();
    const targetEmail = (params.email || '').trim().toLowerCase();

    if (!targetUserId && targetEmail) {
      const found = Object.values(store.users).find(
        (u) => (u.email || '').trim().toLowerCase() === targetEmail
      );
      if (found) targetUserId = found.userId;
    }

    if (!targetUserId) {
      return { ok: false, status: 400, error: 'userId is required to delete a user.' };
    }
    if (targetUserId === params.adminId) {
      return { ok: false, status: 400, error: 'You cannot delete your own active Admin account.' };
    }

    const existing = store.users[targetUserId];
    const resolvedEmail = (existing?.email || targetEmail || '').trim().toLowerCase();

    delete store.users[targetUserId];
    store.transactions = store.transactions.filter((t) => t.userId !== targetUserId);
    store.payments = store.payments.filter((p) => p.userId !== targetUserId);
    if (store.manualCases) {
      store.manualCases = store.manualCases.filter((c) => c.userId !== targetUserId);
    }
    if (store.userNotifications) {
      store.userNotifications = store.userNotifications.filter((n) => n.userId !== targetUserId);
    }

    const log: AdminActionLogRecord = {
      id: crypto.randomUUID(),
      adminId: params.adminId,
      adminEmail: params.adminEmail ?? null,
      action: 'delete_user',
      targetUserId,
      note: `Deleted user ${resolvedEmail || targetUserId} from system`,
      createdAt: new Date().toISOString(),
    };
    store.adminActionLogs = [log, ...(store.adminActionLogs ?? [])].slice(0, 300);

    saveLedger(store);

    let supabaseDeleted = false;
    const supa = getSupabaseServiceEnv();
    if (supa && !targetUserId.startsWith('email:')) {
      try {
        await fetch(`${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(targetUserId)}`, {
          method: 'DELETE',
          headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
          signal: AbortSignal.timeout(4000),
        });
        const authRes = await fetch(
          `${supa.url}/auth/v1/admin/users/${encodeURIComponent(targetUserId)}`,
          {
            method: 'DELETE',
            headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
            signal: AbortSignal.timeout(4000),
          }
        );
        supabaseDeleted = authRes.ok;
      } catch {
        supabaseDeleted = false;
      }
    }

    return {
      ok: true,
      deletedUserId: targetUserId,
      deletedEmail: resolvedEmail,
      supabaseDeleted,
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
