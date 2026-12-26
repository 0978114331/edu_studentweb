export type PaymentMethod = 'ABA Pay' | 'KHQR' | 'Wing' | 'Visa';

export interface WalletUser {
  userId: string;
  accountName: string;
  email: string;
  credit: number;
  balance: number;
  plan?: 'free' | 'pro';
  proExpiresAt?: string | null;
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
  planId?: 'pro' | null;
  toolSlug?: string | null;
  case_id?: string | null;
  reference_code?: string | null;
  createdAt: string;
}

export interface PaymentStatusResponse {
  ok: boolean;
  code: string;
  diagnosticCode?:
    | 'PENDING'
    | 'VERIFYING_MANUAL'
    | 'NOT_FOUND'
    | 'RECORD_NOT_FOUND'
    | 'BAKONG_NOT_FOUND'
    | 'PARTIAL_PAYMENT'
    | 'OVERPAYMENT_REVIEW'
    | 'AMOUNT_MISMATCH'
    | 'CURRENCY_MISMATCH'
    | 'RECIPIENT_MISMATCH'
    | 'ALREADY_CREDITED'
    | 'PAID'
    | 'FAILED'
    | 'EXPIRED'
    | 'GATEWAY_NOT_CONFIGURED'
    | string;
  canonicalStatus?: 'PENDING' | 'VERIFYING_MANUAL' | 'PAID' | 'CREDITED' | 'FAILED' | 'EXPIRED';
  status?:
    | 'PENDING'
    | 'VERIFYING_MANUAL'
    | 'PAID'
    | 'CREDITED'
    | 'FAILED'
    | 'EXPIRED'
    | 'PARTIAL'
    | 'UNDER_REVIEW'
    | number;
  paymentStatus:
    | 'PENDING'
    | 'VERIFYING_MANUAL'
    | 'PAID'
    | 'CREDITED'
    | 'FAILED'
    | 'EXPIRED'
    | 'PARTIAL'
    | 'UNDER_REVIEW';
  credited?: boolean;
  alreadyProcessed?: boolean;
  missingEnvVars?: string[];
  tran_id?: string;
  md5?: string | null;
  verifiedBy?: string | null;
  referenceCode?: string | null;
  case_id?: string | null;
  caseId?: string | null;
  has_receipt_image?: boolean;
  rejectedReason?: string | null;
  retryOrManual?: boolean;
  guidance?: string | null;
  message?: string;
  error?: string;
  verificationError?: string | null;
  paidAmountUsd?: number;
  expectedAmountUsd?: number;
  remainingAmountUsd?: number;
  excessAmountUsd?: number;
  mismatchReason?:
    | 'underpayment'
    | 'overpayment'
    | 'amount_mismatch'
    | 'currency_mismatch'
    | 'recipient_mismatch'
    | null;
  balance?: number;
  balanceUsd?: number;
  credit?: number;
  credits?: number;
  creditsAdded?: number;
  plan?: 'free' | 'pro';
  unlockedPlan?: 'pro';
  proExpiresAt?: string | null;
  unlockedToolSlug?: string;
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

export interface WalletInboxMessage {
  id: string;
  userId: string;
  userEmail: string;
  category: 'payment' | 'admin_credit' | 'low_credit' | 'expiry_warning' | 'system';
  titleKm: string;
  titleEn: string;
  messageKm: string;
  messageEn: string;
  amountUsd?: number | null;
  creditsDelta?: number | null;
  creditsAfter?: number | null;
  plan?: 'free' | 'pro' | null;
  expiresAt?: string | null;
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
  recentPaymentUpdates?: Array<{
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
  }>;
  inboxMessages?: WalletInboxMessage[];
  unreadInboxCount?: number;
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
  referenceCode?: string | null;
  manualCaseId?: string | null;
  billingCycle?: '1m' | '1y' | null;
  planId?: 'pro' | null;
  toolSlug?: string | null;
  webhookStatus: string;
  webhookVerifiedAt: string | null;
  invoiceNumber?: string | null;
  adminNote?: string | null;
  createdAt: string;
  updatedAt?: string;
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
  provider: string;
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
  reviewedChannel?: string | null;
  reviewedAt: string | null;
  rejectedReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AdminManualCaseItem = AdminManualCaseRow;

export interface UserNotificationItem {
  id: string;
  userId: string;
  userEmail: string;
  userName?: string | null;
  tranId: string | null;
  status: 'success' | 'failed' | 'info';
  amountUsd: number | null;
  currency: 'USD' | 'KHR';
  credits: number;
  title: string;
  message: string;
  senderEmail?: string | null;
  verifiedBy?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface AdminPaymentsResponse {
  payments: AdminPaymentRow[];
  alerts: AdminAlertRow[];
  manualCases?: AdminManualCaseRow[];
  adminActionLogs?: Array<{
    id: string;
    action: string;
    tranId: string | null;
    caseId: string | null;
    userId: string | null;
    actor: string;
    channel: string;
    reason?: string | null;
    amountUsd?: number | null;
    creditsAdded?: number;
    message?: string | null;
    createdAt: string;
  }>;
  summary: {
    totalRevenueUsd: number;
    totalCreditsIssued: number;
    pendingCount: number;
    verifyingManualCount?: number;
    expiredCount?: number;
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
  const qs = options?.reconcile === false ? '&reconcile=false' : '';
  const { res, data, parseError } = await safeFetchJson<WalletSummaryResponse>(
    `/api/wallet/me?page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}${qs}`,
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
      body: JSON.stringify(md5 ? { md5 } : {}),
    }
  );
  if (!data) {
    throw new Error(extractApiError(data, parseError, 'Failed to verify payment'));
  }
  if (!res.ok && !data.diagnosticCode && !data.code) {
    throw new Error(extractApiError(data, parseError, 'Failed to verify payment'));
  }
  return data;
}

export async function submitManualVerification(
  auth: AuthHeadersInput,
  tranId: string,
  payload: {
    reference_code?: string;
    referenceCode?: string;
    receipt_url?: string;
    receiptUrl?: string;
    receipt_image_data?: string;
    receiptImageData?: string;
    receipt_file_name?: string;
    receiptFileName?: string;
    receipt_mime?: string;
    receiptMimeType?: string;
    receipt_size?: number;
    receiptSizeBytes?: number;
    notes?: string;
  }
): Promise<PaymentStatusResponse> {
  const { res, data, parseError } = await safeFetchJson<PaymentStatusResponse>(
    `/api/payments/${encodeURIComponent(tranId)}/manual-verify`,
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to submit manual verification'));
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
  totalPurchasedUsd?: number;
  purchasesCount?: number;
  plan?: 'free' | 'pro';
  pro_expires_at?: string | null;
  pro_daily_limit?: number | null;
  role?: 'user' | 'teacher' | 'admin';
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

export interface AdminCreditGrantItem {
  id: string;
  userId: string;
  email: string;
  accountName: string;
  type: 'topup' | 'admin_adjust' | string;
  description: string;
  creditDelta: number;
  amountUsd: number | null;
  currentUserCredit?: number;
  createdAt: string;
}

export async function fetchAdminCreditGrants(
  auth: AuthHeadersInput,
  limit = 120
): Promise<{ ok: true; grants: AdminCreditGrantItem[] }> {
  const safeLimit = Math.max(1, Math.min(300, Math.floor(Number(limit) || 120)));
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    grants: AdminCreditGrantItem[];
  }>(`/api/admin/users/credit-grants?limit=${encodeURIComponent(safeLimit)}`, {
    cache: 'no-store',
    headers: buildHeaders(auth),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to load credit grant history'));
  }
  return data;
}

export async function deleteAdminCreditGrantApi(
  auth: AuthHeadersInput,
  payload: {
    transactionId: string;
    userId?: string;
    createdAt?: string;
    creditDelta?: number;
  }
): Promise<{
  ok: true;
  reversedDelta: number;
  user: AdminUserWalletItem;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    reversedDelta: number;
    user: AdminUserWalletItem;
  }>('/api/admin/users/credit-grants/delete', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(payload),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to reverse credit grant'));
  }
  return data;
}

export async function deleteAdminUserApi(
  auth: AuthHeadersInput,
  payload: { userId?: string; email?: string | null }
): Promise<{ ok: true; deletedUserId: string; deletedEmail: string }> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    deletedUserId: string;
    deletedEmail: string;
  }>('/api/admin/users/delete', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify({
      userId: payload.userId || undefined,
      email: payload.email || undefined,
    }),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to delete user account'));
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

export async function markWalletInboxRead(
  auth: AuthHeadersInput,
  messageIds?: string[]
): Promise<{ ok: true; unreadInboxCount: number }> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    unreadInboxCount: number;
  }>('/api/wallet/inbox/read', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(
      messageIds && messageIds.length > 0 ? { messageIds } : {}
    ),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to mark inbox messages read'));
  }
  return data;
}

export async function notifyClientVisaPurchase(
  auth: AuthHeadersInput,
  payload: {
    purchaseId: string;
    invoiceNumber?: string | null;
    email?: string | null;
    amountUsd: number;
    method?: string;
    itemName?: string | null;
    creditsAdded?: number;
    expiresAt?: string | null;
    billingCycle?: '1m' | '1y' | null;
  }
): Promise<{ ok: true; inboxMessage: WalletInboxMessage | null }> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    inboxMessage: WalletInboxMessage | null;
  }>('/api/wallet/notify-purchase', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(payload),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to record purchase notification'));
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
  alreadyProcessed?: boolean;
  creditsAdded: number;
  balance?: number;
  credit?: number;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    caseId: string;
    tranId: string;
    alreadyProcessed?: boolean;
    creditsAdded: number;
    balance?: number;
    credit?: number;
  }>(`/api/admin/manual-cases/${encodeURIComponent(caseId)}/approve`, {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify({}),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to approve manual verification case'));
  }
  return data;
}

export async function rejectAdminManualCaseApi(
  auth: AuthHeadersInput,
  caseId: string,
  reason: string
): Promise<{
  ok: true;
  caseId: string;
  tranId: string;
  reason: string;
}> {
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
    throw new Error(extractApiError(data, parseError, 'Failed to reject manual verification case'));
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
  }
): Promise<{
  ok: true;
  tranId: string;
  paymentStatus: string;
  creditsAdded: number;
  balance?: number;
  credit?: number;
  alreadyProcessed?: boolean;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    tranId: string;
    paymentStatus: string;
    creditsAdded: number;
    balance?: number;
    credit?: number;
    alreadyProcessed?: boolean;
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
  paymentStatus: string;
  reason: string;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    tranId: string;
    paymentStatus: string;
    reason: string;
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
    amountUsd?: number | null;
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
    throw new Error(extractApiError(data, parseError, 'Failed to send user notification'));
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
  }>('/api/telegram/notifications', {
    cache: 'no-store',
    headers: buildHeaders(auth),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to load user notifications'));
  }
  return data;
}

