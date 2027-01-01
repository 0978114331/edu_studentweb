export type PaymentMethod = 'ABA Pay' | 'KHQR' | 'Wing' | 'Visa';

export interface WalletUser {
  userId: string;
  accountName: string;
  email: string;
  credit: number;
  balance: number;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  unlockedTools?: string[];
  toolTrialUsage?: Record<string, number>;
  creditExpiresAt?: string | null;
  creditsExpired?: boolean;
  expiredCreditAmount?: number;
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
  tran_id?: string;
  uniquePaymentId: string;
  amountUsd: number;
  currency?: 'USD' | 'KHR';
  provider?: 'payway' | 'bakong' | 'sandbox';
  qr_string?: string | null;
  checkout_url?: string | null;
  qr_md5?: string | null;
  expires_at?: string | null;
  gatewayConfigured?: boolean;
  missingEnvVars?: string[];
  gatewayMessage?: string | null;
  credits: number;
  method: PaymentMethod;
  status: 'pending' | 'verifying_manual' | 'paid' | 'credited' | 'failed' | 'expired';
  case_id?: string | null;
  reference_code?: string | null;
  createdAt: string;
}

export interface PaymentStatusResponse {
  ok: boolean;
  code: string;
  diagnosticCode?:
    | 'PENDING'
    | 'NOT_FOUND'
    | 'RECORD_NOT_FOUND'
    | 'BAKONG_NOT_FOUND'
    | 'AMOUNT_MISMATCH'
    | 'CURRENCY_MISMATCH'
    | 'RECIPIENT_MISMATCH'
    | 'ALREADY_CREDITED'
    | 'PAID'
    | 'FAILED'
    | 'EXPIRED'
    | 'GATEWAY_NOT_CONFIGURED'
    | string;
  status?: 'PENDING' | 'VERIFYING_MANUAL' | 'PAID' | 'CREDITED' | 'PARTIAL' | 'UNDER_REVIEW' | 'FAILED' | 'EXPIRED' | number;
  paymentStatus: 'PENDING' | 'PAID' | 'PARTIAL' | 'UNDER_REVIEW' | 'FAILED' | 'EXPIRED';
  canonicalStatus?: 'PENDING' | 'VERIFYING_MANUAL' | 'CREDITED' | 'PARTIAL' | 'UNDER_REVIEW' | 'FAILED' | 'EXPIRED' | string;
  verifiedBy?: string | null;
  retryOrManual?: boolean;
  guidance?: string | null;
  case_id?: string | null;
  has_receipt_image?: boolean;
  rejectedReason?: string | null;
  referenceCode?: string | null;
  credited?: boolean;
  alreadyProcessed?: boolean;
  missingEnvVars?: string[];
  tran_id?: string;
  md5?: string | null;
  message?: string;
  error?: string;
  verificationError?: string | null;
  unavailable?: boolean;
  retryAfterMs?: number;
  mismatchReason?: 'amount_mismatch' | 'currency_mismatch' | 'recipient_mismatch' | null;
  balance?: number;
  balanceUsd?: number;
  credit?: number;
  credits?: number;
  creditsAdded?: number;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
  paidAmountUsd?: number;
  expectedAmountUsd?: number;
  remainingAmountUsd?: number;
  excessAmountUsd?: number;
  payment?: PendingPayment;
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

export interface RecentPaymentUpdateItem {
  tranId: string;
  status: string;
  amountUsd: number;
  currency?: string;
  credits: number;
  verifiedBy?: string | null;
  rejectedReason?: string | null;
  manualCaseId?: string | null;
  updatedAt?: string | null;
  newBalance?: number;
  newCredit?: number;
}

export interface UserNotificationItem {
  id: string;
  userId: string;
  userEmail: string | null;
  userName: string | null;
  tranId: string | null;
  status: 'success' | 'failed' | 'info';
  amountUsd: number | null;
  currency: 'USD' | 'KHR';
  credits: number | null;
  title: string;
  message: string;
  verifiedBy: string | null;
  senderEmail: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface WalletSummaryResponse {
  user: WalletUser;
  balance: number;
  credit: number;
  creditExpiresAt?: string | null;
  creditsExpired?: boolean;
  expiredCreditAmount?: number;
  defaultCreditExpiryDays?: number;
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
  recentPaymentUpdates?: RecentPaymentUpdateItem[];
  unreadNotificationsCount?: number;
  recentNotifications?: UserNotificationItem[];
}

export interface AdminPaymentRow {
  id: string;
  uniquePaymentId: string;
  tran_id?: string;
  userId: string;
  userName: string;
  userEmail: string;
  amountUsd: number;
  currency?: 'USD' | 'KHR';
  provider?: 'sandbox' | 'bakong' | 'payway';
  qrMd5?: string | null;
  gatewayRef?: string | null;
  expiresAt?: string | null;
  isExpired?: boolean;
  credits: number;
  creditsExpected?: number;
  method: PaymentMethod;
  status: 'pending' | 'verifying_manual' | 'paid' | 'credited' | 'failed' | 'expired';
  verifiedBy?: string | null;
  rejectedReason?: string | null;
  adminNote?: string | null;
  manualCaseId?: string | null;
  referenceCode?: string | null;
  invoiceNumber?: string | null;
  billingCycle?: '1m' | '1y' | null;
  webhookStatus: string;
  webhookVerifiedAt: string | null;
  createdAt: string;
}

export interface AdminAlertRow {
  id: string;
  type: 'payment_success' | 'payment_failed' | 'webhook_duplicate' | 'manual_verification';
  paymentId: string;
  userId: string | null;
  userName: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface AdminManualCaseRow {
  caseId: string;
  tranId: string;
  userId: string;
  userName: string;
  userEmail: string;
  amountUsd: number;
  currency: 'USD' | 'KHR';
  credits: number;
  provider: 'sandbox' | 'bakong' | 'payway';
  referenceCode: string | null;
  receiptUrl: string | null;
  receiptImageData: string | null;
  receiptFileName: string | null;
  receiptMime: string | null;
  receiptSize: number | null;
  hasReceiptImage: boolean;
  notes: string | null;
  status: 'open' | 'approved' | 'rejected';
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectedReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPaymentsResponse {
  payments: AdminPaymentRow[];
  alerts: AdminAlertRow[];
  manualCases?: AdminManualCaseRow[];
  summary: {
    totalRevenueUsd: number;
    totalCreditsIssued: number;
    pendingCount: number;
    verifyingManualCount?: number;
    openManualCasesCount?: number;
    actionableCount?: number;
    expiredCount?: number;
    paidCount: number;
    failedCount: number;
    duplicateBlockedCount: number;
    unreadAlertsCount: number;
  };
  creditPerUsd: number;
}

export interface AdminPaymentRecordResponse {
  ok: boolean;
  payment: AdminPaymentRow | null;
  manualCase: AdminManualCaseRow | null;
  alerts: AdminAlertRow[];
  walletUser?: {
    userId: string;
    email: string;
    accountName: string;
    credit: number;
    balance: number;
    plan?: 'free' | 'pro';
    pro_expires_at?: string | null;
    creditExpiresAt?: string | null;
    pro_daily_limit?: number | null;
    role?: 'user' | 'teacher' | 'admin';
    updatedAt: string;
  } | null;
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

async function safeFetchJson<T>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{ res: Response; data: T | null; parseError: string | null }> {
  const res = await fetch(input, init);
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();

  if (!text) {
    return { res, data: null, parseError: null };
  }

  if (contentType.includes('application/json')) {
    try {
      return { res, data: JSON.parse(text) as T, parseError: null };
    } catch {
      return {
        res,
        data: null,
        parseError: `Invalid JSON response from server (HTTP ${res.status}).`,
      };
    }
  }

  try {
    return { res, data: JSON.parse(text) as T, parseError: null };
  } catch {
    return {
      res,
      data: null,
      parseError: `Server returned an unexpected response (HTTP ${res.status}). Please try again.`,
    };
  }
}

function extractApiError(
  data: unknown,
  parseError: string | null,
  fallback: string
): string {
  if (data && typeof data === 'object') {
    const obj = data as { error?: unknown; message?: unknown };
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error;
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message;
  }
  return parseError || fallback;
}

export async function fetchWalletTools(): Promise<{
  creditPerUsd: number;
  defaultCreditPerUsd?: number;
  defaultCreditExpiryDays?: number;
  tools: ServerToolItem[];
}> {
  const { res, data, parseError } = await safeFetchJson<{
    creditPerUsd: number;
    defaultCreditPerUsd?: number;
    defaultCreditExpiryDays?: number;
    tools: ServerToolItem[];
  }>('/api/wallet/tools');
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to load tool catalog'));
  }
  return data;
}

export async function fetchWalletMe(
  auth: AuthHeadersInput,
  page = 1,
  pageSize = 10,
  options?: { reconcile?: boolean }
): Promise<WalletSummaryResponse> {
  const reconcileQs = options?.reconcile === false ? '&reconcile=false' : '';
  const { res, data, parseError } = await safeFetchJson<WalletSummaryResponse>(
    `/api/wallet/me?page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}${reconcileQs}`,
    { cache: 'no-store', headers: buildHeaders(auth) }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to load wallet'));
  }
  return data;
}

export async function updateWalletSettings(
  auth: AuthHeadersInput,
  patch: Partial<Pick<WalletUser, 'accountName' | 'language' | 'theme' | 'notificationsEnabled'>>
): Promise<{ ok: true; user: WalletUser; balance: number; credit: number }> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    user: WalletUser;
    balance: number;
    credit: number;
  }>('/api/wallet/settings', {
    method: 'PATCH',
    headers: buildHeaders(auth),
    body: JSON.stringify(patch),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to save settings'));
  }
  return data;
}

export async function changeWalletPassword(
  auth: AuthHeadersInput,
  payload: { currentPassword: string; newPassword: string; confirmPassword: string }
): Promise<{ ok: true }> {
  const { res, data, parseError } = await safeFetchJson<{ ok: true }>('/api/wallet/change-password', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(payload),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to update password'));
  }
  return data;
}

export interface InitiatePaymentResponse {
  ok: true;
  tran_id: string;
  qr_string: string | null;
  checkout_url: string | null;
  qr_md5: string | null;
  amount: number;
  currency: 'USD' | 'KHR';
  provider: 'payway' | 'bakong' | 'sandbox';
  gatewayConfigured?: boolean;
  missingEnvVars?: string[];
  gatewayMessage?: string | null;
  status: 'PENDING';
  expires_at: string;
  payment: PendingPayment;
  creditPerUsd: number;
  sandboxAvailable: boolean;
  balance: number;
  credit: number;
}

export async function createTopUpPayment(
  auth: AuthHeadersInput,
  payload: {
    amountUsd: number;
    method: PaymentMethod;
    currency?: 'USD' | 'KHR';
    billingCycle?: '1m' | '1y';
  }
): Promise<InitiatePaymentResponse> {
  const { res, data, parseError } = await safeFetchJson<InitiatePaymentResponse>(
    '/api/payments/initiate',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify({
        amount: payload.amountUsd,
        amountUsd: payload.amountUsd,
        currency: payload.currency ?? 'USD',
        method: payload.method,
        ...(payload.billingCycle ? { billingCycle: payload.billingCycle } : {}),
      }),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to initiate payment'));
  }
  return data;
}

export async function fetchPaymentStatus(
  auth: AuthHeadersInput,
  tranId: string,
  md5?: string | null
): Promise<PaymentStatusResponse> {
  const params = new URLSearchParams();
  if (md5) params.set('md5', md5);
  params.set('_t', String(Date.now()));
  const { res, data, parseError } = await safeFetchJson<PaymentStatusResponse>(
    `/api/payments/status/${encodeURIComponent(tranId)}?${params.toString()}`,
    {
      cache: 'no-store',
      headers: {
        ...buildHeaders(auth),
        'Cache-Control': 'no-cache',
      },
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to check payment status'));
  }
  return data;
}

export async function checkBakongPaymentStatus(
  auth: AuthHeadersInput,
  payload: { md5?: string | null; tranId?: string | null }
): Promise<PaymentStatusResponse> {
  const { res, data, parseError } = await safeFetchJson<PaymentStatusResponse>(
    `/api/bakong/check-status?_t=${Date.now()}`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: {
        ...buildHeaders(auth),
        'Cache-Control': 'no-cache',
      },
      body: JSON.stringify({
        md5: payload.md5 ?? undefined,
        tranId: payload.tranId ?? undefined,
      }),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to check Bakong payment status'));
  }
  return data;
}

export async function verifyPaymentNow(
  auth: AuthHeadersInput,
  tranId: string,
  md5?: string | null
): Promise<PaymentStatusResponse> {
  const { res, data, parseError } = await safeFetchJson<PaymentStatusResponse>(
    `/api/payments/${encodeURIComponent(tranId)}/verify-now`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: {
        ...buildHeaders(auth),
        'Cache-Control': 'no-cache',
      },
      body: JSON.stringify({
        md5: md5 ?? undefined,
      }),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to verify payment'));
  }
  return data;
}

export async function submitManualVerification(
  auth: AuthHeadersInput,
  tranId: string,
  payload: {
    reference_code?: string;
    receipt_image_data?: string;
    receipt_file_name?: string;
    receipt_mime?: string;
    receipt_size?: number;
    receipt_url?: string;
    notes?: string;
  }
): Promise<PaymentStatusResponse> {
  const { res, data, parseError } = await safeFetchJson<PaymentStatusResponse>(
    `/api/payments/${encodeURIComponent(tranId)}/manual-verify`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: buildHeaders(auth),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to submit receipt verification'));
  }
  return data;
}

export async function verifySandboxPayment(
  auth: AuthHeadersInput,
  uniquePaymentId: string
): Promise<{
  ok: boolean;
  code: 'CREDITED' | 'FAILED_RECORDED' | 'DUPLICATE_BLOCKED' | string;
  paymentStatus?: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED';
  alreadyProcessed?: boolean;
  message: string;
  balance?: number;
  credit?: number;
  creditsAdded?: number;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: boolean;
    code: 'CREDITED' | 'FAILED_RECORDED' | 'DUPLICATE_BLOCKED' | string;
    paymentStatus?: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED';
    alreadyProcessed?: boolean;
    message: string;
    balance?: number;
    credit?: number;
    creditsAdded?: number;
  }>(`/api/payments/${encodeURIComponent(uniquePaymentId)}/verify-sandbox`, {
    method: 'POST',
    headers: buildHeaders(auth),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to verify payment'));
  }
  return data;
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
  const { res, data, parseError } = await safeFetchJson<UseProToolResult>('/api/tools/use', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify({ toolSlug }),
  });
  if (res.status === 409 && data && data.ok === false) {
    return data;
  }
  if (!res.ok || !data) {
    return {
      ok: false,
      code: (data as { code?: string } | null)?.code || 'ERROR',
      error: extractApiError(data, parseError, 'Failed to process tool usage'),
    };
  }
  return data;
}

export async function fetchAdminPayments(
  auth: AuthHeadersInput,
  options?: { reconcile?: boolean }
): Promise<AdminPaymentsResponse> {
  const qs = options?.reconcile === false ? '?reconcile=false' : '';
  const { res, data, parseError } = await safeFetchJson<AdminPaymentsResponse>(
    `/api/admin/payments${qs}`,
    {
      headers: buildHeaders(auth),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to load admin payments'));
  }
  return data;
}

export async function fetchAdminPaymentRecord(
  auth: AuthHeadersInput,
  params: {
    tranId?: string | null;
    caseId?: string | null;
    paymentId?: string | null;
    userId?: string | null;
  }
): Promise<AdminPaymentRecordResponse> {
  const sp = new URLSearchParams();
  if (params.tranId) sp.set('tranId', params.tranId);
  if (params.caseId) sp.set('caseId', params.caseId);
  if (params.paymentId) sp.set('paymentId', params.paymentId);
  if (params.userId) sp.set('userId', params.userId);
  const qs = sp.toString();
  const { res, data, parseError } = await safeFetchJson<AdminPaymentRecordResponse>(
    `/api/admin/payments/record${qs ? `?${qs}` : ''}`,
    {
      headers: buildHeaders(auth),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to load payment record'));
  }
  return data;
}

export interface AdminRecheckPaymentResponse {
  ok: boolean;
  code?: string;
  diagnosticCode?: string;
  paymentStatus?: 'PENDING' | 'PAID' | 'FAILED';
  alreadyProcessed?: boolean;
  tran_id?: string;
  md5?: string | null;
  message?: string;
  creditsAdded?: number;
  balance?: number;
  balanceUsd?: number;
  credit?: number;
  credits?: number;
}

export async function recheckAdminPayment(
  auth: AuthHeadersInput,
  payload: { tranId?: string; md5?: string | null }
): Promise<AdminRecheckPaymentResponse> {
  const { res, data, parseError } = await safeFetchJson<AdminRecheckPaymentResponse>(
    '/api/admin/payments/recheck',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify({
        tranId: payload.tranId || undefined,
        md5: payload.md5 || undefined,
      }),
    }
  );
  if (!data) {
    throw new Error(extractApiError(data, parseError, 'Failed to re-check payment status'));
  }
  if (!res.ok && !data.diagnosticCode && !data.code) {
    throw new Error(extractApiError(data, parseError, 'Failed to re-check payment status'));
  }
  return data;
}

export async function approveAdminManualCaseApi(
  auth: AuthHeadersInput,
  caseId: string
): Promise<{
  ok: true;
  caseId: string;
  tranId: string;
  creditsAdded: number;
  alreadyProcessed: boolean;
  credit?: number;
  balance?: number;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    caseId: string;
    tranId: string;
    creditsAdded: number;
    alreadyProcessed: boolean;
    credit?: number;
    balance?: number;
  }>(`/api/admin/manual-cases/${encodeURIComponent(caseId)}/approve`, {
    method: 'POST',
    headers: buildHeaders(auth),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to approve manual case'));
  }
  return data;
}

export async function rejectAdminManualCaseApi(
  auth: AuthHeadersInput,
  caseId: string,
  reason: string
): Promise<{ ok: true; caseId: string; tranId: string; reason: string }> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    caseId: string;
    tranId: string;
    reason: string;
  }>(`/api/admin/manual-cases/${encodeURIComponent(caseId)}/reject`, {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify({ reason }),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to reject manual case'));
  }
  return data;
}

export async function markAdminAlertsReadApi(
  auth: AuthHeadersInput,
  alertIds?: string[]
): Promise<{ ok: true; unreadAlertsCount: number }> {
  const { res, data, parseError } = await safeFetchJson<{ ok: true; unreadAlertsCount: number }>(
    '/api/admin/alerts/read',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify({ alertIds }),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to mark alerts read'));
  }
  return data;
}

export async function confirmAdminPaymentApi(
  auth: AuthHeadersInput,
  payload: {
    tranId: string;
    expectedAmountUsd?: number;
    adminMessage?: string;
    sendMessageToUser?: boolean;
    allowReconfirmFailed?: boolean;
  }
): Promise<{
  ok: true;
  tranId: string;
  alreadyProcessed: boolean;
  creditsAdded: number;
  balance: number;
  credit: number;
  notification?: UserNotificationItem | null;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    tranId: string;
    alreadyProcessed: boolean;
    creditsAdded: number;
    balance: number;
    credit: number;
    notification?: UserNotificationItem | null;
  }>('/api/admin/payments/confirm', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(payload),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to confirm payment'));
  }
  return data;
}

export async function confirmAdminPurchaseApi(
  auth: AuthHeadersInput,
  payload: {
    purchaseId?: string;
    invoiceNumber?: string | null;
  }
): Promise<{
  ok: true;
  purchaseId: string;
  userId: string;
  creditsAdded: number;
  newBalance: number;
  newCredit: number;
  plan: 'free' | 'pro';
  proExpiresAt: string | null;
  alreadyProcessed: boolean;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    purchaseId: string;
    userId: string;
    creditsAdded: number;
    newBalance: number;
    newCredit: number;
    plan: 'free' | 'pro';
    proExpiresAt: string | null;
    alreadyProcessed: boolean;
  }>('/api/admin/purchases/confirm', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(payload),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to confirm purchase'));
  }
  return data;
}

export async function rejectAdminPaymentApi(
  auth: AuthHeadersInput,
  payload: {
    tranId: string;
    reason: string;
    adminMessage?: string;
    sendMessageToUser?: boolean;
  }
): Promise<{
  ok: true;
  tranId: string;
  reason: string;
  notification?: UserNotificationItem | null;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    tranId: string;
    reason: string;
    notification?: UserNotificationItem | null;
  }>('/api/admin/payments/reject', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(payload),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to reject payment'));
  }
  return data;
}

