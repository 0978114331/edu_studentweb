import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  DEFAULT_BAKONG_ACCOUNT_ID,
  DEFAULT_BAKONG_ACCOUNT_INFORMATION,
  DEFAULT_BAKONG_ACQUIRING_BANK,
  DEFAULT_BAKONG_MERCHANT_NAME,
  checkBakongTransactionByMd5,
  checkPayWayTransaction,
  classifyPaidAmountAndCurrency,
  computeKhqrMd5,
  doesBakongRecipientMatch,
  getGatewayConfig,
  getGatewayReadiness,
  initiateGatewayPayment,
  isExplicitLiveProvider,
  isLiveGatewayConfigured,
  normalizeBakongCurrency,
  type PaymentGatewayProvider,
} from './paymentGateway.ts';
import {
  resolveEffectiveToolPlan,
  type AdminPlatformSettings,
} from '../Frontend/lib/toolPermissions.ts';
import { publishPaymentEvent } from './paymentEvents.ts';
import { sharedServerDeduplicator } from './utils/requestDedupe.ts';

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
  price?: number;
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
  proDailyLimit?: number | null;
  role?: 'user' | 'teacher' | 'admin';
  unlockedTools?: string[];
  toolTrialUsage?: Record<string, number>;
  creditExpiresAt?: string | null;
  expiredCreditAmount?: number;
  creditsExpired?: boolean;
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
  currency: 'USD' | 'KHR';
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
  planId?: 'free' | 'pro' | null;
  billingCycle?: '1m' | '1y' | null;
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

export interface AdminAuditLogRecord {
  id: string;
  adminId: string | null;
  targetUserId: string;
  targetEmail: string;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  creditDelta: number;
  preserveUsd: boolean;
  note: string;
  createdAt: string;
}

export interface ManualGrantAuditRecord {
  id: string;
  adminId: string;
  userId: string;
  plan?: 'free' | 'pro' | null;
  proExpiresAt?: string | null;
  toolSlug?: string | null;
  note: string;
  createdAt: string;
}

export interface TelegramCaseMessageMeta {
  chatId: string | null;
  messageId: number | null;
  hasPhoto: boolean;
  caption?: string | null;
}

export interface ManualVerificationCaseRecord {
  id: string;
  caseId: string;
  paymentId: string;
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
  receiptImageData?: string | null;
  receiptFileName?: string | null;
  receiptMimeType: string | null;
  receiptSizeBytes: number | null;
  hasReceiptImage: boolean;
  notes: string | null;
  status: 'open' | 'approved' | 'rejected';
  rejectedReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewedChannel: 'admin_dashboard' | 'telegram_bot' | 'auto_reconcile' | null;
  telegramMeta?: TelegramCaseMessageMeta | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminActionLogRecord {
  id: string;
  caseId: string;
  tranId: string;
  action: 'approve' | 'reject';
  actor: string;
  channel: 'admin_dashboard' | 'telegram_bot';
  reason: string | null;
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

interface WalletLedgerStore {
  users: Record<string, WalletUserRecord>;
  transactions: WalletTransactionRecord[];
  payments: PaymentRecord[];
  alerts: AdminAlertRecord[];
  auditLogs?: AdminAuditLogRecord[];
  manualGrants?: ManualGrantAuditRecord[];
  manualCases?: ManualVerificationCaseRecord[];
  adminActionLogs?: AdminActionLogRecord[];
  userNotifications?: UserNotificationRecord[];
  processedWebhookEvents?: Record<string, { tranId: string; status: string; createdAt: string }>;
  bankInfo?: BankReceivingInfo;
  creditPerUsd?: number;
  creditExpiryDays?: number;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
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
    name: 'CV Builder',
    description: 'Create a clean, print-ready A4 CV for free without AI.',
    is_pro: false,
    cost: 0,
    active: true,
    route: '/cv-builder',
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
    price: 4.99,
    active: true,
    route: '/tools/ai-pdf-reader',
  },
  {
    slug: 'ai-doc-summarizer',
    name: 'AI Document Summarizer',
    description: 'Summarize long documents into key points.',
    is_pro: true,
    cost: 1,
    price: 4.99,
    active: true,
    route: '/tools/ai-doc-summarizer',
  },
  {
    slug: 'ai-image-generator',
    name: 'AI Image Generator',
    description: 'Create stunning images from text prompts.',
    is_pro: true,
    cost: 1,
    price: 4.99,
    active: true,
    route: '/tools/ai-image-generator',
  },
  {
    slug: 'ai-logo-generator',
    name: 'AI Logo Generator',
    description: 'Design professional logos in seconds.',
    is_pro: true,
    cost: 1,
    price: 4.99,
    active: true,
    route: '/tools/ai-logo-generator',
  },
  {
    slug: 'ai-presentation',
    name: 'AI Presentation Generator',
    description: 'Build slide decks from a topic outline.',
    is_pro: true,
    cost: 1,
    price: 4.99,
    active: true,
    route: '/tools/ai-presentation',
  },
  {
    slug: 'ai-research',
    name: 'AI Research Assistant',
    description: 'Find and organize research sources.',
    is_pro: true,
    cost: 1,
    price: 4.99,
    active: true,
    route: '/tools/ai-research',
  },
];

const SERVER_TOOL_MAP = new Map<string, ServerToolDefinition>(
  SERVER_TOOLS.map((tool) => [tool.slug, tool])
);

let cachedRemoteAiTools: ServerToolDefinition[] = [];
let lastRemoteAiToolsFetchMs = 0;

export function invalidateServerToolsCatalogCache(): void {
  lastRemoteAiToolsFetchMs = 0;
  sharedServerDeduplicator.invalidate('wallet:remoteAiTools');
}

async function fetchRemoteAiToolsCatalog(): Promise<ServerToolDefinition[]> {
  const supaUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supaKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!supaUrl || !supaKey) return [];

  const now = Date.now();
  if (now - lastRemoteAiToolsFetchMs < 5_000 && cachedRemoteAiTools.length > 0) {
    return cachedRemoteAiTools;
  }

  return sharedServerDeduplicator.run(
    'wallet:remoteAiTools',
    async () => {
      try {
        lastRemoteAiToolsFetchMs = Date.now();
        const res = await fetch(
          `${supaUrl}/rest/v1/ai_tools?select=slug,name_en,description_en,is_pro,price,is_active&limit=150`,
          {
            headers: {
              apikey: supaKey,
              Authorization: `Bearer ${supaKey}`,
            },
            signal: AbortSignal.timeout(2500),
          }
        );
        if (!res.ok) return cachedRemoteAiTools;
        const rows = (await res.json()) as Array<{
          slug?: string | null;
          name_en?: string | null;
          description_en?: string | null;
          is_pro?: boolean | null;
          price?: number | string | null;
          is_active?: boolean | null;
        }>;
        if (!Array.isArray(rows)) return cachedRemoteAiTools;

        const rate = getCreditPerUsd();
        const mapped: ServerToolDefinition[] = [];
        for (const row of rows) {
          const slug = String(row.slug || '').trim();
          if (!slug) continue;
          const base = SERVER_TOOL_MAP.get(slug);
          const parsedPrice = Number(row.price ?? 0);
          const safePrice =
            Number.isFinite(parsedPrice) && parsedPrice > 0
              ? Math.round(parsedPrice * 100) / 100
              : base?.price ?? 0;
          const isPro = typeof row.is_pro === 'boolean' ? row.is_pro : Boolean(base?.is_pro);
          mapped.push({
            slug,
            name: String(row.name_en || base?.name || slug).trim(),
            description: String(row.description_en || base?.description || '').trim(),
            is_pro: isPro,
            cost: isPro ? Math.max(1, Math.round(safePrice * rate) || base?.cost || 1) : 0,
            ...(isPro && safePrice > 0 ? { price: safePrice } : {}),
            active: row.is_active !== false,
            route:
              base?.route ||
              (slug === 'ai-resume-builder' ? '/cv-builder' : `/tools/${slug}`),
          });
        }
        cachedRemoteAiTools = mapped;
        return mapped;
      } catch {
        return cachedRemoteAiTools;
      }
    },
    { ttlMs: 5_000 }
  );
}

export function getServerToolBySlug(
  slug: string | null | undefined,
  settings?: Partial<AdminPlatformSettings> | null
): ServerToolDefinition | null {
  const cleanSlug = String(slug || '').trim();
  if (!cleanSlug) return null;
  const base = SERVER_TOOL_MAP.get(cleanSlug);
  if (!base) return null;
  if (!settings) return base;
  const effective = resolveEffectiveToolPlan(
    base,
    { toolPlanOverrides: settings.toolPlanOverrides },
    getCreditPerUsd()
  );
  return {
    ...base,
    is_pro: effective.is_pro,
    cost: effective.creditCost,
    price: effective.price,
  };
}

export async function getServerToolBySlugAsync(
  slug: string | null | undefined,
  settings?: Partial<AdminPlatformSettings> | null
): Promise<ServerToolDefinition | null> {
  const cleanSlug = String(slug || '').trim();
  if (!cleanSlug) return null;
  const base = SERVER_TOOL_MAP.get(cleanSlug);
  const remoteRows = await fetchRemoteAiToolsCatalog();
  const remote = remoteRows.find((r) => r.slug === cleanSlug) || null;
  const combined: ServerToolDefinition | null = remote
    ? {
        ...(base || remote),
        name: remote.name || base?.name || cleanSlug,
        description: remote.description || base?.description || '',
        is_pro: remote.is_pro,
        price: remote.price ?? base?.price,
        cost: remote.cost ?? base?.cost ?? (remote.is_pro ? 1 : 0),
        active: remote.active,
        route: base?.route || remote.route,
      }
    : base || null;

  if (!combined) return null;
  if (!settings) return combined;
  const effective = resolveEffectiveToolPlan(
    combined,
    { toolPlanOverrides: settings.toolPlanOverrides },
    getCreditPerUsd()
  );
  return {
    ...combined,
    is_pro: effective.is_pro,
    cost: effective.creditCost,
    price: effective.price,
  };
}

function getConfiguredProToolTrialLimit(
  slug: string,
  settings?: Partial<AdminPlatformSettings> | null
): number {
  const cleanSlug = String(slug || '').trim();
  if (!cleanSlug) return 0;
  const raw = settings?.proToolFreeTrials?.[cleanSlug];
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(100, Math.floor(raw));
}

function getUserToolTrialCount(user: Pick<WalletUserRecord, 'toolTrialUsage'> | undefined, slug: string): number {
  const cleanSlug = String(slug || '').trim();
  if (!user || !cleanSlug || !user.toolTrialUsage) return 0;
  const raw = user.toolTrialUsage[cleanSlug];
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

function mergeTrialCountsFromTransactions(
  user: WalletUserRecord,
  transactions: WalletTransactionRecord[]
): boolean {
  const counts: Record<string, number> = {};
  for (const tx of transactions) {
    if (tx.userId !== user.userId || !tx.description) continue;
    const match = tx.description.match(/\[trial:([a-z0-9-]+)\]\s*$/i);
    if (!match?.[1]) continue;
    const slug = match[1].trim();
    if (!slug) continue;
    counts[slug] = (counts[slug] ?? 0) + 1;
  }
  let changed = false;
  if (Object.keys(counts).length > 0) {
    user.toolTrialUsage = { ...(user.toolTrialUsage ?? {}) };
    for (const [slug, count] of Object.entries(counts)) {
      const existing = user.toolTrialUsage[slug] ?? 0;
      if (count > existing) {
        user.toolTrialUsage[slug] = count;
        changed = true;
      }
    }
  }
  return changed;
}

export function checkUserProToolEntitlement(params: {
  userId: string | null;
  role: string | null;
  profile: {
    plan?: string | null;
    role?: string | null;
    pro_expires_at?: string | null;
    pro_daily_limit?: number | null;
  } | null;
  toolSlug: string;
  settings?: Partial<AdminPlatformSettings> | null;
}): { entitled: true } | { entitled: false; reason: 'UNAUTHENTICATED' | 'PRO_ENTITLEMENT_REQUIRED' } {
  const effectiveRole = params.role || params.profile?.role || null;
  if (effectiveRole === 'admin' || effectiveRole === 'teacher') {
    return { entitled: true };
  }
  if (!params.userId) {
    return { entitled: false, reason: 'UNAUTHENTICATED' };
  }
  if (params.profile?.plan === 'pro') {
    const exp = params.profile.pro_expires_at ? Date.parse(params.profile.pro_expires_at) : NaN;
    if (!params.profile.pro_expires_at || Number.isNaN(exp) || exp > Date.now()) {
      return { entitled: true };
    }
  }
  const store = loadLedger();
  const walletUser = store.users[params.userId];
  if (walletUser) {
    if (Array.isArray(walletUser.unlockedTools) && walletUser.unlockedTools.includes(params.toolSlug)) {
      return { entitled: true };
    }
    if (resolveActiveWalletPlan(walletUser) === 'pro') {
      return { entitled: true };
    }
    const tool = getServerToolBySlug(params.toolSlug, params.settings);
    const requiredCost = Math.max(1, tool?.cost ?? 1);
    if ((Number(walletUser.credit) || 0) >= requiredCost) {
      return { entitled: true };
    }
  }
  const trialLimit = getConfiguredProToolTrialLimit(params.toolSlug, params.settings);
  const usedTrials = getUserToolTrialCount(walletUser, params.toolSlug);
  if (trialLimit > 0 && usedTrials < trialLimit) {
    return { entitled: true };
  }
  return { entitled: false, reason: 'PRO_ENTITLEMENT_REQUIRED' };
}

function appendAndEmitUserNotification(
  store: WalletLedgerStore,
  input: Omit<UserNotificationRecord, 'id' | 'isRead'>
): UserNotificationRecord {
  if (!Array.isArray(store.userNotifications)) store.userNotifications = [];
  const record: UserNotificationRecord = {
    id: crypto.randomUUID(),
    isRead: false,
    ...input,
  };
  store.userNotifications.unshift(record);
  if (store.userNotifications.length > 300) {
    store.userNotifications.length = 300;
  }
  publishPaymentEvent({
    type: 'user_notification',
    id: record.id,
    userId: record.userId,
    userEmail: record.userEmail,
    tranId: record.tranId,
    status: record.status,
    amountUsd: record.amountUsd,
    currency: record.currency,
    credits: record.credits,
    title: record.title,
    message: record.message,
    senderEmail: record.senderEmail,
    createdAt: record.createdAt,
  });
  return record;
}

const AUTO_ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const LOW_CREDIT_ALERT_THRESHOLD = 10;
const EXPIRING_SOON_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

function hasRecentAutoAlert(
  store: WalletLedgerStore,
  userId: string,
  userEmail: string,
  tagTranId: string,
  nowMs: number
): boolean {
  const cleanEmail = userEmail.trim().toLowerCase();
  return (store.userNotifications ?? []).some((n) => {
    if (n.tranId !== tagTranId) return false;
    const owns =
      n.userId === userId ||
      (cleanEmail.length > 0 && n.userEmail.trim().toLowerCase() === cleanEmail);
    if (!owns) return false;
    const createdMs = Date.parse(n.createdAt || '');
    return Number.isFinite(createdMs) && nowMs - createdMs < AUTO_ALERT_COOLDOWN_MS;
  });
}

function emitAutoAccountWarningsIfNeeded(
  store: WalletLedgerStore,
  user: WalletUserRecord
): boolean {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const emailDisplay = user.email || user.accountName || user.userId;
  let emitted = false;

  if (user.credit > 0 && user.credit <= LOW_CREDIT_ALERT_THRESHOLD) {
    const tag = 'auto:low-credit';
    if (!hasRecentAutoAlert(store, user.userId, user.email || '', tag, nowMs)) {
      appendAndEmitUserNotification(store, {
        userId: user.userId,
        userEmail: user.email || '',
        tranId: tag,
        status: 'info',
        amountUsd: null,
        currency: 'USD',
        credits: user.credit,
        title: 'Credit ជិតអស់ហើយ · Credits Running Low',
        message: `Email: ${emailDisplay} · Credit នៅសល់៖ ${user.credit.toLocaleString()} CR ($${Number(user.balance || 0).toFixed(2)})\nសូមបញ្ចូល Credit បន្ថែមដើម្បីបន្តប្រើប្រាស់ AI ដោយរលូន។`,
        senderEmail: null,
        createdAt: nowIso,
      });
      emitted = true;
    }
  }

  if (user.plan === 'pro' && user.proExpiresAt) {
    const proExpMs = Date.parse(user.proExpiresAt);
    if (Number.isFinite(proExpMs) && proExpMs > nowMs && proExpMs - nowMs <= EXPIRING_SOON_WINDOW_MS) {
      const daysLeft = Math.max(1, Math.ceil((proExpMs - nowMs) / 86_400_000));
      const dateStr = user.proExpiresAt.slice(0, 10);
      const tag = `auto:expiring-pro:${dateStr}`;
      if (!hasRecentAutoAlert(store, user.userId, user.email || '', tag, nowMs)) {
        appendAndEmitUserNotification(store, {
          userId: user.userId,
          userEmail: user.email || '',
          tranId: tag,
          status: 'info',
          amountUsd: null,
          currency: 'USD',
          credits: user.credit,
          title: 'គម្រោង Pro ជិតផុតកំណត់ · Pro Plan Expiring Soon',
          message: `Email: ${emailDisplay} · គម្រោង Pro នៅសល់ ${daysLeft} ថ្ងៃ (ផុតកំណត់ ${dateStr}) · Credit: ${user.credit.toLocaleString()} CR`,
          senderEmail: null,
          createdAt: nowIso,
        });
        emitted = true;
      }
    }
  }

  if (user.creditExpiresAt && user.credit > 0) {
    const creditExpMs = Date.parse(user.creditExpiresAt);
    if (
      Number.isFinite(creditExpMs) &&
      creditExpMs > nowMs &&
      creditExpMs - nowMs <= EXPIRING_SOON_WINDOW_MS
    ) {
      const daysLeft = Math.max(1, Math.ceil((creditExpMs - nowMs) / 86_400_000));
      const dateStr = user.creditExpiresAt.slice(0, 10);
      const tag = `auto:expiring-credit:${dateStr}`;
      if (!hasRecentAutoAlert(store, user.userId, user.email || '', tag, nowMs)) {
        appendAndEmitUserNotification(store, {
          userId: user.userId,
          userEmail: user.email || '',
          tranId: tag,
          status: 'info',
          amountUsd: null,
          currency: 'USD',
          credits: user.credit,
          title: 'Credit ជិតផុតកំណត់ · Credits Expiring Soon',
          message: `Email: ${emailDisplay} · Credit ចំនួន ${user.credit.toLocaleString()} CR ជិតផុតកំណត់នៅ ${daysLeft} ថ្ងៃទៀត (${dateStr})។`,
          senderEmail: null,
          createdAt: nowIso,
        });
        emitted = true;
      }
    }
  }

  return emitted;
}

async function mirrorPurchaseRecordToSupabase(
  payment: PaymentRecord,
  user: WalletUserRecord,
  billingCycle: '1m' | '1y' | null
): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa || payment.userId.startsWith('email:')) return;
  const invoiceNo =
    payment.invoiceNumber ||
    payment.tranId ||
    payment.uniquePaymentId;
  const normalizedUsd = toNormalizedUsd(payment.amountUsd, payment.currency);
  const expiresAt =
    billingCycle === '1m' || billingCycle === '1y'
      ? user.proExpiresAt ?? addSubscriptionDurationIso(billingCycle, null)
      : user.creditExpiresAt ?? null;
  try {
    const checkRes = await fetch(
      `${supa.url}/rest/v1/purchases?invoice_number=eq.${encodeURIComponent(invoiceNo)}&select=id,status&limit=1`,
      {
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
        },
        signal: AbortSignal.timeout(3000),
      }
    );
    if (checkRes.ok) {
      const existing = (await checkRes.json()) as Array<{ id?: string; status?: string }>;
      if (Array.isArray(existing) && existing.length > 0) {
        const existingRow = existing[0];
        if (existingRow?.status !== 'completed' && existingRow?.id) {
          await fetch(
            `${supa.url}/rest/v1/purchases?id=eq.${encodeURIComponent(existingRow.id)}`,
            {
              method: 'PATCH',
              headers: {
                apikey: supa.serviceKey,
                Authorization: `Bearer ${supa.serviceKey}`,
                'Content-Type': 'application/json',
                Prefer: 'return=minimal',
              },
              body: JSON.stringify({
                status: 'completed',
                amount: normalizedUsd,
                payment_method: payment.method.toLowerCase(),
                expires_at: expiresAt,
              }),
              signal: AbortSignal.timeout(3000),
            }
          ).catch(() => undefined);
        }
        return;
      }
    }
    const baseRow: Record<string, unknown> = {
      user_id: payment.userId,
      item_type: billingCycle ? 'plan' : 'credits',
      item_id: null,
      amount: normalizedUsd,
      currency: 'USD',
      payment_method: payment.method.toLowerCase(),
      card_last4: null,
      status: 'completed',
      billing_cycle: billingCycle ?? 'once',
      plan_months: billingCycle === '1y' ? 12 : billingCycle === '1m' ? 1 : 0,
      invoice_number: invoiceNo,
      expires_at: expiresAt,
      created_at: payment.createdAt,
    };
    const insertRes = await fetch(`${supa.url}/rest/v1/purchases`, {
      method: 'POST',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(baseRow),
      signal: AbortSignal.timeout(3500),
    });
    if (!insertRes.ok) {
      // Fallback for older schemas without extended invoice columns
      await fetch(`${supa.url}/rest/v1/purchases`, {
        method: 'POST',
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          user_id: payment.userId,
          item_type: 'plan',
          item_id: null,
          amount: normalizedUsd,
          currency: 'USD',
          payment_method: payment.method.toLowerCase(),
          status: 'completed',
          created_at: payment.createdAt,
        }),
        signal: AbortSignal.timeout(3500),
      });
    }
  } catch {
    // Non-blocking purchase sync mirror
  }
}

function isEditOrDeletionNotification(n: UserNotificationRecord): boolean {
  const tid = typeof n.tranId === 'string' ? n.tranId : '';
  return tid.startsWith('del:') || tid.startsWith('edit:') || !tid;
}

export function listUserNotificationsForOwner(params: {
  userId: string;
  userEmail?: string | null;
  includeAllAdminHistory?: boolean;
}): { ok: true; notifications: UserNotificationRecord[]; unreadCount: number } {
  const store = loadLedger();
  const cleanUserId = String(params.userId || '').trim();
  const cleanEmail = typeof params.userEmail === 'string' ? params.userEmail.trim().toLowerCase() : '';
  const includeAll = Boolean(params.includeAllAdminHistory);
  const items = (store.userNotifications ?? [])
    .filter((n) => {
      if (cleanUserId && n.userId === cleanUserId) return true;
      if (cleanEmail && n.userEmail && n.userEmail.trim().toLowerCase() === cleanEmail) return true;
      if (includeAll && isEditOrDeletionNotification(n)) return true;
      return false;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, includeAll ? 80 : 60);
  const unreadCount = items.reduce((acc, item) => acc + (item.isRead ? 0 : 1), 0);
  return { ok: true, notifications: items, unreadCount };
}

export async function markUserNotificationsReadForOwner(params: {
  userId: string;
  email?: string | null;
  userEmail?: string | null;
  notificationIds?: string[];
  includeAllAdminHistory?: boolean;
}): Promise<{ ok: true; unreadCount: number }> {
  return withTxLock(async () => {
    const store = loadLedger();
    const cleanUserId = String(params.userId || '').trim();
    const rawEmail = params.email ?? params.userEmail ?? null;
    const cleanEmail = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
    const includeAll = Boolean(params.includeAllAdminHistory);
    const filterIds =
      Array.isArray(params.notificationIds) && params.notificationIds.length > 0
        ? new Set(params.notificationIds.map((id) => String(id).trim()).filter(Boolean))
        : null;
    let changed = false;
    for (const item of store.userNotifications ?? []) {
      const owns =
        (cleanUserId && item.userId === cleanUserId) ||
        (cleanEmail && item.userEmail && item.userEmail.trim().toLowerCase() === cleanEmail) ||
        (includeAll && isEditOrDeletionNotification(item));
      if (!owns) continue;
      if (filterIds && !filterIds.has(item.id)) continue;
      if (!item.isRead) {
        item.isRead = true;
        changed = true;
      }
    }
    if (changed) saveLedger(store);
    const remaining = (store.userNotifications ?? []).filter((item) => {
      const owns =
        (cleanUserId && item.userId === cleanUserId) ||
        (cleanEmail && item.userEmail && item.userEmail.trim().toLowerCase() === cleanEmail) ||
        (includeAll && isEditOrDeletionNotification(item));
      return owns && !item.isRead;
    }).length;
    return { ok: true, unreadCount: remaining };
  });
}

export const markUserNotificationsRead = markUserNotificationsReadForOwner;

export function getUserNotificationsForCaller(params: {
  userId: string;
  email?: string | null;
  userEmail?: string | null;
  includeAllAdminHistory?: boolean;
}) {
  return listUserNotificationsForOwner({
    userId: params.userId,
    userEmail: params.email ?? params.userEmail ?? null,
    includeAllAdminHistory: params.includeAllAdminHistory,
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
  senderEmail?: string | null;
  actor?: string | null;
}): Promise<
  | { ok: true; status: number; notification: UserNotificationRecord }
  | { ok: false; status: number; error: string }
> {
  const cleanMessage = sanitizeText(params.message, 600);
  if (!cleanMessage) {
    return { ok: false, status: 400, error: 'Message text is required.' };
  }
  const rawUserId = typeof params.userId === 'string' ? params.userId.trim() : '';
  const rawEmail = typeof params.userEmail === 'string' ? params.userEmail.trim().toLowerCase() : '';
  if (!rawUserId && !rawEmail) {
    return { ok: false, status: 400, error: 'Target userId or userEmail is required.' };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    let targetUserId = rawUserId;
    let targetEmail = rawEmail;

    if (!targetUserId && targetEmail) {
      const matched = Object.values(store.users).find(
        (u) => u.email && u.email.trim().toLowerCase() === targetEmail
      );
      if (matched) targetUserId = matched.userId;
    }
    if (targetUserId && !targetEmail && store.users[targetUserId]?.email) {
      targetEmail = (store.users[targetUserId].email || '').trim().toLowerCase();
    }
    if (!targetUserId && targetEmail) {
      targetUserId = `email:${targetEmail}`;
    }

    const cleanStatus: 'success' | 'failed' | 'info' =
      params.status === 'success' || params.status === 'failed' ? params.status : 'info';
    const cleanTitle = sanitizeText(params.title, 120) || 'Admin Notification';
    const cleanTranId =
      typeof params.tranId === 'string' && params.tranId.trim()
        ? sanitizeText(params.tranId.trim(), 80)
        : null;
    const cleanAmount =
      typeof params.amountUsd === 'number' && Number.isFinite(params.amountUsd) && params.amountUsd >= 0
        ? Math.round(params.amountUsd * 100) / 100
        : null;
    const cleanCurrency: 'USD' | 'KHR' = params.currency === 'KHR' ? 'KHR' : 'USD';
    const cleanCredits =
      typeof params.credits === 'number' && Number.isFinite(params.credits)
        ? Math.max(0, Math.round(params.credits))
        : 0;
    const rawSender =
      typeof params.senderEmail === 'string' && params.senderEmail.trim()
        ? params.senderEmail
        : typeof params.actor === 'string' && params.actor.trim()
          ? params.actor
          : '';
    const cleanSender = rawSender ? sanitizeText(rawSender.trim().toLowerCase(), 140) : null;

    const notification = appendAndEmitUserNotification(store, {
      userId: targetUserId,
      userEmail: targetEmail,
      tranId: cleanTranId,
      status: cleanStatus,
      amountUsd: cleanAmount,
      currency: cleanCurrency,
      credits: cleanCredits,
      title: cleanTitle,
      message: cleanMessage,
      senderEmail: cleanSender,
      createdAt: new Date().toISOString(),
    });
    saveLedger(store);
    return { ok: true, status: 200, notification };
  });
}

export const sendAdminUserPaymentNotification = sendAdminUserNotification;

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
    const rounded = Math.round(raw);
    // Normalize legacy 100/USD default to current standard ($1 = 20 Credits, 1 Credit = $0.05)
    return rounded === 100 ? SYSTEM_DEFAULT_CREDIT_PER_USD : rounded;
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
  return sharedServerDeduplicator.run(
    'wallet:creditRate',
    async () => {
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
    },
    { ttlMs: 10_000 }
  );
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
    sharedServerDeduplicator.invalidate('wallet:creditRate');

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

export function getDefaultCreditExpiryDays(): number {
  const raw = Number(process.env.CREDIT_EXPIRY_DAYS);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 3650) {
    return Math.round(raw);
  }
  return SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS;
}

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
  return getDefaultCreditExpiryDays();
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
      const raw = Number(rows?.[0]?.value_en);
      if (Number.isFinite(raw) && raw >= 0 && raw <= 3650) {
        const store = loadLedger();
        const rounded = Math.round(raw);
        if (store.creditExpiryDays !== rounded) {
          store.creditExpiryDays = rounded;
          saveLedger(store);
        }
        return rounded;
      }
    }
  } catch {
    // Non-blocking fallback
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

  const parsed = isReset ? SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS : Number(daysInput);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 3650) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_EXPIRY_DAYS',
      error: 'Credit expiry days must be between 0 (never) and 3,650.',
    };
  }
  const rounded = Math.round(parsed);

  return withTxLock(async () => {
    const store = loadLedger();
    store.creditExpiryDays = rounded;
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
              id: 'wallet.credit_expiry_days',
              section: 'wallet',
              value_en: String(rounded),
              value_km: String(rounded),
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
      defaultCreditExpiryDays: rounded,
      systemDefaultCreditExpiryDays: SYSTEM_DEFAULT_CREDIT_EXPIRY_DAYS,
    };
  });
}