export async function markUserTelegramNotificationsRead(
  auth: AuthHeadersInput,
  notificationIds?: string[]
): Promise<{
  ok: true;
  unreadCount: number;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    unreadCount: number;
  }>('/api/telegram/notifications/read', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify(
      notificationIds && notificationIds.length > 0 ? { notificationIds } : {}
    ),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to mark notifications read'));
  }
  return data;
}

export async function saveAdminPaymentOverrideApi(
  auth: AuthHeadersInput,
  payload: {
    id: string;
    amount?: number;
    status?: string;
    payment_method?: string;
    created_at?: string;
    expires_at?: string | null;
    note?: string | null;
    invoice_number?: string | null;
  }
): Promise<{ ok: true; updatedLocal: boolean }> {
  const { res, data, parseError } = await safeFetchJson<{ ok: true; updatedLocal: boolean }>(
    '/api/admin/payments/override',
    {
      method: 'POST',
      headers: buildHeaders(auth),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to save invoice override'));
  }
  return data;
}

export interface UserTelegramLinkStatus {
  ok: true;
  linked: boolean;
  chatIdMask: string | null;
  botUsername: string;
  deepLink: string;
}

export async function fetchUserTelegramLinkStatus(
  auth: AuthHeadersInput
): Promise<UserTelegramLinkStatus> {
  const { res, data, parseError } = await safeFetchJson<UserTelegramLinkStatus>(
    '/api/telegram/link',
    {
      cache: 'no-store',
      headers: buildHeaders(auth),
    }
  );
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to load Telegram link status'));
  }
  return data;
}

export async function saveUserTelegramLink(
  auth: AuthHeadersInput,
  chatId: string
): Promise<{
  ok: true;
  linked: boolean;
  chatIdMask: string | null;
  botUsername: string;
  deepLink: string;
}> {
  const { res, data, parseError } = await safeFetchJson<{
    ok: true;
    linked: boolean;
    chatIdMask: string | null;
    botUsername: string;
    deepLink: string;
  }>('/api/telegram/link', {
    method: 'POST',
    headers: buildHeaders(auth),
    body: JSON.stringify({ chatId }),
  });
  if (!res.ok || !data) {
    throw new Error(extractApiError(data, parseError, 'Failed to link Telegram Chat ID'));
  }
  return data;
}
