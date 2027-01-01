import type {
  AdminManualCaseRow,
  AdminPaymentRow,
  UserNotificationItem,
} from './walletApi';

export type AdminBotRequestFilter = 'all' | 'pending' | 'done';

export interface AdminBotPaymentRequestMessage {
  id: string;
  kind: 'manual_case' | 'payment';
  caseId: string | null;
  tranId: string;
  userId: string;
  userName: string;
  userEmail: string;
  amountUsd: number;
  currency: 'USD' | 'KHR';
  credits: number;
  status: 'pending' | 'expired' | 'approved' | 'rejected';
  referenceCode: string | null;
  notes: string | null;
  hasReceiptImage: boolean;
  receiptUrl: string | null;
  rejectedReason: string | null;
  reviewedBy: string | null;
  createdAt: string;
  method?: string;
}

export function formatBotPaymentAmount(
  amountUsd: number | null | undefined,
  currency: 'USD' | 'KHR' | string = 'USD'
): string | null {
  if (typeof amountUsd !== 'number' || !Number.isFinite(amountUsd) || amountUsd <= 0) {
    return null;
  }
  if (String(currency).toUpperCase() === 'KHR') {
    return `${Math.round(amountUsd).toLocaleString()} KHR`;
  }
  return `$${amountUsd.toFixed(2)}`;
}

export function formatBotChatTime(isoString: string | null | undefined): string {
  if (!isoString) return '';
  const parsed = Date.parse(isoString);
  if (!Number.isFinite(parsed)) {
    return String(isoString).replace('T', ' ').slice(0, 16);
  }
  const d = new Date(parsed);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${month}/${day} ${hh}:${mm}`;
}

export function sanitizeSafeHttpUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function sortUserNotificationsChronological(
  notifications: UserNotificationItem[]
): UserNotificationItem[] {
  return [...notifications].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function buildAdminBotPaymentRequestMessages(params: {
  manualCases?: AdminManualCaseRow[] | null;
  payments?: AdminPaymentRow[] | null;
  filter?: AdminBotRequestFilter;
  searchQuery?: string;
}): AdminBotPaymentRequestMessage[] {
  const manualCases = Array.isArray(params.manualCases) ? params.manualCases : [];
  const payments = Array.isArray(params.payments) ? params.payments : [];
  const filter: AdminBotRequestFilter = params.filter ?? 'all';
  const qLower = (params.searchQuery || '').trim().toLowerCase();

  const coveredTranIds = new Set<string>();
  const combined: AdminBotPaymentRequestMessage[] = [];

  for (const mc of manualCases) {
    const tranId = (mc.tranId || '').trim();
    if (tranId) coveredTranIds.add(tranId);
    const status: AdminBotPaymentRequestMessage['status'] =
      mc.status === 'approved'
        ? 'approved'
        : mc.status === 'rejected'
          ? 'rejected'
          : 'pending';

    combined.push({
      id: `mc:${mc.caseId}`,
      kind: 'manual_case',
      caseId: mc.caseId,
      tranId,
      userId: mc.userId,
      userName: mc.userName || 'Student',
      userEmail: mc.userEmail || '',
      amountUsd: Number(mc.amountUsd || 0),
      currency: mc.currency === 'KHR' ? 'KHR' : 'USD',
      credits: Math.max(0, Math.round(Number(mc.credits || 0))),
      status,
      referenceCode: mc.referenceCode || null,
      notes: mc.notes || null,
      hasReceiptImage: Boolean(mc.hasReceiptImage),
      receiptUrl: sanitizeSafeHttpUrl(mc.receiptUrl),
      rejectedReason: mc.rejectedReason || null,
      reviewedBy: mc.reviewedBy || null,
      createdAt: mc.createdAt || mc.updatedAt || new Date().toISOString(),
    });
  }

  for (const p of payments) {
    const tranId = (p.tran_id || p.uniquePaymentId || p.id || '').trim();
    if (!tranId || coveredTranIds.has(tranId)) continue;
    const status: AdminBotPaymentRequestMessage['status'] =
      p.status === 'paid' || p.status === 'credited'
        ? 'approved'
        : p.status === 'failed'
          ? 'rejected'
          : p.isExpired || p.status === 'expired'
            ? 'expired'
            : 'pending';

    combined.push({
      id: `pay:${tranId}`,
      kind: 'payment',
      caseId: p.manualCaseId || null,
      tranId,
      userId: p.userId,
      userName: p.userName || 'Student',
      userEmail: p.userEmail || '',
      amountUsd: Number(p.amountUsd || 0),
      currency: p.currency === 'KHR' ? 'KHR' : 'USD',
      credits: Math.max(0, Math.round(Number(p.credits || p.creditsExpected || 0))),
      status,
      referenceCode: p.referenceCode || null,
      notes: null,
      hasReceiptImage: false,
      receiptUrl: null,
      rejectedReason: p.rejectedReason || null,
      reviewedBy: p.verifiedBy || null,
      createdAt: p.createdAt || new Date().toISOString(),
      method: p.method,
    });
  }

  const filtered = combined.filter((item) => {
    const matchesTab =
      filter === 'pending'
        ? item.status === 'pending' || item.status === 'expired'
        : filter === 'done'
          ? item.status === 'approved' || item.status === 'rejected'
          : true;
    if (!matchesTab) return false;
    if (!qLower) return true;
    return (
      item.tranId.toLowerCase().includes(qLower) ||
      (item.caseId || '').toLowerCase().includes(qLower) ||
      item.userName.toLowerCase().includes(qLower) ||
      item.userEmail.toLowerCase().includes(qLower) ||
      (item.referenceCode || '').toLowerCase().includes(qLower) ||
      (item.method || '').toLowerCase().includes(qLower) ||
      String(item.amountUsd).includes(qLower)
    );
  });

  // Sort oldest -> newest so latest request sits at the bottom of the chat feed like Telegram
  return filtered.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function countPendingAdminBotRequests(params: {
  manualCases?: AdminManualCaseRow[] | null;
  payments?: AdminPaymentRow[] | null;
}): number {
  return buildAdminBotPaymentRequestMessages({
    manualCases: params.manualCases,
    payments: params.payments,
    filter: 'pending',
  }).length;
}