function computeNewCreditExpiresAt(days = getCreditExpiryDays()): string | null {
  if (!Number.isFinite(days) || days <= 0) return null;
  return new Date(Date.now() + Math.round(days) * 86_400_000).toISOString();
}

function applyAutomaticCreditExpirationIfNeeded(
  store: WalletLedgerStore,
  user: WalletUserRecord
): boolean {
  if (!user.creditExpiresAt) return false;
  const expMs = Date.parse(user.creditExpiresAt);
  if (!Number.isFinite(expMs) || expMs > Date.now()) return false;
  if (user.credit <= 0 && user.creditsExpired) return false;

  const expiredAmount = Math.max(0, Number(user.credit) || 0);
  if (expiredAmount > 0) {
    user.expiredCreditAmount = expiredAmount;
    user.credit = 0;
    user.balance = 0;
  }
  user.creditsExpired = true;
  user.updatedAt = new Date().toISOString();
  saveLedger(store);
  return true;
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
    rawStatus === 'paid' || rawStatus === 'credited'
      ? 'paid'
      : rawStatus === 'failed'
        ? 'failed'
        : rawStatus === 'verifying_manual'
          ? 'verifying_manual'
          : rawStatus === 'expired'
            ? 'expired'
            : 'pending';
  const rawCurrency = String(row.currency || 'USD').toUpperCase();
  const currency: 'USD' | 'KHR' = rawCurrency === 'KHR' ? 'KHR' : 'USD';
  const rawProvider = String(row.provider || 'sandbox').toLowerCase();
  const provider: PaymentGatewayProvider =
    rawProvider === 'bakong' || rawProvider === 'payway' ? rawProvider : 'sandbox';
  const rawMethod = String(row.method || 'KHQR') as PaymentMethod;
  const method: PaymentMethod = ALLOWED_PAYMENT_METHODS.has(rawMethod) ? rawMethod : 'KHQR';
  const tranId = String(row.tran_id || row.unique_payment_id).trim();
  const payloadObj =
    row.webhook_payload && typeof row.webhook_payload === 'object' ? row.webhook_payload : null;
  const manualMeta =
    payloadObj && typeof payloadObj.manualMeta === 'object' && payloadObj.manualMeta
      ? (payloadObj.manualMeta as Record<string, unknown>)
      : null;
  const payloadBillingCycle =
    payloadObj &&
    (payloadObj.planBillingCycle === '1m' || payloadObj.planBillingCycle === '1y')
      ? (payloadObj.planBillingCycle as '1m' | '1y')
      : null;
  const payloadPlanId: 'free' | 'pro' | null =
    payloadObj?.planId === 'pro'
      ? 'pro'
      : payloadObj?.planId === 'free'
        ? 'free'
        : payloadBillingCycle
          ? 'pro'
          : null;
  const payloadToolSlug =
    payloadObj && typeof payloadObj.toolSlug === 'string' && payloadObj.toolSlug.trim()
      ? payloadObj.toolSlug.trim()
      : null;
  const payloadWebhookStatus =
    payloadObj && typeof payloadObj.webhookStatus === 'string' ? payloadObj.webhookStatus : null;
  const extraRow = row as SupabasePaymentRow & {
    verified_by?: string | null;
    event_id?: string | null;
    reference_code?: string | null;
    manual_case_id?: string | null;
    rejected_reason?: string | null;
    updated_at?: string | null;
  };
  const resolvedCaseId =
    extraRow.manual_case_id ??
    (manualMeta && typeof manualMeta.manualCaseId === 'string' ? manualMeta.manualCaseId : null) ??
    null;
  const resolvedRefCode =
    extraRow.reference_code ??
    (manualMeta && typeof manualMeta.referenceCode === 'string' ? manualMeta.referenceCode : null) ??
    null;
  const resolvedRejectedReason =
    extraRow.rejected_reason ??
    (payloadObj && typeof payloadObj.rejectedReason === 'string' ? payloadObj.rejectedReason : null) ??
    null;
  const resolvedUserName =
    (manualMeta && typeof manualMeta.userName === 'string' && manualMeta.userName.trim()) ||
    'Student';
  const resolvedUserEmail =
    (manualMeta && typeof manualMeta.userEmail === 'string' && manualMeta.userEmail.trim()) || '';

  return {
    id: row.id || crypto.randomUUID(),
    userId: row.user_id,
    userName: resolvedUserName,
    userEmail: resolvedUserEmail,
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
    planId: payloadPlanId,
    billingCycle: payloadBillingCycle,
    toolSlug: payloadToolSlug,
    verifiedBy: extraRow.verified_by ?? null,
    eventId: extraRow.event_id ?? null,
    referenceCode: resolvedRefCode,
    manualCaseId: resolvedCaseId,
    rejectedReason: resolvedRejectedReason,
    webhookStatus:
      status === 'paid'
        ? 'verified_paid'
        : status === 'failed'
          ? 'failed'
          : status === 'verifying_manual'
            ? 'verifying_manual'
            : payloadWebhookStatus || 'awaiting_webhook',
    webhookPayload: row.webhook_payload ?? null,
    webhookVerifiedAt: row.webhook_verified_at ?? null,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: extraRow.updated_at ?? row.created_at ?? new Date().toISOString(),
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
  const merged: PaymentRecord = {
    ...existing,
    ...incoming,
    userName: existing.userName && existing.userName !== 'Student' ? existing.userName : incoming.userName,
    userEmail: existing.userEmail || incoming.userEmail,
    status:
      existing.status === 'paid' || existing.status === 'credited' || incoming.status === 'paid' || incoming.status === 'credited'
        ? 'paid'
        : existing.status === 'failed' || incoming.status === 'failed'
          ? 'failed'
          : existing.status === 'verifying_manual' || incoming.status === 'verifying_manual'
            ? 'verifying_manual'
            : existing.status === 'expired' || incoming.status === 'expired'
              ? 'expired'
              : 'pending',
    verifiedBy: incoming.verifiedBy ?? existing.verifiedBy ?? null,
    eventId: incoming.eventId ?? existing.eventId ?? null,
    referenceCode: incoming.referenceCode ?? existing.referenceCode ?? null,
    manualCaseId: incoming.manualCaseId ?? existing.manualCaseId ?? null,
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
    filters.push(`tran_id.eq.${enc}`, `unique_payment_id.eq.${enc}`, `invoice_number.eq.${enc}`);
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanTranId)) {
      filters.push(`id.eq.${enc}`);
    }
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
  verifiedBy?: string;
  eventId?: string | null;
  referenceCode?: string | null;
}): Promise<{
  handled: boolean;
  ok?: boolean;
  code?: 'CREDITED' | 'DUPLICATE_BLOCKED' | 'FAILED_RECORDED';
  alreadyProcessed?: boolean;
  needsDuplicateAlert?: boolean;
  paymentStatus?: 'PAID' | 'FAILED';
  verifiedBy?: string | null;
  credit?: number;
  balance?: number;
  creditsAdded?: number;
}> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return { handled: false };
  try {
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
        p_reference_code: params.referenceCode ?? null,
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
        `${supa.url}/rest/v1/payments?user_id=eq.${encUser}&order=created_at.desc&limit=25`,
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
        mergeTrialCountsFromTransactions(user, mapped);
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
      fetch(`${supa.url}/rest/v1/payments?order=created_at.desc&limit=1000`, {
        headers,
        signal: AbortSignal.timeout(4500),
      }),
      fetch(`${supa.url}/rest/v1/admin_alerts?order=created_at.desc&limit=200`, {
        headers,
        signal: AbortSignal.timeout(4000),
      }),
      fetch(`${supa.url}/rest/v1/profiles?select=id,full_name,credit,balance&limit=1000`, {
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

export async function reconcilePendingBakongPayments(params?: {
  userId?: string;
  maxChecks?: number;
  windowHours?: number;
  nowMs?: number;
  skipExpired?: boolean;
  providerChecker?: (payment: PaymentRecord) => Promise<{
    verified: boolean;
    status: 'PAID' | 'FAILED' | 'PENDING';
    amount?: number | null;
    currency?: string | null;
    gatewayRef?: string | null;
    recipientAccountId?: string | null;
  }>;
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
  const windowHours =
    typeof params?.windowHours === 'number' && Number.isFinite(params.windowHours) && params.windowHours > 0
      ? params.windowHours
      : 24;
  const nowMs = typeof params?.nowMs === 'number' && Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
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
      if (hasCustomChecker) {
        return Boolean((p.tranId || p.uniquePaymentId || '').trim());
      }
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
      if (hasCustomChecker && params?.providerChecker) {
        const check = await params.providerChecker(p);
        if (check.verified && (check.status === 'PAID' || check.status === 'FAILED')) {
          res = await creditOnce({
            tranId: p.tranId || p.uniquePaymentId,
            verifiedStatus: check.status,
            paidAmount: check.amount ?? p.amountUsd,
            paidCurrency: check.currency ?? p.currency ?? 'USD',
            gatewayRef: check.gatewayRef ?? undefined,
            referenceCode: check.gatewayRef ?? undefined,
            verifiedBy: 'CRON_RECONCILE',
          });
        } else {
          res = {
            ok: true,
            status: 200,
            code: 'PENDING',
            paymentStatus: 'PENDING',
            tran_id: p.tranId || p.uniquePaymentId,
            message: 'Payment is still pending.',
            creditsAdded: 0,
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
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        manualGrants: Array.isArray(parsed.manualGrants) ? parsed.manualGrants : [],
        manualCases: Array.isArray(parsed.manualCases) ? parsed.manualCases : [],
        adminActionLogs: Array.isArray(parsed.adminActionLogs) ? parsed.adminActionLogs : [],
        userNotifications: Array.isArray(parsed.userNotifications) ? parsed.userNotifications : [],
        processedWebhookEvents:
          parsed.processedWebhookEvents && typeof parsed.processedWebhookEvents === 'object'
            ? parsed.processedWebhookEvents
            : {},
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
    auditLogs: [],
    manualGrants: [],
    manualCases: [],
    adminActionLogs: [],
    userNotifications: [],
    processedWebhookEvents: {},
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
  return {
    userId: user.userId,
    accountName: user.accountName,
    email: user.email,
    credit: user.credit,
    balance: user.balance,
    unlockedTools: Array.isArray(user.unlockedTools) ? [...user.unlockedTools] : [],
    toolTrialUsage: user.toolTrialUsage ? { ...user.toolTrialUsage } : {},
    ...(activePlan ? { plan: activePlan } : {}),
    ...(user.proExpiresAt !== undefined ? { proExpiresAt: user.proExpiresAt } : {}),
    creditExpiresAt: user.creditExpiresAt ?? null,
    creditsExpired: Boolean(user.creditsExpired),
    expiredCreditAmount: Number(user.expiredCreditAmount ?? 0),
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
    const fullPayload = {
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
      manual_case_id: payment.manualCaseId ?? null,
      reference_code: payment.referenceCode ?? null,
      rejected_reason: payment.rejectedReason ?? null,
      webhook_payload: payment.webhookPayload,
      webhook_verified_at: payment.webhookVerifiedAt,
      created_at: payment.createdAt,
    };
    const res = await fetch(`${supa.url}/rest/v1/payments?on_conflict=unique_payment_id`, {
      method: 'POST',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([fullPayload]),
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
      // Retry with minimal core schema columns if newer migration columns are not yet present
      if (res.status === 400 || res.status === 404 || res.status === 422) {
        const minimalPayload = {
          user_id: payment.userId,
          unique_payment_id: payment.uniquePaymentId || persistedTranId,
          amount_usd: payment.amountUsd,
          credits: payment.credits,
          method: payment.method,
          status: payment.status,
          webhook_payload: payment.webhookPayload,
          webhook_verified_at: payment.webhookVerifiedAt,
          created_at: payment.createdAt,
        };
        const retryRes = await fetch(`${supa.url}/rest/v1/payments?on_conflict=unique_payment_id`, {
          method: 'POST',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal',
          },
          body: JSON.stringify([minimalPayload]),
          signal: AbortSignal.timeout(3500),
        });
        if (retryRes.ok) {
          return { ok: true };
        }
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

export function getPublicToolCatalog(settings?: Partial<AdminPlatformSettings>) {
  const disabledSet = new Set(settings?.disabledTools ?? []);
  const deletedSet = new Set(settings?.deletedTools ?? []);
  const catalogSettings = settings ? { toolPlanOverrides: settings.toolPlanOverrides } : undefined;
  return {
    creditPerUsd: getCreditPerUsd(),
    defaultCreditPerUsd: getDefaultCreditPerUsd(),
    defaultCreditExpiryDays: getCreditExpiryDays(),
    tools: SERVER_TOOLS.filter(
      (tool) => tool.active && !disabledSet.has(tool.slug) && !deletedSet.has(tool.slug)
    ).map((tool) => getServerToolBySlug(tool.slug, catalogSettings) || tool),
  };
}

export async function getPublicToolCatalogAsync(settings?: Partial<AdminPlatformSettings>) {
  await hydrateCreditRateFromSupabase();
  const rate = getCreditPerUsd();
  const disabledSet = new Set(settings?.disabledTools ?? []);
  const deletedSet = new Set(settings?.deletedTools ?? []);
  const catalogSettings = settings ? { toolPlanOverrides: settings.toolPlanOverrides } : undefined;

  const remoteTools = await fetchRemoteAiToolsCatalog();
  const mergedMap = new Map<string, ServerToolDefinition>();
  for (const base of SERVER_TOOLS) {
    mergedMap.set(base.slug, base);
  }
  for (const remote of remoteTools) {
    const existing = mergedMap.get(remote.slug);
    mergedMap.set(
      remote.slug,
      existing
        ? {
            ...existing,
            is_pro: remote.is_pro,
            price: remote.price ?? existing.price,
            cost: remote.cost ?? existing.cost,
            active: remote.active,
          }
        : remote
    );
  }

  const tools: ServerToolDefinition[] = [];
  for (const rawTool of mergedMap.values()) {
    if (!rawTool.active || disabledSet.has(rawTool.slug) || deletedSet.has(rawTool.slug)) {
      continue;
    }
    const effective = resolveEffectiveToolPlan(rawTool, catalogSettings, rate);
    tools.push({
      ...rawTool,
      is_pro: effective.is_pro,
      cost: effective.creditCost,
      price: effective.price,
    });
  }

  return {
    creditPerUsd: rate,
    defaultCreditPerUsd: getDefaultCreditPerUsd(),
    defaultCreditExpiryDays: getCreditExpiryDays(),
    tools,
  };
}

export function getUserWalletRecord(
  userId: string,
  defaults?: { accountName?: string | null; email?: string | null }
) {
  const store = loadLedger();
  const user = ensureUserRecord(store, userId, defaults);
  const expChanged = applyAutomaticCreditExpirationIfNeeded(store, user);
  const warnEmitted = emitAutoAccountWarningsIfNeeded(store, user);
  if (warnEmitted && !expChanged) {
    saveLedger(store);
  }
  return safePublicUser(user);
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
  const expChanged = applyAutomaticCreditExpirationIfNeeded(store, user);
  const warnEmitted = emitAutoAccountWarningsIfNeeded(store, user);
  if (warnEmitted && !expChanged) {
    saveLedger(store);
  }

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
    .slice(0, 8)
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
      createdAt: p.createdAt,
    }));

  const recentPaymentUpdates = store.payments
    .filter((p) => p.userId === params.userId)
    .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt))
    .slice(0, 15)
    .map((p) => ({
      tranId: p.tranId || p.uniquePaymentId,
      status: p.status === 'paid' ? ('credited' as const) : p.status,
      amountUsd: p.amountUsd,
      currency: p.currency || 'USD',
      credits: p.credits,
      verifiedBy: p.verifiedBy ?? null,
      rejectedReason: p.rejectedReason ?? null,
      manualCaseId: p.manualCaseId ?? null,
      newBalance: user.balance,
      newCredit: user.credit,
      updatedAt: p.updatedAt || p.createdAt,
    }));

  return {
    user: safePublicUser(user),
    balance: user.balance,
    balanceUsd: user.balance,
    credit: user.credit,
    credits: user.credit,
    creditExpiresAt: user.creditExpiresAt ?? null,
    creditsExpired: Boolean(user.creditsExpired),
    expiredCreditAmount: Number(user.expiredCreditAmount ?? 0),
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
  };
}

export async function getWalletSummaryAsync(params: {
  userId: string;
  page?: number;
  pageSize?: number;
  reconcile?: boolean;
  accountName?: string | null;
  email?: string | null;
}) {
  await Promise.all([
    hydrateUserWalletFromSupabase(params.userId, {
      accountName: params.accountName,
      email: params.email,
    }),
    hydrateCreditExpiryDaysFromSupabase(),
  ]);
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

const DEFAULT_PRO_PLAN_USD_PRICE: Record<'1m' | '1y', number> = {
  '1m': 9,
  '1y': 79,
};

export async function getAuthoritativeProPlanPriceUsd(cycle: '1m' | '1y'): Promise<number> {
  const fallback = DEFAULT_PRO_PLAN_USD_PRICE[cycle];
  const supa = getSupabaseServiceEnv();
  if (!supa) return fallback;
  const contentId = cycle === '1y' ? 'pricing.pro.price1y' : 'pricing.pro.price1m';
  try {
    const res = await fetch(
      `${supa.url}/rest/v1/site_content?id=eq.${encodeURIComponent(contentId)}&select=value_en,value_km&limit=1`,
      {
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
        },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ value_en?: string | null; value_km?: string | null }>;
      const raw = rows?.[0]?.value_en ?? rows?.[0]?.value_km;
      if (raw) {
        const parsed = Number(String(raw).replace(/[^0-9.]/g, ''));
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 10_000) {
          return Math.round(parsed * 100) / 100;
        }
      }
    }
  } catch {
    // Keep authoritative default price if CMS read is unavailable
  }
  return fallback;
}

const DEFAULT_PRO_TOOL_USD_PRICE = 4.99;

export async function getAuthoritativeToolUnlockPriceUsd(
  toolSlug: string,
  settings?: Partial<AdminPlatformSettings> | null
): Promise<number> {
  const cleanSlug = String(toolSlug || '').trim();
  const base = SERVER_TOOL_MAP.get(cleanSlug);
  const fallback =
    typeof base?.price === 'number' && base.price > 0 ? base.price : DEFAULT_PRO_TOOL_USD_PRICE;

  const override = cleanSlug ? settings?.toolPlanOverrides?.[cleanSlug] : undefined;
  if (override) {
    const effective = resolveEffectiveToolPlan(
      base ?? { slug: cleanSlug, is_pro: override.is_pro, price: override.price, cost: override.cost },
      { toolPlanOverrides: settings?.toolPlanOverrides },
      getCreditPerUsd()
    );
    if (effective.is_pro && effective.price >= 0.01 && effective.price <= 10_000) {
      return Math.round(effective.price * 100) / 100;
    }
  }

  const supa = getSupabaseServiceEnv();
  if (!supa || !cleanSlug) return fallback;
  try {
    const res = await fetch(
      `${supa.url}/rest/v1/ai_tools?slug=eq.${encodeURIComponent(cleanSlug)}&select=price&limit=1`,
      {
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
        },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ price?: number | string | null }>;
      const parsed = Number(rows?.[0]?.price);
      if (Number.isFinite(parsed) && parsed >= 0.01 && parsed <= 10_000) {
        return Math.round(parsed * 100) / 100;
      }
    }
  } catch {
    // Keep authoritative default tool price
  }
  return fallback;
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
  settings?: Partial<AdminPlatformSettings> | null;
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
      planId: 'free' | 'pro' | null;
      billingCycle: '1m' | '1y' | null;
      toolSlug: string | null;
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
        planId: 'free' | 'pro' | null;
        billingCycle: '1m' | '1y' | null;
        toolSlug: string | null;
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

  const rawPlanId = typeof params.planId === 'string' ? params.planId.trim().toLowerCase() : '';
  const requestedPlanId: 'pro' | null = rawPlanId === 'pro' ? 'pro' : null;
  const requestedBillingCycle: '1m' | '1y' | null =
    params.billingCycle === '1y'
      ? '1y'
      : params.billingCycle === '1m'
        ? '1m'
        : requestedPlanId === 'pro'
          ? '1m'
          : null;

  const rawToolSlug = typeof params.toolSlug === 'string' ? params.toolSlug.trim() : '';
  let resolvedToolSlug: string | null = null;
  if (rawToolSlug) {
    const matchedTool = await getServerToolBySlugAsync(rawToolSlug, params.settings);
    if (!matchedTool || !matchedTool.active) {
      return {
        ok: false,
        status: 404,
        code: 'TOOL_NOT_FOUND',
        error: 'Requested tool was not found.',
      };
    }
    resolvedToolSlug = matchedTool.slug;
  }

  let roundedAmount: number;
  let amountUsdEquivalent: number;

  if (resolvedToolSlug) {
    const catalogUsd = await getAuthoritativeToolUnlockPriceUsd(resolvedToolSlug, params.settings);
    amountUsdEquivalent = catalogUsd;
    roundedAmount = currency === 'KHR' ? Math.round(catalogUsd * 4000) : catalogUsd;
  } else if (requestedPlanId === 'pro') {
    const authoritativePlanUsd = await getAuthoritativeProPlanPriceUsd(requestedBillingCycle || '1m');
    amountUsdEquivalent = authoritativePlanUsd;
    roundedAmount = currency === 'KHR' ? Math.round(authoritativePlanUsd * 4000) : authoritativePlanUsd;
  } else {
    const numericAmount = Number(params.amountUsd);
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
    roundedAmount =
      currency === 'KHR'
        ? Math.round(numericAmount)
        : Math.round(numericAmount * 100) / 100;
    amountUsdEquivalent =
      currency === 'KHR' ? Math.round((roundedAmount / 4000) * 100) / 100 : roundedAmount;
    if (requestedBillingCycle) {
      const minExpectedPlanUsd = await getAuthoritativeProPlanPriceUsd(requestedBillingCycle);
      if (amountUsdEquivalent + 0.01 < minExpectedPlanUsd) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_PLAN_AMOUNT',
          error: `Pro (${requestedBillingCycle}) plan requires at least $${minExpectedPlanUsd.toFixed(2)} USD.`,
        };
      }
    }
  }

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

  await hydrateCreditRateFromSupabase();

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

    const billingCycle: '1m' | '1y' | null = requestedBillingCycle;
    const planIdForPayment: 'pro' | null = requestedPlanId ?? (billingCycle ? 'pro' : null);
    const payloadExtras: Record<string, unknown> = {};
    if (planIdForPayment) payloadExtras.planId = planIdForPayment;
    if (billingCycle) payloadExtras.planBillingCycle = billingCycle;
    if (resolvedToolSlug) payloadExtras.toolSlug = resolvedToolSlug;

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
      ...(planIdForPayment ? { planId: planIdForPayment } : {}),
      ...(billingCycle ? { billingCycle } : {}),
      ...(resolvedToolSlug ? { toolSlug: resolvedToolSlug } : {}),
      webhookStatus: gatewayInit.configured ? 'awaiting_webhook' : 'gateway_not_configured',
      webhookPayload: Object.keys(payloadExtras).length > 0 ? payloadExtras : null,
      webhookVerifiedAt: null,
      createdAt: now,
    };

    const mirrorRes = await mirrorPaymentToSupabase(payment);
    if (!mirrorRes.ok) {
      // Log remote mirror issue, keep local wallet ledger resilient instead of blocking QR checkout with 503/500
      console.warn(
        JSON.stringify({
          scope: 'payment_initiate',
          warning: 'supabase_mirror_deferred',
          tranId,
          error: mirrorRes.error ?? null,
        })
      );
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
      planId: planIdForPayment,
      billingCycle,
      toolSlug: resolvedToolSlug,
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
        planId: planIdForPayment,
        billingCycle,
        toolSlug: resolvedToolSlug,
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
  | 'UNDERPAYMENT'
  | 'OVERPAYMENT_REVIEW'
  | 'UNMATCHED_PAYMENT'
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
    | 'FORBIDDEN';
  diagnosticCode?: PaymentDiagnosticCode;
  paymentStatus?: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'PARTIAL' | 'UNDER_REVIEW';
  canonicalStatus?: string;
  verifiedBy?: string | null;
  case_id?: string;
  has_receipt_image?: boolean;
  retryOrManual?: boolean;
  guidance?: string;
  alreadyProcessed?: boolean;
  isPartial?: boolean;
  requiresAdminReview?: boolean;
  paidAmountUsd?: number | null;
  expectedAmountUsd?: number;
  remainingAmountUsd?: number;
  excessAmountUsd?: number;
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
  plan?: 'free' | 'pro';
  unlockedPlan?: 'free' | 'pro';
  unlockedToolSlug?: string;
  proExpiresAt?: string | null;
  alert?: AdminAlertRecord;
  notification?: UserNotificationRecord | null;
}

function findPaymentById(store: WalletLedgerStore, id: string): PaymentRecord | undefined {
  const clean = id.trim();
  if (!clean) return undefined;
  const lower = clean.toLowerCase();
  return store.payments.find(
    (p) =>
      p.uniquePaymentId === clean ||
      p.tranId === clean ||
      p.id === clean ||
      (p.invoiceNumber && p.invoiceNumber === clean) ||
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
  allowReconfirmFailed?: boolean;
  logDuplicateAlert?: boolean;
  suppressRealtimeEvents?: boolean;
}): Promise<WebhookProcessResult> {
  const tranId = String(params.tranId || '').trim();
  const explicitMd5 = String(params.md5 || '').trim().toLowerCase();
  const cleanEventId = typeof params.eventId === 'string' && params.eventId.trim() ? params.eventId.trim() : null;
  const cleanRefCode =
    typeof params.referenceCode === 'string' && params.referenceCode.trim()
      ? params.referenceCode.trim()
      : null;
  const resolvedVerifiedBy =
    typeof params.verifiedBy === 'string' && params.verifiedBy.trim()
      ? params.verifiedBy.trim().toUpperCase()
      : 'WEBHOOK';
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

  // Step 2: If payment is still pending (or in manual review) and a live gateway is selected, verify server-to-server.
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

    // Event-id idempotency guard (blocks webhook retries before any state mutation)
    if (cleanEventId && store.processedWebhookEvents && store.processedWebhookEvents[cleanEventId]) {
      return {
        ok: true,
        status: 200,
        code: 'DUPLICATE_BLOCKED',
        diagnosticCode: payment.status === 'failed' ? 'FAILED' : 'ALREADY_CREDITED',
        paymentStatus: payment.status === 'failed' ? 'FAILED' : 'PAID',
        canonicalStatus: payment.status === 'failed' ? 'FAILED' : 'CREDITED',
        alreadyProcessed: true,
        verifiedBy: payment.verifiedBy ?? null,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        message: 'Duplicate webhook event_id blocked; no additional credits issued.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
      };
    }

    // Idempotency guard: already PAID or CREDITED never double-credit; FAILED blocks webhooks unless Admin explicitly re-confirms.
    const canAdminReconfirmFailed =
      payment.status === 'failed' &&
      Boolean(params.allowReconfirmFailed) &&
      gatewayVerifiedStatus === 'paid';
    if (
      payment.status === 'paid' ||
      payment.status === 'credited' ||
      (payment.status === 'failed' && !canAdminReconfirmFailed)
    ) {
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

      const alreadyPaid = payment.status === 'paid' || payment.status === 'credited';
      return {
        ok: true,
        status: 200,
        code: 'DUPLICATE_BLOCKED',
        diagnosticCode: alreadyPaid ? 'ALREADY_CREDITED' : 'FAILED',
        paymentStatus: alreadyPaid ? 'PAID' : 'FAILED',
        canonicalStatus: alreadyPaid ? 'CREDITED' : 'FAILED',
        alreadyProcessed: true,
        verifiedBy: payment.verifiedBy ?? null,
        tran_id: canonicalTranId,
        md5: effectiveMd5,
        message: alreadyPaid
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
        (other.status === 'paid' || other.status === 'credited') &&
        (other.tranId || other.uniquePaymentId) !== canonicalTranId &&
        ((effectiveMd5 && other.qrMd5 === effectiveMd5) ||
          (gatewayRef && other.gatewayRef && other.gatewayRef === gatewayRef))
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
        paymentStatus: 'PAID',
        canonicalStatus: 'CREDITED',
        alreadyProcessed: true,
        verifiedBy: payment.verifiedBy ?? null,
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
      if (payment.webhookStatus === 'partial_underpayment') {
        const payloadMeta =
          payment.webhookPayload && typeof payment.webhookPayload === 'object'
            ? (payment.webhookPayload as Record<string, unknown>)
            : {};
        const paidUsd = Number(payloadMeta.paidAmountUsd ?? 0) || 0;
        const expectedUsd = Number(payloadMeta.expectedAmountUsd ?? toNormalizedUsd(payment.amountUsd, payment.currency)) || 0;
        const remainingUsd = Number(payloadMeta.remainingAmountUsd ?? Math.max(0.01, expectedUsd - paidUsd)) || 0;
        return {
          ok: true,
          status: 200,
          code: 'PENDING',
          diagnosticCode: 'UNDERPAYMENT',
          paymentStatus: 'PARTIAL',
          alreadyProcessed: false,
          isPartial: true,
          paidAmountUsd: paidUsd,
          expectedAmountUsd: expectedUsd,
          remainingAmountUsd: remainingUsd,
          tran_id: canonicalTranId,
          md5: effectiveMd5,
          mismatchReason: 'amount_mismatch',
          message: `Underpayment detected ($${paidUsd.toFixed(2)} of $${expectedUsd.toFixed(2)} USD). Remaining $${remainingUsd.toFixed(2)} USD required.`,
          payment,
          balance: user.balance,
          balanceUsd: user.balance,
          credit: user.credit,
          credits: user.credit,
          creditsAdded: 0,
        };
      }
      if (payment.webhookStatus === 'overpayment_review') {
        const payloadMeta =
          payment.webhookPayload && typeof payment.webhookPayload === 'object'
            ? (payment.webhookPayload as Record<string, unknown>)
            : {};
        const paidUsd = Number(payloadMeta.paidAmountUsd ?? 0) || 0;
        const expectedUsd = Number(payloadMeta.expectedAmountUsd ?? toNormalizedUsd(payment.amountUsd, payment.currency)) || 0;
        const excessUsd = Number(payloadMeta.excessAmountUsd ?? Math.max(0, paidUsd - expectedUsd)) || 0;
        return {
          ok: true,
          status: 200,
          code: 'PENDING',
          diagnosticCode: 'OVERPAYMENT_REVIEW',
          paymentStatus: 'UNDER_REVIEW',
          alreadyProcessed: false,
          requiresAdminReview: true,
          paidAmountUsd: paidUsd,
          expectedAmountUsd: expectedUsd,
          excessAmountUsd: excessUsd,
          tran_id: canonicalTranId,
          md5: effectiveMd5,
          mismatchReason: 'amount_mismatch',
          message: `Overpayment received ($${paidUsd.toFixed(2)} vs $${expectedUsd.toFixed(2)} USD) and flagged for admin review.`,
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
        canonicalStatus: payment.status === 'verifying_manual' ? 'VERIFYING_MANUAL' : 'PENDING',
        alreadyProcessed: false,
        case_id: payment.manualCaseId ?? undefined,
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

      const amountCheck = classifyPaidAmountAndCurrency({
        expectedAmount: payment.amountUsd,
        expectedCurrency,
        paidAmount: gatewayPaidAmount,
        paidCurrency: actualCurrency,
      });

      if (amountCheck.kind === 'underpayment') {
        payment.status = 'pending';
        payment.webhookStatus = 'partial_underpayment';
        payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
        payment.webhookVerifiedAt = now;
        payment.webhookPayload = {
          ...(rawGatewayPayload ?? {}),
          webhookStatus: 'partial_underpayment',
          diagnosticCode: 'UNDERPAYMENT',
          paidAmountUsd: amountCheck.paidAmountUsd,
          expectedAmountUsd: amountCheck.expectedAmountUsd,
          remainingAmountUsd: amountCheck.remainingAmountUsd,
          paidCurrency: amountCheck.actualCurrency,
        };
        const partialAlert: AdminAlertRecord = {
          id: crypto.randomUUID(),
          type: 'payment_failed',
          paymentId: canonicalTranId,
          userId: payment.userId,
          userName: user.accountName,
          message: `[UNDERPAYMENT] ${canonicalTranId}: paid $${(amountCheck.paidAmountUsd ?? 0).toFixed(2)} of $${amountCheck.expectedAmountUsd.toFixed(2)} USD (remaining $${amountCheck.remainingAmountUsd.toFixed(2)}). Account kept pending.`,
          isRead: false,
          createdAt: now,
        };
        store.alerts.unshift(partialAlert);
        if (store.alerts.length > 200) store.alerts.length = 200;
        saveLedger(store);
        await mirrorPaymentToSupabase(payment);
        await mirrorAlertToSupabase(partialAlert);
        return {
          ok: true,
          status: 200,
          code: 'PENDING',
          diagnosticCode: 'UNDERPAYMENT',
          paymentStatus: 'PARTIAL',
          alreadyProcessed: false,
          isPartial: true,
          paidAmountUsd: amountCheck.paidAmountUsd,
          expectedAmountUsd: amountCheck.expectedAmountUsd,
          remainingAmountUsd: amountCheck.remainingAmountUsd,
          tran_id: canonicalTranId,
          md5: effectiveMd5,
          mismatchReason: 'amount_mismatch',
          message: `Underpayment detected ($${(amountCheck.paidAmountUsd ?? 0).toFixed(2)} of $${amountCheck.expectedAmountUsd.toFixed(2)} USD). Plan remains pending until full payment.`,
          payment,
          balance: user.balance,
          balanceUsd: user.balance,
          credit: user.credit,
          credits: user.credit,
          creditsAdded: 0,
          alert: partialAlert,
        };
      }

      if (amountCheck.kind === 'overpayment') {
        payment.status = 'pending';
        payment.webhookStatus = 'overpayment_review';
        payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
        payment.webhookVerifiedAt = now;
        payment.webhookPayload = {
          ...(rawGatewayPayload ?? {}),
          webhookStatus: 'overpayment_review',
          diagnosticCode: 'OVERPAYMENT_REVIEW',
          paidAmountUsd: amountCheck.paidAmountUsd,
          expectedAmountUsd: amountCheck.expectedAmountUsd,
          excessAmountUsd: amountCheck.excessAmountUsd,
          paidCurrency: amountCheck.actualCurrency,
        };
        const reviewAlert: AdminAlertRecord = {
          id: crypto.randomUUID(),
          type: 'payment_failed',
          paymentId: canonicalTranId,
          userId: payment.userId,
          userName: user.accountName,
          message: `[OVERPAYMENT_REVIEW] ${canonicalTranId}: received $${(amountCheck.paidAmountUsd ?? 0).toFixed(2)} vs expected $${amountCheck.expectedAmountUsd.toFixed(2)} USD (+$${amountCheck.excessAmountUsd.toFixed(2)} excess, ref ${payment.gatewayRef || 'none'}). Admin review required.`,
          isRead: false,
          createdAt: now,
        };
        store.alerts.unshift(reviewAlert);
        if (store.alerts.length > 200) store.alerts.length = 200;
        saveLedger(store);
        await mirrorPaymentToSupabase(payment);
        await mirrorAlertToSupabase(reviewAlert);
        return {
          ok: true,
          status: 200,
          code: 'PENDING',
          diagnosticCode: 'OVERPAYMENT_REVIEW',
          paymentStatus: 'UNDER_REVIEW',
          alreadyProcessed: false,
          requiresAdminReview: true,
          paidAmountUsd: amountCheck.paidAmountUsd,
          expectedAmountUsd: amountCheck.expectedAmountUsd,
          excessAmountUsd: amountCheck.excessAmountUsd,
          tran_id: canonicalTranId,
          md5: effectiveMd5,
          mismatchReason: 'amount_mismatch',
          message: `Overpayment received ($${(amountCheck.paidAmountUsd ?? 0).toFixed(2)} vs $${amountCheck.expectedAmountUsd.toFixed(2)} USD) and flagged for Admin review.`,
          payment,
          balance: user.balance,
          balanceUsd: user.balance,
          credit: user.credit,
          credits: user.credit,
          creditsAdded: 0,
          alert: reviewAlert,
        };
      }

      if (amountCheck.kind === 'currency_mismatch') {
        payment.status = 'failed';
        payment.webhookStatus = 'currency_mismatch';
        payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
        payment.webhookVerifiedAt = now;
        payment.webhookPayload = {
          ...(rawGatewayPayload ?? {}),
          rejectedReason: 'currency_mismatch',
        };
        const mismatchAlert: AdminAlertRecord = {
          id: crypto.randomUUID(),
          type: 'payment_failed',
          paymentId: canonicalTranId,
          userId: payment.userId,
          userName: user.accountName,
          message: `Payment ${canonicalTranId} failed: gateway currency mismatch (${amountCheck.actualCurrency} vs ${amountCheck.expectedCurrency}).`,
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
          diagnosticCode: 'CURRENCY_MISMATCH',
          paymentStatus: 'FAILED',
          alreadyProcessed: false,
          tran_id: canonicalTranId,
          md5: effectiveMd5,
          mismatchReason: 'currency_mismatch',
          message: 'Payment verification failed due to currency mismatch.',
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

    const prevWebhookPayload =
      payment.webhookPayload && typeof payment.webhookPayload === 'object'
        ? payment.webhookPayload
        : {};
    payment.gatewayRef = gatewayRef ?? payment.gatewayRef ?? null;
    payment.webhookPayload = {
      ...prevWebhookPayload,
      status: gatewayVerifiedStatus,
      gateway_ref: payment.gatewayRef,
      received_at: now,
      ...(rawGatewayPayload ? { gateway: rawGatewayPayload } : {}),
    };
    payment.webhookVerifiedAt = now;

    if (gatewayVerifiedStatus === 'failed') {
      payment.status = 'failed';
      payment.webhookStatus = 'failed';
      payment.verifiedBy = resolvedVerifiedBy;
      payment.eventId = cleanEventId ?? payment.eventId ?? null;
      payment.referenceCode = cleanRefCode ?? payment.gatewayRef ?? payment.referenceCode ?? null;
      payment.updatedAt = now;
      if (cleanEventId) {
        if (!store.processedWebhookEvents) store.processedWebhookEvents = {};
        store.processedWebhookEvents[cleanEventId] = {
          tranId: canonicalTranId,
          status: 'failed',
          createdAt: now,
        };
      }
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
        canonicalStatus: 'FAILED',
        verifiedBy: payment.verifiedBy,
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
          : payment.planId === 'pro'
            ? '1m'
            : null;
    const unlockedToolSlug: string | undefined =
      typeof payment.toolSlug === 'string' && payment.toolSlug.trim()
        ? payment.toolSlug.trim()
        : payment.webhookPayload &&
            typeof payment.webhookPayload === 'object' &&
            typeof payment.webhookPayload.toolSlug === 'string' &&
            payment.webhookPayload.toolSlug.trim()
          ? payment.webhookPayload.toolSlug.trim()
          : undefined;

    const autoApproveMatchingManualCases = async (): Promise<string[]> => {
      if (!Array.isArray(store.manualCases) || store.manualCases.length === 0) return [];
      const closedIds: string[] = [];
      const updatedCases: ManualVerificationCaseRecord[] = [];
      for (const c of store.manualCases) {
        if (c.status === 'open' && (c.tranId === canonicalTranId || c.paymentId === payment.id)) {
          c.status = 'approved';
          c.reviewedBy = resolvedVerifiedBy;
          c.reviewedAt = now;
          c.reviewedChannel =
            resolvedVerifiedBy === 'CRON_RECONCILE' ? 'auto_reconcile' : 'admin_dashboard';
          c.updatedAt = now;
          closedIds.push(c.caseId);
          updatedCases.push(c);
        }
      }
      if (updatedCases.length > 0) {
        const supa = getSupabaseServiceEnv();
        if (supa) {
          for (const c of updatedCases) {
            fetch(`${supa.url}/rest/v1/manual_verification_cases?on_conflict=case_id`, {
              method: 'POST',
              headers: {
                apikey: supa.serviceKey,
                Authorization: `Bearer ${supa.serviceKey}`,
                'Content-Type': 'application/json',
                Prefer: 'resolution=merge-duplicates,return=minimal',
              },
              body: JSON.stringify({
                case_id: c.caseId,
                payment_id: c.paymentId,
                tran_id: c.tranId,
                user_id: c.userId,
                status: 'approved',
                reviewed_by: resolvedVerifiedBy,
                reviewed_at: now,
                updated_at: now,
              }),
              signal: AbortSignal.timeout(3000),
            }).catch(() => undefined);
          }
        }
      }
      return closedIds;
    };

    if (canAdminReconfirmFailed) {
      payment.status = 'verifying_manual';
      payment.rejectedReason = null;
      const supaReset = getSupabaseServiceEnv();
      if (supaReset) {
        await fetch(
          `${supaReset.url}/rest/v1/payments?tran_id=eq.${encodeURIComponent(canonicalTranId)}`,
          {
            method: 'PATCH',
            headers: {
              apikey: supaReset.serviceKey,
              Authorization: `Bearer ${supaReset.serviceKey}`,
              'Content-Type': 'application/json',
              Prefer: 'return=minimal',
            },
            body: JSON.stringify({
              status: 'verifying_manual',
              rejected_reason: null,
              updated_at: now,
            }),
            signal: AbortSignal.timeout(3000),
          }
        ).catch(() => undefined);
      }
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
        verifiedBy: resolvedVerifiedBy,
        eventId: cleanEventId,
        referenceCode: cleanRefCode ?? payment.gatewayRef ?? null,
      });
      if (rpc.handled && rpc.ok) {
        const isDup = rpc.code === 'DUPLICATE_BLOCKED' || Boolean(rpc.alreadyProcessed);
        payment.status = rpc.paymentStatus === 'FAILED' ? 'failed' : 'paid';
        payment.webhookStatus = isDup ? 'duplicate_blocked' : 'verified_paid';
        payment.verifiedBy = isDup
          ? (payment.verifiedBy ?? rpc.verifiedBy ?? null)
          : (rpc.verifiedBy ?? resolvedVerifiedBy);
        let closedCaseIds: string[] = [];
        if (!isDup) {
          payment.eventId = cleanEventId ?? payment.eventId ?? null;
          payment.referenceCode = cleanRefCode ?? payment.gatewayRef ?? payment.referenceCode ?? null;
          payment.updatedAt = now;
          if (cleanEventId) {
            if (!store.processedWebhookEvents) store.processedWebhookEvents = {};
            store.processedWebhookEvents[cleanEventId] = {
              tranId: canonicalTranId,
              status: 'credited',
              createdAt: now,
            };
          }
          user.creditsExpired = false;
          user.expiredCreditAmount = 0;
          const nextCreditExp = computeNewCreditExpiresAt();
          if (
            nextCreditExp &&
            (!user.creditExpiresAt || Date.parse(user.creditExpiresAt) < Date.parse(nextCreditExp))
          ) {
            user.creditExpiresAt = nextCreditExp;
          }
          if (unlockedToolSlug) {
            if (!Array.isArray(user.unlockedTools)) user.unlockedTools = [];
            if (!user.unlockedTools.includes(unlockedToolSlug)) {
              user.unlockedTools.push(unlockedToolSlug);
            }
          }
          closedCaseIds = await autoApproveMatchingManualCases();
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

        const creditsAddedRpc = isDup ? 0 : (rpc.creditsAdded ?? payment.credits);
        if (!isDup) {
          await mirrorPurchaseRecordToSupabase(payment, user, billingCycleForUpgrade);
        }
        let rpcNotification: UserNotificationRecord | null = null;
        if (!isDup && !params.suppressRealtimeEvents) {
          const amountLabelRpc =
            payment.currency === 'KHR'
              ? `${payment.amountUsd.toLocaleString()} KHR ($${toNormalizedUsd(payment.amountUsd, payment.currency).toFixed(2)})`
              : `$${payment.amountUsd.toFixed(2)}`;
          const emailDisplayRpc = user.email || payment.userEmail || user.accountName || payment.userId;
          const proNoticeRpc = billingCycleForUpgrade
            ? ` · Pro (${billingCycleForUpgrade === '1y' ? '1 Year' : '1 Month'}) Activated`
            : unlockedToolSlug
              ? ` · Tool (${unlockedToolSlug}) Unlocked`
              : '';
          rpcNotification = appendAndEmitUserNotification(store, {
            userId: payment.userId,
            userEmail: user.email || payment.userEmail || '',
            tranId: canonicalTranId,
            status: 'success',
            amountUsd: payment.amountUsd,
            currency: payment.currency || 'USD',
            credits: creditsAddedRpc,
            title: 'ការទូទាត់ជោគជ័យ · Payment Confirmed',
            message: `Email: ${emailDisplayRpc} · ចំនួនទិញ៖ ${amountLabelRpc} · ទទួលបាន៖ +${creditsAddedRpc.toLocaleString()} CR (សរុប ${user.credit.toLocaleString()} CR)${proNoticeRpc}`,
            senderEmail: null,
            createdAt: now,
          });
          saveLedger(store);
          for (const closedId of closedCaseIds) {
            publishPaymentEvent({
              type: 'manual_case_resolved',
              caseId: closedId,
              tranId: canonicalTranId,
              status: 'approved',
              actor: resolvedVerifiedBy,
              channel: resolvedVerifiedBy === 'CRON_RECONCILE' ? 'auto_reconcile' : 'admin_dashboard',
              creditsAdded: creditsAddedRpc,
              reason: null,
              resolvedAt: now,
            });
          }
          publishPaymentEvent({
            type: 'payment_approved',
            userId: payment.userId,
            tranId: canonicalTranId,
            caseId: closedCaseIds[0] ?? payment.manualCaseId ?? null,
            amountUsd: payment.amountUsd,
            currency: payment.currency || 'USD',
            credits: payment.credits,
            creditsAdded: creditsAddedRpc,
            newBalance: user.balance,
            newCredit: user.credit,
            plan: user.plan ?? resolveActiveWalletPlan(user) ?? 'free',
            proExpiresAt: user.proExpiresAt ?? null,
            verifiedBy: payment.verifiedBy ?? resolvedVerifiedBy,
            updatedAt: now,
          });
        }

        return {
          ok: true,
          status: 200,
          code: isDup ? 'DUPLICATE_BLOCKED' : 'CREDITED',
          diagnosticCode: isDup ? 'ALREADY_CREDITED' : 'PAID',
          paymentStatus: 'PAID',
          canonicalStatus: 'CREDITED',
          verifiedBy: payment.verifiedBy ?? null,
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
          creditsAdded: creditsAddedRpc,
          plan: user.plan ?? resolveActiveWalletPlan(user) ?? 'free',
          ...(!isDup && billingCycleForUpgrade ? { unlockedPlan: 'pro' as const } : {}),
          ...(!isDup && unlockedToolSlug ? { unlockedToolSlug } : {}),
          proExpiresAt: user.proExpiresAt ?? null,
          notification: rpcNotification,
          ...(duplicateAlert ? { alert: duplicateAlert } : {}),
        };
      }
    }

    payment.status = 'paid';
    payment.webhookStatus = 'verified_paid';
    payment.verifiedBy = resolvedVerifiedBy;
    payment.eventId = cleanEventId ?? payment.eventId ?? null;
    payment.referenceCode = cleanRefCode ?? payment.gatewayRef ?? payment.referenceCode ?? null;
    payment.updatedAt = now;
    if (cleanEventId) {
      if (!store.processedWebhookEvents) store.processedWebhookEvents = {};
      store.processedWebhookEvents[cleanEventId] = {
        tranId: canonicalTranId,
        status: 'credited',
        createdAt: now,
      };
    }

    user.credit += payment.credits;
    user.creditsExpired = false;
    user.expiredCreditAmount = 0;
    const nextCreditExp = computeNewCreditExpiresAt();
    if (
      nextCreditExp &&
      (!user.creditExpiresAt || Date.parse(user.creditExpiresAt) < Date.parse(nextCreditExp))
    ) {
      user.creditExpiresAt = nextCreditExp;
    }
    const paidUsd = toNormalizedUsd(payment.amountUsd, payment.currency);
    user.balance = Math.round((Math.max(0, Number(user.balance) || 0) + paidUsd) * 100) / 100;
    if (billingCycleForUpgrade) {
      user.plan = 'pro';
      user.proExpiresAt = addSubscriptionDurationIso(billingCycleForUpgrade, user.proExpiresAt ?? null);
    }
    if (unlockedToolSlug) {
      if (!Array.isArray(user.unlockedTools)) user.unlockedTools = [];
      if (!user.unlockedTools.includes(unlockedToolSlug)) {
        user.unlockedTools.push(unlockedToolSlug);
      }
    }
    user.updatedAt = now;
    const closedCaseIds = await autoApproveMatchingManualCases();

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

    saveLedger(store);
    await Promise.all([
      mirrorProfileToSupabase(user),
      mirrorTransactionToSupabase(tx),
      mirrorPaymentToSupabase(payment),
      mirrorPurchaseRecordToSupabase(payment, user, billingCycleForUpgrade),
      mirrorAlertToSupabase(successAlert),
      ...(billingCycleForUpgrade
        ? [activateProSubscriptionOnSupabase(user.userId, billingCycleForUpgrade)]
        : []),
    ]);

    let localNotification: UserNotificationRecord | null = null;
    if (!params.suppressRealtimeEvents) {
      const emailDisplayLocal = user.email || payment.userEmail || user.accountName || payment.userId;
      const amountLocalDisplay =
        payment.currency === 'KHR'
          ? `${payment.amountUsd.toLocaleString()} KHR ($${toNormalizedUsd(payment.amountUsd, payment.currency).toFixed(2)})`
          : amountLabel;
      const proNoticeLocal = billingCycleForUpgrade
        ? ` · Pro (${billingCycleForUpgrade === '1y' ? '1 Year' : '1 Month'}) Activated`
        : unlockedToolSlug
          ? ` · Tool (${unlockedToolSlug}) Unlocked`
          : '';
      localNotification = appendAndEmitUserNotification(store, {
        userId: payment.userId,
        userEmail: user.email || payment.userEmail || '',
        tranId: canonicalTranId,
        status: 'success',
        amountUsd: payment.amountUsd,
        currency: payment.currency || 'USD',
        credits: payment.credits,
        title: 'ការទូទាត់ជោគជ័យ · Payment Confirmed',
        message: `Email: ${emailDisplayLocal} · ចំនួនទិញ៖ ${amountLocalDisplay} · ទទួលបាន៖ +${payment.credits.toLocaleString()} CR (សរុប ${user.credit.toLocaleString()} CR)${proNoticeLocal}`,
        senderEmail: null,
        createdAt: now,
      });
      saveLedger(store);
      for (const closedId of closedCaseIds) {
        publishPaymentEvent({
          type: 'manual_case_resolved',
          caseId: closedId,
          tranId: canonicalTranId,
          status: 'approved',
          actor: resolvedVerifiedBy,
          channel: resolvedVerifiedBy === 'CRON_RECONCILE' ? 'auto_reconcile' : 'admin_dashboard',
          creditsAdded: payment.credits,
          reason: null,
          resolvedAt: now,
        });
      }
      publishPaymentEvent({
        type: 'payment_approved',
        userId: payment.userId,
        tranId: canonicalTranId,
        caseId: closedCaseIds[0] ?? payment.manualCaseId ?? null,
        amountUsd: payment.amountUsd,
        currency: payment.currency || 'USD',
        credits: payment.credits,
        creditsAdded: payment.credits,
        newBalance: user.balance,
        newCredit: user.credit,
        plan: user.plan ?? resolveActiveWalletPlan(user) ?? 'free',
        proExpiresAt: user.proExpiresAt ?? null,
        verifiedBy: payment.verifiedBy ?? resolvedVerifiedBy,
        updatedAt: now,
      });
    }

    return {
      ok: true,
      status: 200,
      code: 'CREDITED',
      diagnosticCode: 'PAID',
      paymentStatus: 'PAID',
      canonicalStatus: 'CREDITED',
      verifiedBy: payment.verifiedBy,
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
      plan: user.plan ?? resolveActiveWalletPlan(user) ?? 'free',
      ...(billingCycleForUpgrade ? { unlockedPlan: 'pro' as const } : {}),
      ...(unlockedToolSlug ? { unlockedToolSlug } : {}),
      proExpiresAt: user.proExpiresAt ?? null,
      notification: localNotification,
      alert: successAlert,
    };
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
  return withTxLock(async () => {
    const store = loadLedger();
    const now = new Date().toISOString();
    const cleanRef =
      String(params.tranId || '').trim() ||
      String(params.md5 || '').trim().toLowerCase() ||
      String(params.gatewayRef || '').trim() ||
      `unmatched-${Date.now()}`;
    const amountStr =
      typeof params.amount === 'number' && Number.isFinite(params.amount)
        ? `${params.amount.toFixed(2)} ${String(params.currency || 'USD').toUpperCase()}`
        : `unknown amount (${String(params.currency || 'USD').toUpperCase()})`;

    const alert: AdminAlertRecord = {
      id: crypto.randomUUID(),
      type: 'payment_failed',
      paymentId: cleanRef,
      userId: null,
      userName: 'Unmatched Webhook',
      message: `[UNMATCHED_PAYMENT] ${params.provider} payment ${cleanRef} for ${amountStr}${params.gatewayRef ? ` (ref ${params.gatewayRef})` : ''} had no matching order. Admin review required.`,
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
  verified_by?: string;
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
    gatewayRef: payload.gateway_ref ?? payload.gatewayRef,
    eventId: payload.eventId ?? payload.event_id,
    referenceCode: payload.referenceCode ?? payload.reference_code ?? payload.gateway_ref ?? payload.gatewayRef,
    verifiedBy: payload.verifiedBy ?? payload.verified_by ?? 'WEBHOOK',
    allowGatewayQuery: false,
  });
}

export async function creditOnce(params: {
  tranId: string;
  verifiedStatus?: 'PAID' | 'FAILED';
  paidAmount?: number;
  paidCurrency?: string;
  gatewayRef?: string;
  referenceCode?: string;
  eventId?: string;
  verifiedBy?: string;
  webhookPayload?: Record<string, unknown>;
  allowReconfirmFailed?: boolean;
  suppressRealtimeEvents?: boolean;
}): Promise<WebhookProcessResult> {
  return verifyAndSettlePayment({
    tranId: params.tranId,
    trustedWebhookStatus: params.verifiedStatus === 'FAILED' ? 'failed' : 'paid',
    trustedWebhookAmount: params.paidAmount,
    trustedWebhookCurrency: params.paidCurrency,
    gatewayRef: params.gatewayRef,
    referenceCode: params.referenceCode ?? params.gatewayRef,
    eventId: params.eventId,
    verifiedBy: params.verifiedBy ?? 'WEBHOOK',
    webhookPayload: params.webhookPayload,
    allowGatewayQuery: false,
    allowReconfirmFailed: params.allowReconfirmFailed,
    logDuplicateAlert: true,
    suppressRealtimeEvents: params.suppressRealtimeEvents,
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
  providerChecker?: (payment: PaymentRecord) => Promise<{
    verified: boolean;
    status: 'PAID' | 'FAILED' | 'PENDING';
    amount?: number | null;
    currency?: string | null;
    gatewayRef?: string | null;
    recipientAccountId?: string | null;
    error?: string | null;
  }>;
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
      message: 'You can only verify your own payment.',
    };
  }

  const canonicalTranId = payment.tranId || payment.uniquePaymentId;
  if (payment.status === 'paid' || payment.status === 'credited' || payment.status === 'failed') {
    return verifyAndSettlePayment({
      tranId: canonicalTranId,
      md5: cleanMd5 || payment.qrMd5 || undefined,
      allowGatewayQuery: false,
      logDuplicateAlert: false,
    });
  }

  if (typeof params.providerChecker === 'function') {
    const check = await params.providerChecker(payment);
    if (check.verified && (check.status === 'PAID' || check.status === 'FAILED')) {
      return creditOnce({
        tranId: canonicalTranId,
        verifiedStatus: check.status,
        paidAmount: check.amount ?? undefined,
        paidCurrency: check.currency ?? undefined,
        gatewayRef: check.gatewayRef ?? undefined,
        referenceCode: check.gatewayRef ?? undefined,
        verifiedBy: 'ACTIVE_VERIFY',
      });
    }
    const latestStore = loadLedger();
    const user = latestStore.users[payment.userId];
    return {
      ok: true,
      status: 200,
      code: 'PENDING',
      diagnosticCode: 'PENDING',
      paymentStatus: 'PENDING',
      canonicalStatus: payment.status === 'verifying_manual' ? 'VERIFYING_MANUAL' : 'PENDING',
      alreadyProcessed: false,
      retryOrManual: true,
      guidance:
        'Payment is not confirmed by bank yet. You can wait and retry or submit your bank receipt for manual verification.',
      tran_id: canonicalTranId,
      md5: payment.qrMd5 ?? null,
      message: check.error || 'Payment is still pending confirmation.',
      verificationError: check.error ?? null,
      payment,
      balance: user?.balance ?? 0,
      balanceUsd: user?.balance ?? 0,
      credit: user?.credit ?? 0,
      credits: user?.credit ?? 0,
      creditsAdded: 0,
    };
  }

  const result = await verifyAndSettlePayment({
    tranId: canonicalTranId,
    md5: cleanMd5 || payment.qrMd5 || undefined,
    verifiedBy: 'ACTIVE_VERIFY',
    allowGatewayQuery: true,
    logDuplicateAlert: false,
  });

  if (result.ok) {
    if (result.code === 'PENDING') {
      result.retryOrManual = true;
      result.guidance =
        'Payment is not confirmed by bank yet. You can wait and retry or submit your bank receipt for manual verification.';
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

const ALLOWED_MANUAL_RECEIPT_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const MAX_MANUAL_RECEIPT_BYTES = 5 * 1024 * 1024;

function isPrivateOrUnsafeHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }
  if (/^127\./.test(host)) return true;
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^(fc|fd|fe80)/i.test(host)) return true;
  return false;
}

function hasValidImageMagicBytes(buf: Buffer, mime: string): boolean {
  if (mime === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function sanitizeReceiptFileName(raw: string | undefined, mime: string): string {
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  if (!raw || typeof raw !== 'string') return `receipt.${ext}`;
  const base = path.basename(raw).replace(/\.\./g, '').replace(/[^A-Za-z0-9._-]/g, '_');
  const trimmed = base.replace(/^_+/, '').slice(0, 80);
  if (!trimmed) return `receipt.${ext}`;
  return trimmed;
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
      image: { buffer: Buffer; mime: string; fileName: string } | null;
    }
  | { ok: false; status: number; code: string; error: string } {
  const referenceCode = typeof input.referenceCode === 'string' ? sanitizeText(input.referenceCode, 80) : '';
  const rawUrl = typeof input.receiptUrl === 'string' ? input.receiptUrl.trim() : '';
  const rawImageData = typeof input.receiptImageData === 'string' ? input.receiptImageData.trim() : '';
  const rawMime =
    typeof input.receiptMimeType === 'string' ? input.receiptMimeType.trim().toLowerCase() : '';
  const rawSize = typeof input.receiptSizeBytes === 'number' ? input.receiptSizeBytes : null;
  const notes = typeof input.notes === 'string' ? sanitizeText(input.notes, 300) : '';

  if (rawMime && !ALLOWED_MANUAL_RECEIPT_MIMES.has(rawMime)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_RECEIPT_MIME',
      error: 'Receipt file must be JPEG, PNG, WebP, or PDF.',
    };
  }
  if (rawSize !== null && (!Number.isFinite(rawSize) || rawSize <= 0 || rawSize > MAX_MANUAL_RECEIPT_BYTES)) {
    return {
      ok: false,
      status: 400,
      code: 'RECEIPT_TOO_LARGE',
      error: 'Receipt file must be under 5 MB.',
    };
  }

  let validatedUrl: string | null = null;
  if (rawUrl) {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_URL',
        error: 'Invalid receipt URL.',
      };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_URL',
        error: 'Only http:// and https:// receipt URLs are permitted.',
      };
    }
    if (isPrivateOrUnsafeHostname(parsed.hostname)) {
      return {
        ok: false,
        status: 400,
        code: 'UNSAFE_RECEIPT_URL',
        error: 'Private or local network receipt URLs are not permitted.',
      };
    }
    if (/\.(?:exe|bat|cmd|msi|sh|ps1|svg)(?:$|\?)/i.test(parsed.pathname)) {
      return {
        ok: false,
        status: 400,
        code: 'UNSAFE_RECEIPT_FILE',
        error: 'Executable or SVG receipt URLs are not permitted.',
      };
    }
    validatedUrl = parsed.toString().slice(0, 500);
  }

  let imageResult: { buffer: Buffer; mime: string; fileName: string } | null = null;
  let finalMime: string | null = rawMime || null;
  let finalSize: number | null = rawSize !== null ? Math.round(rawSize) : null;
  let finalFileName: string | null = null;
  let validatedImageData: string | null = null;

  if (rawImageData) {
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(rawImageData);
    if (!match) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_IMAGE',
        error: 'Uploaded receipt photo must be a valid PNG, JPEG, or WebP image.',
      };
    }
    const mime = match[1].toLowerCase();
    const b64 = match[2].replace(/\s+/g, '');
    const buffer = Buffer.from(b64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_MANUAL_RECEIPT_BYTES) {
      return {
        ok: false,
        status: 400,
        code: 'RECEIPT_TOO_LARGE',
        error: 'Uploaded receipt photo must be between 1 byte and 5 MB.',
      };
    }
    if (!hasValidImageMagicBytes(buffer, mime)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RECEIPT_MAGIC_BYTES',
        error: 'Uploaded file does not match a valid JPEG, PNG, or WebP image header.',
      };
    }
    const safeName = sanitizeReceiptFileName(
      typeof input.receiptFileName === 'string' ? input.receiptFileName : undefined,
      mime
    );
    imageResult = { buffer, mime, fileName: safeName };
    finalMime = mime;
    finalSize = buffer.length;
    finalFileName = safeName;
    validatedImageData = `data:${mime};base64,${buffer.toString('base64')}`;
  }

  if (!referenceCode && !validatedUrl && !validatedImageData) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_RECEIPT_INPUT',
      error: 'Please enter a bank transaction reference code or upload a payment receipt.',
    };
  }

  return {
    ok: true,
    referenceCode: referenceCode || null,
    receiptUrl: validatedUrl,
    receiptImageData: validatedImageData,
    receiptFileName: finalFileName,
    receiptMimeType: finalMime,
    receiptSizeBytes: finalSize,
    notes: notes || null,
    image: imageResult,
  };
}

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
  providerChecker?: (payment: PaymentRecord) => Promise<{
    verified?: boolean;
    status: 'PAID' | 'FAILED' | 'PENDING' | 'paid' | 'failed' | 'pending';
    amount?: number | null;
    currency?: string | null;
    gatewayRef?: string | null;
  }>;
  onCaseCreated?: (
    record: ManualVerificationCaseRecord,
    payment: PaymentRecord,
    receiptImage: { buffer: Buffer; mime: string; fileName: string } | null
  ) => Promise<void> | void;
}): Promise<WebhookProcessResult> {
  const cleanTranId = String(params.tranId || '').trim();
  let snapshotStore = loadLedger();
  let snapshot = cleanTranId ? findPaymentById(snapshotStore, cleanTranId) : undefined;
  if (!snapshot) {
    snapshot = (await hydratePaymentFromSupabase({ tranId: cleanTranId })) ?? undefined;
    snapshotStore = loadLedger();
  }
  if (!snapshot) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      diagnosticCode: 'NOT_FOUND',
      message: 'Payment record not found.',
    };
  }
  if (snapshot.userId !== params.userId) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message: 'You can only submit verification for your own payment.',
    };
  }
  const canonicalTranId = snapshot.tranId || snapshot.uniquePaymentId;
  if (snapshot.status === 'paid' || snapshot.status === 'credited') {
    return verifyAndSettlePayment({
      tranId: canonicalTranId,
      allowGatewayQuery: false,
      logDuplicateAlert: false,
    });
  }
  if (snapshot.status === 'failed') {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_PAYLOAD',
      message: 'Payment was already marked failed or rejected.',
    };
  }

  const validated = validateManualReceiptInput({
    referenceCode: params.referenceCode,
    receiptUrl: params.receiptUrl,
    receiptImageData: params.receiptImageData,
    receiptFileName: params.receiptFileName,
    receiptMimeType: params.receiptMimeType,
    receiptSizeBytes: params.receiptSizeBytes,
    notes: params.notes,
  });
  if (!validated.ok) {
    return {
      ok: false,
      status: validated.status,
      code: 'INVALID_PAYLOAD',
      message: validated.error,
    };
  }

  // First try automatic confirmation against provider before creating a manual review case
  try {
    let check: {
      verified?: boolean;
      status: string;
      amount?: number | null;
      currency?: string | null;
      gatewayRef?: string | null;
    } | null = null;
    if (typeof params.providerChecker === 'function') {
      check = await params.providerChecker(snapshot);
    } else if (isLiveGatewayConfigured()) {
      if (snapshot.provider === 'payway') {
        check = await checkPayWayTransaction(canonicalTranId);
      } else if (snapshot.provider === 'bakong' && snapshot.qrMd5) {
        check = await checkBakongTransactionByMd5(snapshot.qrMd5);
      }
    }
    const normalizedCheckerStatus = String(check?.status || '').trim().toUpperCase();
    if (check && (check.verified ?? true) && normalizedCheckerStatus === 'PAID') {
      return creditOnce({
        tranId: canonicalTranId,
        verifiedStatus: 'PAID',
        paidAmount: check.amount ?? undefined,
        paidCurrency: check.currency ?? undefined,
        gatewayRef: check.gatewayRef ?? undefined,
        referenceCode: validated.referenceCode || check.gatewayRef || undefined,
        verifiedBy: 'MANUAL_SUBMIT_AUTO_CHECK',
      });
    }
  } catch {
    // Proceed to open manual verification case if live check cannot confirm yet
  }

  // Remote duplicate reference check if configured
  const supa = getSupabaseServiceEnv();
  if (supa && validated.referenceCode) {
    try {
      const refRes = await fetch(
        `${supa.url}/rest/v1/manual_verification_cases?reference_code=ilike.${encodeURIComponent(validated.referenceCode)}&status=neq.rejected&tran_id=neq.${encodeURIComponent(canonicalTranId)}&select=case_id&limit=1`,
        {
          headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
          signal: AbortSignal.timeout(3000),
        }
      );
      if (refRes.ok) {
        const rows = (await refRes.json()) as Array<{ case_id?: string }>;
        if (Array.isArray(rows) && rows.length > 0) {
          return {
            ok: false,
            status: 409,
            code: 'DUPLICATE_REFERENCE' as unknown as WebhookProcessResult['code'],
            message: 'This bank reference code is already submitted on another payment.',
          };
        }
      }
    } catch {
      // Ignore if table not yet migrated
    }
  }

  const created: {
    record: ManualVerificationCaseRecord | null;
    payment: PaymentRecord | null;
  } = { record: null, payment: null };
  let lockResult: WebhookProcessResult | null = null;

  await withTxLock(async () => {
    const store = loadLedger();
    const payment = findPaymentById(store, canonicalTranId);
    if (!payment) {
      lockResult = {
        ok: false,
        status: 404,
        code: 'PAYMENT_NOT_FOUND',
        message: 'Payment record not found.',
      };
      return;
    }
    const user = ensureUserRecord(store, payment.userId, {
      accountName: payment.userName,
      email: payment.userEmail,
    });
    if (payment.status === 'paid' || payment.status === 'credited') {
      lockResult = {
        ok: true,
        status: 200,
        code: 'CREDITED',
        diagnosticCode: 'ALREADY_CREDITED',
        paymentStatus: 'PAID',
        canonicalStatus: 'CREDITED',
        alreadyProcessed: true,
        tran_id: canonicalTranId,
        md5: payment.qrMd5 ?? null,
        message: 'Payment already confirmed.',
        payment,
        balance: user.balance,
        balanceUsd: user.balance,
        credit: user.credit,
        credits: user.credit,
        creditsAdded: 0,
      };
      return;
    }

    if (validated.referenceCode) {
      const refLower = validated.referenceCode.trim().toLowerCase();
      const dupInCases = (store.manualCases ?? []).some(
        (c) =>
          c.status !== 'rejected' &&
          c.tranId !== canonicalTranId &&
          (c.referenceCode || '').trim().toLowerCase() === refLower
      );
      const dupInPayments = store.payments.some(
        (other) =>
          (other.tranId || other.uniquePaymentId) !== canonicalTranId &&
          (other.status === 'paid' || other.status === 'credited' || other.status === 'verifying_manual') &&
          ((other.referenceCode || '').trim().toLowerCase() === refLower ||
            (other.gatewayRef || '').trim().toLowerCase() === refLower)
      );
      if (dupInCases || dupInPayments) {
        lockResult = {
          ok: false,
          status: 409,
          code: 'DUPLICATE_REFERENCE' as unknown as WebhookProcessResult['code'],
          message: 'This bank reference code has already been used for another payment.',
        };
        return;
      }
    }

    const now = new Date().toISOString();
    const caseId = `MCASE-${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const persistedReceiptUrl = validated.receiptUrl || validated.receiptImageData || null;
    const caseRecord: ManualVerificationCaseRecord = {
      id: crypto.randomUUID(),
      caseId,
      paymentId: payment.id,
      tranId: canonicalTranId,
      userId: payment.userId,
      userName: user.accountName,
      userEmail: user.email,
      amountUsd: payment.amountUsd,
      currency: payment.currency || 'USD',
      credits: payment.credits,
      provider: payment.provider || 'bakong',
      referenceCode: validated.referenceCode,
      receiptUrl: persistedReceiptUrl,
      receiptImageData: validated.receiptImageData,
      receiptFileName: validated.receiptFileName,
      receiptMimeType: validated.receiptMimeType,
      receiptSizeBytes: validated.receiptSizeBytes,
      hasReceiptImage: Boolean(validated.receiptImageData),
      notes: validated.notes,
      status: 'open',
      rejectedReason: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewedChannel: null,
      createdAt: now,
      updatedAt: now,
    };

    if (!Array.isArray(store.manualCases)) store.manualCases = [];
    store.manualCases.unshift(caseRecord);
    if (store.manualCases.length > 300) store.manualCases.length = 300;

    payment.status = 'verifying_manual';
    payment.webhookStatus = 'verifying_manual';
    payment.manualCaseId = caseId;
    if (validated.referenceCode) {
      payment.referenceCode = validated.referenceCode;
    }
    const existingPayload =
      payment.webhookPayload && typeof payment.webhookPayload === 'object'
        ? payment.webhookPayload
        : {};
    payment.webhookPayload = {
      ...existingPayload,
      webhookStatus: 'verifying_manual',
      manualMeta: {
        manualCaseId: caseId,
        referenceCode: validated.referenceCode,
        receiptUrl: persistedReceiptUrl,
        receiptFileName: validated.receiptFileName,
        receiptMimeType: validated.receiptMimeType,
        receiptSizeBytes: validated.receiptSizeBytes,
        hasReceiptImage: Boolean(validated.receiptImageData),
        notes: validated.notes,
        userName: user.accountName,
        userEmail: user.email,
        submittedAt: now,
      },
    };
    payment.updatedAt = now;

    const amountLabel =
      payment.currency === 'KHR'
        ? `${payment.amountUsd.toLocaleString()} KHR`
        : `$${payment.amountUsd.toFixed(2)}`;
    const manualAlert: AdminAlertRecord = {
      id: crypto.randomUUID(),
      type: 'manual_verification',
      paymentId: canonicalTranId,
      userId: payment.userId,
      userName: user.accountName,
      message: `${user.accountName} submitted receipt for ${canonicalTranId} (${amountLabel})${validated.referenceCode ? ` · Ref: ${validated.referenceCode}` : ''}.`,
      isRead: false,
      createdAt: now,
    };
    store.alerts.unshift(manualAlert);
    if (store.alerts.length > 200) store.alerts.length = 200;

    saveLedger(store);
    await Promise.all([mirrorPaymentToSupabase(payment), mirrorAlertToSupabase(manualAlert)]);

    if (supa) {
      try {
        await fetch(`${supa.url}/rest/v1/manual_verification_cases?on_conflict=case_id`, {
          method: 'POST',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal',
          },
          body: JSON.stringify({
            case_id: caseId,
            payment_id: payment.id,
            tran_id: canonicalTranId,
            user_id: payment.userId,
            user_name: user.accountName,
            user_email: user.email,
            amount_usd: payment.amountUsd,
            currency: payment.currency || 'USD',
            credits: payment.credits,
            provider: payment.provider || 'bakong',
            reference_code: validated.referenceCode,
            receipt_url: persistedReceiptUrl,
            receipt_file_name: validated.receiptFileName,
            receipt_mime: validated.receiptMimeType,
            receipt_size: validated.receiptSizeBytes,
            has_receipt_image: Boolean(validated.receiptImageData),
            notes: validated.notes,
            status: 'open',
            created_at: now,
            updated_at: now,
          }),
          signal: AbortSignal.timeout(3500),
        });
      } catch {
        // Non-blocking mirror
      }
    }

    created.record = caseRecord;
    created.payment = payment;
    lockResult = {
      ok: true,
      status: 200,
      code: 'VERIFYING_MANUAL',
      diagnosticCode: 'PENDING',
      paymentStatus: 'PENDING',
      canonicalStatus: 'VERIFYING_MANUAL',
      alreadyProcessed: false,
      case_id: caseId,
      has_receipt_image: caseRecord.hasReceiptImage,
      tran_id: canonicalTranId,
      md5: payment.qrMd5 ?? null,
      message: 'Manual verification submitted and queued for Admin review.',
      payment,
      balance: user.balance,
      balanceUsd: user.balance,
      credit: user.credit,
      credits: user.credit,
      creditsAdded: 0,
      alert: manualAlert,
    };
  });

  if (created.record && created.payment) {
    const createdCase = created.record;
    const updatedPayment = created.payment;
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
      referenceCode: createdCase.referenceCode ?? null,
      notes: createdCase.notes ?? null,
      createdAt: createdCase.createdAt,
    });
    if (params.onCaseCreated) {
      try {
        await params.onCaseCreated(createdCase, updatedPayment, validated.image);
      } catch {
        // Telegram notification failure must not break case creation
      }
    }
  }

  return (
    lockResult ?? {
      ok: false,
      status: 500,
      code: 'INVALID_PAYLOAD',
      message: 'Unable to submit manual verification.',
    }
  );
}

export function listManualVerificationCases(): ManualVerificationCaseRecord[] {
  const store = loadLedger();
  return [...(store.manualCases ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getManualCaseReceiptImage(caseId: string): {
  buffer: Buffer;
  mime: string;
  fileName: string;
} | null {
  const cleanId = String(caseId || '').trim();
  if (!cleanId) return null;
  const store = loadLedger();
  const record = (store.manualCases ?? []).find(
    (c) => c.caseId === cleanId || c.id === cleanId
  );
  const rawData =
    record?.receiptImageData ||
    (record?.receiptUrl && record.receiptUrl.startsWith('data:image/') ? record.receiptUrl : null);
  if (!record || !rawData) return null;
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(rawData);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0) return null;
  const fileName = sanitizeReceiptFileName(record.receiptFileName ?? undefined, mime);
  return { buffer, mime, fileName };
}

interface SupabaseManualCaseRow {
  id?: string;
  case_id?: string | null;
  payment_id?: string | null;
  tran_id?: string | null;
  user_id?: string | null;
  user_name?: string | null;
  user_email?: string | null;
  amount_usd?: number | string | null;
  currency?: string | null;
  credits?: number | string | null;
  provider?: string | null;
  reference_code?: string | null;
  receipt_url?: string | null;
  receipt_file_name?: string | null;
  receipt_mime?: string | null;
  receipt_size?: number | null;
  has_receipt_image?: boolean | null;
  notes?: string | null;
  status?: string | null;
  rejected_reason?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

async function hydrateManualCaseFromSupabase(caseId: string): Promise<ManualVerificationCaseRecord | null> {
  const cleanId = String(caseId || '').trim();
  if (!cleanId) return null;
  const supa = getSupabaseServiceEnv();
  if (!supa) return null;

  let caseRow: SupabaseManualCaseRow | null = null;
  try {
    const res = await fetch(
      `${supa.url}/rest/v1/manual_verification_cases?case_id=eq.${encodeURIComponent(cleanId)}&limit=1`,
      {
        headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (res.ok) {
      const rows = (await res.json()) as SupabaseManualCaseRow[];
      if (Array.isArray(rows) && rows.length > 0) {
        caseRow = rows[0];
      }
    }
  } catch {
    // Fallback to payments table if manual_verification_cases is missing or unreachable
  }

  let matchedPaymentRow: SupabasePaymentRow | null = null;
  const lookupTranId = caseRow?.tran_id ? String(caseRow.tran_id).trim() : '';

  if (lookupTranId) {
    await hydratePaymentFromSupabase({ tranId: lookupTranId });
  } else {
    try {
      let payRes = await fetch(
        `${supa.url}/rest/v1/payments?manual_case_id=eq.${encodeURIComponent(cleanId)}&limit=1`,
        {
          headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
          signal: AbortSignal.timeout(4000),
        }
      );
      if (payRes.ok) {
        const rows = (await payRes.json()) as SupabasePaymentRow[];
        if (Array.isArray(rows) && rows.length > 0) {
          matchedPaymentRow = rows[0];
        }
      }
      if (!matchedPaymentRow) {
        payRes = await fetch(
          `${supa.url}/rest/v1/payments?order=created_at.desc&limit=100`,
          {
            headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
            signal: AbortSignal.timeout(4000),
          }
        );
        if (payRes.ok) {
          const rows = (await payRes.json()) as Array<
            SupabasePaymentRow & { manual_case_id?: string | null }
          >;
          if (Array.isArray(rows)) {
            matchedPaymentRow =
              rows.find((r) => {
                if (r.manual_case_id === cleanId) return true;
                const payload =
                  r.webhook_payload && typeof r.webhook_payload === 'object'
                    ? (r.webhook_payload as Record<string, unknown>)
                    : null;
                const meta =
                  payload && typeof payload.manualMeta === 'object' && payload.manualMeta
                    ? (payload.manualMeta as Record<string, unknown>)
                    : null;
                return meta?.manualCaseId === cleanId;
              }) ?? null;
          }
        }
      }
    } catch {
      // Ignore fallback scan errors
    }
  }

  const store = loadLedger();
  let linkedPayment: PaymentRecord | undefined =
    (lookupTranId ? findPaymentById(store, lookupTranId) : undefined) ?? undefined;
  if (!linkedPayment && matchedPaymentRow) {
    linkedPayment = upsertPaymentInStore(store, mapSupabasePaymentRow(matchedPaymentRow));
  }

  if (!caseRow && !linkedPayment) return null;

  const payload =
    linkedPayment?.webhookPayload && typeof linkedPayment.webhookPayload === 'object'
      ? (linkedPayment.webhookPayload as Record<string, unknown>)
      : null;
  const meta =
    payload && typeof payload.manualMeta === 'object' && payload.manualMeta
      ? (payload.manualMeta as Record<string, unknown>)
      : null;

  const resolvedCaseId = String(
    caseRow?.case_id || (meta?.manualCaseId as string | undefined) || linkedPayment?.manualCaseId || cleanId
  ).trim();
  const resolvedTranId = String(
    caseRow?.tran_id || linkedPayment?.tranId || linkedPayment?.uniquePaymentId || ''
  ).trim();
  if (!resolvedTranId) return null;

  const rawReceiptUrl =
    (typeof caseRow?.receipt_url === 'string' && caseRow.receipt_url.trim()) ||
    (typeof meta?.receiptUrl === 'string' && meta.receiptUrl.trim()) ||
    null;
  const receiptImageData =
    rawReceiptUrl && rawReceiptUrl.startsWith('data:image/') ? rawReceiptUrl : null;
  const now = new Date().toISOString();
  const rawStatus = String(caseRow?.status || '').toLowerCase();
  const resolvedStatus: 'open' | 'approved' | 'rejected' =
    rawStatus === 'approved' || linkedPayment?.status === 'paid' || linkedPayment?.status === 'credited'
      ? 'approved'
      : rawStatus === 'rejected' || linkedPayment?.status === 'failed'
        ? 'rejected'
        : 'open';
  const rawProvider = String(caseRow?.provider || linkedPayment?.provider || 'bakong').toLowerCase();
  const resolvedProvider: PaymentGatewayProvider =
    rawProvider === 'payway' ? 'payway' : rawProvider === 'bakong' ? 'bakong' : 'sandbox';
  const resolvedCurrency: 'USD' | 'KHR' =
    String(caseRow?.currency || linkedPayment?.currency || 'USD').toUpperCase() === 'KHR'
      ? 'KHR'
      : 'USD';

  const hydratedRecord: ManualVerificationCaseRecord = {
    id: caseRow?.id || crypto.randomUUID(),
    caseId: resolvedCaseId,
    paymentId: caseRow?.payment_id || linkedPayment?.id || resolvedTranId,
    tranId: resolvedTranId,
    userId: caseRow?.user_id || linkedPayment?.userId || '',
    userName:
      (typeof caseRow?.user_name === 'string' && caseRow.user_name) ||
      (typeof meta?.userName === 'string' && meta.userName) ||
      linkedPayment?.userName ||
      'Student',
    userEmail:
      (typeof caseRow?.user_email === 'string' && caseRow.user_email) ||
      (typeof meta?.userEmail === 'string' && meta.userEmail) ||
      linkedPayment?.userEmail ||
      '',
    amountUsd: Number(caseRow?.amount_usd ?? linkedPayment?.amountUsd ?? 0) || 0,
    currency: resolvedCurrency,
    credits: Number(caseRow?.credits ?? linkedPayment?.credits ?? 0) || 0,
    provider: resolvedProvider,
    referenceCode:
      caseRow?.reference_code ??
      (typeof meta?.referenceCode === 'string' ? meta.referenceCode : null) ??
      linkedPayment?.referenceCode ??
      null,
    receiptUrl: rawReceiptUrl,
    receiptImageData,
    receiptFileName:
      caseRow?.receipt_file_name ??
      (typeof meta?.receiptFileName === 'string' ? meta.receiptFileName : null),
    receiptMimeType:
      caseRow?.receipt_mime ??
      (typeof meta?.receiptMimeType === 'string' ? meta.receiptMimeType : null),
    receiptSizeBytes:
      typeof caseRow?.receipt_size === 'number'
        ? caseRow.receipt_size
        : typeof meta?.receiptSizeBytes === 'number'
          ? meta.receiptSizeBytes
          : null,
    hasReceiptImage: Boolean(receiptImageData || caseRow?.has_receipt_image || meta?.hasReceiptImage),
    notes:
      caseRow?.notes ??
      (typeof meta?.notes === 'string' ? meta.notes : null),
    status: resolvedStatus,
    rejectedReason: caseRow?.rejected_reason ?? linkedPayment?.rejectedReason ?? null,
    reviewedBy: caseRow?.reviewed_by ?? linkedPayment?.verifiedBy ?? null,
    reviewedAt: caseRow?.reviewed_at ?? null,
    reviewedChannel: null,
    createdAt: caseRow?.created_at || linkedPayment?.createdAt || now,
    updatedAt: caseRow?.updated_at || now,
  };

  if (!Array.isArray(store.manualCases)) store.manualCases = [];
  const existingIdx = store.manualCases.findIndex(
    (c) => c.caseId === hydratedRecord.caseId || c.id === hydratedRecord.id
  );
  if (existingIdx >= 0) {
    store.manualCases[existingIdx] = {
      ...hydratedRecord,
      ...store.manualCases[existingIdx],
      receiptUrl: store.manualCases[existingIdx].receiptUrl ?? hydratedRecord.receiptUrl,
      receiptImageData:
        store.manualCases[existingIdx].receiptImageData ?? hydratedRecord.receiptImageData,
      hasReceiptImage:
        store.manualCases[existingIdx].hasReceiptImage || hydratedRecord.hasReceiptImage,
    };
  } else {
    store.manualCases.unshift(hydratedRecord);
  }
  saveLedger(store);
  return existingIdx >= 0 ? store.manualCases[existingIdx] : hydratedRecord;
}

export async function getManualCaseReceiptImageAsync(caseId: string): Promise<{
  buffer: Buffer;
  mime: string;
  fileName: string;
} | null> {
  const local = getManualCaseReceiptImage(caseId);
  if (local) return local;
  await hydrateManualCaseFromSupabase(caseId);
  return getManualCaseReceiptImage(caseId);
}

export async function attachTelegramMessageMetaToCase(
  caseId: string,
  meta: TelegramCaseMessageMeta
): Promise<boolean> {
  const cleanCaseId = String(caseId || '').trim();
  if (!cleanCaseId) return false;
  return withTxLock(async () => {
    const store = loadLedger();
    const record = (store.manualCases ?? []).find(
      (c) => c.caseId === cleanCaseId || c.id === cleanCaseId
    );
    if (!record) return false;
    record.telegramMeta = {
      chatId: meta.chatId ?? null,
      messageId: typeof meta.messageId === 'number' ? meta.messageId : null,
      hasPhoto: Boolean(meta.hasPhoto),
      caption: meta.caption ?? null,
    };
    record.updatedAt = new Date().toISOString();
    saveLedger(store);
    return true;
  });
}

export async function approveManualVerificationCase(params: {
  caseId: string;
  actor: string;
  channel: 'admin_dashboard' | 'telegram_bot';
  allowReconfirmRejected?: boolean;
}): Promise<
  | {
      ok: true;
      status: number;
      alreadyProcessed: boolean;
      creditsAdded: number;
      caseId: string;
      tranId: string;
      userId: string;
      userEmail: string;
      userName: string;
      amountUsd: number;
      currency: 'USD' | 'KHR';
      newBalance: number;
      newCredit: number;
      telegramMeta?: TelegramCaseMessageMeta | null;
      notification: UserNotificationRecord | null;
      case: ManualVerificationCaseRecord;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanCaseId = String(params.caseId || '').trim();
  let preStore = loadLedger();
  let existing = (preStore.manualCases ?? []).find(
    (c) => c.caseId === cleanCaseId || c.id === cleanCaseId
  );
  if (!existing) {
    existing = (await hydrateManualCaseFromSupabase(cleanCaseId)) ?? undefined;
    preStore = loadLedger();
  }
  if (!existing) {
    return {
      ok: false,
      status: 404,
      code: 'CASE_NOT_FOUND',
      error: 'Manual verification case not found.',
    };
  }
  if (existing.status === 'rejected' && !params.allowReconfirmRejected) {
    return {
      ok: false,
      status: 409,
      code: 'CASE_ALREADY_REJECTED',
      error: 'This manual verification case was already rejected.',
    };
  }
  if (existing.status === 'approved') {
    const existingUser = preStore.users[existing.userId];
    return {
      ok: true,
      status: 200,
      alreadyProcessed: true,
      creditsAdded: 0,
      caseId: existing.caseId,
      tranId: existing.tranId,
      userId: existing.userId,
      userEmail: existingUser?.email || existing.userEmail || '',
      userName: existingUser?.accountName || existing.userName || 'Student',
      amountUsd: existing.amountUsd,
      currency: existing.currency || 'USD',
      newBalance: existingUser?.balance ?? 0,
      newCredit: existingUser?.credit ?? 0,
      telegramMeta: existing.telegramMeta ?? null,
      notification: null,
      case: existing,
    };
  }

  const creditRes = await creditOnce({
    tranId: existing.tranId,
    verifiedStatus: 'PAID',
    paidAmount: existing.amountUsd,
    paidCurrency: existing.currency,
    referenceCode: existing.referenceCode ?? undefined,
    verifiedBy: params.channel === 'telegram_bot' ? 'TELEGRAM_ADMIN' : 'ADMIN_MANUAL',
    allowReconfirmFailed: Boolean(params.allowReconfirmRejected),
    suppressRealtimeEvents: true,
  });
  if (!creditRes.ok) {
    return {
      ok: false,
      status: creditRes.status,
      code: creditRes.code,
      error: creditRes.message,
    };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const record = (store.manualCases ?? []).find(
      (c) => c.caseId === cleanCaseId || c.id === cleanCaseId
    );
    if (!record) {
      return {
        ok: false,
        status: 404,
        code: 'CASE_NOT_FOUND',
        error: 'Manual verification case not found.',
      };
    }
    const now = new Date().toISOString();
    record.status = 'approved';
    record.reviewedBy = sanitizeText(params.actor, 100) || 'admin';
    record.reviewedAt = now;
    record.reviewedChannel = params.channel;
    record.updatedAt = now;

    if (!Array.isArray(store.adminActionLogs)) store.adminActionLogs = [];
    store.adminActionLogs.unshift({
      id: crypto.randomUUID(),
      caseId: record.caseId,
      tranId: record.tranId,
      action: 'approve',
      actor: record.reviewedBy,
      channel: params.channel,
      reason: null,
      createdAt: now,
    });
    if (store.adminActionLogs.length > 500) store.adminActionLogs.length = 500;
    saveLedger(store);

    const settledUser = store.users[record.userId];
    const creditsAdded = creditRes.creditsAdded ?? 0;
    const alreadyProcessed = Boolean(creditRes.alreadyProcessed);
    const newCreditVal = settledUser?.credit ?? creditRes.credit ?? 0;
    const newBalanceVal = settledUser?.balance ?? creditRes.balance ?? 0;
    let approvalNotification: UserNotificationRecord | null = null;

    publishPaymentEvent({
      type: 'manual_case_resolved',
      caseId: record.caseId,
      tranId: record.tranId,
      status: 'approved',
      actor: record.reviewedBy,
      channel: params.channel,
      creditsAdded,
      reason: null,
      resolvedAt: now,
    });
    if (!alreadyProcessed) {
      const amountLabelCase =
        record.currency === 'KHR'
          ? `${record.amountUsd.toLocaleString()} KHR ($${toNormalizedUsd(record.amountUsd, record.currency).toFixed(2)})`
          : `$${record.amountUsd.toFixed(2)}`;
      const emailDisplayCase = settledUser?.email || record.userEmail || record.userName || record.userId;
      approvalNotification = appendAndEmitUserNotification(store, {
        userId: record.userId,
        userEmail: settledUser?.email || record.userEmail || '',
        tranId: record.tranId,
        status: 'success',
        amountUsd: record.amountUsd,
        currency: record.currency,
        credits: creditsAdded,
        title: 'ការទូទាត់ត្រូវបានអនុម័ត · Payment Approved',
        message: `Email: ${emailDisplayCase} · ចំនួនទិញ៖ ${amountLabelCase} · ទទួលបាន៖ +${creditsAdded.toLocaleString()} CR (សរុប ${newCreditVal.toLocaleString()} CR)`,
        senderEmail: record.reviewedBy,
        createdAt: now,
      });
      saveLedger(store);
      publishPaymentEvent({
        type: 'payment_approved',
        userId: record.userId,
        tranId: record.tranId,
        caseId: record.caseId,
        amountUsd: record.amountUsd,
        currency: record.currency,
        credits: record.credits,
        creditsAdded,
        newBalance: newBalanceVal,
        newCredit: newCreditVal,
        verifiedBy: params.channel === 'telegram_bot' ? 'TELEGRAM_ADMIN' : 'ADMIN_MANUAL',
        updatedAt: now,
      });
    }

    const supa = getSupabaseServiceEnv();
    if (supa) {
      try {
        await fetch(
          `${supa.url}/rest/v1/manual_verification_cases?on_conflict=case_id`,
          {
            method: 'POST',
            headers: {
              apikey: supa.serviceKey,
              Authorization: `Bearer ${supa.serviceKey}`,
              'Content-Type': 'application/json',
              Prefer: 'resolution=merge-duplicates,return=minimal',
            },
            body: JSON.stringify({
              case_id: record.caseId,
              payment_id: record.paymentId,
              tran_id: record.tranId,
              user_id: record.userId,
              status: 'approved',
              reviewed_by: record.reviewedBy,
              reviewed_at: now,
              updated_at: now,
            }),
            signal: AbortSignal.timeout(3000),
          }
        );
      } catch {
        // Non-blocking DB sync if manual_verification_cases table is unavailable
      }
    }

    return {
      ok: true,
      status: 200,
      alreadyProcessed,
      creditsAdded,
      caseId: record.caseId,
      tranId: record.tranId,
      userId: record.userId,
      userEmail: settledUser?.email || record.userEmail || '',
      userName: settledUser?.accountName || record.userName || 'Student',
      amountUsd: record.amountUsd,
      currency: record.currency || 'USD',
      newBalance: newBalanceVal,
      newCredit: newCreditVal,
      telegramMeta: record.telegramMeta ?? null,
      notification: approvalNotification,
      case: record,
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
      status: number;
      alreadyProcessed?: boolean;
      caseId: string;
      tranId: string;
      reason: string;
      userId: string;
      amountUsd: number;
      currency: 'USD' | 'KHR';
      credits: number;
      telegramMeta?: TelegramCaseMessageMeta | null;
      notification: UserNotificationRecord | null;
      case: ManualVerificationCaseRecord;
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
      error: 'Please provide a reason for rejecting this verification case.',
    };
  }

  const preStore = loadLedger();
  const hasLocalCase = (preStore.manualCases ?? []).some(
    (c) => c.caseId === cleanCaseId || c.id === cleanCaseId
  );
  if (!hasLocalCase) {
    await hydrateManualCaseFromSupabase(cleanCaseId);
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const record = (store.manualCases ?? []).find(
      (c) => c.caseId === cleanCaseId || c.id === cleanCaseId
    );
    if (!record) {
      return {
        ok: false,
        status: 404,
        code: 'CASE_NOT_FOUND',
        error: 'Manual verification case not found.',
      };
    }
    if (record.status === 'approved') {
      return {
        ok: false,
        status: 409,
        code: 'CASE_ALREADY_APPROVED',
        error: 'Cannot reject a manual verification case that was already approved.',
      };
    }
    if (record.status === 'rejected') {
      return {
        ok: true,
        status: 200,
        alreadyProcessed: true,
        caseId: record.caseId,
        tranId: record.tranId,
        reason: record.rejectedReason || cleanReason,
        userId: record.userId,
        amountUsd: record.amountUsd,
        currency: record.currency || 'USD',
        credits: record.credits,
        telegramMeta: record.telegramMeta ?? null,
        notification: null,
        case: record,
      };
    }

    const now = new Date().toISOString();
    const actor = sanitizeText(params.actor, 100) || 'admin';
    record.status = 'rejected';
    record.rejectedReason = cleanReason;
    record.reviewedBy = actor;
    record.reviewedAt = now;
    record.reviewedChannel = params.channel;
    record.updatedAt = now;

    const payment = findPaymentById(store, record.tranId);
    if (payment && payment.status !== 'paid' && payment.status !== 'credited') {
      payment.status = 'failed';
      payment.webhookStatus = 'rejected_manual';
      payment.rejectedReason = cleanReason;
      payment.verifiedBy = params.channel === 'telegram_bot' ? 'TELEGRAM_ADMIN' : 'ADMIN_MANUAL';
      const prevPayload =
        payment.webhookPayload && typeof payment.webhookPayload === 'object'
          ? payment.webhookPayload
          : {};
      payment.webhookPayload = {
        ...prevPayload,
        webhookStatus: 'rejected_manual',
        rejectedReason: cleanReason,
      };
      payment.updatedAt = now;
      await mirrorPaymentToSupabase(payment);
    }

    if (!Array.isArray(store.adminActionLogs)) store.adminActionLogs = [];
    store.adminActionLogs.unshift({
      id: crypto.randomUUID(),
      caseId: record.caseId,
      tranId: record.tranId,
      action: 'reject',
      actor,
      channel: params.channel,
      reason: cleanReason,
      createdAt: now,
    });
    if (store.adminActionLogs.length > 500) store.adminActionLogs.length = 500;
    saveLedger(store);

    publishPaymentEvent({
      type: 'manual_case_resolved',
      caseId: record.caseId,
      tranId: record.tranId,
      status: 'rejected',
      actor,
      channel: params.channel,
      creditsAdded: 0,
      reason: cleanReason,
      resolvedAt: now,
    });
    const rejUser = store.users[record.userId];
    const rejEmail = rejUser?.email || record.userEmail || record.userName || record.userId;
    const rejAmount =
      record.currency === 'KHR'
        ? `${record.amountUsd.toLocaleString()} KHR`
        : `$${record.amountUsd.toFixed(2)}`;
    const rejNotification = appendAndEmitUserNotification(store, {
      userId: record.userId,
      userEmail: rejUser?.email || record.userEmail || '',
      tranId: record.tranId,
      status: 'failed',
      amountUsd: record.amountUsd,
      currency: record.currency,
      credits: record.credits,
      title: 'ការទូទាត់មិនត្រូវបានអនុម័ត · Payment Not Approved',
      message: `Email: ${rejEmail} · ចំនួន៖ ${rejAmount} · មូលហេតុ៖ ${cleanReason}`,
      senderEmail: actor,
      createdAt: now,
    });
    saveLedger(store);
    publishPaymentEvent({
      type: 'payment_rejected',
      userId: record.userId,
      tranId: record.tranId,
      caseId: record.caseId,
      amountUsd: record.amountUsd,
      currency: record.currency,
      credits: record.credits,
      rejectedReason: cleanReason,
      verifiedBy: params.channel === 'telegram_bot' ? 'TELEGRAM_ADMIN' : 'ADMIN_MANUAL',
      updatedAt: now,
    });

    const supa = getSupabaseServiceEnv();
    if (supa) {
      try {
        await fetch(
          `${supa.url}/rest/v1/manual_verification_cases?on_conflict=case_id`,
          {
            method: 'POST',
            headers: {
              apikey: supa.serviceKey,
              Authorization: `Bearer ${supa.serviceKey}`,
              'Content-Type': 'application/json',
              Prefer: 'resolution=merge-duplicates,return=minimal',
            },
            body: JSON.stringify({
              case_id: record.caseId,
              payment_id: record.paymentId,
              tran_id: record.tranId,
              user_id: record.userId,
              status: 'rejected',
              rejected_reason: cleanReason,
              reviewed_by: actor,
              reviewed_at: now,
              updated_at: now,
            }),
            signal: AbortSignal.timeout(3000),
          }
        );
      } catch {
        // Non-blocking DB sync
      }
    }

    return {
      ok: true,
      status: 200,
      caseId: record.caseId,
      tranId: record.tranId,
      reason: cleanReason,
      userId: record.userId,
      amountUsd: record.amountUsd,
      currency: record.currency || 'USD',
      credits: record.credits,
      telegramMeta: record.telegramMeta ?? null,
      notification: rejNotification,
      case: record,
    };
  });
}

export async function confirmAdminPaymentByTranId(params: {
  tranId: string;
  actor: string;
  expectedAmountUsd?: number | null;
  channel?: 'admin_dashboard' | 'telegram_bot';
  adminMessage?: string | null;
  sendMessageToUser?: boolean;
  allowReconfirmFailed?: boolean;
}): Promise<
  | {
      ok: true;
      status: number;
      alreadyProcessed: boolean;
      creditsAdded: number;
      tranId: string;
      caseId: string | null;
      userId: string;
      userEmail: string;
      userName: string;
      amountUsd: number;
      currency: 'USD' | 'KHR';
      newBalance: number;
      newCredit: number;
      plan: 'free' | 'pro';
      proExpiresAt: string | null;
      telegramMeta?: TelegramCaseMessageMeta | null;
      notification: UserNotificationRecord | null;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanTranId = String(params.tranId || '').trim();
  if (!cleanTranId) {
    return {
      ok: false,
      status: 400,
      code: 'TRAN_ID_REQUIRED',
      error: 'Payment transaction ID (tranId) is required.',
    };
  }

  const allowReconfirm = params.allowReconfirmFailed !== false;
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
      error: 'Payment record not found.',
    };
  }

  const canonicalTranId = payment.tranId || payment.uniquePaymentId;
  if (
    typeof params.expectedAmountUsd === 'number' &&
    Number.isFinite(params.expectedAmountUsd) &&
    params.expectedAmountUsd > 0
  ) {
    const actualUsd = toNormalizedUsd(payment.amountUsd, payment.currency);
    if (Math.abs(actualUsd - params.expectedAmountUsd) > 0.02) {
      return {
        ok: false,
        status: 400,
        code: 'AMOUNT_MISMATCH',
        error: `Amount mismatch: expected $${params.expectedAmountUsd.toFixed(2)} USD, got $${actualUsd.toFixed(2)} USD.`,
      };
    }
  }

  const channel: 'admin_dashboard' | 'telegram_bot' =
    params.channel === 'telegram_bot' ? 'telegram_bot' : 'admin_dashboard';
  const actor = sanitizeText(params.actor, 100) || 'admin';
  const cleanAdminMsg =
    typeof params.adminMessage === 'string' && params.adminMessage.trim()
      ? sanitizeText(params.adminMessage, 500)
      : '';

  const matchingCase = (store.manualCases ?? []).find(
    (c) =>
      (c.status === 'open' || (allowReconfirm && c.status === 'rejected')) &&
      (c.tranId === canonicalTranId || c.tranId === cleanTranId || c.paymentId === payment?.id)
  );
  if (matchingCase) {
    const caseRes = await approveManualVerificationCase({
      caseId: matchingCase.caseId,
      actor,
      channel,
      allowReconfirmRejected: allowReconfirm,
    });
    if (!caseRes.ok) {
      return caseRes;
    }
    const latestStore = loadLedger();
    const settledUser = latestStore.users[matchingCase.userId];
    let finalNotification = caseRes.notification ?? null;
    if (cleanAdminMsg && params.sendMessageToUser !== false) {
      const customNotif = await sendAdminUserNotification({
        userId: matchingCase.userId,
        userEmail: settledUser?.email || matchingCase.userEmail,
        tranId: caseRes.tranId,
        status: 'success',
        amountUsd: matchingCase.amountUsd,
        currency: matchingCase.currency,
        credits: caseRes.creditsAdded,
        title: 'ការទូទាត់ត្រូវបានបញ្ជាក់ · Payment Confirmed',
        message: cleanAdminMsg,
        actor,
      });
      if (customNotif.ok) {
        finalNotification = customNotif.notification;
      }
    }
    return {
      ok: true,
      status: 200,
      alreadyProcessed: caseRes.alreadyProcessed,
      creditsAdded: caseRes.creditsAdded,
      tranId: caseRes.tranId,
      caseId: caseRes.caseId,
      userId: matchingCase.userId,
      userEmail: settledUser?.email || matchingCase.userEmail,
      userName: settledUser?.accountName || matchingCase.userName,
      amountUsd: matchingCase.amountUsd,
      currency: matchingCase.currency,
      newBalance: settledUser?.balance ?? 0,
      newCredit: settledUser?.credit ?? 0,
      plan: settledUser?.plan ?? resolveActiveWalletPlan(settledUser) ?? 'free',
      proExpiresAt: settledUser?.proExpiresAt ?? null,
      telegramMeta: caseRes.telegramMeta ?? null,
      notification: finalNotification,
    };
  }

  const creditRes = await creditOnce({
    tranId: canonicalTranId,
    verifiedStatus: 'PAID',
    paidAmount: payment.amountUsd,
    paidCurrency: payment.currency || 'USD',
    verifiedBy: channel === 'telegram_bot' ? 'TELEGRAM_ADMIN' : 'ADMIN_MANUAL',
    allowReconfirmFailed: allowReconfirm,
    suppressRealtimeEvents: params.sendMessageToUser === false,
  });

  if (!creditRes.ok) {
    return {
      ok: false,
      status: creditRes.status,
      code: creditRes.code,
      error: creditRes.message,
    };
  }

  let finalNotification: UserNotificationRecord | null = creditRes.notification ?? null;
  if (cleanAdminMsg && params.sendMessageToUser !== false) {
    const customNotif = await sendAdminUserNotification({
      userId: payment.userId,
      userEmail: payment.userEmail,
      tranId: canonicalTranId,
      status: 'success',
      amountUsd: payment.amountUsd,
      currency: payment.currency || 'USD',
      credits: creditRes.creditsAdded ?? payment.credits,
      title: 'ការទូទាត់ត្រូវបានបញ្ជាក់ · Payment Confirmed',
      message: cleanAdminMsg,
      actor,
    });
    if (customNotif.ok) {
      finalNotification = customNotif.notification;
    }
  }

  return {
    ok: true,
    status: 200,
    alreadyProcessed: Boolean(creditRes.alreadyProcessed),
    creditsAdded: creditRes.creditsAdded ?? 0,
    tranId: canonicalTranId,
    caseId: payment.manualCaseId ?? null,
    userId: payment.userId,
    userEmail: payment.userEmail,
    userName: payment.userName,
    amountUsd: payment.amountUsd,
    currency: payment.currency || 'USD',
    newBalance: creditRes.balance ?? 0,
    newCredit: creditRes.credit ?? 0,
    plan: creditRes.plan ?? 'free',
    proExpiresAt: creditRes.proExpiresAt ?? null,
    notification: finalNotification,
  };
}

export const confirmPendingPaymentByAdmin = confirmAdminPaymentByTranId;

export async function confirmAdminPurchaseById(params: {
  purchaseId: string;
  invoiceNumber?: string | null;
  actor: string;
}): Promise<
  | {
      ok: true;
      status: number;
      purchaseId: string;
      userId: string;
      creditsAdded: number;
      newBalance: number;
      newCredit: number;
      plan: 'free' | 'pro';
      proExpiresAt: string | null;
      alreadyProcessed: boolean;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanId = String(params.purchaseId || '').trim();
  const cleanInv = String(params.invoiceNumber || '').trim();
  if (!cleanId && !cleanInv) {
    return {
      ok: false,
      status: 400,
      code: 'PURCHASE_ID_REQUIRED',
      error: 'Purchase ID or invoice number is required.',
    };
  }

  // First try resolving via payments ledger (id, tranId, uniquePaymentId, invoiceNumber)
  const candidates = [cleanId, cleanInv].filter(Boolean);
  for (const key of candidates) {
    const payConfirm = await confirmAdminPaymentByTranId({
      tranId: key,
      actor: params.actor,
      allowReconfirmFailed: true,
    });
    if (payConfirm.ok) {
      return {
        ok: true,
        status: 200,
        purchaseId: cleanId || key,
        userId: payConfirm.userId,
        creditsAdded: payConfirm.creditsAdded,
        newBalance: payConfirm.newBalance,
        newCredit: payConfirm.newCredit,
        plan: payConfirm.plan,
        proExpiresAt: payConfirm.proExpiresAt,
        alreadyProcessed: payConfirm.alreadyProcessed,
      };
    }
  }

  // Fallback for standalone Supabase `purchases` rows without a `payments` row
  const supa = getSupabaseServiceEnv();
  if (!supa) {
    return {
      ok: false,
      status: 404,
      code: 'PURCHASE_NOT_FOUND',
      error: 'Purchase or payment record not found.',
    };
  }

  type FallbackPurchaseRow = {
    id?: string;
    user_id?: string;
    item_type?: string;
    amount?: number;
    status?: string;
    billing_cycle?: string | null;
    plan_months?: number | null;
    invoice_number?: string | null;
    expires_at?: string | null;
  };
  let purchaseRow: FallbackPurchaseRow | null = null;

  const lookupFilter = cleanId
    ? `id=eq.${encodeURIComponent(cleanId)}`
    : `invoice_number=eq.${encodeURIComponent(cleanInv)}`;
  const fetchRes = await fetch(`${supa.url}/rest/v1/purchases?${lookupFilter}&limit=1`, {
    headers: {
      apikey: supa.serviceKey,
      Authorization: `Bearer ${supa.serviceKey}`,
    },
    signal: AbortSignal.timeout(4000),
  });
  if (fetchRes.ok) {
    const rows = (await fetchRes.json()) as FallbackPurchaseRow[];
    if (Array.isArray(rows) && rows.length > 0 && rows[0]) {
      purchaseRow = rows[0];
    }
  }

  if (!purchaseRow || !purchaseRow.user_id) {
    return {
      ok: false,
      status: 404,
      code: 'PURCHASE_NOT_FOUND',
      error: 'Purchase record not found.',
    };
  }

  if (purchaseRow.status === 'completed') {
    const store = loadLedger();
    const u = store.users[purchaseRow.user_id];
    return {
      ok: true,
      status: 200,
      purchaseId: purchaseRow.id || cleanId,
      userId: purchaseRow.user_id,
      creditsAdded: 0,
      newBalance: u?.balance ?? 0,
      newCredit: u?.credit ?? 0,
      plan: resolveActiveWalletPlan(u) ?? 'free',
      proExpiresAt: u?.proExpiresAt ?? null,
      alreadyProcessed: true,
    };
  }

  const amountUsd = Math.max(0, Number(purchaseRow.amount || 0));
  const rate = getCreditPerUsd();
  const creditsAdded = Math.max(0, Math.round(amountUsd * rate));
  const billingCycle: '1m' | '1y' | null =
    purchaseRow.billing_cycle === '1y' || purchaseRow.plan_months === 12
      ? '1y'
      : purchaseRow.item_type === 'plan' || purchaseRow.billing_cycle === '1m'
        ? '1m'
        : null;

  const confirmedPurchaseId = purchaseRow.id || cleanId;
  const confirmedUserId = purchaseRow.user_id;
  const confirmedInvoiceRef = purchaseRow.invoice_number || purchaseRow.id || cleanId;

  return withTxLock(async () => {
    const store = loadLedger();
    const user = ensureUserRecord(store, confirmedUserId, {});
    const now = new Date().toISOString();
    if (creditsAdded > 0) {
      user.credit = Math.round((user.credit + creditsAdded) * 100) / 100;
      user.balance = Math.round((user.credit / Math.max(1, rate)) * 10000) / 10000;
      user.creditsExpired = false;
      user.expiredCreditAmount = 0;
      const nextExp = computeNewCreditExpiresAt();
      if (nextExp) user.creditExpiresAt = nextExp;
    }
    if (billingCycle) {
      user.plan = 'pro';
      user.proExpiresAt = addSubscriptionDurationIso(billingCycle, user.proExpiresAt ?? null);
    }
    user.updatedAt = now;
    const txRecord: WalletTransactionRecord = {
      id: crypto.randomUUID(),
      userId: user.userId,
      type: 'topup',
      creditDelta: creditsAdded,
      amountUsd,
      description: `Admin confirmed purchase ${confirmedInvoiceRef}`,
      createdAt: now,
    };
    store.transactions.unshift(txRecord);
    saveLedger(store);

    await fetch(`${supa.url}/rest/v1/purchases?id=eq.${encodeURIComponent(confirmedPurchaseId)}`, {
      method: 'PATCH',
      headers: {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        status: 'completed',
        ...(billingCycle && user.proExpiresAt ? { expires_at: user.proExpiresAt } : {}),
      }),
      signal: AbortSignal.timeout(3500),
    }).catch(() => undefined);

    if (billingCycle) {
      await activateProSubscriptionOnSupabase(user.userId, billingCycle);
    }
    await mirrorProfileToSupabase(user);
    await mirrorTransactionToSupabase(txRecord);

    return {
      ok: true,
      status: 200,
      purchaseId: confirmedPurchaseId,
      userId: user.userId,
      creditsAdded,
      newBalance: user.balance,
      newCredit: user.credit,
      plan: resolveActiveWalletPlan(user) ?? 'free',
      proExpiresAt: user.proExpiresAt ?? null,
      alreadyProcessed: false,
    };
  });
}

export async function rejectAdminPaymentByTranId(params: {
  tranId: string;
  actor: string;
  reason: string;
  channel?: 'admin_dashboard' | 'telegram_bot';
  adminMessage?: string | null;
  sendMessageToUser?: boolean;
}): Promise<
  | {
      ok: true;
      status: number;
      alreadyProcessed?: boolean;
      tranId: string;
      caseId: string | null;
      reason: string;
      userId: string;
      userEmail: string;
      userName: string;
      amountUsd: number;
      currency: 'USD' | 'KHR';
      credits: number;
      telegramMeta?: TelegramCaseMessageMeta | null;
      notification: UserNotificationRecord | null;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanTranId = String(params.tranId || '').trim();
  if (!cleanTranId) {
    return {
      ok: false,
      status: 400,
      code: 'TRAN_ID_REQUIRED',
      error: 'Payment transaction ID (tranId) is required.',
    };
  }
  const cleanReason = sanitizeText(params.reason, 240);
  if (!cleanReason) {
    return {
      ok: false,
      status: 400,
      code: 'REASON_REQUIRED',
      error: 'Please provide a reason for rejecting this payment.',
    };
  }

  const channel: 'admin_dashboard' | 'telegram_bot' =
    params.channel === 'telegram_bot' ? 'telegram_bot' : 'admin_dashboard';
  const actor = sanitizeText(params.actor, 100) || 'admin';
  const cleanAdminMsg =
    typeof params.adminMessage === 'string' && params.adminMessage.trim()
      ? sanitizeText(params.adminMessage, 500)
      : '';

  let snapshotStore = loadLedger();
  let snapshotPayment = findPaymentById(snapshotStore, cleanTranId);
  if (!snapshotPayment) {
    snapshotPayment = (await hydratePaymentFromSupabase({ tranId: cleanTranId })) ?? undefined;
    snapshotStore = loadLedger();
  }
  if (!snapshotPayment) {
    return {
      ok: false,
      status: 404,
      code: 'PAYMENT_NOT_FOUND',
      error: 'Payment record not found.',
    };
  }

  const canonicalLookupId = snapshotPayment.tranId || snapshotPayment.uniquePaymentId;
  const openCase = (snapshotStore.manualCases ?? []).find(
    (c) =>
      c.status === 'open' &&
      (c.tranId === canonicalLookupId || c.tranId === cleanTranId || c.paymentId === snapshotPayment?.id)
  );
  if (openCase) {
    const caseRes = await rejectManualVerificationCase({
      caseId: openCase.caseId,
      actor,
      channel,
      reason: cleanReason,
    });
    if (!caseRes.ok) {
      return caseRes;
    }
    let finalNotification = caseRes.notification ?? null;
    if (cleanAdminMsg && params.sendMessageToUser !== false) {
      const customNotif = await sendAdminUserNotification({
        userId: openCase.userId,
        userEmail: openCase.userEmail,
        tranId: caseRes.tranId,
        status: 'failed',
        amountUsd: openCase.amountUsd,
        currency: openCase.currency,
        credits: openCase.credits,
        title: 'ការទូទាត់មិនត្រូវបានអនុម័ត · Payment Not Approved',
        message: cleanAdminMsg,
        actor,
      });
      if (customNotif.ok) {
        finalNotification = customNotif.notification;
      }
    }
    return {
      ok: true,
      status: 200,
      alreadyProcessed: caseRes.alreadyProcessed,
      tranId: caseRes.tranId,
      caseId: caseRes.caseId,
      reason: caseRes.reason,
      userId: openCase.userId,
      userEmail: openCase.userEmail,
      userName: openCase.userName,
      amountUsd: openCase.amountUsd,
      currency: openCase.currency,
      credits: openCase.credits,
      telegramMeta: caseRes.telegramMeta ?? null,
      notification: finalNotification,
    };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const payment = findPaymentById(store, canonicalLookupId) || findPaymentById(store, cleanTranId);
    if (!payment) {
      return {
        ok: false,
        status: 404,
        code: 'PAYMENT_NOT_FOUND',
        error: 'Payment record not found.',
      };
    }
    if (payment.status === 'paid' || payment.status === 'credited') {
      return {
        ok: false,
        status: 409,
        code: 'PAYMENT_ALREADY_PAID',
        error: 'Cannot reject a payment that was already confirmed and credited.',
      };
    }
    const canonicalTranId = payment.tranId || payment.uniquePaymentId;
    if (payment.status === 'failed') {
      return {
        ok: true,
        status: 200,
        alreadyProcessed: true,
        tranId: canonicalTranId,
        caseId: payment.manualCaseId ?? null,
        reason: payment.rejectedReason || cleanReason,
        userId: payment.userId,
        userEmail: payment.userEmail,
        userName: payment.userName,
        amountUsd: payment.amountUsd,
        currency: payment.currency || 'USD',
        credits: payment.credits,
        notification: null,
      };
    }

    const now = new Date().toISOString();
    payment.status = 'failed';
    payment.webhookStatus = 'rejected_manual';
    payment.rejectedReason = cleanReason;
    payment.verifiedBy = channel === 'telegram_bot' ? 'TELEGRAM_ADMIN' : 'ADMIN_MANUAL';
    const prevPayload =
      payment.webhookPayload && typeof payment.webhookPayload === 'object'
        ? payment.webhookPayload
        : {};
    payment.webhookPayload = {
      ...prevPayload,
      webhookStatus: 'rejected_manual',
      rejectedReason: cleanReason,
    };
    payment.updatedAt = now;
    await mirrorPaymentToSupabase(payment);

    if (!Array.isArray(store.adminActionLogs)) store.adminActionLogs = [];
    store.adminActionLogs.unshift({
      id: crypto.randomUUID(),
      caseId: payment.manualCaseId || canonicalTranId,
      tranId: canonicalTranId,
      action: 'reject',
      actor,
      channel,
      reason: cleanReason,
      createdAt: now,
    });
    if (store.adminActionLogs.length > 500) store.adminActionLogs.length = 500;
    saveLedger(store);

    let rejNotification: UserNotificationRecord | null = null;
    if (params.sendMessageToUser !== false) {
      const rejUser = store.users[payment.userId];
      const rejEmail = rejUser?.email || payment.userEmail || payment.userName || payment.userId;
      const rejAmount =
        payment.currency === 'KHR'
          ? `${payment.amountUsd.toLocaleString()} KHR`
          : `$${payment.amountUsd.toFixed(2)}`;
      rejNotification = appendAndEmitUserNotification(store, {
        userId: payment.userId,
        userEmail: rejUser?.email || payment.userEmail || '',
        tranId: canonicalTranId,
        status: 'failed',
        amountUsd: payment.amountUsd,
        currency: payment.currency || 'USD',
        credits: payment.credits,
        title: 'ការទូទាត់មិនត្រូវបានអនុម័ត · Payment Not Approved',
        message: cleanAdminMsg || `Email: ${rejEmail} · ចំនួន៖ ${rejAmount} · មូលហេតុ៖ ${cleanReason}`,
        senderEmail: actor,
        createdAt: now,
      });
      saveLedger(store);
    }

    publishPaymentEvent({
      type: 'payment_rejected',
      userId: payment.userId,
      tranId: canonicalTranId,
      caseId: payment.manualCaseId ?? null,
      amountUsd: payment.amountUsd,
      currency: payment.currency || 'USD',
      credits: payment.credits,
      rejectedReason: cleanReason,
      verifiedBy: payment.verifiedBy ?? (channel === 'telegram_bot' ? 'TELEGRAM_ADMIN' : 'ADMIN_MANUAL'),
      updatedAt: now,
    });

    return {
      ok: true,
      status: 200,
      tranId: canonicalTranId,
      caseId: payment.manualCaseId ?? null,
      reason: cleanReason,
      userId: payment.userId,
      userEmail: payment.userEmail,
      userName: payment.userName,
      amountUsd: payment.amountUsd,
      currency: payment.currency || 'USD',
      credits: payment.credits,
      notification: rejNotification,
    };
  });
}

export const rejectPendingPaymentByAdmin = rejectAdminPaymentByTranId;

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

async function hydrateColdStartUserFromSupabase(
  user: WalletUserRecord,
  toolSlug: string,
  bearerToken?: string | null
): Promise<void> {
  const supa = getSupabaseServiceEnv();
  const supaUrl = supa?.url || (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supaKey =
    supa?.serviceKey ||
    (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  const authToken = supa?.serviceKey || bearerToken || '';
  if (!supaUrl || !supaKey || !authToken || !user.userId) return;

  try {
    const profRes = await fetch(
      `${supaUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.userId)}&select=plan,pro_expires_at,credit,balance,full_name&limit=1`,
      {
        headers: { apikey: supaKey, Authorization: `Bearer ${authToken}` },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (profRes.ok) {
      const rows = (await profRes.json()) as Array<{
        plan?: string | null;
        pro_expires_at?: string | null;
        credit?: number | string | null;
        balance?: number | string | null;
        full_name?: string | null;
      }>;
      const prof = rows?.[0];
      if (prof) {
        const remoteCredit = Math.max(0, Math.round(Number(prof.credit ?? 0) || 0));
        const remoteBalance = Math.max(0, Math.round((Number(prof.balance ?? 0) || 0) * 100) / 100);
        if (remoteCredit > user.credit) user.credit = remoteCredit;
        if (remoteBalance > user.balance) user.balance = remoteBalance;
        if (prof.plan === 'pro') {
          user.plan = 'pro';
          if (prof.pro_expires_at) user.proExpiresAt = prof.pro_expires_at;
        }
        if (prof.full_name && (!user.accountName || user.accountName === 'Student')) {
          user.accountName = prof.full_name;
        }
      }
    }

    const currentUnlocked = Array.isArray(user.unlockedTools) ? user.unlockedTools : [];
    if (toolSlug && !currentUnlocked.includes(toolSlug)) {
      const purchRes = await fetch(
        `${supaUrl}/rest/v1/purchases?user_id=eq.${encodeURIComponent(user.userId)}&item_type=eq.tool&status=eq.completed&select=item_id&limit=30`,
        {
          headers: { apikey: supaKey, Authorization: `Bearer ${authToken}` },
          signal: AbortSignal.timeout(2500),
        }
      );
      if (purchRes.ok) {
        const pRows = (await purchRes.json()) as Array<{ item_id?: string | null }>;
        if (Array.isArray(pRows) && pRows.length > 0) {
          let matchedToolId: string | null = null;
          if (!pRows.some((p) => p.item_id === toolSlug)) {
            const toolLookup = await fetch(
              `${supaUrl}/rest/v1/ai_tools?slug=eq.${encodeURIComponent(toolSlug)}&select=id&limit=1`,
              {
                headers: { apikey: supaKey, Authorization: `Bearer ${authToken}` },
                signal: AbortSignal.timeout(2000),
              }
            ).catch(() => null);
            if (toolLookup && toolLookup.ok) {
              const tRows = (await toolLookup.json()) as Array<{ id?: string }>;
              matchedToolId = tRows?.[0]?.id ?? null;
            }
          }
          if (
            pRows.some(
              (p) => p.item_id === toolSlug || (matchedToolId && p.item_id === matchedToolId)
            )
          ) {
            user.unlockedTools = Array.from(new Set([...currentUnlocked, toolSlug]));
          }
        }
      }
    }

    if (toolSlug) {
      const trialTag = `[trial:${toolSlug}]`;
      const trialRes = await fetch(
        `${supaUrl}/rest/v1/transactions?user_id=eq.${encodeURIComponent(user.userId)}&description=like.${encodeURIComponent(`*${trialTag}*`)}&select=id&limit=100`,
        {
          headers: { apikey: supaKey, Authorization: `Bearer ${authToken}` },
          signal: AbortSignal.timeout(2500),
        }
      ).catch(() => null);
      if (trialRes && trialRes.ok) {
        const tRows = (await trialRes.json()) as Array<{ id?: string }>;
        if (Array.isArray(tRows) && tRows.length > 0) {
          user.toolTrialUsage = { ...(user.toolTrialUsage ?? {}) };
          user.toolTrialUsage[toolSlug] = Math.max(user.toolTrialUsage[toolSlug] ?? 0, tRows.length);
        }
      }
    }
  } catch {
    // Non-blocking cold-start hydration fallback
  }
}

export async function consumeProToolAtomically(params: {
  userId: string;
  toolSlug: string;
  accountName?: string | null;
  email?: string | null;
  bearerToken?: string | null;
  settings?: Partial<AdminPlatformSettings>;
}): Promise<
  | {
      ok: true;
      tool: ServerToolDefinition;
      charged: number;
      balance: number;
      credit: number;
      creditPerUsd?: number;
      toolSlug?: string;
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
  const tool = await getServerToolBySlugAsync(slug, params.settings);
  const disabledByAdmin =
    params.settings?.disabledTools?.includes(slug) ||
    params.settings?.deletedTools?.includes(slug);
  if (!tool || !tool.active || disabledByAdmin) {
    return {
      ok: false,
      status: 404,
      code: 'TOOL_NOT_FOUND',
      error: 'Requested tool was not found or is inactive.',
    };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const userExistedInLedger = Boolean(store.users[params.userId]);
    const user = ensureUserRecord(store, params.userId, {
      accountName: params.accountName,
      email: params.email,
    });
    if (!userExistedInLedger) {
      await hydrateColdStartUserFromSupabase(user, slug, params.bearerToken);
    }
    applyAutomaticCreditExpirationIfNeeded(store, user);

    if (
      !tool.is_pro ||
      tool.cost <= 0 ||
      (Array.isArray(user.unlockedTools) && user.unlockedTools.includes(slug))
    ) {
      return {
        ok: true,
        tool,
        charged: 0,
        balance: user.balance,
        credit: user.credit,
        creditPerUsd: getCreditPerUsd(),
        toolSlug: slug,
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

    const rate = getCreditPerUsd();
    const now = new Date().toISOString();
    const beforeBalance = Math.max(0, Number(user.balance) || 0);
    user.credit -= tool.cost;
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
    emitAutoAccountWarningsIfNeeded(store, user);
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
      toolSlug: slug,
      transaction: tx,
    };
  });
}

export async function consumeToolCreditAfterAiSuccess(params: {
  slug: string | null;
  userId: string | null;
  role: string | null;
  profile: { plan?: string | null; role?: string | null; pro_expires_at?: string | null } | null;
  bearerToken?: string | null;
  accountName?: string | null;
  email?: string | null;
  settings?: Partial<AdminPlatformSettings> | null;
}): Promise<{
  charged: number;
  credit: number;
  balance: number;
  creditPerUsd: number;
  toolSlug: string | null;
  trialUsed?: boolean;
  toolTrialUsage?: Record<string, number>;
} | null> {
  const cleanSlug = String(params.slug || '').trim();
  if (!cleanSlug || !params.userId) return null;

  const effectiveRole = params.role || params.profile?.role || null;
  if (effectiveRole === 'admin' || effectiveRole === 'teacher') {
    return null;
  }

  const tool = await getServerToolBySlugAsync(cleanSlug, params.settings);
  if (!tool || !tool.is_pro || tool.cost <= 0) {
    return null;
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const userExistedInLedger = Boolean(store.users[params.userId!]);
    const user = ensureUserRecord(store, params.userId!, {
      accountName: params.accountName,
      email: params.email,
    });
    if (!userExistedInLedger) {
      await hydrateColdStartUserFromSupabase(user, cleanSlug, params.bearerToken);
    }
    applyAutomaticCreditExpirationIfNeeded(store, user);
    const rate = getCreditPerUsd();

    if (Array.isArray(user.unlockedTools) && user.unlockedTools.includes(cleanSlug)) {
      saveLedger(store);
      return {
        charged: 0,
        credit: user.credit,
        balance: user.balance,
        creditPerUsd: rate,
        toolSlug: cleanSlug,
        toolTrialUsage: user.toolTrialUsage ? { ...user.toolTrialUsage } : {},
      };
    }

    if (user.credit < tool.cost) {
      const profileProActive =
        params.profile?.plan === 'pro' &&
        (!params.profile.pro_expires_at ||
          Number.isNaN(Date.parse(params.profile.pro_expires_at)) ||
          Date.parse(params.profile.pro_expires_at) > Date.now());
      if (profileProActive || resolveActiveWalletPlan(user) === 'pro') {
        saveLedger(store);
        return {
          charged: 0,
          credit: user.credit,
          balance: user.balance,
          creditPerUsd: rate,
          toolSlug: cleanSlug,
          toolTrialUsage: user.toolTrialUsage ? { ...user.toolTrialUsage } : {},
        };
      }
      const trialLimit = getConfiguredProToolTrialLimit(cleanSlug, params.settings);
      const usedTrials = getUserToolTrialCount(user, cleanSlug);
      if (trialLimit > 0 && usedTrials < trialLimit) {
        const now = new Date().toISOString();
        user.toolTrialUsage = { ...(user.toolTrialUsage ?? {}) };
        user.toolTrialUsage[cleanSlug] = usedTrials + 1;
        user.updatedAt = now;

        const tx: WalletTransactionRecord = {
          id: crypto.randomUUID(),
          userId: user.userId,
          type: 'tool_use',
          description: `Free trial (${usedTrials + 1}/${trialLimit}): ${tool.name} [trial:${cleanSlug}]`,
          creditDelta: 0,
          amountUsd: null,
          createdAt: now,
        };
        store.transactions.unshift(tx);
        saveLedger(store);

        await mirrorTransactionToSupabase(tx);

        return {
          charged: 0,
          credit: user.credit,
          balance: user.balance,
          creditPerUsd: rate,
          toolSlug: cleanSlug,
          trialUsed: true,
          toolTrialUsage: { ...user.toolTrialUsage },
        };
      }
      return null;
    }

    const now = new Date().toISOString();
    const beforeBalance = Math.max(0, Number(user.balance) || 0);
    user.credit -= tool.cost;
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
    emitAutoAccountWarningsIfNeeded(store, user);
    saveLedger(store);

    await Promise.all([
      mirrorProfileToSupabase(user),
      mirrorTransactionToSupabase(tx),
    ]);

    return {
      charged: tool.cost,
      credit: user.credit,
      balance: user.balance,
      creditPerUsd: rate,
      toolSlug: cleanSlug,
      toolTrialUsage: user.toolTrialUsage ? { ...user.toolTrialUsage } : {},
    };
  });
}

function toNormalizedUsd(amount: number, currency?: string | null): number {
  if (String(currency || 'USD').toUpperCase() === 'KHR') {
    return Math.round((amount / 4000) * 100) / 100;
  }
  return Math.round(amount * 100) / 100;
}

function formatAdminPaymentRow(
  p: PaymentRecord,
  store: WalletLedgerStore,
  nowMs = Date.now()
) {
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
    billingCycle: p.billingCycle ?? null,
    invoiceNumber: p.invoiceNumber ?? null,
    adminNote: p.adminNote ?? null,
    verifiedBy: p.verifiedBy ?? null,
    rejectedReason: p.rejectedReason ?? null,
    manualCaseId: p.manualCaseId ?? null,
    referenceCode: p.referenceCode ?? null,
    webhookStatus: isExpired && p.webhookStatus === 'awaiting_webhook' ? 'expired' : p.webhookStatus,
    webhookVerifiedAt: p.webhookVerifiedAt,
    createdAt: p.createdAt,
  };
}

export function getAdminPaymentsAndAlerts() {
  const store = loadLedger();
  const nowMs = Date.now();

  const payments = [...store.payments]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 1000)
    .map((p) => formatAdminPaymentRow(p, store, nowMs));

  const alerts = [...store.alerts]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 200);

  const manualCases = [...(store.manualCases ?? [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 1000);

  const adminActionLogs = [...(store.adminActionLogs ?? [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 300);

  const expiredCount = store.payments.filter((p) => {
    if (p.status !== 'pending' || !p.expiresAt) return false;
    const ms = Date.parse(p.expiresAt);
    return Number.isFinite(ms) && nowMs > ms;
  }).length;

  const isPaidLike = (status: PaymentStatus) => status === 'paid' || status === 'credited';

  const summary = {
    totalRevenueUsd:
      Math.round(
        store.payments
          .filter((p) => isPaidLike(p.status))
          .reduce((acc, p) => acc + toNormalizedUsd(p.amountUsd, p.currency), 0) * 100
      ) / 100,
    totalCreditsIssued: store.payments
      .filter((p) => isPaidLike(p.status))
      .reduce((acc, p) => acc + p.credits, 0),
    pendingCount: store.payments.filter((p) => p.status === 'pending').length - expiredCount,
    verifyingManualCount: store.payments.filter((p) => p.status === 'verifying_manual').length,
    expiredCount,
    paidCount: store.payments.filter((p) => isPaidLike(p.status)).length,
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

export async function getAdminPaymentRecordAsync(params: {
  tranId?: string | null;
  caseId?: string | null;
  paymentId?: string | null;
  userId?: string | null;
}) {
  const tranId = typeof params.tranId === 'string' ? params.tranId.trim() : '';
  const caseId = typeof params.caseId === 'string' ? params.caseId.trim() : '';
  const paymentId = typeof params.paymentId === 'string' ? params.paymentId.trim() : '';
  let resolvedUserId = typeof params.userId === 'string' ? params.userId.trim() : '';

  const store = loadLedger();
  const supa = getSupabaseServiceEnv();
  let dirty = false;

  const findLocalPayment = () =>
    store.payments.find(
      (p) =>
        (paymentId && (p.id === paymentId || p.uniquePaymentId === paymentId)) ||
        (tranId && (p.tranId === tranId || p.uniquePaymentId === tranId || p.id === tranId)) ||
        (caseId && p.manualCaseId === caseId)
    ) ?? null;

  let localPayment = findLocalPayment();
  if (!resolvedUserId && localPayment?.userId) {
    resolvedUserId = localPayment.userId;
  }

  const matchedAlerts: AdminAlertRecord[] = [];
  let fetchedCase: ManualVerificationCaseRecord | null = null;
  let walletUser: {
    userId: string;
    email: string;
    accountName: string;
    credit: number;
    balance: number;
    plan?: 'free' | 'pro';
    pro_expires_at?: string | null;
    creditExpiresAt?: string | null;
    pro_daily_limit?: number | null;
    role?: 'user' | 'teacher' | 'admin';
    updatedAt: string;
  } | null = null;

  if (supa) {
    const headers = {
      apikey: supa.serviceKey,
      Authorization: `Bearer ${supa.serviceKey}`,
    };

    try {
      const payKey = paymentId || tranId;
      let payUrl: string | null = null;
      if (payKey) {
        const enc = encodeURIComponent(payKey);
        payUrl = `${supa.url}/rest/v1/payments?or=(id.eq.${enc},unique_payment_id.eq.${enc},tran_id.eq.${enc})&limit=1`;
      } else if (caseId) {
        payUrl = `${supa.url}/rest/v1/payments?manual_case_id=eq.${encodeURIComponent(caseId)}&limit=1`;
      }

      if (payUrl) {
        const payRes = await fetch(payUrl, { headers, signal: AbortSignal.timeout(3500) });
        if (payRes.ok) {
          const rows = (await payRes.json()) as SupabasePaymentRow[];
          if (Array.isArray(rows) && rows[0]) {
            const mapped = mapSupabasePaymentRow(rows[0]);
            if (!resolvedUserId && mapped.userId) {
              resolvedUserId = mapped.userId;
            }
            const merged = upsertPaymentInStore(store, mapped);
            localPayment = merged;
            dirty = true;
          }
        }
      }

      const alertKeys = [
        localPayment?.tranId,
        localPayment?.uniquePaymentId,
        tranId,
        paymentId,
      ]
        .map((v) => (typeof v === 'string' ? v.trim() : ''))
        .filter(Boolean);
      const uniqueAlertKey = alertKeys[0] || '';

      const [profRes, alertRes, caseRes] = await Promise.all([
        resolvedUserId
          ? fetch(
              `${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(resolvedUserId)}&select=id,full_name,credit,balance,plan,pro_expires_at,pro_daily_limit,role&limit=1`,
              { headers, signal: AbortSignal.timeout(3500) }
            ).catch(() => null)
          : Promise.resolve(null),
        uniqueAlertKey
          ? fetch(
              `${supa.url}/rest/v1/admin_alerts?payment_id=eq.${encodeURIComponent(uniqueAlertKey)}&order=created_at.desc&limit=5`,
              { headers, signal: AbortSignal.timeout(3500) }
            ).catch(() => null)
          : Promise.resolve(null),
        caseId || tranId
          ? fetch(
              caseId
                ? `${supa.url}/rest/v1/manual_verification_cases?case_id=eq.${encodeURIComponent(caseId)}&limit=1`
                : `${supa.url}/rest/v1/manual_verification_cases?tran_id=eq.${encodeURIComponent(tranId)}&order=created_at.desc&limit=1`,
              { headers, signal: AbortSignal.timeout(3500) }
            ).catch(() => null)
          : Promise.resolve(null),
      ]);

      if (profRes && profRes.ok) {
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
        const prof = rows?.[0];
        if (prof?.id) {
          const rate = getCreditPerUsd();
          const userRec = ensureUserRecord(store, prof.id, {
            accountName: prof.full_name || localPayment?.userName || null,
            email: localPayment?.userEmail || null,
          });
          const remoteCredit = Number(prof.credit);
          if (Number.isFinite(remoteCredit)) {
            userRec.credit = Math.max(0, Math.round(remoteCredit));
          }
          const remoteBalance = Number(prof.balance);
          if (Number.isFinite(remoteBalance)) {
            userRec.balance = Math.max(0, Math.round(remoteBalance * 100) / 100);
          } else {
            userRec.balance = creditsToUsd(userRec.credit, rate);
          }
          if (prof.plan === 'pro' || prof.plan === 'free') userRec.plan = prof.plan;
          if (prof.pro_expires_at !== undefined) userRec.proExpiresAt = prof.pro_expires_at ?? null;
          if (typeof prof.pro_daily_limit === 'number') userRec.proDailyLimit = prof.pro_daily_limit;
          if (prof.role === 'admin' || prof.role === 'teacher' || prof.role === 'user') {
            userRec.role = prof.role;
          }
          if (prof.full_name && prof.full_name.trim()) {
            userRec.accountName = prof.full_name.trim();
            if (localPayment && (!localPayment.userName || localPayment.userName === 'Student')) {
              localPayment.userName = userRec.accountName;
            }
          }
          userRec.updatedAt = new Date().toISOString();
          dirty = true;
          walletUser = {
            userId: userRec.userId,
            email: userRec.email,
            accountName: userRec.accountName,
            credit: userRec.credit,
            balance: userRec.balance,
            plan: userRec.plan,
            pro_expires_at: userRec.proExpiresAt ?? null,
            creditExpiresAt: userRec.creditExpiresAt ?? null,
            pro_daily_limit: userRec.proDailyLimit ?? null,
            role: userRec.role,
            updatedAt: userRec.updatedAt,
          };
        }
      }

      if (alertRes && alertRes.ok) {
        const remoteAlerts = (await alertRes.json()) as SupabaseAlertRow[];
        if (Array.isArray(remoteAlerts)) {
          const existingIds = new Set(store.alerts.map((a) => a.id));
          for (const row of remoteAlerts) {
            const type: AdminAlertType =
              row.type === 'payment_success' ||
              row.type === 'webhook_duplicate' ||
              row.type === 'manual_verification'
                ? row.type
                : 'payment_failed';
            const alertRec: AdminAlertRecord = {
              id: row.id || crypto.randomUUID(),
              type,
              paymentId: String(row.payment_id || uniqueAlertKey).trim(),
              userId: row.user_id || resolvedUserId || null,
              userName:
                walletUser?.accountName ||
                localPayment?.userName ||
                (row.user_id ? store.users[row.user_id]?.accountName : undefined) ||
                'Student',
              message: String(row.message || '').trim(),
              isRead: Boolean(row.is_read),
              createdAt: row.created_at || new Date().toISOString(),
            };
            matchedAlerts.push(alertRec);
            if (!existingIds.has(alertRec.id)) {
              store.alerts.unshift(alertRec);
              existingIds.add(alertRec.id);
              dirty = true;
            }
          }
          if (store.alerts.length > 200) store.alerts.length = 200;
        }
      }

      if (caseRes && caseRes.ok) {
        const remoteCases = (await caseRes.json()) as Array<{
          case_id?: string;
          tran_id?: string;
          user_id?: string;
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
        }>;
        const c = remoteCases?.[0];
        if (c?.case_id) {
          const existingLocalCase = (store.manualCases ?? []).find((item) => item.caseId === c.case_id);
          const caseCurrency: 'USD' | 'KHR' = localPayment?.currency === 'KHR' ? 'KHR' : 'USD';
          const mappedCase: ManualVerificationCaseRecord = {
            id: existingLocalCase?.id || c.case_id,
            caseId: c.case_id,
            paymentId: localPayment?.id || c.tran_id || c.case_id,
            tranId: c.tran_id || localPayment?.tranId || tranId || c.case_id,
            userId: c.user_id || resolvedUserId || localPayment?.userId || '',
            userName: walletUser?.accountName || localPayment?.userName || existingLocalCase?.userName || 'Student',
            userEmail: walletUser?.email || localPayment?.userEmail || existingLocalCase?.userEmail || '',
            amountUsd: localPayment?.amountUsd ?? existingLocalCase?.amountUsd ?? 0,
            currency: caseCurrency,
            credits: localPayment?.credits ?? existingLocalCase?.credits ?? 0,
            provider: c.provider === 'payway' || c.provider === 'sandbox' ? c.provider : 'bakong',
            referenceCode: c.reference_code ?? existingLocalCase?.referenceCode ?? null,
            receiptUrl: c.receipt_url ?? existingLocalCase?.receiptUrl ?? null,
            receiptImageData: existingLocalCase?.receiptImageData ?? null,
            receiptFileName: existingLocalCase?.receiptFileName ?? null,
            receiptMimeType: c.receipt_mime ?? existingLocalCase?.receiptMimeType ?? null,
            receiptSizeBytes:
              typeof c.receipt_size === 'number'
                ? c.receipt_size
                : (existingLocalCase?.receiptSizeBytes ?? null),
            hasReceiptImage: Boolean(
              c.receipt_url || existingLocalCase?.receiptImageData || existingLocalCase?.hasReceiptImage
            ),
            notes: c.notes ?? existingLocalCase?.notes ?? null,
            status:
              c.status === 'approved' || c.status === 'rejected' ? c.status : 'open',
            reviewedBy: c.reviewed_by ?? existingLocalCase?.reviewedBy ?? null,
            reviewedAt: c.reviewed_at ?? existingLocalCase?.reviewedAt ?? null,
            reviewedChannel: existingLocalCase?.reviewedChannel ?? null,
            rejectedReason: existingLocalCase?.rejectedReason ?? null,
            createdAt: c.created_at || existingLocalCase?.createdAt || new Date().toISOString(),
            updatedAt: c.updated_at || existingLocalCase?.updatedAt || new Date().toISOString(),
          };
          fetchedCase = mappedCase;
          if (!Array.isArray(store.manualCases)) store.manualCases = [];
          const idx = store.manualCases.findIndex((item) => item.caseId === mappedCase.caseId);
          if (idx >= 0) store.manualCases[idx] = { ...store.manualCases[idx], ...mappedCase };
          else store.manualCases.unshift(mappedCase);
          dirty = true;
        }
      }
    } catch {
      // Fall back to existing in-memory store record on transient Supabase timeout
    }
  }

  if (dirty) {
    saveLedger(store);
  }

  const nowMs = Date.now();
  const formattedPayment = localPayment ? formatAdminPaymentRow(localPayment, store, nowMs) : null;
  const resolvedCase =
    fetchedCase ||
    (store.manualCases ?? []).find(
      (c) =>
        (caseId && c.caseId === caseId) ||
        (tranId && c.tranId === tranId) ||
        (localPayment?.manualCaseId && c.caseId === localPayment.manualCaseId)
    ) ||
    null;

  if (!walletUser && resolvedUserId && store.users[resolvedUserId]) {
    const u = store.users[resolvedUserId];
    walletUser = {
      userId: u.userId,
      email: u.email,
      accountName: u.accountName,
      credit: u.credit,
      balance: u.balance,
      plan: u.plan,
      pro_expires_at: u.proExpiresAt ?? null,
      creditExpiresAt: u.creditExpiresAt ?? null,
      pro_daily_limit: u.proDailyLimit ?? null,
      role: u.role,
      updatedAt: u.updatedAt || u.createdAt || new Date().toISOString(),
    };
  }

  const localAlerts =
    matchedAlerts.length > 0
      ? matchedAlerts
      : store.alerts
          .filter(
            (a) =>
              (tranId && a.paymentId === tranId) ||
              (paymentId && a.paymentId === paymentId) ||
              (localPayment &&
                (a.paymentId === localPayment.tranId || a.paymentId === localPayment.uniquePaymentId))
          )
          .slice(0, 5);

  return {
    ok: true as const,
    payment: formattedPayment,
    manualCase: resolvedCase,
    alerts: localAlerts,
    walletUser,
  };
}

export async function deleteAdminPaymentsByIds(
  ids: string[],
  actorEmail?: string | null
): Promise<{
  ok: true;
  deletedCount: number;
}> {
  const cleanIds = ids.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleanIds.length === 0) return { ok: true, deletedCount: 0 };
  const cleanActor = typeof actorEmail === 'string' && actorEmail.trim() ? actorEmail.trim() : null;

  return withTxLock(async () => {
    const store = loadLedger();
    const idSet = new Set(cleanIds);
    const removedKeys = new Set<string>(cleanIds);
    const removedPayments: PaymentRecord[] = [];
    const beforeLen = store.payments.length;
    store.payments = store.payments.filter((p) => {
      const matched =
        idSet.has(p.id) ||
        idSet.has(p.uniquePaymentId) ||
        (Boolean(p.tranId) && idSet.has(p.tranId!)) ||
        (Boolean(p.invoiceNumber) && idSet.has(p.invoiceNumber!));
      if (matched) {
        removedPayments.push(p);
        removedKeys.add(p.id);
        removedKeys.add(p.uniquePaymentId);
        if (p.tranId) removedKeys.add(p.tranId);
        if (p.invoiceNumber) removedKeys.add(p.invoiceNumber);
      }
      return !matched;
    });
    const deletedCount = beforeLen - store.payments.length;

    if (Array.isArray(store.manualCases) && removedKeys.size > 0) {
      store.manualCases = store.manualCases.filter(
        (c) => !removedKeys.has(c.tranId) && !removedKeys.has(c.paymentId) && !idSet.has(c.paymentId)
      );
    }
    if (removedKeys.size > 0) {
      store.alerts = store.alerts.filter((a) => !removedKeys.has(a.paymentId));
    }

    const now = new Date().toISOString();
    for (const p of removedPayments) {
      const targetUser = p.userId ? store.users[p.userId] : undefined;
      const targetEmail = (p.userEmail || targetUser?.email || '').trim();
      const targetLabel = targetEmail || p.userName || p.userId || 'User';
      const refCode = p.tranId || p.invoiceNumber || p.uniquePaymentId || p.id;
      const amtText =
        p.currency === 'KHR'
          ? `${Number(p.amountUsd || 0).toLocaleString()} KHR`
          : `$${Number(p.amountUsd || 0).toFixed(2)}`;
      appendAndEmitUserNotification(store, {
        userId: p.userId || (targetEmail ? `email:${targetEmail.toLowerCase()}` : 'system'),
        userEmail: targetEmail,
        tranId: `del:${refCode}`,
        status: 'info',
        amountUsd: Number(p.amountUsd || 0),
        currency: p.currency === 'KHR' ? 'KHR' : 'USD',
        credits: Math.max(0, Math.round(Number(p.credits) || 0)),
        title: 'ប្រវត្តិលុបការទូទាត់ · Payment Deletion History',
        message: `Email: ${targetLabel} · បានលុបប្រតិបត្តិការ #${refCode} (${amtText} · ${Math.max(0, Math.round(Number(p.credits) || 0)).toLocaleString()} CR)`,
        senderEmail: cleanActor,
        createdAt: now,
      });
    }
    saveLedger(store);

    const supa = getSupabaseServiceEnv();
    if (supa) {
      const allKeys = Array.from(removedKeys).filter(Boolean);
      const uuidIds = allKeys.filter((id) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
      );
      const encodedAll = allKeys.map((id) => encodeURIComponent(id)).join(',');
      try {
        if (uuidIds.length > 0) {
          const encodedUuids = uuidIds.map((id) => encodeURIComponent(id)).join(',');
          await Promise.all([
            fetch(`${supa.url}/rest/v1/payments?id=in.(${encodedUuids})`, {
              method: 'DELETE',
              headers: {
                apikey: supa.serviceKey,
                Authorization: `Bearer ${supa.serviceKey}`,
              },
              signal: AbortSignal.timeout(4000),
            }),
            fetch(`${supa.url}/rest/v1/purchases?id=in.(${encodedUuids})`, {
              method: 'DELETE',
              headers: {
                apikey: supa.serviceKey,
                Authorization: `Bearer ${supa.serviceKey}`,
              },
              signal: AbortSignal.timeout(4000),
            }),
          ]);
        }
        if (encodedAll) {
          await Promise.all([
            fetch(`${supa.url}/rest/v1/payments?unique_payment_id=in.(${encodedAll})`, {
              method: 'DELETE',
              headers: {
                apikey: supa.serviceKey,
                Authorization: `Bearer ${supa.serviceKey}`,
              },
              signal: AbortSignal.timeout(4000),
            }),
            fetch(`${supa.url}/rest/v1/payments?tran_id=in.(${encodedAll})`, {
              method: 'DELETE',
              headers: {
                apikey: supa.serviceKey,
                Authorization: `Bearer ${supa.serviceKey}`,
              },
              signal: AbortSignal.timeout(4000),
            }),
            fetch(`${supa.url}/rest/v1/purchases?invoice_number=in.(${encodedAll})`, {
              method: 'DELETE',
              headers: {
                apikey: supa.serviceKey,
                Authorization: `Bearer ${supa.serviceKey}`,
              },
              signal: AbortSignal.timeout(4000),
            }),
          ]);
        }
      } catch {
        // Non-blocking Supabase cleanup
      }
    }

    return { ok: true, deletedCount: Math.max(deletedCount, cleanIds.length) };
  });
}

