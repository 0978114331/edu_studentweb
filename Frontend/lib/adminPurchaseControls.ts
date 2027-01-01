import type { Profile, Purchase, Role } from './supabase';
import { isProActive, isSubscriptionExpired } from './subscriptionEngine';
import type { AdminPaymentRow, AdminUserWalletItem } from './walletApi';

export interface PurchaseDeletionTargets {
  purchaseIds: string[];
  paymentIds: string[];
}

/**
 * Resolves all backend/client IDs that must be removed when deleting purchase rows
 * (individual 1-by-1, bulk selected, or Delete All). Ensures synthetic purchase rows
 * mirrored from `adminPayments` are also deleted so they do not reappear on merge.
 */
export function resolvePurchaseDeletionTargets(
  ids: string[],
  purchases: Pick<Purchase, 'id' | 'invoice_number'>[],
  adminPayments: Pick<AdminPaymentRow, 'id' | 'uniquePaymentId' | 'tran_id' | 'invoiceNumber'>[]
): PurchaseDeletionTargets {
  const cleanIds = Array.from(
    new Set(ids.map((id) => String(id || '').trim()).filter(Boolean))
  );
  if (cleanIds.length === 0) {
    return { purchaseIds: [], paymentIds: [] };
  }

  const idSet = new Set(cleanIds);
  const deletedInvoiceNumbers = new Set<string>();
  const matchedPurchaseIds = new Set<string>();

  for (const p of purchases) {
    if (!idSet.has(p.id)) continue;
    matchedPurchaseIds.add(p.id);
    const inv = (p.invoice_number || '').trim().toLowerCase();
    if (inv) deletedInvoiceNumbers.add(inv);
  }

  const paymentIds = new Set<string>();
  for (const ap of adminPayments) {
    const canonicalTran = (ap.tran_id || ap.uniquePaymentId || ap.id || '').trim();
    const canonicalInv = (ap.invoiceNumber || canonicalTran).trim().toLowerCase();
    const matchesDirectId =
      idSet.has(ap.id) ||
      (Boolean(ap.uniquePaymentId) && idSet.has(ap.uniquePaymentId)) ||
      (Boolean(ap.tran_id) && idSet.has(ap.tran_id!));
    const matchesInvoice = Boolean(canonicalInv) && deletedInvoiceNumbers.has(canonicalInv);
    if (matchesDirectId || matchesInvoice) {
      paymentIds.add(ap.id);
    }
  }

  // Always include matched Supabase purchase IDs (plus any non-payment IDs passed in)
  const purchaseIds = cleanIds.filter(
    (id) => matchedPurchaseIds.has(id) || !paymentIds.has(id)
  );

  return {
    purchaseIds: purchaseIds.length > 0 ? purchaseIds : cleanIds,
    paymentIds: Array.from(paymentIds),
  };
}

export function buildAllPurchaseIds(purchases: Pick<Purchase, 'id'>[]): string[] {
  return Array.from(new Set(purchases.map((p) => p.id).filter(Boolean)));
}

export function buildAllPaymentIds(payments: Pick<AdminPaymentRow, 'id'>[]): string[] {
  return Array.from(new Set(payments.map((p) => p.id).filter(Boolean)));
}

export type UsersRoleFilter = 'all' | Role;
export type UsersPlanFilter = 'all' | 'pro_active' | 'free' | 'pro_expired' | 'has_credits';
export type UserAccountPlanStatus = 'pro_active' | 'pro_expired' | 'free';

export function resolveUserAccountPlanStatus(
  user: Pick<Profile, 'plan' | 'role' | 'pro_expires_at'>,
  now: Date = new Date()
): UserAccountPlanStatus {
  if (user.plan === 'pro') {
    if (
      isSubscriptionExpired(user, now) ||
      !isProActive({ ...user, role: 'user' }, now)
    ) {
      return 'pro_expired';
    }
    return 'pro_active';
  }
  return 'free';
}

