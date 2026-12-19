export type PaymentMethod = 'ABA Pay' | 'KHQR' | 'Wing' | 'Visa';

export interface WalletUser {
  userId: string;
  accountName: string;
  email: string;
  credit: number;
  balance: number;
  language: 'km' | 'en';
  theme: 'dark' | 'light';
  notificationsEnabled: boolean;
  updatedAt: string;
}

export interface WalletTransaction {
  id: string;
  userId: string;
  type: 'topup' | 'tool_use' | 'admin_adjust';
  description: string;
  creditDelta: number;
  amountUsd: number | null;
  createdAt: string;
}

export interface PendingPayment {
  uniquePaymentId: string;
  amountUsd: number;
  credits: number;
  method: PaymentMethod;
  status: 'pending' | 'paid' | 'failed';
  createdAt: string;
}

export interface ServerToolItem {
  slug: string;
  name: string;
  description: string;
  is_pro: boolean;
  cost: number;
  active: boolean;
  route: string;
}

export interface WalletSummaryResponse {
  user: WalletUser;
  balance: number;
  credit: number;
  creditPerUsd: number;
  sandboxAvailable: boolean;
  totalTransactions: number;
  pagination: {
    page: number;
    pageSize: number;
    totalTransactions: number;
    totalPages: number;
  };
  transactions: WalletTransaction[];
  pendingPayments: PendingPayment[];
}

export interface AdminPaymentRow {
  id: string;
  uniquePaymentId: string;
  userId: string;
  userName: string;
  userEmail: string;
  amountUsd: number;
  credits: number;
  method: PaymentMethod;
  status: 'pending' | 'paid' | 'failed';
  webhookStatus: string;
  webhookVerifiedAt: string | null;
  createdAt: string;
}

export interface AdminAlertRow {
  id: string;
  type: 'payment_success' | 'payment_failed' | 'webhook_duplicate';
  paymentId: string;
  userId: string | null;
  userName: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface AdminPaymentsResponse {
  payments: AdminPaymentRow[];
  alerts: AdminAlertRow[];
  summary: {
    totalRevenueUsd: number;
    totalCreditsIssued: number;
    pendingCount: number;
    paidCount: number;
    failedCount: number;
    duplicateBlockedCount: number;
    unreadAlertsCount: number;
  };
  creditPerUsd: number;
}

interface AuthHeadersInput {
  accessToken?: string | null;
  userName?: string | null;
  userEmail?: string | null;
  adminCode?: string | null;
}

function buildHeaders(input: AuthHeadersInput): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (input.accessToken) {
    headers.Authorization = `Bearer ${input.accessToken}`;
  }
  if (input.userName) {
    headers['x-user-name'] = input.userName;
  }
  if (input.userEmail) {
    headers['x-user-email'] = input.userEmail;
  }
  if (input.adminCode) {
    headers['x-admin-code'] = input.adminCode;
  }
  return headers;
}

export async function fetchWalletTools(): Promise<{ creditPerUsd: number; tools: ServerToolItem[] }> {
  const res = await fetch('/api/wallet/tools');
  if (!res.ok) throw new Error('Failed to load tool catalog');
  return (await res.json()) as { creditPerUsd: number; tools: ServerToolItem[] };
}

export async function fetchWalletMe(
  auth: AuthHeadersInput,
  page = 1,
  pageSize = 10
): Promise<WalletSummaryResponse> {
  const res = await fetch(`/api/wallet/me?page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}`, {
    headers: buildHeaders(auth),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to load wallet');
  }
  return data as WalletSummaryResponse;
}

export async function updateWalletSettings(
  auth: AuthHeadersInput,
  patch: Partial<Pick<WalletUser, 'accountName' | 'language' | 'theme' | 'notificationsEnabled'>>
): Promise<{ ok: true; user: WalletUser; balance: number; credit: number }> {
  const res = await fetch('/api/wallet/settings', {
    method: 'PATCH',
    headers: buildHeaders(auth),
    body: JSON.stringify(patch),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to save settings');
  }
  return data as { ok: true; user: WalletUser; balance: number; credit: number };
}

export async function changeWalletPassword(
  auth: AuthHeadersInput,
  payload: { currentPassword: string; newPassword: string; confirmPassword: string }
): Promise<{ ok: true }> {
  const res = await fetch('/api/wallet/change-password', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to update password');
  }
  return data as { ok: true };
}

export async function createTopUpPayment(
  auth: AuthHeadersInput,
  payload: { amountUsd: number; method: PaymentMethod }
): Promise<{
  ok: true;
  payment: PendingPayment;
  creditPerUsd: number;
  sandboxAvailable: boolean;
  balance: number;
  credit: number;
}> {
  const res = await fetch('/api/payments/create', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to create payment');
  }
  return data as {
    ok: true;
    payment: PendingPayment;
    creditPerUsd: number;
    sandboxAvailable: boolean;
    balance: number;
    credit: number;
  };
}

export async function verifySandboxPayment(
  auth: AuthHeadersInput,
  uniquePaymentId: string
): Promise<{
  ok: boolean;
  code: 'CREDITED' | 'FAILED_RECORDED' | 'DUPLICATE_BLOCKED' | string;
  message: string;
  balance?: number;
  credit?: number;
  creditsAdded?: number;
}> {
  const res = await fetch(`/api/payments/${encodeURIComponent(uniquePaymentId)}/verify-sandbox`, {
    method: 'POST',
    headers: buildHeaders(auth),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.message || data?.error || 'Failed to verify payment');
  }
  return data as {
    ok: boolean;
    code: 'CREDITED' | 'FAILED_RECORDED' | 'DUPLICATE_BLOCKED' | string;
    message: string;
    balance?: number;
    credit?: number;
    creditsAdded?: number;
  };
}

export type UseProToolResult =
  | {
      ok: true;
      charged: number;
      balance: number;
      credit: number;
      tool: ServerToolItem;
    }
  | {
      ok: false;
      code: 'INSUFFICIENT_CREDIT' | 'TOOL_NOT_FOUND' | string;
      error: string;
      required?: number;
      balance?: number;
      credit?: number;
      toolName?: string;
    };

export async function consumeProToolApi(
  auth: AuthHeadersInput,
  toolSlug: string
): Promise<UseProToolResult> {
  const res = await fetch('/api/tools/use', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify({ toolSlug }),
  });
  const data = (await res.json()) as UseProToolResult;
  if (res.status === 409 && data && data.ok === false) {
    return data;
  }
  if (!res.ok) {
    return {
      ok: false,
      code: (data as { code?: string })?.code || 'ERROR',
      error: (data as { error?: string })?.error || 'Failed to process tool usage',
    };
  }
  return data;
}

export async function fetchAdminPayments(auth: AuthHeadersInput): Promise<AdminPaymentsResponse> {
  const res = await fetch('/api/admin/payments', {
    headers: buildHeaders(auth),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to load admin payments');
  }
  return data as AdminPaymentsResponse;
}

export async function markAdminAlertsReadApi(
  auth: AuthHeadersInput,
  alertIds?: string[]
): Promise<{ ok: true; unreadAlertsCount: number }> {
  const res = await fetch('/api/admin/alerts/read', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify({ alertIds }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to mark alerts read');
  }
  return data as { ok: true; unreadAlertsCount: number };
}