export async function notifyAdminPaymentUserApi(
  auth: AuthHeadersInput,
  payload: {
    userId?: string;
    userEmail?: string;
    tranId?: string;
    status?: 'success' | 'failed' | 'info';
    amountUsd?: number;
    currency?: 'USD' | 'KHR';
    credits?: number;
    title?: string;
    message: string;
  }
): Promise<{
  ok: true;
  notification: UserNotificationItem;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    notification: UserNotificationItem;
  }>('/api/admin/payments/notify-user', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(payload),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to send message to user'));
  }
  return data;
}

export async function fetchUserTelegramNotifications(
  auth: AuthHeadersInput
): Promise<{
  ok: true;
  notifications: UserNotificationItem[];
  unreadCount: number;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    notifications: UserNotificationItem[];
    unreadCount: number;
  }>('/api/telegram/user-notifications', {
    cache: 'no-store',
    headers: buildHeaders(auth),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to load Telegram bot notifications'));
  }
  return data;
}

export async function markUserTelegramNotificationsRead(
  auth: AuthHeadersInput,
  notificationIds?: string[]
): Promise<{ ok: true; unreadCount: number }> {
  const { res, data, parseError } = await safeFetchJson<{ ok: true; unreadCount: number }>(
    '/api/telegram/user-notifications/read',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify({ notificationIds }),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to mark notifications read'));
  }
  return data;
}

