import type { Profile, Purchase, Role } from './supabase';
import type { AdminPaymentRow } from './walletApi';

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

export function filterUserAccounts(
  users: Profile[],
  roleFilter: UsersRoleFilter,
  searchQuery: string
): Profile[] {
  const qLower = searchQuery.trim().toLowerCase();
  return users.filter((u) => {
    if (roleFilter !== 'all' && u.role !== roleFilter) return false;
    if (!qLower) return true;
    return (
      (u.email ?? '').toLowerCase().includes(qLower) ||
      (u.full_name ?? '').toLowerCase().includes(qLower) ||
      u.id.toLowerCase().includes(qLower) ||
      u.role.toLowerCase().includes(qLower)
    );
  });
}
