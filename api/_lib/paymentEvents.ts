export interface ManualCaseCreatedEventPayload {
  type: 'manual_case_created';
  caseId: string;
  tranId: string;
  userId: string;
  userName: string;
  userEmail: string;
  amountUsd: number;
  currency: 'USD' | 'KHR';
  credits: number;
  hasReceiptImage: boolean;
  referenceCode: string | null;
  notes: string | null;
  createdAt: string;
}

export interface ManualCaseResolvedEventPayload {
  type: 'manual_case_resolved';
  caseId: string;
  tranId: string;
  status: 'approved' | 'rejected';
  actor: string;
  channel: string;
  creditsAdded: number;
  reason: string | null;
  resolvedAt: string;
}

export interface PaymentApprovedEventPayload {
  type: 'payment_approved';
  userId: string;
  tranId: string;
  caseId: string | null;
  amountUsd: number;
  currency: 'USD' | 'KHR';
  credits: number;
  creditsAdded: number;
  newBalance: number;
  newCredit: number;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  verifiedBy: string | null;
  updatedAt: string;
}

export interface PaymentRejectedEventPayload {
  type: 'payment_rejected';
  userId: string;
  tranId: string;
  caseId: string | null;
  amountUsd: number;
  currency: 'USD' | 'KHR';
  credits: number;
  rejectedReason: string;
  verifiedBy: string | null;
  updatedAt: string;
}

export interface UserNotificationEventPayload {
  type: 'user_notification';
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
  createdAt: string;
}

export interface PendingPurchaseCreatedEventPayload {
  type: 'pending_purchase_created';
  tranId: string;
  userId: string;
  userName: string;
  userEmail: string;
  amountUsd: number;
  currency: 'USD' | 'KHR';
  credits: number;
  method: string;
  createdAt: string;
}

export interface WalletUpdatedEventPayload {
  type: 'wallet_updated';
  userId: string;
  userEmail: string;
  credit: number;
  balance: number;
  creditPerUsd: number;
  plan?: 'free' | 'pro';
  role?: 'user' | 'teacher' | 'admin';
  fullName?: string | null;
  proExpiresAt?: string | null;
  creditExpiresAt?: string | null;
  updatedAt: string;
}

export interface UserDeletedEventPayload {
  type: 'user_deleted';
  userId: string;
  userEmail: string;
  deletedAt: string;
}

export interface PaymentsUpdatedEventPayload {
  type: 'payments_updated';
  action: 'updated' | 'deleted' | 'grant_deleted' | 'granted' | 'purchases_deleted';
  tranId?: string | null;
  ids?: string[];
  userId?: string | null;
  updatedAt: string;
}

export interface SystemSettingsUpdatedEventPayload {
  type: 'system_settings_updated';
  scope: 'tool_settings' | 'credit_rate' | 'credit_expiry' | 'bank_info';
  creditPerUsd?: number;
  defaultCreditExpiryDays?: number;
  updatedAt: string;
}

export type PaymentRealtimeEvent =
  | ManualCaseCreatedEventPayload
  | ManualCaseResolvedEventPayload
  | PendingPurchaseCreatedEventPayload
  | PaymentApprovedEventPayload
  | PaymentRejectedEventPayload
  | UserNotificationEventPayload
  | WalletUpdatedEventPayload
  | UserDeletedEventPayload
  | PaymentsUpdatedEventPayload
  | SystemSettingsUpdatedEventPayload;

interface Subscriber {
  id: number;
  userId: string;
  userEmail: string;
  isAdmin: boolean;
  send: (event: PaymentRealtimeEvent) => void;
}

export interface SupabaseRealtimeBroadcastMessage {
  topic: string;
  event: string;
  payload: Record<string, unknown>;
}

let nextSubscriberId = 1;
const subscribers = new Map<number, Subscriber>();