export async function updateAdminPaymentApi(
  auth: AuthHeadersInput,
  payload: {
    tranId: string;
    amountUsd?: number;
    credits?: number;
    status?: AdminPaymentRow['status'];
    method?: PaymentMethod;
    userEmail?: string;
    userName?: string;
    notes?: string | null;
  }
): Promise<{
  ok: true;
  tranId: string;
  creditDeltaApplied: number;
  userCredit: number | null;
  userBalance: number | null;
  payment: AdminPaymentRow;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    tranId: string;
    creditDeltaApplied: number;
    userCredit: number | null;
    userBalance: number | null;
    payment: AdminPaymentRow;
  }>('/api/admin/payments/update', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(payload),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to update payment record'));
  }
  return data;
}

export async function deleteAdminPaymentsApi(
  auth: AuthHeadersInput,
  ids: string[]
): Promise<{ ok: true; deletedCount: number; deletedIds: string[] }> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    deletedCount: number;
    deletedIds: string[];
  }>('/api/admin/payments/delete', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify({ ids }),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to delete payment records'));
  }
  return data;
}

export async function deleteAdminPurchasesApi(
  auth: AuthHeadersInput,
  ids: string[]
): Promise<{ ok: true; deletedCount: number; deletedIds: string[] }> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    deletedCount: number;
    deletedIds: string[];
  }>('/api/admin/purchases/delete', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify({ ids }),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to delete purchase records'));
  }
  return data;
}

