import type { Purchase } from './supabase';
import type { AdminPaymentRow } from './walletApi';
import {
  applyInvoicePurchaseOverride,
  type InvoicePurchaseOverride,
} from './invoiceModel';

export interface UnifiedRevenuePurchase {
  id: string;
  user_id: string;
  amount: number;
  status: 'pending' | 'completed' | 'failed';
  created_at: string;
  source: 'purchase' | 'payment';
}

function normalizePurchaseAmountUsd(amount: unknown, currency: unknown): number {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  const cur = String(currency || 'USD').trim().toUpperCase();
  if (cur === 'KHR') {
    return Math.round((numeric / 4000) * 100) / 100;
  }
  return Math.round(numeric * 100) / 100;
}

function normalizePurchaseStatus(status: unknown): 'pending' | 'completed' | 'failed' {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'completed' || s === 'paid' || s === 'credited') return 'completed';
  if (s === 'failed' || s === 'expired' || s === 'rejected') return 'failed';
  return 'pending';
}

function normalizePaymentStatus(status: AdminPaymentRow['status']): 'pending' | 'completed' | 'failed' {
  if (status === 'paid' || status === 'credited') return 'completed';
  if (status === 'failed' || status === 'expired') return 'failed';
  return 'pending';
}

function toTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Merges Supabase `purchases` (with Admin invoice overrides applied) and server `walletStore` payments
 * into a single deduplicated revenue stream so Overview analytics reflect all KHQR, PayWay, manual,
 * edited, and deleted orders without double-counting mirrored Pro/Tool purchases.
 */
export function mergePurchasesAndWalletPaymentsForRevenue(params: {
  purchases: Purchase[];
  adminPayments: AdminPaymentRow[];
  invoiceOverrides?: Record<string, InvoicePurchaseOverride>;
}): UnifiedRevenuePurchase[] {
  const overrides = params.invoiceOverrides ?? {};
  const merged: UnifiedRevenuePurchase[] = [];
  const seenIds = new Set<string>();
  const purchaseSignatures: Array<{
    userId: string;
    amount: number;
    status: 'pending' | 'completed' | 'failed';
    tsMs: number;
    matched: boolean;
  }> = [];

  for (const raw of params.purchases) {
    if (!raw || !raw.id) continue;
    const effective = applyInvoicePurchaseOverride(raw, overrides[raw.id]);
    const amount = normalizePurchaseAmountUsd(effective.amount, effective.currency);
    const status = normalizePurchaseStatus(effective.status);
    const createdAt = effective.created_at || raw.created_at || new Date().toISOString();

    seenIds.add(effective.id);
    if (effective.invoice_number) {
      seenIds.add(effective.invoice_number.trim());
    }

    purchaseSignatures.push({
      userId: (effective.user_id || '').trim(),
      amount,
      status,
      tsMs: toTimestampMs(createdAt),
      matched: false,
    });

    merged.push({
      id: effective.id,
      user_id: effective.user_id,
      amount,
      status,
      created_at: createdAt,
      source: 'purchase',
    });
  }

  const MIRROR_MATCH_WINDOW_MS = 10 * 60 * 1000;

  for (const pay of params.adminPayments) {
    if (!pay) continue;
    const primaryId = (pay.uniquePaymentId || pay.id || '').trim();
    const tranId = (pay.tran_id || '').trim();
    if (
      (pay.id && seenIds.has(pay.id)) ||
      (primaryId && seenIds.has(primaryId)) ||
      (tranId && seenIds.has(tranId))
    ) {
      continue;
    }

    const amount = normalizePurchaseAmountUsd(pay.amountUsd, pay.currency);
    const status = normalizePaymentStatus(pay.status);
    const createdAt = pay.createdAt || new Date().toISOString();
    const payTsMs = toTimestampMs(createdAt);
    const verifiedTsMs = toTimestampMs(pay.webhookVerifiedAt);

    if (status === 'completed' && pay.userId) {
      const sigMatch = purchaseSignatures.find((sig) => {
        if (sig.matched || sig.status !== 'completed') return false;
        if (sig.userId !== pay.userId) return false;
        if (Math.abs(sig.amount - amount) > 0.02) return false;
        const deltaCreated = Math.abs(sig.tsMs - payTsMs);
        const deltaVerified = verifiedTsMs > 0 ? Math.abs(sig.tsMs - verifiedTsMs) : Number.POSITIVE_INFINITY;
        return deltaCreated <= MIRROR_MATCH_WINDOW_MS || deltaVerified <= MIRROR_MATCH_WINDOW_MS;
      });
      if (sigMatch) {
        sigMatch.matched = true;
        continue;
      }
    }

    if (primaryId) seenIds.add(primaryId);
    if (tranId) seenIds.add(tranId);

    merged.push({
      id: primaryId || tranId || pay.id,
      user_id: pay.userId || '',
      amount,
      status,
      created_at: createdAt,
      source: 'payment',
    });
  }

  return merged;
}
