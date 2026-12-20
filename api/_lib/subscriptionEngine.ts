type Plan = 'free' | 'pro';
type Role = 'user' | 'teacher' | 'admin';
export interface Profile {
  id: string;
  full_name: string | null;
  email?: string | null;
  avatar_url: string | null;
  plan: Plan;
  role: Role;
  pro_expires_at?: string | null;
  pro_daily_limit?: number | null;
  created_at: string;
}
export interface Purchase {
  id: string;
  user_id: string;
  item_type: 'tool' | 'plan';
  item_id: string | null;
  amount: number;
  currency: string;
  payment_method: string | null;
  status: 'pending' | 'completed' | 'failed';
  card_last4: string | null;
  billing_cycle?: '1m' | '1y' | null;
  plan_months?: number | null;
  invoice_number?: string | null;
  expires_at?: string | null;
  created_at: string;
}
export interface UsageLog {
  id: string;
  user_id: string;
  tool_id: string;
  created_at: string;
}

export type BillingCycle = '1m' | '1y';

export interface BillingPlanSpec {
  cycle: BillingCycle;
  months: number;
  amount: number;
  currency: 'USD';
  labelEn: string;
  labelKm: string;
  savingsBadgeEn?: string;
  savingsBadgeKm?: string;
}

export const PRO_BILLING_PLANS: Record<BillingCycle, BillingPlanSpec> = {
  '1m': {
    cycle: '1m',
    months: 1,
    amount: 9,
    currency: 'USD',
    labelEn: '1 Month',
    labelKm: '១ ខែ',
  },
  '1y': {
    cycle: '1y',
    months: 12,
    amount: 79,
    currency: 'USD',
    labelEn: '1 Year',
    labelKm: '១ ឆ្នាំ',
    savingsBadgeEn: 'Save $29 (27%)',
    savingsBadgeKm: 'ចំណេញ $29 (27%)',
  },
};

export function addMonthsSafe(baseDate: Date, months: number): Date {
  const next = new Date(baseDate.getTime());
  const originalDay = next.getDate();
  next.setMonth(next.getMonth() + months);
  if (next.getDate() !== originalDay) {
    next.setDate(0);
  }
  return next;
}

export function computeProExpiryIso(
  cycle: BillingCycle,
  now: Date = new Date(),
  existingExpiry?: string | null
): string {
  const months = PRO_BILLING_PLANS[cycle].months;
  let anchor = now;
  if (existingExpiry) {
    const parsed = new Date(existingExpiry);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > now.getTime()) {
      anchor = parsed;
    }
  }
  return addMonthsSafe(anchor, months).toISOString();
}

export function isSubscriptionExpired(
  profile: Pick<Profile, 'plan' | 'role' | 'pro_expires_at'> | null | undefined,
  now: Date = new Date()
): boolean {
  if (!profile) return false;
  if (profile.role === 'admin' || profile.role === 'teacher') return false;
  if (!profile.pro_expires_at) return false;
  const expiry = new Date(profile.pro_expires_at);
  if (Number.isNaN(expiry.getTime())) return false;
  return expiry.getTime() <= now.getTime();
}

export function isProActive(
  profile: Pick<Profile, 'plan' | 'role' | 'pro_expires_at'> | null | undefined,
  now: Date = new Date()
): boolean {
  if (!profile) return false;
  if (profile.role === 'admin' || profile.role === 'teacher') return true;
  if (profile.plan !== 'pro') return false;
  if (!profile.pro_expires_at) return true;
  const expiry = new Date(profile.pro_expires_at);
  if (Number.isNaN(expiry.getTime())) return true;
  return expiry.getTime() > now.getTime();
}