export const deleteAdminPayments = deleteAdminPaymentsByIds;

export async function deleteAdminPurchasesByIds(
  ids: string[],
  actorEmail?: string | null
): Promise<{
  ok: true;
  deletedCount: number;
}> {
  const cleanIds = ids.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleanIds.length === 0) return { ok: true, deletedCount: 0 };
  const cleanActor = typeof actorEmail === 'string' && actorEmail.trim() ? actorEmail.trim() : null;

  const idSet = new Set(cleanIds);
  const removedPaymentIds: string[] = [];
  const allKeys = new Set<string>(cleanIds);

  await withTxLock(async () => {
    const store = loadLedger();
    const removedPayments: PaymentRecord[] = [];
    store.payments = store.payments.filter((p) => {
      const matched =
        idSet.has(p.id) ||
        idSet.has(p.uniquePaymentId) ||
        (Boolean(p.tranId) && idSet.has(p.tranId!)) ||
        (Boolean(p.invoiceNumber) && idSet.has(p.invoiceNumber!));
      if (matched) {
        removedPayments.push(p);
        removedPaymentIds.push(p.id);
        allKeys.add(p.id);
        allKeys.add(p.uniquePaymentId);
        if (p.tranId) allKeys.add(p.tranId);
        if (p.invoiceNumber) allKeys.add(p.invoiceNumber);
      }
      return !matched;
    });
    if (Array.isArray(store.manualCases) && allKeys.size > 0) {
      store.manualCases = store.manualCases.filter(
        (c) => !allKeys.has(c.tranId) && !allKeys.has(c.paymentId) && !idSet.has(c.paymentId)
      );
    }
    if (allKeys.size > 0) {
      store.alerts = store.alerts.filter((a) => !allKeys.has(a.paymentId));
    }
    const now = new Date().toISOString();
    for (const p of removedPayments) {
      const targetUser = p.userId ? store.users[p.userId] : undefined;
      const targetEmail = (p.userEmail || targetUser?.email || '').trim();
      const targetLabel = targetEmail || p.userName || p.userId || 'User';
      const refCode = p.tranId || p.invoiceNumber || p.uniquePaymentId || p.id;
      const amtText =
        p.currency === 'KHR'
          ? `${Number(p.amountUsd || 0).toLocaleString()} KHR`
          : `$${Number(p.amountUsd || 0).toFixed(2)}`;
      appendAndEmitUserNotification(store, {
        userId: p.userId || (targetEmail ? `email:${targetEmail.toLowerCase()}` : 'system'),
        userEmail: targetEmail,
        tranId: `del:${refCode}`,
        status: 'info',
        amountUsd: Number(p.amountUsd || 0),
        currency: p.currency === 'KHR' ? 'KHR' : 'USD',
        credits: Math.max(0, Math.round(Number(p.credits) || 0)),
        title: 'ប្រវត្តិលុបការទិញ · Purchase Deletion History',
        message: `Email: ${targetLabel} · បានលុបប្រវត្តិទិញ #${refCode} (${amtText} · ${Math.max(0, Math.round(Number(p.credits) || 0)).toLocaleString()} CR)`,
        senderEmail: cleanActor,
        createdAt: now,
      });
    }
    saveLedger(store);
  });

  const supa = getSupabaseServiceEnv();
  if (supa) {
    const keyList = Array.from(allKeys).filter(Boolean);
    const uuidIds = keyList.filter((id) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    );
    const encodedKeys = keyList.map((id) => encodeURIComponent(id)).join(',');
    const ops: Promise<unknown>[] = [];

    if (uuidIds.length > 0) {
      const encodedUuids = uuidIds.map((id) => encodeURIComponent(id)).join(',');
      ops.push(
        fetch(`${supa.url}/rest/v1/purchases?id=in.(${encodedUuids})`, {
          method: 'DELETE',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
          },
          signal: AbortSignal.timeout(5000),
        }).then((res) => {
          if (!res.ok && res.status >= 500) {
            throw new Error(`Unable to delete purchases from database (HTTP ${res.status}).`);
          }
        })
      );
      ops.push(
        fetch(`${supa.url}/rest/v1/payments?id=in.(${encodedUuids})`, {
          method: 'DELETE',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
          },
          signal: AbortSignal.timeout(4000),
        }).catch(() => undefined)
      );
    }
    if (encodedKeys) {
      ops.push(
        fetch(`${supa.url}/rest/v1/purchases?invoice_number=in.(${encodedKeys})`, {
          method: 'DELETE',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
          },
          signal: AbortSignal.timeout(4000),
        }).catch(() => undefined)
      );
      ops.push(
        fetch(`${supa.url}/rest/v1/payments?unique_payment_id=in.(${encodedKeys})`, {
          method: 'DELETE',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
          },
          signal: AbortSignal.timeout(4000),
        }).catch(() => undefined)
      );
      ops.push(
        fetch(`${supa.url}/rest/v1/payments?tran_id=in.(${encodedKeys})`, {
          method: 'DELETE',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
          },
          signal: AbortSignal.timeout(4000),
        }).catch(() => undefined)
      );
    }
    await Promise.all(ops);
  }
  return { ok: true, deletedCount: Math.max(cleanIds.length, removedPaymentIds.length) };
}