export interface BankReceivingInfo {
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  bakongAccountId: string;
  note: string;
  updatedAt: string;
}

export async function fetchBankReceivingInfo(): Promise<BankReceivingInfo> {
  const { res, data, parseError } = await safeFetchJson<{ ok: true; bankInfo: BankReceivingInfo }>(
    '/api/wallet/bank-info'
  );
  if (!res.ok || !data?.bankInfo) {
    throw new Error(extractApiError(data, parseError, 'Failed to load bank details'));
  }
  return data.bankInfo;
}

export async function saveAdminBankReceivingInfo(
  auth: AuthHeadersInput,
  payload: Omit<BankReceivingInfo, 'updatedAt'>
): Promise<BankReceivingInfo> {
  const { res, data, parseError } = await safeFetchJson<{ ok: true; bankInfo: BankReceivingInfo }>(
    '/api/admin/bank-info',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok || !data?.bankInfo) {
    throw new Error(extractApiError(data, parseError, 'Failed to save bank details'));
  }
  return data.bankInfo;
}

export interface AdminUserWalletItem {
  userId: string;
  email: string;
  accountName: string;
  credit: number;
  balance: number;
  creditExpiresAt?: string | null;
  creditsExpired?: boolean;
  plan?: 'free' | 'pro';
  pro_expires_at?: string | null;
  pro_daily_limit?: number | null;
  role?: 'user' | 'teacher' | 'admin';
  totalPurchasedUsd?: number;
  purchasesCount?: number;
  updatedAt: string;
}

