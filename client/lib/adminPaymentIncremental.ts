import type {
  AdminAlertRow,
  AdminManualCaseRow,
  AdminPaymentRow,
  AdminPaymentsResponse,
} from './walletApi';

function toNormalizedUsd(amount: number, currency?: string | null): number {
  const num = Number(amount) || 0;
  if (String(currency || 'USD').toUpperCase() === 'KHR') {
    return Math.round((num / 4000) * 100) / 100;
  }
  return Math.round(num * 100) / 100;
}

function isPaidLike(status: string): boolean {
  return status === 'paid' || status === 'credited';
}

export function computeAdminPaymentsSummary(
  payments: AdminPaymentRow[],
  alerts: AdminAlertRow[],
  manualCases: AdminManualCaseRow[] = [],
  nowMs = Date.now()
): AdminPaymentsResponse['summary'] {
  const expiredCount = payments.filter((p) => {
    if (p.isExpired) return true;
    if (p.status !== 'pending' || !p.expiresAt) return false;
    const ms = Date.parse(p.expiresAt);
    return Number.isFinite(ms) && nowMs > ms;
  }).length;

  const pendingCount = Math.max(
    0,
    payments.filter((p) => p.status === 'pending' && !p.isExpired).length -
      payments.filter((p) => {
        if (p.isExpired || p.status !== 'pending' || !p.expiresAt) return false;
        const ms = Date.parse(p.expiresAt);
        return Number.isFinite(ms) && nowMs > ms;
      }).length
  );

  const verifyingManualCount = payments.filter((p) => p.status === 'verifying_manual').length;
  const openManualCasesCount = manualCases.filter((c) => c.status === 'open').length;
  const paidRows = payments.filter((p) => isPaidLike(p.status));

  return {
    totalRevenueUsd:
      Math.round(
        paidRows.reduce((acc, p) => acc + toNormalizedUsd(p.amountUsd, p.currency), 0) * 100
      ) / 100,
    totalCreditsIssued: paidRows.reduce((acc, p) => acc + (Number(p.credits) || 0), 0),
    pendingCount,
    verifyingManualCount,
    openManualCasesCount,
    actionableCount: pendingCount + Math.max(verifyingManualCount, openManualCasesCount),
    expiredCount,
    paidCount: paidRows.length,
    failedCount: payments.filter((p) => p.status === 'failed').length,
    duplicateBlockedCount: alerts.filter((a) => a.type === 'webhook_duplicate').length,
    unreadAlertsCount: alerts.filter((a) => !a.isRead).length,
  };
}

export function upsertSingleAdminPayment(
  payments: AdminPaymentRow[],
  nextPayment: AdminPaymentRow
): AdminPaymentRow[] {
  const idx = payments.findIndex(
    (p) =>
      p.id === nextPayment.id ||
      p.uniquePaymentId === nextPayment.uniquePaymentId ||
      (Boolean(nextPayment.tran_id) && p.tran_id === nextPayment.tran_id)
  );
  const next = [...payments];
  if (idx >= 0) {
    next[idx] = { ...next[idx], ...nextPayment };
  } else {
    next.unshift(nextPayment);
  }
  return next
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 1000);
}

export function upsertSingleManualCase(
  manualCases: AdminManualCaseRow[],
  nextCase: AdminManualCaseRow
): AdminManualCaseRow[] {
  const idx = manualCases.findIndex((c) => c.caseId === nextCase.caseId);
  const next = [...manualCases];
  if (idx >= 0) {
    next[idx] = { ...next[idx], ...nextCase };
  } else {
    next.unshift(nextCase);
  }
  return next
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 1000);
}

export function upsertAdminAlerts(
  alerts: AdminAlertRow[],
  incomingAlerts: AdminAlertRow[]
): AdminAlertRow[] {
  if (!incomingAlerts || incomingAlerts.length === 0) return alerts;
  const byId = new Map<string, AdminAlertRow>();
  for (const a of alerts) {
    byId.set(a.id, a);
  }
  for (const a of incomingAlerts) {
    const existing = byId.get(a.id);
    byId.set(a.id, existing ? { ...existing, ...a } : a);
  }
  return Array.from(byId.values())
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 200);
}

export function mergeAdminPaymentRecord(
  current: AdminPaymentsResponse,
  update: {
    payment?: AdminPaymentRow | null;
    manualCase?: AdminManualCaseRow | null;
    alerts?: AdminAlertRow[];
  },
  nowMs = Date.now()
): AdminPaymentsResponse {
  const nextPayments = update.payment
    ? upsertSingleAdminPayment(current.payments ?? [], update.payment)
    : (current.payments ?? []);
  const nextCases = update.manualCase
    ? upsertSingleManualCase(current.manualCases ?? [], update.manualCase)
    : (current.manualCases ?? []);
  const nextAlerts =
    update.alerts && update.alerts.length > 0
      ? upsertAdminAlerts(current.alerts ?? [], update.alerts)
      : (current.alerts ?? []);

  return {
    ...current,
    payments: nextPayments,
    manualCases: nextCases,
    alerts: nextAlerts,
    summary: computeAdminPaymentsSummary(nextPayments, nextAlerts, nextCases, nowMs),
  };
}

export function removeAdminPaymentsInState(
  current: AdminPaymentsResponse,
  keys: string[],
  nowMs = Date.now()
): AdminPaymentsResponse {
  const keySet = new Set(keys.map((k) => String(k || '').trim()).filter(Boolean));
  if (keySet.size === 0) return current;

  const removedIds = new Set<string>(keySet);
  const nextPayments = (current.payments ?? []).filter((p) => {
    const matched =
      keySet.has(p.id) ||
      keySet.has(p.uniquePaymentId) ||
      (Boolean(p.tran_id) && keySet.has(p.tran_id!)) ||
      (Boolean(p.invoiceNumber) && keySet.has(p.invoiceNumber!));
    if (matched) {
      removedIds.add(p.id);
      removedIds.add(p.uniquePaymentId);
      if (p.tran_id) removedIds.add(p.tran_id);
      if (p.invoiceNumber) removedIds.add(p.invoiceNumber);
    }
    return !matched;
  });

  const nextCases = (current.manualCases ?? []).filter(
    (c) => !removedIds.has(c.caseId) && !removedIds.has(c.tranId)
  );
  const nextAlerts = (current.alerts ?? []).filter((a) => !removedIds.has(a.paymentId));

  return {
    ...current,
    payments: nextPayments,
    manualCases: nextCases,
    alerts: nextAlerts,
    summary: computeAdminPaymentsSummary(nextPayments, nextAlerts, nextCases, nowMs),
  };
}

export function removeUserFromAdminPaymentsState(
  current: AdminPaymentsResponse,
  userId: string,
  nowMs = Date.now()
): AdminPaymentsResponse {
  const target = userId.trim();
  if (!target) return current;
  const nextPayments = (current.payments ?? []).filter((p) => p.userId !== target);
  const nextCases = (current.manualCases ?? []).filter((c) => c.userId !== target);
  const nextAlerts = (current.alerts ?? []).filter((a) => a.userId !== target);
  return {
    ...current,
    payments: nextPayments,
    manualCases: nextCases,
    alerts: nextAlerts,
    summary: computeAdminPaymentsSummary(nextPayments, nextAlerts, nextCases, nowMs),
  };
}