export interface AdminCreditGrantItem {
  id: string;
  userId: string;
  email: string;
  accountName: string;
  type: 'topup' | 'admin_adjust' | string;
  description: string;
  creditDelta: number;
  amountUsd: number | null;
  currentUserCredit?: number;
  createdAt: string;
}

export function getAdminCreditGrants(limit = 120): {
  ok: true;
  grants: AdminCreditGrantItem[];
} {
  const maxItems = Math.max(1, Math.min(300, Math.floor(Number(limit) || 120)));
  const store = loadLedger();
  const grants: AdminCreditGrantItem[] = [];
  for (const tx of store.transactions) {
    if (tx.type !== 'topup' && tx.type !== 'admin_adjust') continue;
    const u = store.users[tx.userId];
    grants.push({
      id: tx.id,
      userId: tx.userId,
      email: u?.email || '',
      accountName: u?.accountName || 'Student',
      type: tx.type,
      description: tx.description,
      creditDelta: tx.creditDelta,
      amountUsd: tx.amountUsd,
      currentUserCredit: u?.credit ?? 0,
      createdAt: tx.createdAt,
    });
  }
  grants.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { ok: true, grants: grants.slice(0, maxItems) };
}

export async function listAdminCreditGrants(limit = 120): Promise<{
  ok: true;
  grants: AdminCreditGrantItem[];
}> {
  const maxItems = Math.max(1, Math.min(300, Math.floor(Number(limit) || 120)));
  const store = loadLedger();
  const byKey = new Map<string, AdminCreditGrantItem>();

  for (const tx of store.transactions) {
    if (tx.type !== 'topup' && tx.type !== 'admin_adjust') continue;
    const u = store.users[tx.userId];
    const item: AdminCreditGrantItem = {
      id: tx.id,
      userId: tx.userId,
      email: u?.email || '',
      accountName: u?.accountName || 'Student',
      type: tx.type,
      description: tx.description,
      creditDelta: tx.creditDelta,
      amountUsd: tx.amountUsd,
      currentUserCredit: u?.credit ?? 0,
      createdAt: tx.createdAt,
    };
    byKey.set(`${tx.userId}|${tx.createdAt.slice(0, 19)}|${tx.creditDelta}`, item);
  }

  const supa = getSupabaseServiceEnv();
  if (supa) {
    try {
      const [{ byId: authById }, profRes, txRes] = await Promise.all([
        fetchSupabaseAdminAuthUsersMap(),
        fetch(`${supa.url}/rest/v1/profiles?select=id,full_name,credit&limit=1000`, {
          headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
          signal: AbortSignal.timeout(4000),
        }),
        fetch(
          `${supa.url}/rest/v1/transactions?type=in.(topup,admin_adjust)&order=created_at.desc&limit=${maxItems}`,
          {
            headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
            signal: AbortSignal.timeout(4000),
          }
        ),
      ]);
      const profMap = new Map<string, { fullName?: string | null; credit?: number }>();
      if (profRes.ok) {
        const profRows = (await profRes.json()) as Array<{
          id?: string;
          full_name?: string | null;
          credit?: number | string | null;
        }>;
        if (Array.isArray(profRows)) {
          for (const r of profRows) {
            if (!r?.id) continue;
            profMap.set(r.id, {
              fullName: r.full_name,
              credit: Number(r.credit ?? 0) || 0,
            });
          }
        }
      }
      if (txRes.ok) {
        const txRows = (await txRes.json()) as Array<{
          id?: string;
          user_id?: string;
          type?: string;
          description?: string;
          credit_delta?: number | string;
          amount_usd?: number | string | null;
          created_at?: string;
        }>;
        if (Array.isArray(txRows)) {
          for (const row of txRows) {
            if (!row?.id || !row.user_id) continue;
            const delta = Number(row.credit_delta ?? 0) || 0;
            const createdAt = row.created_at || new Date().toISOString();
            const dedupeKey = `${row.user_id}|${createdAt.slice(0, 19)}|${delta}`;
            const prof = profMap.get(row.user_id);
            const authUser = authById.get(row.user_id);
            const localUser = store.users[row.user_id];
            byKey.set(dedupeKey, {
              id: row.id,
              userId: row.user_id,
              email: authUser?.email || localUser?.email || '',
              accountName:
                prof?.fullName ||
                authUser?.user_metadata?.full_name ||
                authUser?.user_metadata?.name ||
                localUser?.accountName ||
                'Student',
              type: row.type === 'topup' ? 'topup' : 'admin_adjust',
              description: row.description || '',
              creditDelta: delta,
              amountUsd:
                row.amount_usd !== null && row.amount_usd !== undefined
                  ? Number(row.amount_usd)
                  : null,
              currentUserCredit: prof?.credit ?? localUser?.credit ?? 0,
              createdAt,
            });
          }
        }
      }
    } catch {
      // Fall back to local store grants gracefully
    }
  }

  const grants = Array.from(byKey.values())
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, maxItems);
  return { ok: true, grants };
}

