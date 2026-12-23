export type WalletPaymentMethod = 'ABA Pay' | 'KHQR' | 'Wing' | 'Visa';

export interface WalletTransaction {
  id: string;
  date: string; // YYYY-MM-DD
  createdAt: string; // ISO string
  description: string;
  creditDelta: number; // positive for top-up, negative for usage
  type: 'topup' | 'usage';
  amountUsd?: number;
  paymentMethod?: WalletPaymentMethod;
  toolSlug?: string;
}

export interface UserWallet {
  credits: number;
  transactions: WalletTransaction[];
}

export const CREDITS_PER_USD = 20;

export const TOP_UP_PRESETS = [1, 5, 10, 20] as const;

export const WALLET_PAYMENT_METHODS: WalletPaymentMethod[] = [
  'ABA Pay',
  'KHQR',
  'Wing',
  'Visa',
];

const WALLET_KEY_PREFIX = 'edu_user_wallet_v1:';
const NOTIF_PREF_PREFIX = 'edu_user_notif_pref_v1:';

const PRO_TOOL_CREDIT_COSTS: Record<string, number> = {
  'ai-pdf-reader': 2,
  'ai-doc-summarizer': 2,
  'ai-image-generator': 1,
  'ai-logo-generator': 1,
  'ai-presentation': 3,
  'ai-research': 2,
  'photo-studio': 1,
};

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getProToolCreditCost(slug: string, price?: number): number {
  const mapped = PRO_TOOL_CREDIT_COSTS[slug];
  if (typeof mapped === 'number') return mapped;
  if (typeof price === 'number' && price > 0) {
    return Math.max(1, Math.round(price * CREDITS_PER_USD));
  }
  return 1;
}

export function creditsToUsd(credits: number): number {
  return Math.max(0, Math.round(credits)) / CREDITS_PER_USD;
}

export function usdToCredits(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  return Math.round(usd * CREDITS_PER_USD);
}

export function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

export function loadUserWallet(userId: string): UserWallet {
  try {
    const raw = localStorage.getItem(`${WALLET_KEY_PREFIX}${userId}`);
    if (!raw) return { credits: 0, transactions: [] };
    const parsed = JSON.parse(raw) as Partial<UserWallet>;
    const credits =
      typeof parsed.credits === 'number' && Number.isFinite(parsed.credits) && parsed.credits >= 0
        ? Math.round(parsed.credits)
        : 0;
    const transactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
    return { credits, transactions };
  } catch {
    return { credits: 0, transactions: [] };
  }
}

export function saveUserWallet(userId: string, wallet: UserWallet): void {
  try {
    localStorage.setItem(`${WALLET_KEY_PREFIX}${userId}`, JSON.stringify(wallet));
  } catch {
    // ignore storage errors
  }
}

export function topUpWallet(
  userId: string,
  amountUsd: number,
  paymentMethod: WalletPaymentMethod
): UserWallet {
  const current = loadUserWallet(userId);
  const creditsAdded = usdToCredits(amountUsd);
  if (creditsAdded <= 0) return current;

  const cleanUsd = creditsAdded / CREDITS_PER_USD;
  const tx: WalletTransaction = {
    id: makeId(),
    date: todayDateString(),
    createdAt: new Date().toISOString(),
    description: `Top up ${formatUsd(cleanUsd)} (${paymentMethod})`,
    creditDelta: creditsAdded,
    type: 'topup',
    amountUsd: cleanUsd,
    paymentMethod,
  };

  const next: UserWallet = {
    credits: current.credits + creditsAdded,
    transactions: [tx, ...current.transactions],
  };
  saveUserWallet(userId, next);
  return next;
}

export function spendToolCredits(
  userId: string,
  toolName: string,
  toolSlug: string,
  creditCost: number
): { ok: boolean; wallet: UserWallet } {
  const current = loadUserWallet(userId);
  const cost = Math.max(0, Math.round(creditCost));
  if (current.credits < cost) {
    return { ok: false, wallet: current };
  }

  const tx: WalletTransaction = {
    id: makeId(),
    date: todayDateString(),
    createdAt: new Date().toISOString(),
    description: `Used ${toolName}`,
    creditDelta: -cost,
    type: 'usage',
    toolSlug,
  };

  const next: UserWallet = {
    credits: current.credits - cost,
    transactions: [tx, ...current.transactions],
  };
  saveUserWallet(userId, next);
  return { ok: true, wallet: next };
}

export function loadNotificationPref(userId: string): boolean {
  try {
    const raw = localStorage.getItem(`${NOTIF_PREF_PREFIX}${userId}`);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function saveNotificationPref(userId: string, enabled: boolean): void {
  try {
    localStorage.setItem(`${NOTIF_PREF_PREFIX}${userId}`, String(enabled));
  } catch {
    // ignore storage errors
  }
}