export function computeDaysRemaining(
  expiresAt: string | null | undefined,
  now: Date = new Date()
): number | null {
  if (!expiresAt) return null;
  const expiry = new Date(expiresAt);
  if (Number.isNaN(expiry.getTime())) return null;
  const diffMs = expiry.getTime() - now.getTime();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export interface EffectiveQuotaResult {
  effectivePlan: 'free' | 'pro';
  isUnlimited: boolean;
  hasConfiguredLimit: boolean;
  limit: number | null;
  remaining: number | null;
  reachedLimit: boolean;
  isAdminCappedPro: boolean;
}

function normalizeQuotaCap(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const floored = Math.floor(value);
  return floored >= 0 ? floored : null;
}

export function getEffectiveDailyQuota(params: {
  profile: Pick<Profile, 'plan' | 'role' | 'pro_expires_at' | 'pro_daily_limit'> | null | undefined;
  toolLimitFree?: number | null;
  adminDefaultLimit?: number | null;
  adminToolLimit?: number | null;
  adminUserLimit?: number | null;
  usedToday: number;
  now?: Date;
}): EffectiveQuotaResult {
  const {
    profile,
    toolLimitFree,
    adminDefaultLimit,
    adminToolLimit,
    adminUserLimit,
    usedToday,
    now = new Date(),
  } = params;
  const proActive = isProActive(profile, now);

  if (profile?.role === 'admin') {
    return {
      effectivePlan: 'pro',
      isUnlimited: true,
      hasConfiguredLimit: false,
      limit: null,
      remaining: null,
      reachedLimit: false,
      isAdminCappedPro: false,
    };
  }

  const normalizedUserCap = normalizeQuotaCap(adminUserLimit);
  const normalizedToolCap = normalizeQuotaCap(adminToolLimit);

  if (proActive) {
    const customCap =
      normalizedToolCap === 0
        ? 0
        : (normalizeQuotaCap(profile?.pro_daily_limit) ?? normalizedUserCap);

    if (customCap !== null) {
      return {
        effectivePlan: 'pro',
        isUnlimited: false,
        hasConfiguredLimit: true,
        limit: customCap,
        remaining: Math.max(0, customCap - usedToday),
        reachedLimit: usedToday >= customCap,
        isAdminCappedPro: true,
      };
    }

    return {
      effectivePlan: 'pro',
      isUnlimited: true,
      hasConfiguredLimit: false,
      limit: null,
      remaining: null,
      reachedLimit: false,
      isAdminCappedPro: false,
    };
  }

  const configuredLimit =
    normalizedToolCap === 0
      ? 0
      : (normalizedUserCap ??
        normalizedToolCap ??
        normalizeQuotaCap(adminDefaultLimit) ??
        normalizeQuotaCap(toolLimitFree));

  if (configuredLimit === null) {
    return {
      effectivePlan: 'free',
      isUnlimited: false,
      hasConfiguredLimit: false,
      limit: null,
      remaining: null,
      reachedLimit: false,
      isAdminCappedPro: false,
    };
  }

  return {
    effectivePlan: 'free',
    isUnlimited: false,
    hasConfiguredLimit: true,
    limit: configuredLimit,
    remaining: Math.max(0, configuredLimit - usedToday),
    reachedLimit: usedToday >= configuredLimit,
    isAdminCappedPro: false,
  };
}

export function generateInvoiceNumber(purchaseId?: string | null, date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const rawSuffix = (purchaseId || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-5)
    .toUpperCase();
  const suffix = rawSuffix || String(Math.floor(10000 + Math.random() * 90000));
  return `EDU-${y}${m}${d}-${suffix}`;
}

export interface InvoiceViewModel {
  invoiceNumber: string;
  issuedAt: string;
  expiresAt: string | null;
  customerName: string;
  customerEmail: string;
  itemTitleEn: string;
  itemTitleKm: string;
  billingCycle: BillingCycle | 'single';
  amount: number;
  currency: string;
  paymentMethod: string;
  cardLast4: string | null;
  status: Purchase['status'];
}

export function buildInvoiceViewModel(params: {
  purchase: Purchase;
  customerName?: string | null;
  customerEmail?: string | null;
  itemTitle?: string | null;
}): InvoiceViewModel {
  const { purchase, customerName, customerEmail, itemTitle } = params;
  const cycle: BillingCycle | 'single' =
    purchase.billing_cycle === '1y' || purchase.plan_months === 12
      ? '1y'
      : purchase.item_type === 'plan'
        ? '1m'
        : 'single';

  const itemTitleEn =
    itemTitle ||
    (cycle === '1y'
      ? 'EDU Pro Membership (1 Year)'
      : cycle === '1m'
        ? 'EDU Pro Membership (1 Month)'
        : 'EDU AI Tool Access');

  const itemTitleKm =
    itemTitle ||
    (cycle === '1y'
      ? 'សមាជិកភាព EDU Pro (១ ឆ្នាំ)'
      : cycle === '1m'
        ? 'សមាជិកភាព EDU Pro (១ ខែ)'
        : 'ការទិញឧបករណ៍ EDU AI');

  return {
    invoiceNumber:
      purchase.invoice_number || generateInvoiceNumber(purchase.id, new Date(purchase.created_at)),
    issuedAt: purchase.created_at,
    expiresAt: purchase.expires_at ?? null,
    customerName: customerName?.trim() || 'EDU Member',
    customerEmail: customerEmail?.trim() || '—',
    itemTitleEn,
    itemTitleKm,
    billingCycle: cycle,
    amount: Number(purchase.amount || 0),
    currency: purchase.currency || 'USD',
    paymentMethod: purchase.payment_method || 'card',
    cardLast4: purchase.card_last4,
    status: purchase.status,
  };
}

export type UserCohort =
  | 'all'
  | 'new_buyers'
  | 'active_pro'
  | 'expiring_soon'
  | 'inactive'
  | 'heavy'
  | 'expired';

export interface UserCohortSummary {
  cohorts: Record<UserCohort, number>;
  perUser: Map<
    string,
    {
      usageCount: number;
      purchaseCount: number;
      lastPurchaseAt: string | null;
      daysRemaining: number | null;
      activePro: boolean;
      expired: boolean;
      tags: Set<UserCohort>;
    }
  >;
}

export function analyzeUserCohorts(params: {
  profiles: Profile[];
  usageLogs: UsageLog[];
  purchases: Purchase[];
  now?: Date;
}): UserCohortSummary {
  const now = params.now ?? new Date();
  const fourteenDaysAgo = now.getTime() - 14 * 24 * 60 * 60 * 1000;

  const usageByUser = new Map<string, number>();
  for (const log of params.usageLogs) {
    usageByUser.set(log.user_id, (usageByUser.get(log.user_id) ?? 0) + 1);
  }

  const purchasesByUser = new Map<string, Purchase[]>();
  for (const p of params.purchases) {
    if (p.status !== 'completed') continue;
    const list = purchasesByUser.get(p.user_id) ?? [];
    list.push(p);
    purchasesByUser.set(p.user_id, list);
  }

  const cohorts: Record<UserCohort, number> = {
    all: params.profiles.length,
    new_buyers: 0,
    active_pro: 0,
    expiring_soon: 0,
    inactive: 0,
    heavy: 0,
    expired: 0,
  };

  const perUser: UserCohortSummary['perUser'] = new Map();

  for (const profile of params.profiles) {
    const usageCount = usageByUser.get(profile.id) ?? 0;
    const userPurchases = (purchasesByUser.get(profile.id) ?? []).sort((a, b) =>
      b.created_at.localeCompare(a.created_at)
    );
    const lastPurchaseAt = userPurchases[0]?.created_at ?? null;
    const activePro = isProActive(profile, now) && profile.plan === 'pro';
    const daysRemaining = computeDaysRemaining(profile.pro_expires_at, now);
    const expired =
      (profile.role !== 'admin' &&
        profile.role !== 'teacher' &&
        profile.pro_expires_at != null &&
        daysRemaining !== null &&
        daysRemaining <= 0) ||
      isSubscriptionExpired(profile, now);

    const tags = new Set<UserCohort>(['all']);

    if (
      userPurchases.some((p) => {
        const ts = new Date(p.created_at).getTime();
        return !Number.isNaN(ts) && ts >= fourteenDaysAgo;
      })
    ) {
      tags.add('new_buyers');
      cohorts.new_buyers++;
    }

    if (activePro) {
      tags.add('active_pro');
      cohorts.active_pro++;
    }

    if (
      activePro &&
      profile.pro_expires_at &&
      daysRemaining !== null &&
      daysRemaining > 0 &&
      daysRemaining <= 7
    ) {
      tags.add('expiring_soon');
      cohorts.expiring_soon++;
    }

    if (usageCount === 0) {
      tags.add('inactive');
      cohorts.inactive++;
    }

    if (usageCount >= 5) {
      tags.add('heavy');
      cohorts.heavy++;
    }

    if (expired) {
      tags.add('expired');
      cohorts.expired++;
    }

    perUser.set(profile.id, {
      usageCount,
      purchaseCount: userPurchases.length,
      lastPurchaseAt,
      daysRemaining,
      activePro,
      expired,
      tags,
    });
  }

  return { cohorts, perUser };
}