export async function deleteAdminCreditTransaction(params: {
  adminId?: unknown;
  adminEmail?: unknown;
  transactionId?: unknown;
  userId?: unknown;
  createdAt?: unknown;
  creditDelta?: unknown;
}): Promise<
  | {
      ok: true;
      status: number;
      deletedTransactionId: string;
      reversedCreditDelta: number;
      reversedDelta: number;
      user: AdminManagedUserRecord;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const txId = typeof params.transactionId === 'string' ? params.transactionId.trim() : '';
  const fallbackUserId = typeof params.userId === 'string' ? params.userId.trim() : '';
  const fallbackCreatedAt = typeof params.createdAt === 'string' ? params.createdAt.trim() : '';
  const fallbackDelta =
    params.creditDelta !== undefined && params.creditDelta !== null ? Number(params.creditDelta) : NaN;

  if (!txId && !fallbackUserId) {
    return {
      ok: false,
      status: 400,
      code: 'TRANSACTION_ID_REQUIRED',
      error: 'transactionId is required.',
    };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const rate = getCreditPerUsd();
    let idx = txId ? store.transactions.findIndex((t) => t.id === txId) : -1;
    if (idx === -1 && fallbackUserId && Number.isFinite(fallbackDelta)) {
      const targetPrefix = fallbackCreatedAt ? fallbackCreatedAt.slice(0, 19) : '';
      idx = store.transactions.findIndex(
        (t) =>
          t.userId === fallbackUserId &&
          t.creditDelta === fallbackDelta &&
          (!targetPrefix || t.createdAt.slice(0, 19) === targetPrefix)
      );
    }

    let resolvedUserId = fallbackUserId;
    let deltaToReverse = Number.isFinite(fallbackDelta) ? fallbackDelta : 0;
    let deletedTransactionId = txId;

    if (idx >= 0) {
      const localTx = store.transactions[idx];
      resolvedUserId = localTx.userId;
      deltaToReverse = localTx.creditDelta;
      deletedTransactionId = localTx.id || deletedTransactionId;
      store.transactions.splice(idx, 1);
    }

    const supa = getSupabaseServiceEnv();
    if (idx === -1 && supa && txId) {
      try {
        const readTx = await fetch(
          `${supa.url}/rest/v1/transactions?id=eq.${encodeURIComponent(txId)}&select=id,user_id,credit_delta&limit=1`,
          {
            headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
            signal: AbortSignal.timeout(3500),
          }
        );
        if (readTx.ok) {
          const rows = (await readTx.json()) as Array<{
            id?: string;
            user_id?: string;
            credit_delta?: number | string;
          }>;
          if (rows?.[0]?.user_id) {
            resolvedUserId = rows[0].user_id;
            deltaToReverse = Number(rows[0].credit_delta ?? 0) || 0;
            deletedTransactionId = rows[0].id || deletedTransactionId;
          }
        }
      } catch {
        // Ignore lookup error
      }
    }

    if (!resolvedUserId) {
      return {
        ok: false,
        status: 404,
        code: 'TRANSACTION_NOT_FOUND',
        error: 'Credit grant transaction not found.',
      };
    }

    const remoteBal = await hydrateUserBalanceFromSupabase(resolvedUserId);
    const user = ensureUserRecord(store, resolvedUserId);
    if (remoteBal) {
      user.credit = remoteBal.credit;
      user.balance = remoteBal.balance;
    }

    const now = new Date().toISOString();
    user.credit = Math.max(0, Math.round(user.credit - deltaToReverse));
    user.balance = creditsToUsd(user.credit, rate);
    user.updatedAt = now;
    const absCredits = Math.abs(Math.round(deltaToReverse));
    const absUsd = creditsToUsd(absCredits, rate);
    const cleanAdminActor =
      typeof params.adminEmail === 'string' && params.adminEmail.trim()
        ? params.adminEmail.trim()
        : typeof params.adminId === 'string' && params.adminId.trim()
          ? params.adminId.trim()
          : null;
    const targetEmailDisplay = user.email || user.accountName || user.userId;
    appendAndEmitUserNotification(store, {
      userId: user.userId,
      userEmail: user.email || '',
      tranId: `del:${deletedTransactionId || txId || 'credit'}`,
      status: 'info',
      amountUsd: absCredits > 0 ? absUsd : null,
      currency: 'USD',
      credits: absCredits,
      title: 'ប្រវត្តិលុប Credit · Credit Deletion History',
      message: `Email: ${targetEmailDisplay} · លុបប្រតិបត្តិការ Credit: ${deltaToReverse >= 0 ? `-${absCredits.toLocaleString()}` : `+${absCredits.toLocaleString()}`} CR ($${absUsd.toFixed(2)}) · សមតុល្យថ្មី៖ ${user.credit.toLocaleString()} CR ($${Number(user.balance || 0).toFixed(2)})`,
      senderEmail: cleanAdminActor,
      createdAt: now,
    });
    saveLedger(store);

    if (supa) {
      try {
        const supaDeletes: Promise<unknown>[] = [];
        if (deletedTransactionId) {
          supaDeletes.push(
            fetch(`${supa.url}/rest/v1/transactions?id=eq.${encodeURIComponent(deletedTransactionId)}`, {
              method: 'DELETE',
              headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
              signal: AbortSignal.timeout(3500),
            })
          );
        }
        if (txId && txId !== deletedTransactionId) {
          supaDeletes.push(
            fetch(`${supa.url}/rest/v1/transactions?id=eq.${encodeURIComponent(txId)}`, {
              method: 'DELETE',
              headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
              signal: AbortSignal.timeout(3500),
            })
          );
        }
        if (resolvedUserId && Number.isFinite(deltaToReverse) && fallbackCreatedAt) {
          const tsSec = fallbackCreatedAt.slice(0, 19);
          if (tsSec.length >= 10) {
            supaDeletes.push(
              fetch(
                `${supa.url}/rest/v1/transactions?user_id=eq.${encodeURIComponent(resolvedUserId)}&credit_delta=eq.${encodeURIComponent(String(deltaToReverse))}&created_at=gte.${encodeURIComponent(`${tsSec}.000Z`)}&created_at=lte.${encodeURIComponent(`${tsSec}.999Z`)}`,
                {
                  method: 'DELETE',
                  headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
                  signal: AbortSignal.timeout(3500),
                }
              )
            );
          }
        }
        await Promise.all(supaDeletes);
        await mirrorProfileToSupabase(user);
      } catch {
        // Non-blocking Supabase update
      }
    }

    return {
      ok: true,
      status: 200,
      deletedTransactionId: deletedTransactionId || txId,
      reversedCreditDelta: deltaToReverse,
      reversedDelta: -deltaToReverse,
      user: {
        userId: user.userId,
        email: user.email || '',
        accountName: user.accountName,
        credit: user.credit,
        balance: user.balance,
        plan: resolveActiveWalletPlan(user),
        pro_expires_at: user.proExpiresAt ?? null,
        creditExpiresAt: user.creditExpiresAt ?? null,
        role: user.role ?? 'user',
        updatedAt: user.updatedAt,
      },
    };
  });
}