export function filterUserAccounts(
  users: Profile[],
  roleFilter: UsersRoleFilter,
  searchQuery: string,
  planFilter: UsersPlanFilter = 'all',
  resolveWallet?: (u: Profile) => Pick<AdminUserWalletItem, 'credit'> | undefined,
  now: Date = new Date()
): Profile[] {
  const qLower = searchQuery.trim().toLowerCase();
  return users.filter((u) => {
    if (roleFilter !== 'all' && u.role !== roleFilter) return false;
    if (planFilter !== 'all') {
      const planStatus = resolveUserAccountPlanStatus(u, now);
      if (planFilter === 'has_credits') {
        const credit = Number(resolveWallet?.(u)?.credit ?? 0);
        if (credit <= 0) return false;
      } else if (planStatus !== planFilter) {
        return false;
      }
    }
    if (!qLower) return true;
    const planKeywords =
      u.plan === 'pro' ? 'pro' : 'free non-pro មិន pro ធម្មតា';
    return (
      (u.email ?? '').toLowerCase().includes(qLower) ||
      (u.full_name ?? '').toLowerCase().includes(qLower) ||
      u.id.toLowerCase().includes(qLower) ||
      u.role.toLowerCase().includes(qLower) ||
      planKeywords.includes(qLower)
    );
  });
}

export function creditsToUsdInput(creditRaw: string | number, creditPerUsd: number): string {
  const raw = String(creditRaw ?? '').trim();
  if (!raw) return '';
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return '';
  const safeRate = Math.max(1, Number(creditPerUsd) || 20);
  return (num / safeRate).toFixed(2);
}

export function usdToCreditsInput(usdRaw: string | number, creditPerUsd: number): string {
  const raw = String(usdRaw ?? '').trim();
  if (!raw) return '';
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return '';
  const safeRate = Math.max(1, Number(creditPerUsd) || 20);
  return String(Math.round(num * safeRate));
}

export function collectPurchaseDeletionKeys(
  ids: string[],
  purchases: Pick<Purchase, 'id' | 'invoice_number'>[],
  adminPayments: Pick<AdminPaymentRow, 'id' | 'uniquePaymentId' | 'tran_id' | 'invoiceNumber'>[]
): string[] {
  const cleanIds = ids.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleanIds.length === 0) return [];
  const targets = resolvePurchaseDeletionTargets(cleanIds, purchases, adminPayments);
  const idSet = new Set([...cleanIds, ...targets.purchaseIds, ...targets.paymentIds]);
  const keys = new Set<string>(idSet);

  for (const p of purchases) {
    if (!idSet.has(p.id)) continue;
    keys.add(p.id);
    if (p.invoice_number) keys.add(p.invoice_number.trim());
  }
  for (const ap of adminPayments) {
    const matches =
      idSet.has(ap.id) ||
      (Boolean(ap.uniquePaymentId) && idSet.has(ap.uniquePaymentId)) ||
      (Boolean(ap.tran_id) && idSet.has(ap.tran_id!)) ||
      (Boolean(ap.invoiceNumber) && idSet.has(ap.invoiceNumber!));
    if (!matches) continue;
    keys.add(ap.id);
    if (ap.uniquePaymentId) keys.add(ap.uniquePaymentId.trim());
    if (ap.tran_id) keys.add(ap.tran_id.trim());
    if (ap.invoiceNumber) keys.add(ap.invoiceNumber.trim());
  }
  return Array.from(keys).filter(Boolean);
}

export interface DeletionHistoryEntry {
  id: string;
  recordType: 'purchase' | 'payment' | 'credit_grant';
  label: string;
  userEmail: string;
  userName: string;
  amountUsd: number | null;
  creditDelta: number | null;
  deletedAt: string;
}

export function appendDeletionHistory(
  existing: DeletionHistoryEntry[],
  incoming: DeletionHistoryEntry[],
  maxEntries = 200
): DeletionHistoryEntry[] {
  const byId = new Map<string, DeletionHistoryEntry>();
  for (const item of incoming) {
    if (!item?.id) continue;
    byId.set(item.id, item);
  }
  for (const item of existing) {
    if (!item?.id || byId.has(item.id)) continue;
    byId.set(item.id, item);
  }
  return Array.from(byId.values())
    .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
    .slice(0, maxEntries);
}