export function buildSupabaseRealtimeBroadcastMessages(
  event: PaymentRealtimeEvent
): SupabaseRealtimeBroadcastMessage[] {
  const signalPayload: Record<string, unknown> = {
    type: event.type,
    updatedAt:
      'updatedAt' in event && typeof event.updatedAt === 'string'
        ? event.updatedAt
        : 'createdAt' in event && typeof event.createdAt === 'string'
          ? event.createdAt
          : 'resolvedAt' in event && typeof event.resolvedAt === 'string'
            ? event.resolvedAt
            : 'deletedAt' in event && typeof event.deletedAt === 'string'
              ? event.deletedAt
              : new Date().toISOString(),
  };

  if ('tranId' in event && event.tranId) signalPayload.tranId = event.tranId;
  if ('caseId' in event && event.caseId) signalPayload.caseId = event.caseId;
  if ('userId' in event && event.userId) signalPayload.userId = event.userId;
  if ('action' in event && event.action) signalPayload.action = event.action;
  if ('ids' in event && Array.isArray(event.ids) && event.ids.length > 0) {
    signalPayload.ids = event.ids.slice(0, 100);
  }
  if ('status' in event && event.status) signalPayload.status = event.status;
  if ('scope' in event && event.scope) signalPayload.scope = event.scope;
  if ('creditPerUsd' in event && typeof event.creditPerUsd === 'number') {
    signalPayload.creditPerUsd = event.creditPerUsd;
  }
  if ('defaultCreditExpiryDays' in event && typeof event.defaultCreditExpiryDays === 'number') {
    signalPayload.defaultCreditExpiryDays = event.defaultCreditExpiryDays;
  }
  if (event.type === 'wallet_updated') {
    signalPayload.credit = event.credit;
    signalPayload.balance = event.balance;
    if (event.plan) signalPayload.plan = event.plan;
    if (event.role) signalPayload.role = event.role;
    if (event.proExpiresAt !== undefined) signalPayload.proExpiresAt = event.proExpiresAt;
  }

  const messages: SupabaseRealtimeBroadcastMessage[] = [];

  if (
    event.type === 'manual_case_created' ||
    event.type === 'manual_case_resolved' ||
    event.type === 'pending_purchase_created' ||
    event.type === 'payment_approved' ||
    event.type === 'payment_rejected' ||
    event.type === 'payments_updated' ||
    event.type === 'wallet_updated' ||
    event.type === 'user_deleted' ||
    event.type === 'system_settings_updated'
  ) {
    messages.push({
      topic: 'edu-admin-signals',
      event: 'payment_signal',
      payload: signalPayload,
    });
  }

  if (
    event.type === 'payment_approved' ||
    event.type === 'payment_rejected' ||
    event.type === 'user_notification' ||
    event.type === 'wallet_updated' ||
    event.type === 'user_deleted' ||
    (event.type === 'payments_updated' && Boolean(event.userId))
  ) {
    const uid = 'userId' in event && typeof event.userId === 'string' ? event.userId.trim() : '';
    if (uid) {
      messages.push({
        topic: `edu-user-signal:${uid}`,
        event: 'payment_signal',
        payload: signalPayload,
      });
    }
  }

  return messages;
}

function broadcastSignalToSupabaseRealtime(event: PaymentRealtimeEvent): void {
  if (process.env.NODE_ENV === 'test') return;
  const supaUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supaUrl || !serviceKey || serviceKey.startsWith('mock-')) return;

  const messages = buildSupabaseRealtimeBroadcastMessages(event);
  if (messages.length === 0) return;

  void fetch(`${supaUrl}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ messages }),
    signal: AbortSignal.timeout(2500),
  }).catch(() => undefined);
}

export function subscribePaymentEvents(params: {
  userId: string;
  userEmail?: string | null;
  isAdmin: boolean;
  send: (event: PaymentRealtimeEvent) => void;
}): () => void {
  const id = nextSubscriberId++;
  subscribers.set(id, {
    id,
    userId: params.userId,
    userEmail: typeof params.userEmail === 'string' ? params.userEmail.trim().toLowerCase() : '',
    isAdmin: params.isAdmin,
    send: params.send,
  });
  return () => {
    subscribers.delete(id);
  };
}

export function publishPaymentEvent(event: PaymentRealtimeEvent): void {
  for (const sub of subscribers.values()) {
    try {
      if (event.type === 'system_settings_updated') {
        sub.send(event);
      } else if (
        event.type === 'manual_case_created' ||
        event.type === 'manual_case_resolved' ||
        event.type === 'pending_purchase_created'
      ) {
        if (sub.isAdmin) {
          sub.send(event);
        }
      } else if (event.type === 'payments_updated') {
        if (sub.isAdmin || (event.userId && sub.userId === event.userId)) {
          sub.send(event);
        }
      } else if (event.type === 'wallet_updated' || event.type === 'user_deleted') {
        const targetEmail = (event.userEmail || '').trim().toLowerCase();
        if (
          sub.isAdmin ||
          (event.userId && sub.userId === event.userId) ||
          (targetEmail && sub.userEmail && sub.userEmail === targetEmail)
        ) {
          sub.send(event);
        }
      } else if (event.type === 'user_notification') {
        const targetEmail = (event.userEmail || '').trim().toLowerCase();
        if (
          (event.userId && sub.userId === event.userId) ||
          (targetEmail && sub.userEmail && sub.userEmail === targetEmail)
        ) {
          sub.send(event);
        }
      } else if (event.type === 'payment_approved' || event.type === 'payment_rejected') {
        if (sub.isAdmin || sub.userId === event.userId) {
          sub.send(event);
        }
      }
    } catch {
      // Drop broken subscriber silently without affecting other listeners
      subscribers.delete(sub.id);
    }
  }

  broadcastSignalToSupabaseRealtime(event);
}

export function getPaymentEventSubscriberCount(): number {
  return subscribers.size;
}