export const deleteAdminCreditGrant = deleteAdminCreditTransaction;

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
  plan?: 'free' | 'pro';
  pro_expires_at?: string | null;
  creditExpiresAt?: string | null;
  pro_daily_limit?: number | null;
  role?: 'user' | 'teacher' | 'admin';
  totalPurchasedUsd?: number;
  purchasesCount?: number;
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
    applyAutomaticCreditExpirationIfNeeded(store, user);
    const activePlan = resolveActiveWalletPlan(user);
    const creditVal = Math.max(0, Number(user.credit) || 0);
    const storedBal = Number(user.balance);
    byUserId.set(user.userId, {
      userId: user.userId,
      email: user.email || '',
      accountName: user.accountName || 'Student',
      credit: creditVal,
      balance: Number.isFinite(storedBal)
        ? Math.max(0, Math.round(storedBal * 100) / 100)
        : creditsToUsd(creditVal, rate),
      ...(activePlan ? { plan: activePlan } : {}),
      ...(user.proExpiresAt !== undefined ? { pro_expires_at: user.proExpiresAt } : {}),
      ...(user.proDailyLimit !== undefined ? { pro_daily_limit: user.proDailyLimit } : {}),
      ...(user.role ? { role: user.role } : {}),
      creditExpiresAt: user.creditExpiresAt ?? null,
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
              creditExpiresAt: local?.creditExpiresAt ?? null,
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

  // Aggregate completed purchase totals per user from store.payments + Supabase purchases
  const totalsByUserId = new Map<string, { usd: number; count: number; seenKeys: Set<string> }>();
  const totalsByEmail = new Map<string, { usd: number; count: number; seenKeys: Set<string> }>();

  const recordUserPurchaseTotal = (
    userId: string,
    email: string,
    dedupeKey: string,
    usdAmount: number
  ) => {
    if (!Number.isFinite(usdAmount) || usdAmount < 0) return;
    if (userId) {
      let bucket = totalsByUserId.get(userId);
      if (!bucket) {
        bucket = { usd: 0, count: 0, seenKeys: new Set() };
        totalsByUserId.set(userId, bucket);
      }
      if (!bucket.seenKeys.has(dedupeKey)) {
        bucket.seenKeys.add(dedupeKey);
        bucket.usd = Math.round((bucket.usd + usdAmount) * 100) / 100;
        bucket.count += 1;
      }
    }
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail) {
      let eBucket = totalsByEmail.get(cleanEmail);
      if (!eBucket) {
        eBucket = { usd: 0, count: 0, seenKeys: new Set() };
        totalsByEmail.set(cleanEmail, eBucket);
      }
      if (!eBucket.seenKeys.has(dedupeKey)) {
        eBucket.seenKeys.add(dedupeKey);
        eBucket.usd = Math.round((eBucket.usd + usdAmount) * 100) / 100;
        eBucket.count += 1;
      }
    }
  };

  for (const p of store.payments) {
    if (p.status !== 'paid' && p.status !== 'credited') continue;
    const key = p.invoiceNumber || p.tranId || p.uniquePaymentId || p.id;
    const email = p.userEmail || store.users[p.userId]?.email || '';
    recordUserPurchaseTotal(p.userId, email, key, toNormalizedUsd(p.amountUsd, p.currency));
  }

  if (supa) {
    try {
      const purRes = await fetch(
        `${supa.url}/rest/v1/purchases?status=eq.completed&select=id,user_id,amount,invoice_number&limit=1000`,
        {
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
          },
          signal: AbortSignal.timeout(3500),
        }
      );
      if (purRes.ok) {
        const purRows = (await purRes.json()) as Array<{
          id?: string;
          user_id?: string | null;
          amount?: number | string | null;
          invoice_number?: string | null;
        }>;
        if (Array.isArray(purRows)) {
          for (const pr of purRows) {
            if (!pr?.user_id) continue;
            const amt = Number(pr.amount ?? 0);
            const dedupeKey = pr.invoice_number || pr.id || '';
            if (!dedupeKey) continue;
            const existingEmail = byUserId.get(pr.user_id)?.email || '';
            recordUserPurchaseTotal(pr.user_id, existingEmail, dedupeKey, amt);
          }
        }
      }
    } catch {
      // Non-blocking remote purchases aggregation
    }
  }

  const enrichedUsers = Array.from(byUserId.values()).map((u) => {
    const cleanEmail = (u.email || '').trim().toLowerCase();
    const bucket = totalsByUserId.get(u.userId) ?? (cleanEmail ? totalsByEmail.get(cleanEmail) : undefined);
    return {
      ...u,
      totalPurchasedUsd: bucket ? bucket.usd : 0,
      purchasesCount: bucket ? bucket.count : 0,
    };
  });

  return {
    ok: true,
    creditPerUsd: rate,
    defaultCreditExpiryDays: getCreditExpiryDays(),
    users: enrichedUsers,
  };
}