export interface AdminUserWalletsResponse {
  ok: true;
  creditPerUsd: number;
  defaultCreditExpiryDays?: number;
  users: AdminUserWalletItem[];
}

export async function fetchAdminUserWallets(
  auth: AuthHeadersInput
): Promise<AdminUserWalletsResponse> {
  const { res, data, parseError } = await safeFetchJson<AdminUserWalletsResponse>(
    '/api/admin/users/wallets',
    {
      cache: 'no-store',
      headers: buildHeaders(auth),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to load user wallets'));
  }
  return data;
}

export interface AdminManageUserPayload {
  userId?: string;
  email?: string;
  fullName?: string;
  creditMode?: 'none' | 'add' | 'set';
  creditAmount?: number;
  preserveUsd?: boolean;
  creditExpiresAt?: string | null;
  creditExpiryMode?: 'default' | 'custom' | 'none' | 'keep';
  plan?: 'free' | 'pro';
  proDuration?: 'none' | '1m' | '1y' | 'permanent' | 'clear' | 'custom';
  proExpiresAt?: string | null;
  proDailyLimit?: number | null;
  role?: 'user' | 'teacher' | 'admin';
  note?: string;
}

export interface AdminManageUserResponse {
  ok: true;
  creditPerUsd: number;
  creditDelta: number;
  user: AdminUserWalletItem;
  transaction: WalletTransaction | null;
}

export async function adminManageUserProAndCredits(
  auth: AuthHeadersInput,
  payload: AdminManageUserPayload
): Promise<AdminManageUserResponse> {
  const { res, data, parseError } = await safeFetchJson<AdminManageUserResponse>(
    '/api/admin/users/manage',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to update user Pro plan & credits'));
  }
  return data;
}

export interface AdminCreditRateResponse {
  ok: true;
  creditPerUsd: number;
  defaultCreditPerUsd: number;
  isCustomRate: boolean;
}

export async function updateAdminCreditRate(
  auth: AuthHeadersInput,
  creditPerUsd: number | null
): Promise<AdminCreditRateResponse> {
  const { res, data, parseError } = await safeFetchJson<AdminCreditRateResponse>(
    '/api/admin/wallet/rate',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify(creditPerUsd === null ? { reset: true } : { creditPerUsd }),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to update credit exchange rate'));
  }
  return data;
}

export interface AdminCreditExpiryResponse {
  ok: true;
  defaultCreditExpiryDays: number;
  systemDefaultCreditExpiryDays: number;
}

export async function updateAdminCreditExpiry(
  auth: AuthHeadersInput,
  defaultCreditExpiryDays: number | null
): Promise<AdminCreditExpiryResponse> {
  const { res, data, parseError } = await safeFetchJson<AdminCreditExpiryResponse>(
    '/api/admin/wallet/expiry',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify(
        defaultCreditExpiryDays === null ? { reset: true } : { defaultCreditExpiryDays }
      ),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to update credit expiry policy'));
  }
  return data;
}

export interface AdminCreditGrantItem {
  id: string;
  userId: string;
  email: string;
  accountName: string;
  type: 'admin_adjust' | 'topup';
  description: string;
  creditDelta: number;
  amountUsd: number | null;
  createdAt: string;
  currentUserCredit: number;
  currentUserBalance: number;
}

export interface AdminCreditGrantsResponse {
  ok: true;
  creditPerUsd: number;
  grants: AdminCreditGrantItem[];
}

export async function fetchAdminCreditGrants(
  auth: AuthHeadersInput,
  limit = 120
): Promise<AdminCreditGrantsResponse> {
  const { res, data, parseError } = await safeFetchJson<AdminCreditGrantsResponse>(
    `/api/admin/users/credit-grants?limit=${encodeURIComponent(String(limit))}`,
    {
      cache: 'no-store',
      headers: buildHeaders(auth),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to load credit grant history'));
  }
  return data;
}

export interface DeleteAdminCreditGrantResponse {
  ok: true;
  deletedTransactionId: string;
  reversedCreditDelta: number;
  user: AdminUserWalletItem;
}

export async function deleteAdminCreditGrantApi(
  auth: AuthHeadersInput,
  payload: {
    transactionId: string;
    userId?: string;
    createdAt?: string;
    creditDelta?: number;
  }
): Promise<DeleteAdminCreditGrantResponse> {
  const { res, data, parseError } = await safeFetchJson<DeleteAdminCreditGrantResponse>(
    '/api/admin/users/credit-grants/delete',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to reverse mistaken credit grant'));
  }
  return data;
}

export interface DeleteAdminUserResponse {
  ok: true;
  deletedUserId: string;
  deletedEmail: string;
  supabaseDeleted: boolean;
}

export async function deleteAdminUserApi(
  auth: AuthHeadersInput,
  payload: { userId: string; email?: string }
): Promise<DeleteAdminUserResponse> {
  const { res, data, parseError } = await safeFetchJson<DeleteAdminUserResponse>(
    '/api/admin/users/delete',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to delete user'));
  }
  return data;
}

export async function saveAdminPaymentOverrideApi(
  auth: AuthHeadersInput,
  payload: {
    id: string;
    amount?: number;
    status?: 'pending' | 'completed' | 'failed';
    payment_method?: string;
    created_at?: string;
    expires_at?: string | null;
    note?: string | null;
    invoice_number?: string | null;
  }
): Promise<{ ok: boolean }> {
  const mappedStatus =
    payload.status === 'completed' ? 'credited' : payload.status === 'failed' ? 'failed' : payload.status;
  const { res } = await safeFetchJson<{ ok: boolean }>(
    `/api/admin/payments/${encodeURIComponent(payload.id)}`,
    {
      method: 'PATCH',
      headers: buildHeaders(auth),
      body: JSON.stringify({
        amountUsd: payload.amount,
        status: mappedStatus,
        method: payload.payment_method,
        notes: payload.note ?? undefined,
        invoiceNumber: payload.invoice_number ?? undefined,
        expiresAt: payload.expires_at ?? undefined,
        createdAt: payload.created_at ?? undefined,
      }),
    }
  );
  return { ok: res.ok };
}
