import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

export type WalletLanguage = 'km' | 'en';
export type WalletTheme = 'dark' | 'light';
export type PaymentMethod = 'ABA Pay' | 'KHQR' | 'Wing' | 'Visa';
export type PaymentStatus = 'pending' | 'paid' | 'failed';
export type AdminAlertType = 'payment_success' | 'payment_failed' | 'webhook_duplicate';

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
  amountUsd: number;
  credits: number;
  method: PaymentMethod;
  status: PaymentStatus;
  webhookStatus: string;
  webhookPayload: Record<string, unknown> | null;
  webhookVerifiedAt: string | null;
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

interface WalletLedgerStore {
  users: Record<string, WalletUserRecord>;
  transactions: WalletTransactionRecord[];
  payments: PaymentRecord[];
  alerts: AdminAlertRecord[];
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
    cost: 10,
    active: true,
    route: '/tools/ai-pdf-reader',
  },
  {
    slug: 'ai-doc-summarizer',
    name: 'AI Document Summarizer',
    description: 'Summarize long documents into key points.',
    is_pro: true,
    cost: 10,
    active: true,
    route: '/tools/ai-doc-summarizer',
  },
  {
    slug: 'ai-image-generator',
    name: 'AI Image Generator',
    description: 'Create stunning images from text prompts.',
    is_pro: true,
    cost: 20,
    active: true,
    route: '/tools/ai-image-generator',
  },
  {
    slug: 'ai-logo-generator',
    name: 'AI Logo Generator',
    description: 'Design professional logos in seconds.',
    is_pro: true,
    cost: 20,
    active: true,
    route: '/tools/ai-logo-generator',
  },
  {
    slug: 'ai-presentation',
    name: 'AI Presentation Generator',
    description: 'Build slide decks from a topic outline.',
    is_pro: true,
    cost: 15,
    active: true,
    route: '/tools/ai-presentation',
  },
  {
    slug: 'ai-research',
    name: 'AI Research Assistant',
    description: 'Find and organize research sources.',
    is_pro: true,
    cost: 10,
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

export function getCreditPerUsd(): number {
  const raw = Number(process.env.CREDIT_PER_USD);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 10_000) {
    return Math.round(raw);
  }
  return 100;
}

export function creditsToUsd(credits: number, rate = getCreditPerUsd()): number {
  return Math.round((credits / Math.max(rate, 1)) * 100) / 100;
}

export function isSandboxVerificationEnabled(): boolean {
  const configuredSecret = (process.env.PAYMENT_WEBHOOK_SECRET || '').trim();
  return configuredSecret.length === 0 && process.env.NODE_ENV !== 'production';
}

function getEffectiveWebhookSecret(): string {
  const configured = (process.env.PAYMENT_WEBHOOK_SECRET || '').trim();
  if (configured.length > 0) return configured;
  return EPHEMERAL_PREVIEW_WEBHOOK_SECRET;
}

function getSupabaseServiceEnv(): { url: string; serviceKey: string } | null {
  const url = (process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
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
    updatedAt: user.updatedAt,
  };
}

async function mirrorProfileToSupabase(user: WalletUserRecord): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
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
        language: user.language,
        theme: user.theme,
        notifications_enabled: user.notificationsEnabled,
      }),
      signal: AbortSignal.timeout(3500),
    });
  } catch {
    // Non-blocking mirror; local ledger remains authoritative in preview
  }
}