export const getAdminUserWalletsAsync = listAdminUserWallets;

export async function updateAdminPaymentOverride(input: {
  id: string;
  amount?: number;
  status?: 'pending' | 'completed' | 'failed';
  payment_method?: string;
  created_at?: string;
  expires_at?: string | null;
  note?: string | null;
  invoice_number?: string | null;
}): Promise<{ ok: true; updatedLocal: boolean } | { ok: false; status: number; error: string }> {
  const cleanId = String(input.id || '').trim();
  if (!cleanId) {
    return { ok: false, status: 400, error: 'Payment or purchase ID is required.' };
  }
  return withTxLock(async () => {
    const store = loadLedger();
    const target = store.payments.find(
      (p) =>
        p.id === cleanId ||
        p.uniquePaymentId === cleanId ||
        (p.tranId && p.tranId === cleanId) ||
        (p.invoiceNumber && p.invoiceNumber === cleanId)
    );
    let updatedLocal = false;
    if (target) {
      if (typeof input.amount === 'number' && Number.isFinite(input.amount) && input.amount >= 0) {
        if (target.currency === 'KHR') {
          target.amountUsd = Math.round(input.amount * 4000);
        } else {
          target.amountUsd = Math.round(input.amount * 100) / 100;
        }
      }
      if (input.status === 'completed') {
        target.status = 'paid';
      } else if (input.status === 'pending') {
        target.status = 'pending';
      } else if (input.status === 'failed') {
        target.status = 'failed';
      }
      if (typeof input.payment_method === 'string' && input.payment_method.trim()) {
        const cleanMethod = input.payment_method.trim();
        if (ALLOWED_PAYMENT_METHODS.has(cleanMethod as PaymentMethod)) {
          target.method = cleanMethod as PaymentMethod;
        }
      }
      if (typeof input.created_at === 'string' && input.created_at.trim()) {
        target.createdAt = input.created_at.trim();
      }
      if (input.expires_at !== undefined) {
        target.expiresAt = input.expires_at;
      }
      if (input.note !== undefined) {
        target.adminNote = input.note;
      }
      if (input.invoice_number !== undefined) {
        target.invoiceNumber = input.invoice_number;
      }
      target.updatedAt = new Date().toISOString();
      updatedLocal = true;
      saveLedger(store);
      await mirrorPaymentToSupabase(target);
    }

    const supa = getSupabaseServiceEnv();
    if (supa) {
      const dbPatch: Record<string, unknown> = {};
      if (typeof input.amount === 'number' && Number.isFinite(input.amount) && input.amount >= 0) {
        dbPatch.amount = Math.round(input.amount * 100) / 100;
      }
      if (input.status) dbPatch.status = input.status;
      if (typeof input.payment_method === 'string' && input.payment_method.trim()) {
        dbPatch.payment_method = input.payment_method.trim();
      }
      if (typeof input.created_at === 'string' && input.created_at.trim()) {
        dbPatch.created_at = input.created_at.trim();
      }
      if (input.expires_at !== undefined) dbPatch.expires_at = input.expires_at;
      if (input.invoice_number !== undefined) dbPatch.invoice_number = input.invoice_number;
      if (Object.keys(dbPatch).length > 0) {
        const filters = [
          `id=eq.${encodeURIComponent(cleanId)}`,
          `invoice_number=eq.${encodeURIComponent(cleanId)}`,
        ];
        for (const f of filters) {
          try {
            await fetch(`${supa.url}/rest/v1/purchases?${f}`, {
              method: 'PATCH',
              headers: {
                apikey: supa.serviceKey,
                Authorization: `Bearer ${supa.serviceKey}`,
                'Content-Type': 'application/json',
                Prefer: 'return=minimal',
              },
              body: JSON.stringify(dbPatch),
              signal: AbortSignal.timeout(3500),
            });
          } catch {
            // Non-blocking DB sync
          }
        }
      }
    }

    return { ok: true, updatedLocal };
  });
}

export async function updateAdminPaymentByAdmin(input: {
  tranId: string;
  actor?: string;
  amountUsd?: number;
  credits?: number;
  status?: PaymentStatus;
  notes?: string | null;
  method?: PaymentMethod | string;
  userEmail?: string;
  userName?: string;
}): Promise<
  | {
      ok: true;
      status: number;
      tranId: string;
      payment: PaymentRecord;
      creditDeltaApplied: number;
      userCredit: number;
      userBalance: number;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanTranId = String(input.tranId || '').trim();
  if (!cleanTranId) {
    return { ok: false, status: 400, code: 'TRAN_ID_REQUIRED', error: 'tranId is required.' };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const target = findPaymentById(store, cleanTranId);
    if (!target) {
      return {
        ok: false,
        status: 404,
        code: 'PAYMENT_NOT_FOUND',
        error: 'Payment record not found.',
      };
    }

    const wasSettled = target.status === 'paid' || target.status === 'credited';
    const prevEffectiveCredits = wasSettled ? Math.max(0, Math.round(Number(target.credits) || 0)) : 0;

    if (typeof input.amountUsd === 'number' && Number.isFinite(input.amountUsd) && input.amountUsd >= 0) {
      target.amountUsd = Math.round(input.amountUsd * 100) / 100;
    }
    if (typeof input.credits === 'number' && Number.isFinite(input.credits) && input.credits >= 0) {
      target.credits = Math.round(input.credits);
    }
    if (
      input.status === 'pending' ||
      input.status === 'verifying_manual' ||
      input.status === 'paid' ||
      input.status === 'credited' ||
      input.status === 'failed' ||
      input.status === 'expired'
    ) {
      target.status = input.status;
    }
    if (typeof input.method === 'string' && input.method.trim()) {
      const m = input.method.trim() as PaymentMethod;
      if (ALLOWED_PAYMENT_METHODS.has(m)) {
        target.method = m;
      }
    }
    if (typeof input.userEmail === 'string' && input.userEmail.trim()) {
      target.userEmail = input.userEmail.trim().slice(0, 160);
    }
    if (typeof input.userName === 'string' && input.userName.trim()) {
      target.userName = input.userName.trim().slice(0, 80);
    }
    if (input.notes !== undefined) {
      target.adminNote = input.notes === null ? null : sanitizeText(input.notes, 240) || null;
    }

    const now = new Date().toISOString();
    target.updatedAt = now;
    if (input.actor) {
      target.verifiedBy = sanitizeText(input.actor, 100) || target.verifiedBy;
    }

    const isSettledNow = target.status === 'paid' || target.status === 'credited';
    const nextEffectiveCredits = isSettledNow ? Math.max(0, Math.round(Number(target.credits) || 0)) : 0;
    const rawDelta = nextEffectiveCredits - prevEffectiveCredits;

    const user = ensureUserRecord(store, target.userId, {
      email: target.userEmail || undefined,
      accountName: target.userName || undefined,
    });
    const oldUserCredit = Math.max(0, Math.round(Number(user.credit) || 0));
    const clampedNewCredit = Math.max(0, oldUserCredit + rawDelta);
    const creditDeltaApplied = clampedNewCredit - oldUserCredit;
    user.credit = clampedNewCredit;
    user.balance = creditsToUsd(clampedNewCredit, getCreditPerUsd());
    user.updatedAt = now;

    if (creditDeltaApplied !== 0) {
      store.transactions.unshift({
        id: crypto.randomUUID(),
        userId: user.userId,
        type: 'admin_adjust',
        description:
          target.adminNote ||
          `Admin updated payment #${target.tranId || target.uniquePaymentId} (${creditDeltaApplied > 0 ? `+${creditDeltaApplied}` : creditDeltaApplied} CR)`,
        creditDelta: creditDeltaApplied,
        amountUsd: creditsToUsd(creditDeltaApplied, getCreditPerUsd()),
        createdAt: now,
      });
    }

    const editTargetEmail = user.email || target.userEmail || target.userName || user.userId;
    const editRef = target.tranId || target.uniquePaymentId;
    const editAmtText =
      target.currency === 'KHR'
        ? `${Number(target.amountUsd || 0).toLocaleString()} KHR`
        : `$${Number(target.amountUsd || 0).toFixed(2)}`;
    appendAndEmitUserNotification(store, {
      userId: user.userId,
      userEmail: user.email || target.userEmail || '',
      tranId: `edit:${editRef}`,
      status:
        target.status === 'paid' || target.status === 'credited'
          ? 'success'
          : target.status === 'failed'
            ? 'failed'
            : 'info',
      amountUsd: Number(target.amountUsd || 0),
      currency: target.currency === 'KHR' ? 'KHR' : 'USD',
      credits: Math.max(0, Math.round(Number(target.credits) || 0)),
      title: 'ប្រវត្តិកែសម្រួលការទូទាត់ · Payment Edit History',
      message: `Email: ${editTargetEmail} · កែប្រែ #${editRef}: ${editAmtText} · ${Math.max(0, Math.round(Number(target.credits) || 0)).toLocaleString()} CR · ស្ថានភាព៖ ${target.status}${target.adminNote ? ` · ${target.adminNote}` : ''}`,
      senderEmail: input.actor ? sanitizeText(input.actor, 140) || null : null,
      createdAt: now,
    });
    saveLedger(store);
    await Promise.allSettled([mirrorPaymentToSupabase(target), mirrorProfileToSupabase(user)]);

    return {
      ok: true,
      status: 200,
      tranId: target.tranId || target.uniquePaymentId,
      payment: target,
      creditDeltaApplied,
      userCredit: user.credit,
      userBalance: user.balance,
    };
  });
}

