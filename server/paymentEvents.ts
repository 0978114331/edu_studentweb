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

export type PaymentRealtimeEvent =
  | ManualCaseCreatedEventPayload
  | ManualCaseResolvedEventPayload
  | PaymentApprovedEventPayload
  | PaymentRejectedEventPayload;

interface Subscriber {
  id: number;
  userId: string;
  isAdmin: boolean;
  send: (event: PaymentRealtimeEvent) => void;
}

let nextSubscriberId = 1;
const subscribers = new Map<number, Subscriber>();

export function subscribePaymentEvents(params: {
  userId: string;
  isAdmin: boolean;
  send: (event: PaymentRealtimeEvent) => void;
}): () => void {
  const id = nextSubscriberId++;
  subscribers.set(id, {
    id,
    userId: params.userId,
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
      if (event.type === 'manual_case_created' || event.type === 'manual_case_resolved') {
        if (sub.isAdmin) {
          sub.send(event);
        }
      } else if (sub.userId === event.userId) {
        sub.send(event);
      }
    } catch {
      // Drop broken subscriber silently without affecting other listeners
      subscribers.delete(sub.id);
    }
  }
}

export function getPaymentEventSubscriberCount(): number {
  return subscribers.size;
}