async function mirrorTransactionToSupabase(tx: WalletTransactionRecord): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
  try {
    await fetch(`${supa.url}/rest/v1/transactions`, {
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
  } catch {
    // Non-blocking mirror
  }
}

async function mirrorPaymentToSupabase(payment: PaymentRecord): Promise<void> {
  const supa = getSupabaseServiceEnv();
  if (!supa) return;
  try {
    await fetch(`${supa.url}/rest/v1/payments?on_conflict=unique_payment_id`, {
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
          unique_payment_id: payment.uniquePaymentId,
          amount_usd: payment.amountUsd,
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
  } catch {
    // Non-blocking mirror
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

export function getPublicToolCatalog() {
  return {
    creditPerUsd: getCreditPerUsd(),
    tools: SERVER_TOOLS.filter((tool) => tool.active),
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
    .filter((p) => p.userId === params.userId && p.status === 'pending')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5)
    .map((p) => ({
      uniquePaymentId: p.uniquePaymentId,
      amountUsd: p.amountUsd,
      credits: p.credits,
      method: p.method,
      status: p.status,
      createdAt: p.createdAt,
    }));

  return {
    user: safePublicUser(user),
    balance: user.balance,
    credit: user.credit,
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
  };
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
  method: unknown;
  accountName?: string | null;
  email?: string | null;
}): Promise<
  | {
      ok: true;
      payment: {
        uniquePaymentId: string;
        amountUsd: number;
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
  | { ok: false; status: number; error: string }
> {
  const numericAmount = Number(params.amountUsd);
  if (!Number.isFinite(numericAmount) || numericAmount < 1 || numericAmount > 10_000) {
    return { ok: false, status: 400, error: 'Amount must be between $1 and $10,000 USD.' };
  }
  const roundedAmount = Math.round(numericAmount * 100) / 100;

  const methodCandidate = String(params.method || '').trim() as PaymentMethod;
  if (!ALLOWED_PAYMENT_METHODS.has(methodCandidate)) {
    return { ok: false, status: 400, error: 'Invalid payment method.' };
  }

  return withTxLock(async () => {
    const store = loadLedger();
    const user = ensureUserRecord(store, params.userId, {
      accountName: params.accountName,
      email: params.email,
    });
    const rate = getCreditPerUsd();
    // Server computes credits strictly from authoritative rate — never trusts client credits/price.
    const credits = Math.max(1, Math.round(roundedAmount * rate));
    const uniquePaymentId = `EDU-PAY-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    const payment: PaymentRecord = {
      id: crypto.randomUUID(),
      userId: params.userId,
      userName: user.accountName,
      userEmail: user.email,
      uniquePaymentId,
      amountUsd: roundedAmount,
      credits,
      method: methodCandidate,
      status: 'pending',
      webhookStatus: 'awaiting_webhook',
      webhookPayload: null,
      webhookVerifiedAt: null,
      createdAt: now,
    };

    store.payments.push(payment);
    saveLedger(store);
    await mirrorPaymentToSupabase(payment);

    return {
      ok: true,
      payment: {
        uniquePaymentId: payment.uniquePaymentId,
        amountUsd: payment.amountUsd,
        credits: payment.credits,
        method: payment.method,
        status: payment.status,
        createdAt: payment.createdAt,
      },
      creditPerUsd: rate,
      sandboxAvailable: isSandboxVerificationEnabled(),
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
  if (!signatureHeader || typeof signatureHeader !== 'string') return false;
  const cleaned = signatureHeader.trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-f]{64}$/i.test(cleaned)) return false;
  const expectedHex = signWebhookPayload(rawBody);
  const actualBuf = Buffer.from(cleaned.toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export interface WebhookProcessResult {
  ok: boolean;
  status: number;
  code: 'CREDITED' | 'FAILED_RECORDED' | 'DUPLICATE_BLOCKED' | 'PAYMENT_NOT_FOUND' | 'INVALID_PAYLOAD';
  message: string;
  payment?: PaymentRecord;
  balance?: number;
  credit?: number;
  creditsAdded?: number;
  alert?: AdminAlertRecord;
}

export async function processVerifiedPaymentWebhook(payload: {
  unique_payment_id?: string;
  uniquePaymentId?: string;
  status?: string;
  amount_usd?: number;
  gateway_ref?: string;
}): Promise<WebhookProcessResult> {
  const uniquePaymentId = String(payload.unique_payment_id ?? payload.uniquePaymentId ?? '').trim();
  const rawStatus = String(payload.status ?? '').trim().toLowerCase();
  if (!uniquePaymentId || (rawStatus !== 'paid' && rawStatus !== 'failed' && rawStatus !== 'success')) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PAYLOAD',
      message: 'Webhook requires unique_payment_id and status (paid | failed).',
    };
  }
  const normalizedStatus: 'paid' | 'failed' = rawStatus === 'failed' ? 'failed' : 'paid';

  return withTxLock(async () => {
    const store = loadLedger();
    const payment = store.payments.find((p) => p.uniquePaymentId === uniquePaymentId);
    if (!payment) {
      return {
        ok: false,
        status: 404,
        code: 'PAYMENT_NOT_FOUND',
        message: 'Payment record not found.',
      };
    }

    const user = ensureUserRecord(store, payment.userId, {
      accountName: payment.userName,
      email: payment.userEmail,
    });
    const now = new Date().toISOString();

    // Idempotency guard: never double-credit an already processed payment.
    if (payment.status === 'paid' || payment.status === 'failed') {
      const duplicateAlert: AdminAlertRecord = {
        id: crypto.randomUUID(),
        type: 'webhook_duplicate',
        paymentId: payment.uniquePaymentId,
        userId: payment.userId,
        userName: user.accountName,
        message: `Duplicate webhook blocked for ${payment.uniquePaymentId} (already ${payment.status}).`,
        isRead: false,
        createdAt: now,
      };
      payment.webhookStatus = 'duplicate_blocked';
      store.alerts.unshift(duplicateAlert);
      if (store.alerts.length > 200) store.alerts.length = 200;
      saveLedger(store);
      await mirrorAlertToSupabase(duplicateAlert);

      return {
        ok: true,
        status: 200,
        code: 'DUPLICATE_BLOCKED',
        message: 'Duplicate webhook blocked; no credits issued.',
        payment,
        balance: user.balance,
        credit: user.credit,
        creditsAdded: 0,
        alert: duplicateAlert,
      };
    }

    // Verify optional amount matches stored pending amount to prevent underpayment tampering.
    if (payload.amount_usd !== undefined) {
      const webhookAmount = Math.round(Number(payload.amount_usd) * 100) / 100;
      if (!Number.isFinite(webhookAmount) || Math.abs(webhookAmount - payment.amountUsd) > 0.01) {
        payment.status = 'failed';
        payment.webhookStatus = 'amount_mismatch';
        payment.webhookVerifiedAt = now;
        payment.webhookPayload = { ...payload, rejectedReason: 'amount_mismatch' };
        const mismatchAlert: AdminAlertRecord = {
          id: crypto.randomUUID(),
          type: 'payment_failed',
          paymentId: payment.uniquePaymentId,
          userId: payment.userId,
          userName: user.accountName,
          message: `Payment ${payment.uniquePaymentId} failed: gateway amount mismatch.`,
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
          message: 'Payment amount mismatch recorded as failed.',
          payment,
          balance: user.balance,
          credit: user.credit,
          creditsAdded: 0,
          alert: mismatchAlert,
        };
      }
    }

    payment.webhookPayload = {
      status: normalizedStatus,
      gateway_ref: payload.gateway_ref ?? null,
      received_at: now,
    };
    payment.webhookVerifiedAt = now;

    if (normalizedStatus === 'failed') {
      payment.status = 'failed';
      payment.webhookStatus = 'failed';
      const failedAlert: AdminAlertRecord = {
        id: crypto.randomUUID(),
        type: 'payment_failed',
        paymentId: payment.uniquePaymentId,
        userId: payment.userId,
        userName: user.accountName,
        message: `Payment ${payment.uniquePaymentId} ($${payment.amountUsd.toFixed(2)}) failed via ${payment.method}.`,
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
        message: 'Payment failure recorded.',
        payment,
        balance: user.balance,
        credit: user.credit,
        creditsAdded: 0,
        alert: failedAlert,
      };
    }

    // Verified success: atomically mark paid, credit user, write ledger row, create admin alert.
    const rate = getCreditPerUsd();
    payment.status = 'paid';
    payment.webhookStatus = 'verified_paid';
    user.credit += payment.credits;
    user.balance = creditsToUsd(user.credit, rate);
    user.updatedAt = now;

    const tx: WalletTransactionRecord = {
      id: crypto.randomUUID(),
      userId: user.userId,
      type: 'topup',
      description: `Top up $${payment.amountUsd.toFixed(2)} (${payment.method})`,
      creditDelta: payment.credits,
      amountUsd: payment.amountUsd,
      createdAt: now,
    };
    store.transactions.unshift(tx);

    const successAlert: AdminAlertRecord = {
      id: crypto.randomUUID(),
      type: 'payment_success',
      paymentId: payment.uniquePaymentId,
      userId: user.userId,
      userName: user.accountName,
      message: `${user.accountName} paid $${payment.amountUsd.toFixed(2)} (+${payment.credits} Credit) via ${payment.method}.`,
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
    ]);

    return {
      ok: true,
      status: 200,
      code: 'CREDITED',
      message: `Payment verified and +${payment.credits} Credit added.`,
      payment,
      balance: user.balance,
      credit: user.credit,
      creditsAdded: payment.credits,
      alert: successAlert,
    };
  });
}

export async function verifySandboxPaymentForOwner(params: {
  userId: string;
  uniquePaymentId: string;
}): Promise<WebhookProcessResult | { ok: false; status: number; code: string; message: string }> {
  if (!isSandboxVerificationEnabled()) {
    return {
      ok: false,
      status: 403,
      code: 'SANDBOX_DISABLED',
      message: 'Sandbox verification is disabled when a live webhook secret or production mode is active.',
    };
  }

  const store = loadLedger();
  const payment = store.payments.find((p) => p.uniquePaymentId === params.uniquePaymentId);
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
    unique_payment_id: payment.uniquePaymentId,
    status: 'paid',
    amount_usd: payment.amountUsd,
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

export async function consumeProToolAtomically(params: {
  userId: string;
  toolSlug: string;
  accountName?: string | null;
  email?: string | null;
}): Promise<
  | {
      ok: true;
      tool: ServerToolDefinition;
      charged: number;
      balance: number;
      credit: number;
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
  const tool = SERVER_TOOL_MAP.get(slug);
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

    if (!tool.is_pro || tool.cost <= 0) {
      return {
        ok: true,
        tool,
        charged: 0,
        balance: user.balance,
        credit: user.credit,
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
      transaction: tx,
    };
  });
}

export function getAdminPaymentsAndAlerts() {
  const store = loadLedger();
  const payments = [...store.payments]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 150)
    .map((p) => ({
      id: p.id,
      uniquePaymentId: p.uniquePaymentId,
      userId: p.userId,
      userName: p.userName,
      userEmail: p.userEmail,
      amountUsd: p.amountUsd,
      credits: p.credits,
      method: p.method,
      status: p.status,
      webhookStatus: p.webhookStatus,
      webhookVerifiedAt: p.webhookVerifiedAt,
      createdAt: p.createdAt,
    }));

  const alerts = [...store.alerts]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 100);

  const summary = {
    totalRevenueUsd: Math.round(
      store.payments
        .filter((p) => p.status === 'paid')
        .reduce((acc, p) => acc + p.amountUsd, 0) * 100
    ) / 100,
    totalCreditsIssued: store.payments
      .filter((p) => p.status === 'paid')
      .reduce((acc, p) => acc + p.credits, 0),
    pendingCount: store.payments.filter((p) => p.status === 'pending').length,
    paidCount: store.payments.filter((p) => p.status === 'paid').length,
    failedCount: store.payments.filter((p) => p.status === 'failed').length,
    duplicateBlockedCount: store.alerts.filter((a) => a.type === 'webhook_duplicate').length,
    unreadAlertsCount: store.alerts.filter((a) => !a.isRead).length,
  };

  return { payments, alerts, summary, creditPerUsd: getCreditPerUsd() };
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
    return {
      ok: true,
      unreadAlertsCount: store.alerts.filter((a) => !a.isRead).length,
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