export async function adminManageUserProAndCredits(input: {
  adminId?: unknown;
  adminEmail?: unknown;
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
      auditLog: AdminAuditLogRecord;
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

    const creditExpiryMode =
      input.creditExpiryMode === 'custom' || input.creditExpiryMode === 'default'
        ? input.creditExpiryMode
        : 'keep';
    if (creditExpiryMode === 'custom') {
      const trimmedCreditExp =
        typeof input.creditExpiresAt === 'string' ? input.creditExpiresAt.trim() : '';
      user.creditExpiresAt = trimmedCreditExp
        ? trimmedCreditExp.includes('T')
          ? trimmedCreditExp
          : new Date(`${trimmedCreditExp}T23:59:59.000Z`).toISOString()
        : null;
      user.creditsExpired = false;
      user.expiredCreditAmount = 0;
    } else if (creditExpiryMode === 'default') {
      user.creditExpiresAt = computeNewCreditExpiresAt();
      user.creditsExpired = false;
      user.expiredCreditAmount = 0;
    } else if (creditDelta > 0) {
      user.creditsExpired = false;
      user.expiredCreditAmount = 0;
      if (!user.creditExpiresAt) {
        user.creditExpiresAt = computeNewCreditExpiresAt();
      }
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

    if (parsedRole) {
      user.role = parsedRole;
    }
    if (parsedDailyCap !== undefined) {
      user.proDailyLimit = parsedDailyCap;
    }
    if (parsedRole || parsedDailyCap !== undefined) {
      user.updatedAt = now;
      saveLedger(store);
    }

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
              Prefer: 'return=representation',
            },
            body: JSON.stringify(profilePatch),
            signal: AbortSignal.timeout(4000),
          }
        );
        if (patchRes.ok) {
          const patchedRows = (await patchRes.json().catch(() => [])) as Array<{ id?: string }>;
          if (Array.isArray(patchedRows) && patchedRows.length === 0) {
            await fetch(`${supa.url}/rest/v1/profiles`, {
              method: 'POST',
              headers: {
                apikey: supa.serviceKey,
                Authorization: `Bearer ${supa.serviceKey}`,
                'Content-Type': 'application/json',
                Prefer: 'resolution=merge-duplicates,return=minimal',
              },
              body: JSON.stringify({
                id: user.userId,
                ...(user.email ? { email: user.email } : {}),
                ...profilePatch,
              }),
              signal: AbortSignal.timeout(4000),
            });
          }
        } else {
          const fallbackPatch: Record<string, unknown> = {
            full_name: user.accountName,
            credit: user.credit,
            balance: user.balance,
            ...(finalPlan ? { plan: finalPlan } : {}),
            ...(finalExpiry !== undefined ? { pro_expires_at: finalExpiry } : {}),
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
    const adminIdClean = typeof input.adminId === 'string' && input.adminId.trim() ? input.adminId.trim() : null;
    const noteClean = sanitizeText(input.note, 140);
    const auditLog: AdminAuditLogRecord = {
      id: crypto.randomUUID(),
      adminId: adminIdClean,
      targetUserId: user.userId,
      targetEmail: user.email || resolvedEmail,
      plan: effectivePlan,
      proExpiresAt: effectiveExpiry,
      creditDelta,
      preserveUsd,
      note: noteClean,
      createdAt: now,
    };
    if (!Array.isArray(store.auditLogs)) store.auditLogs = [];
    store.auditLogs.unshift(auditLog);
    if (store.auditLogs.length > 500) store.auditLogs.length = 500;
    if (
      creditDelta !== 0 ||
      Boolean(finalPlan) ||
      finalExpiry !== undefined ||
      creditExpiryMode !== 'keep' ||
      parsedRole !== undefined ||
      parsedDailyCap !== undefined ||
      Boolean(noteClean)
    ) {
      const targetEmailDisplay = user.email || resolvedEmail || user.accountName || user.userId;
      const parts: string[] = [`Email: ${targetEmailDisplay}`];
      if (creditDelta !== 0) {
        const usdAmtLabel = preserveUsd
          ? '$0.00 (Promo/VIP)'
          : `$${creditsToUsd(Math.abs(creditDelta), rate).toFixed(2)}`;
        parts.push(
          creditDelta > 0
            ? `កែប្រែ Credit: +${creditDelta.toLocaleString()} CR (${usdAmtLabel})`
            : `កែប្រែ Credit: ${creditDelta.toLocaleString()} CR`
        );
      }
      if (finalPlan === 'pro') {
        parts.push(
          effectiveExpiry
            ? `Pro សកម្ម (ដល់ ${effectiveExpiry.slice(0, 10)})`
            : 'Pro សកម្ម (អចិន្ត្រៃយ៍)'
        );
      } else if (finalPlan === 'free') {
        parts.push('ប្តូរគម្រោងទៅ Free');
      } else if (finalExpiry !== undefined) {
        parts.push(
          finalExpiry
            ? `ថ្ងៃផុតកំណត់ Pro៖ ${finalExpiry.slice(0, 10)}`
            : 'ថ្ងៃផុតកំណត់ Pro៖ អចិន្ត្រៃយ៍'
        );
      }
      if (creditExpiryMode !== 'keep' && user.creditExpiresAt) {
        parts.push(`ផុតកំណត់ Credit៖ ${user.creditExpiresAt.slice(0, 10)}`);
      }
      parts.push(`សមតុល្យថ្មី៖ ${user.credit.toLocaleString()} CR ($${Number(user.balance || 0).toFixed(2)})`);
      if (noteClean) parts.push(noteClean);
      const adminActorEmail =
        typeof input.adminEmail === 'string' && input.adminEmail.trim()
          ? sanitizeText(input.adminEmail.trim().toLowerCase(), 140)
          : adminIdClean;
      appendAndEmitUserNotification(store, {
        userId: user.userId,
        userEmail: user.email || resolvedEmail || '',
        tranId: 'edit:account',
        status: creditDelta > 0 || finalPlan === 'pro' ? 'success' : 'info',
        amountUsd:
          creditDelta !== 0 && !preserveUsd
            ? creditsToUsd(Math.abs(creditDelta), rate)
            : null,
        currency: 'USD',
        credits: Math.max(0, creditDelta),
        title: 'ការកែសម្រួលគណនីស្វ័យប្រវត្តិ · Auto Account Update',
        message: parts.join(' · '),
        senderEmail: adminActorEmail,
        createdAt: now,
      });
    }
    emitAutoAccountWarningsIfNeeded(store, user);
    saveLedger(store);

    if (supa) {
      try {
        await fetch(`${supa.url}/rest/v1/admin_audit_logs`, {
          method: 'POST',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({
            admin_id: adminIdClean,
            target_user_id: user.userId,
            target_email: user.email || resolvedEmail || null,
            action: 'manual_grant',
            plan: effectivePlan,
            pro_expires_at: effectiveExpiry,
            credit_delta: creditDelta,
            preserve_usd: preserveUsd,
            note: noteClean || null,
            created_at: now,
          }),
          signal: AbortSignal.timeout(3000),
        });
      } catch {
        // Non-blocking audit mirror for compatibility with un-migrated Supabase projects
      }
    }

    return {
      ok: true,
      status: 200,
      creditPerUsd: rate,
      creditDelta,
      user: {
        userId: user.userId,
        email: user.email || resolvedEmail,
        accountName: user.accountName,
        credit: user.credit,
        balance: user.balance,
        plan: effectivePlan,
        pro_expires_at: effectiveExpiry,
        creditExpiresAt: user.creditExpiresAt ?? null,
        pro_daily_limit: parsedDailyCap !== undefined ? parsedDailyCap : (user.proDailyLimit ?? currentRemoteCap),
        role: parsedRole ?? user.role ?? currentRemoteRole,
        updatedAt: user.updatedAt,
      },
      transaction: tx,
      auditLog,
    };
  });
}

export const adminManageUserProAndCreditsInStore = adminManageUserProAndCredits;

export function getManualGrantAuditLogs(): ManualGrantAuditRecord[] {
  const store = loadLedger();
  return [...(store.manualGrants ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function grantManualEntitlement(input: {
  adminId?: string;
  userId?: string;
  email?: string;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  toolSlug?: string | null;
  note?: string;
}): Promise<
  | {
      ok: true;
      status: number;
      grant: ManualGrantAuditRecord;
      user: ReturnType<typeof safePublicUser>;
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
      error: 'userId or email is required.',
    };
  }
  const cleanToolSlug =
    typeof input.toolSlug === 'string' && input.toolSlug.trim() ? input.toolSlug.trim() : null;
  if (cleanToolSlug && !SERVER_TOOL_MAP.has(cleanToolSlug)) {
    return {
      ok: false,
      status: 404,
      code: 'TOOL_NOT_FOUND',
      error: 'Requested tool was not found.',
    };
  }
  if (!cleanToolSlug && input.plan !== 'pro' && input.plan !== 'free') {
    return {
      ok: false,
      status: 400,
      code: 'ENTITLEMENT_REQUIRED',
      error: 'Specify plan or toolSlug to grant entitlement.',
    };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    let targetUserId = rawUserId;
    if (!targetUserId && rawEmail) {
      const matched = Object.values(store.users).find(
        (u) => u.email && u.email.trim().toLowerCase() === rawEmail
      );
      targetUserId = matched?.userId || `email:${rawEmail}`;
    }
    const user = ensureUserRecord(store, targetUserId, {
      email: rawEmail || undefined,
    });
    const now = new Date().toISOString();

    if (cleanToolSlug) {
      if (!Array.isArray(user.unlockedTools)) user.unlockedTools = [];
      if (!user.unlockedTools.includes(cleanToolSlug)) {
        user.unlockedTools.push(cleanToolSlug);
      }
    }
    if (input.plan === 'pro') {
      user.plan = 'pro';
      if (input.proExpiresAt !== undefined) {
        user.proExpiresAt = input.proExpiresAt;
      }
    } else if (input.plan === 'free') {
      user.plan = 'free';
      user.proExpiresAt = null;
    }
    user.updatedAt = now;

    const grant: ManualGrantAuditRecord = {
      id: crypto.randomUUID(),
      adminId: sanitizeText(input.adminId, 120) || 'admin',
      userId: user.userId,
      plan: input.plan ?? null,
      proExpiresAt: input.proExpiresAt ?? (input.plan === 'pro' ? user.proExpiresAt ?? null : null),
      toolSlug: cleanToolSlug,
      note: sanitizeText(input.note, 200),
      createdAt: now,
    };
    if (!Array.isArray(store.manualGrants)) store.manualGrants = [];
    store.manualGrants.unshift(grant);
    if (store.manualGrants.length > 500) store.manualGrants.length = 500;
    saveLedger(store);
    await mirrorProfileToSupabase(user);

    return {
      ok: true,
      status: 200,
      grant,
      user: safePublicUser(user),
    };
  });
}

export async function deleteAdminUser(input: {
  adminId?: unknown;
  adminEmail?: unknown;
  userId?: unknown;
  email?: unknown;
}): Promise<
  | { ok: true; status: number; deletedUserId: string; deletedEmail: string; supabaseDeleted: boolean }
  | { ok: false; status: number; code: string; error: string }
> {
  const adminIdClean = typeof input.adminId === 'string' ? input.adminId.trim() : '';
  const adminEmailClean = typeof input.adminEmail === 'string' ? input.adminEmail.trim().toLowerCase() : '';
  const rawUserId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const rawEmail = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!rawUserId && !rawEmail) {
    return {
      ok: false,
      status: 400,
      code: 'USER_IDENTIFIER_REQUIRED',
      error: 'Please specify a User ID or email to delete.',
    };
  }

  let resolvedUserId = rawUserId;
  let resolvedEmail = rawEmail;
  const supa = getSupabaseServiceEnv();

  const preStore = loadLedger();
  if (!resolvedUserId && resolvedEmail) {
    const matchedLocal = Object.values(preStore.users).find(
      (u) => u.email && u.email.trim().toLowerCase() === resolvedEmail
    );
    if (matchedLocal) {
      resolvedUserId = matchedLocal.userId;
    } else {
      const matchedPayment = preStore.payments.find(
        (p) => p.userEmail && p.userEmail.trim().toLowerCase() === resolvedEmail
      );
      if (matchedPayment?.userId) {
        resolvedUserId = matchedPayment.userId;
      }
    }
  } else if (resolvedUserId && !resolvedEmail) {
    const localUser = preStore.users[resolvedUserId];
    if (localUser?.email) {
      resolvedEmail = localUser.email.trim().toLowerCase();
    } else {
      const matchedPayment = preStore.payments.find((p) => p.userId === resolvedUserId && p.userEmail);
      if (matchedPayment?.userEmail) {
        resolvedEmail = matchedPayment.userEmail.trim().toLowerCase();
      }
    }
  }

  if (supa) {
    const { byId, byEmail } = await fetchSupabaseAdminAuthUsersMap();
    if (!resolvedUserId && resolvedEmail) {
      const matched = byEmail.get(resolvedEmail);
      if (matched) resolvedUserId = matched.id;
    } else if (resolvedUserId && !resolvedEmail) {
      const matched = byId.get(resolvedUserId);
      if (matched?.email) resolvedEmail = matched.email.trim().toLowerCase();
    }
  }

  const hasLocalBuyerRecords =
    Boolean(resolvedUserId && preStore.users[resolvedUserId]) ||
    Boolean(
      resolvedUserId &&
        (preStore.payments.some((p) => p.userId === resolvedUserId) ||
          (preStore.manualCases ?? []).some((c) => c.userId === resolvedUserId) ||
          preStore.transactions.some((tx) => tx.userId === resolvedUserId))
    ) ||
    Boolean(
      resolvedEmail &&
        (preStore.payments.some((p) => p.userEmail?.trim().toLowerCase() === resolvedEmail) ||
          (preStore.manualCases ?? []).some((c) => c.userEmail?.trim().toLowerCase() === resolvedEmail))
    );

  if (!resolvedUserId && resolvedEmail && hasLocalBuyerRecords) {
    resolvedUserId = `email:${resolvedEmail}`;
  }

  if (!resolvedUserId) {
    return {
      ok: false,
      status: 404,
      code: 'USER_NOT_FOUND',
      error: 'Target user account was not found.',
    };
  }

  if (
    (adminIdClean && resolvedUserId === adminIdClean) ||
    (adminEmailClean && resolvedEmail && resolvedEmail === adminEmailClean)
  ) {
    return {
      ok: false,
      status: 400,
      code: 'CANNOT_DELETE_SELF',
      error: 'You cannot delete your own active admin account.',
    };
  }

  // Protect the last admin account when deleting from Supabase/local store
  if (supa && !resolvedUserId.startsWith('email:')) {
    try {
      const adminsRes = await fetch(
        `${supa.url}/rest/v1/profiles?role=eq.admin&select=id&limit=100`,
        {
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
          },
          signal: AbortSignal.timeout(4000),
        }
      );
      if (adminsRes.ok) {
        const adminRows = (await adminsRes.json()) as Array<{ id?: string }>;
        if (
          Array.isArray(adminRows) &&
          adminRows.some((r) => r.id === resolvedUserId) &&
          adminRows.length <= 1
        ) {
          return {
            ok: false,
            status: 400,
            code: 'CANNOT_DELETE_LAST_ADMIN',
            error: 'Cannot delete the last remaining admin account.',
          };
        }
      }
    } catch {
      // Non-blocking guard if Supabase unreachable
    }
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const removedUserIds = new Set<string>([resolvedUserId]);
    if (resolvedEmail) {
      removedUserIds.add(`email:${resolvedEmail}`);
      for (const [k, v] of Object.entries(store.users)) {
        if (v.email && v.email.trim().toLowerCase() === resolvedEmail) {
          removedUserIds.add(k);
        }
      }
    }

    for (const uid of removedUserIds) {
      if (store.users[uid]) {
        delete store.users[uid];
      }
    }

    const matchesTargetUser = (uid?: string | null, email?: string | null) =>
      Boolean(uid && removedUserIds.has(uid)) ||
      Boolean(resolvedEmail && email && email.trim().toLowerCase() === resolvedEmail);

    if (Array.isArray(store.userNotifications)) {
      store.userNotifications = store.userNotifications.filter(
        (n) => !matchesTargetUser(n.userId, n.userEmail)
      );
    }

    if (Array.isArray(store.transactions)) {
      store.transactions = store.transactions.filter((tx) => !matchesTargetUser(tx.userId, null));
    }
    if (Array.isArray(store.manualGrants)) {
      store.manualGrants = store.manualGrants.filter((g) => !matchesTargetUser(g.userId, null));
    }

    // Remove ALL payments, purchases, manual verification cases, alerts, and audit logs for the deleted buyer
    const removedPaymentKeys = new Set<string>();
    const removedCaseIds = new Set<string>();
    store.payments = store.payments.filter((p) => {
      if (!matchesTargetUser(p.userId, p.userEmail)) return true;
      removedPaymentKeys.add(p.id);
      removedPaymentKeys.add(p.uniquePaymentId);
      if (p.tranId) removedPaymentKeys.add(p.tranId);
      if (p.invoiceNumber) removedPaymentKeys.add(p.invoiceNumber);
      if (p.manualCaseId) removedCaseIds.add(p.manualCaseId);
      return false;
    });

    if (Array.isArray(store.manualCases)) {
      store.manualCases = store.manualCases.filter((c) => {
        const matched =
          matchesTargetUser(c.userId, c.userEmail) ||
          removedPaymentKeys.has(c.tranId) ||
          removedPaymentKeys.has(c.paymentId) ||
          removedCaseIds.has(c.caseId);
        if (matched) {
          removedCaseIds.add(c.caseId);
          removedPaymentKeys.add(c.tranId);
        }
        return !matched;
      });
    }

    if (Array.isArray(store.alerts)) {
      store.alerts = store.alerts.filter(
        (a) => !matchesTargetUser(a.userId, null) && !removedPaymentKeys.has(a.paymentId)
      );
    }
    if (Array.isArray(store.adminActionLogs)) {
      store.adminActionLogs = store.adminActionLogs.filter(
        (log) => !removedCaseIds.has(log.caseId) && !removedPaymentKeys.has(log.tranId)
      );
    }
    if (Array.isArray(store.auditLogs)) {
      store.auditLogs = store.auditLogs.filter(
        (log) => !matchesTargetUser(log.targetUserId, log.targetEmail)
      );
    }
    saveLedger(store);

    let supabaseDeleted = false;
    if (supa) {
      const headers = {
        apikey: supa.serviceKey,
        Authorization: `Bearer ${supa.serviceKey}`,
      };
      const isUuidTarget =
        !resolvedUserId.startsWith('email:') &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resolvedUserId);

      // Clean Supabase child tables FIRST so FK constraints on profiles/auth.users never block deletion
      const deleteChild = async (table: string, query: string) => {
        await fetch(`${supa.url}/rest/v1/${table}?${query}`, {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(4500),
        }).catch(() => undefined);
      };

      if (isUuidTarget) {
        await Promise.all([
          deleteChild('admin_alerts', `user_id=eq.${encodeURIComponent(resolvedUserId)}`),
          deleteChild('manual_verification_cases', `user_id=eq.${encodeURIComponent(resolvedUserId)}`),
          deleteChild('transactions', `user_id=eq.${encodeURIComponent(resolvedUserId)}`),
          deleteChild('purchases', `user_id=eq.${encodeURIComponent(resolvedUserId)}`),
          deleteChild('payments', `user_id=eq.${encodeURIComponent(resolvedUserId)}`),
          deleteChild('usage_logs', `user_id=eq.${encodeURIComponent(resolvedUserId)}`),
        ]);
      }

      if (resolvedEmail) {
        const encEmail = encodeURIComponent(resolvedEmail);
        await Promise.all([
          deleteChild('manual_verification_cases', `user_email=ilike.${encEmail}`),
          deleteChild('payments', `user_email=ilike.${encEmail}`),
        ]);
      }

      if (isUuidTarget) {
        await deleteChild('profiles', `id=eq.${encodeURIComponent(resolvedUserId)}`);
        try {
          const authDelRes = await fetch(
            `${supa.url}/auth/v1/admin/users/${encodeURIComponent(resolvedUserId)}`,
            {
              method: 'DELETE',
              headers,
              signal: AbortSignal.timeout(5000),
            }
          );
          if (!authDelRes.ok && authDelRes.status !== 404) {
            const msg = await authDelRes.text().catch(() => '');
            return {
              ok: false,
              status: 502,
              code: 'SUPABASE_USER_DELETE_FAILED',
              error: `Failed to delete user from authentication provider (${authDelRes.status})${msg ? `: ${msg.slice(0, 120)}` : ''}.`,
            };
          }
          supabaseDeleted = authDelRes.ok || authDelRes.status === 404;
        } catch {
          // Non-blocking if auth admin endpoint is unreachable in offline mode
        }
      }
    }

    return {
      ok: true,
      status: 200,
      deletedUserId: resolvedUserId,
      deletedEmail: resolvedEmail,
      supabaseDeleted,
    };
  });
}

export const deleteAdminUserFromStore = deleteAdminUser;

export async function resolveServerToolEntitlement(params: {
  slug: string | null;
  userId: string | null;
  role: string | null;
  profile: { plan?: string | null; role?: string | null; pro_expires_at?: string | null } | null;
  bearerToken?: string | null;
  settings?: Partial<AdminPlatformSettings> | null;
}): Promise<
  | { entitled: true }
  | { entitled: false; status: 401 | 403; code: 'AUTHENTICATION_REQUIRED' | 'PRO_REQUIRED'; error: string }
> {
  const cleanSlug = String(params.slug || '').trim();
  if (!cleanSlug) return { entitled: true };
  const tool = await getServerToolBySlugAsync(cleanSlug, params.settings);
  if (!tool || !tool.is_pro) return { entitled: true };

  const effectiveRole = params.role || params.profile?.role || null;
  if (effectiveRole === 'admin' || effectiveRole === 'teacher') {
    return { entitled: true };
  }

  if (!params.userId) {
    return {
      entitled: false,
      status: 401,
      code: 'AUTHENTICATION_REQUIRED',
      error: 'Authentication and an active Pro plan, tool purchase, or wallet credits are required to use this Pro tool.',
    };
  }

  // 1. Check profile Pro subscription
  if (params.profile?.plan === 'pro') {
    const exp = params.profile.pro_expires_at ? Date.parse(params.profile.pro_expires_at) : NaN;
    if (!params.profile.pro_expires_at || Number.isNaN(exp) || exp > Date.now()) {
      return { entitled: true };
    }
  }

  const requiredCost = Math.max(1, tool.cost || 1);

  // 2. Check local wallet ledger (Pro plan, single-tool unlock, sufficient credits, or Pro free trial)
  const store = loadLedger();
  const walletUser = store.users[params.userId];
  const trialLimit = getConfiguredProToolTrialLimit(cleanSlug, params.settings);
  const localUsedTrials = getUserToolTrialCount(walletUser, cleanSlug);
  if (walletUser) {
    if (Array.isArray(walletUser.unlockedTools) && walletUser.unlockedTools.includes(cleanSlug)) {
      return { entitled: true };
    }
    if (resolveActiveWalletPlan(walletUser) === 'pro') {
      return { entitled: true };
    }
    if ((Number(walletUser.credit) || 0) >= requiredCost) {
      return { entitled: true };
    }
  }
  if (trialLimit > 0 && localUsedTrials < trialLimit && (!walletUser || walletUser.userId)) {
    // Verify against Supabase below if cold-started; if no Supabase configured, allow trial immediately
    const hasSupa = Boolean(
      getSupabaseServiceEnv() ||
        ((process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim() &&
          (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim() &&
          params.bearerToken)
    );
    if (!hasSupa || walletUser) {
      return { entitled: true };
    }
  }

  // 3. Check Supabase profile balance/credits, completed tool purchases, and free trial usage
  const supa = getSupabaseServiceEnv();
  const supaUrl =
    supa?.url ||
    (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supaKey =
    supa?.serviceKey ||
    (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  const authToken = supa?.serviceKey || params.bearerToken || '';
  if (supaUrl && supaKey && authToken) {
    try {
      const balRes = await fetch(
        `${supaUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(params.userId)}&select=plan,pro_expires_at,credit&limit=1`,
        {
          headers: { apikey: supaKey, Authorization: `Bearer ${authToken}` },
          signal: AbortSignal.timeout(2500),
        }
      );
      if (balRes.ok) {
        const rows = (await balRes.json()) as Array<{
          plan?: string | null;
          pro_expires_at?: string | null;
          credit?: number | string | null;
        }>;
        const prof = rows?.[0];
        if (prof) {
          if (prof.plan === 'pro') {
            const exp = prof.pro_expires_at ? Date.parse(prof.pro_expires_at) : NaN;
            if (!prof.pro_expires_at || Number.isNaN(exp) || exp > Date.now()) {
              return { entitled: true };
            }
          }
          if (Number(prof.credit ?? 0) >= requiredCost) {
            return { entitled: true };
          }
        }
      }

      if (trialLimit > 0) {
        const trialTag = `[trial:${cleanSlug}]`;
        const trialRes = await fetch(
          `${supaUrl}/rest/v1/transactions?user_id=eq.${encodeURIComponent(params.userId)}&description=like.${encodeURIComponent(`*${trialTag}*`)}&select=id&limit=100`,
          {
            headers: { apikey: supaKey, Authorization: `Bearer ${authToken}` },
            signal: AbortSignal.timeout(2500),
          }
        ).catch(() => null);
        const remoteTrials =
          trialRes && trialRes.ok
            ? (((await trialRes.json()) as Array<{ id?: string }>)?.length ?? 0)
            : 0;
        if (Math.max(localUsedTrials, remoteTrials) < trialLimit) {
          return { entitled: true };
        }
      }

      const purchRes = await fetch(
        `${supaUrl}/rest/v1/purchases?user_id=eq.${encodeURIComponent(params.userId)}&item_type=eq.tool&status=eq.completed&select=id,item_id&limit=20`,
        {
          headers: { apikey: supaKey, Authorization: `Bearer ${authToken}` },
          signal: AbortSignal.timeout(2500),
        }
      );
      if (purchRes.ok) {
        const pRows = (await purchRes.json()) as Array<{ id?: string; item_id?: string | null }>;
        if (Array.isArray(pRows) && pRows.length > 0) {
          // If tool row matches slug or user purchased tool row
          const toolLookup = await fetch(
            `${supaUrl}/rest/v1/ai_tools?slug=eq.${encodeURIComponent(cleanSlug)}&select=id&limit=1`,
            {
              headers: { apikey: supaKey, Authorization: `Bearer ${authToken}` },
              signal: AbortSignal.timeout(2000),
            }
          ).catch(() => null);
          if (toolLookup && toolLookup.ok) {
            const tRows = (await toolLookup.json()) as Array<{ id?: string }>;
            const matchedToolId = tRows?.[0]?.id;
            if (
              pRows.some(
                (p) =>
                  p.item_id === cleanSlug ||
                  (matchedToolId && p.item_id === matchedToolId)
              )
            ) {
              return { entitled: true };
            }
          } else if (pRows.some((p) => p.item_id === cleanSlug)) {
            return { entitled: true };
          }
        }
      }
    } catch {
      // Fall through to deny if remote lookup fails
    }
  } else if (trialLimit > 0 && localUsedTrials < trialLimit) {
    return { entitled: true };
  }

  return {
    entitled: false,
    status: 403,
    code: 'PRO_REQUIRED',
    error: 'Pro subscription, single-tool unlock, or wallet credits are required to use this Pro tool.',
  };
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
