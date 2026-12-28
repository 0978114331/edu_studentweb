import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  Coins,
  DollarSign,
  Eye,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import {
  confirmAdminPaymentApi,
  deleteAdminPaymentsApi,
  fetchAdminPaymentRecord,
  fetchAdminPayments,
  markAdminAlertsReadApi,
  recheckAdminPayment,
  type AdminAlertRow,
  type AdminPaymentRow,
  type AdminPaymentsResponse,
} from '@/lib/walletApi';
import {
  mergeAdminPaymentRecord,
  removeAdminPaymentsInState,
  removeUserFromAdminPaymentsState,
} from '@/lib/adminPaymentIncremental';
import { subscribePaymentEventsStream } from '@/lib/paymentRealtimeClient';
import BankReceivingCard from '@/components/BankReceivingCard';

const CHIME_STORAGE_KEY = 'edu-admin-payment-chime';

function readInitialChimeEnabled(): boolean {
  try {
    const saved = window.localStorage.getItem(CHIME_STORAGE_KEY);
    if (saved === 'off' || saved === 'false') return false;
    if (saved === 'on' || saved === 'true') return true;
  } catch {
    // Ignore storage access errors
  }
  return true;
}

function playPaymentChime(audioCtxRef: React.MutableRefObject<AudioContext | null>): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = audioCtxRef.current ?? new AudioCtx();
    audioCtxRef.current = ctx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    const now = ctx.currentTime;
    const notes = [
      { freq: 659.25, start: 0, duration: 0.14 },
      { freq: 880.0, start: 0.13, duration: 0.24 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.09, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }
  } catch {
    // Audio notifications are optional and must never interrupt settlement or UI
  }
}

interface UseAdminPaymentsOptions {
  enablePolling?: boolean;
  onNewPaymentIds?: (newIds: string[]) => void;
}

function useAdminPaymentsData(options?: UseAdminPaymentsOptions) {
  const { session } = useAuth();
  const [data, setData] = useState<AdminPaymentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);
  const onNewPaymentIdsRef = useRef(options?.onNewPaymentIds);
  onNewPaymentIdsRef.current = options?.onNewPaymentIds;

  const load = useCallback(
    async (opts?: { silent?: boolean; reconcile?: boolean }) => {
      if (!session?.access_token) return;
      if (!opts?.silent) setLoading(true);
      if (!opts?.silent) setError(null);
      try {
        const res = await fetchAdminPayments(
          { accessToken: session.access_token },
          { reconcile: opts?.reconcile !== false }
        );
        const currentIds = res.payments.map((p) => p.uniquePaymentId || p.id);
        if (!initializedRef.current) {
          seenIdsRef.current = new Set(currentIds);
          initializedRef.current = true;
        } else {
          const freshIds: string[] = [];
          for (const id of currentIds) {
            if (!seenIdsRef.current.has(id)) {
              seenIdsRef.current.add(id);
              freshIds.push(id);
            }
          }
          if (freshIds.length > 0) {
            onNewPaymentIdsRef.current?.(freshIds);
          }
        }
        setData(res);
        setError(null);
      } catch (err) {
        if (!opts?.silent) {
          setError(err instanceof Error ? err.message : 'Unable to load payment audit data.');
        }
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [session?.access_token]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const syncSingleRecord = useCallback(
    async (params: { tranId?: string | null; caseId?: string | null; paymentId?: string | null; userId?: string | null }) => {
      if (!session?.access_token) return;
      if (!params.tranId && !params.caseId && !params.paymentId) return;
      try {
        const res = await fetchAdminPaymentRecord(
          { accessToken: session.access_token },
          params
        );
        if (!res.payment && !res.manualCase && (!res.alerts || res.alerts.length === 0)) {
          return;
        }
        const paymentKey = res.payment ? res.payment.uniquePaymentId || res.payment.id : null;
        if (paymentKey && initializedRef.current && !seenIdsRef.current.has(paymentKey)) {
          seenIdsRef.current.add(paymentKey);
          onNewPaymentIdsRef.current?.([paymentKey]);
        }
        setData((prev) => {
          if (!prev) return prev;
          return mergeAdminPaymentRecord(prev, {
            payment: res.payment,
            manualCase: res.manualCase,
            alerts: res.alerts,
          });
        });
      } catch {
        // Keep current state intact on transient lookup hiccup
      }
    },
    [session?.access_token]
  );

  useEffect(() => {
    if (!options?.enablePolling || !session?.access_token) return;
    return subscribePaymentEventsStream({
      accessToken: session.access_token,
      userEmail: session.user?.email ?? null,
      userId: session.user?.id ?? null,
      isAdmin: true,
      onEvent: (evt) => {
        if (evt.type === 'user_deleted' && typeof evt.userId === 'string') {
          const deletedUid = evt.userId;
          setData((prev) => (prev ? removeUserFromAdminPaymentsState(prev, deletedUid) : prev));
          return;
        }
        if (
          evt.type === 'payments_updated' &&
          (evt.action === 'deleted' || evt.action === 'purchases_deleted')
        ) {
          const ids = Array.isArray(evt.ids) ? evt.ids.map((v) => String(v)) : [];
          const keys = [typeof evt.tranId === 'string' ? evt.tranId : '', ...ids].filter(Boolean);
          if (keys.length > 0) {
            setData((prev) => (prev ? removeAdminPaymentsInState(prev, keys) : prev));
          }
          return;
        }
        if (
          evt.type === 'pending_purchase_created' ||
          evt.type === 'manual_case_created' ||
          evt.type === 'manual_case_resolved' ||
          evt.type === 'payment_approved' ||
          evt.type === 'payment_rejected' ||
          evt.type === 'payments_updated'
        ) {
          void syncSingleRecord({
            tranId: typeof evt.tranId === 'string' ? evt.tranId : null,
            caseId: typeof evt.caseId === 'string' ? evt.caseId : null,
            userId: typeof evt.userId === 'string' ? evt.userId : null,
          });
        }
      },
    });
  }, [options?.enablePolling, session?.access_token, session?.user?.email, session?.user?.id, syncSingleRecord]);

  const markAllRead = useCallback(async () => {
    if (!session?.access_token) return;
    try {
      await markAdminAlertsReadApi({ accessToken: session.access_token });
      setData((prev) =>
        prev
          ? {
              ...prev,
              alerts: prev.alerts.map((a) => ({ ...a, isRead: true })),
              summary: { ...prev.summary, unreadAlertsCount: 0 },
            }
          : prev
      );
    } catch {
      // Keep UI responsive without throwing
    }
  }, [session?.access_token]);

  return {
    data,
    setData,
    loading,
    error,
    reload: () => void load({ silent: false, reconcile: true }),
    syncSingleRecord,
    markAllRead,
  };
}

function alertBadgeMeta(alert: AdminAlertRow, dict: ReturnType<typeof getDashboardDict>) {
  if (alert.message.startsWith('[UNDERPAYMENT]')) {
    return {
      label: dict.admin.alertPartial,
      className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      icon: AlertTriangle,
    };
  }
  if (alert.message.startsWith('[OVERPAYMENT_REVIEW]')) {
    return {
      label: dict.admin.alertReview,
      className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      icon: Clock,
    };
  }
  if (alert.message.startsWith('[UNMATCHED_PAYMENT]')) {
    return {
      label: dict.admin.alertUnmatched,
      className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
      icon: ShieldAlert,
    };
  }
  if (alert.type === 'payment_success') {
    return {
      label: dict.admin.alertSuccess,
      className: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      icon: CheckCircle2,
    };
  }
  if (alert.type === 'webhook_duplicate') {
    return {
      label: dict.admin.alertDuplicate,
      className: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
      icon: ShieldAlert,
    };
  }
  return {
    label: dict.admin.alertFailed,
    className: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
    icon: XCircle,
  };
}

function formatPaymentAmount(payment: AdminPaymentRow): { primary: string; secondary: string | null } {
  if (String(payment.currency || 'USD').toUpperCase() === 'KHR') {
    return {
      primary: `${payment.amountUsd.toLocaleString()} KHR`,
      secondary: `≈ $${(payment.amountUsd / 4000).toFixed(2)}`,
    };
  }
  return {
    primary: `$${payment.amountUsd.toFixed(2)}`,
    secondary: null,
  };
}

export function AdminPaymentAlertsBell({ onOpenAudit }: { onOpenAudit?: () => void }) {
  const { lang } = useLang();
  const dict = getDashboardDict(lang);
  const { data, reload, markAllRead } = useAdminPaymentsData({ enablePolling: true });
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const unreadCount = data?.summary?.unreadAlertsCount ?? 0;
  const alerts = data?.alerts ?? [];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          reload();
        }}
        aria-expanded={open}
        aria-label={dict.admin.alertsTitle}
        className="btn-outline relative !py-2 !px-3 text-xs"
      >
        <Bell className="h-4 w-4 text-amber-500" />
        <span className="hidden sm:inline">{dict.admin.alertsTitle}</span>
        {unreadCount > 0 && (
          <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label={dict.admin.alertsTitle}
          className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111A2E] sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                {dict.admin.alertsTitle}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {formatTemplate(dict.admin.unreadCount, { count: unreadCount })}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  {dict.admin.markAllRead}
                </button>
              )}
            </div>
          </div>

          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/70">
            {alerts.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {dict.admin.noAlerts}
              </p>
            ) : (
              alerts.slice(0, 15).map((alert) => {
                const meta = alertBadgeMeta(alert, dict);
                const Icon = meta.icon;
                return (
                  <div
                    key={alert.id}
                    className={`px-4 py-3 text-xs ${
                      alert.isRead ? 'opacity-75' : 'bg-sky-50/40 dark:bg-[#0088FF]/5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${meta.className}`}
                      >
                        <Icon className="h-3 w-3" />
                        {meta.label}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {alert.createdAt.replace('T', ' ').slice(0, 16)}
                      </span>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-700 dark:text-slate-200">
                      {alert.message}
                    </p>
                  </div>
                );
              })
            )}
          </div>

          {onOpenAudit && (
            <div className="border-t border-slate-200 p-2.5 text-center dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  onOpenAudit();
                  setOpen(false);
                }}
                className="w-full rounded-xl bg-[#0088FF] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#0286F9]"
              >
                {dict.admin.auditTitle}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface DiagnosticNotice {
  paymentId: string;
  code: string;
  message: string;
  tone: 'emerald' | 'amber' | 'sky' | 'rose';
}

export default function AdminPaymentsAuditPanel({
  showBankCard = true,
  adminCode,
}: {
  showBankCard?: boolean;
  adminCode?: string | null;
} = {}) {
  const { session, profile } = useAuth();
  const { lang } = useLang();
  const dict = getDashboardDict(lang);
  const isKm = lang === 'km';

  const [chimeEnabled, setChimeEnabled] = useState<boolean>(readInitialChimeEnabled);
  const chimeEnabledRef = useRef(chimeEnabled);
  chimeEnabledRef.current = chimeEnabled;
  const audioCtxRef = useRef<AudioContext | null>(null);

  const [recheckingId, setRecheckingId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unconfirmed' | 'paid' | 'expired' | 'failed'>('all');
  const [diagnostic, setDiagnostic] = useState<DiagnosticNotice | null>(null);
  const [selectedReceipt, setSelectedReceipt] = useState<AdminPaymentRow | null>(null);
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);
  const [deletingPayments, setDeletingPayments] = useState(false);
  const [deletingSinglePaymentId, setDeletingSinglePaymentId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deletedKeysRef = useRef<Set<string>>(new Set());

  const handleNewPaymentIds = useCallback((newIds: string[]) => {
    if (!chimeEnabledRef.current || newIds.length === 0) return;
    playPaymentChime(audioCtxRef);
  }, []);

  const { data, setData, loading, error, reload, syncSingleRecord, markAllRead } = useAdminPaymentsData({
    enablePolling: true,
    onNewPaymentIds: handleNewPaymentIds,
  });

  const toggleChime = () => {
    setChimeEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(CHIME_STORAGE_KEY, next ? 'on' : 'off');
      } catch {
        // Ignore storage write errors
      }
      if (next) {
        playPaymentChime(audioCtxRef);
      }
      return next;
    });
  };

  const handleRecheck = async (payment: AdminPaymentRow) => {
    if (!session?.access_token) return;
    const key = payment.uniquePaymentId || payment.id;
    setRecheckingId(key);
    setDiagnostic(null);
    try {
      const res = await recheckAdminPayment(
        { accessToken: session.access_token },
        { tranId: payment.tran_id || payment.uniquePaymentId, md5: payment.qrMd5 }
      );
      const diagCode = res.diagnosticCode || res.code || 'PENDING';
      const tone: DiagnosticNotice['tone'] =
        diagCode === 'PAID' || diagCode === 'ALREADY_CREDITED'
          ? 'emerald'
          : diagCode === 'PENDING'
            ? 'sky'
            : diagCode === 'AMOUNT_MISMATCH' ||
                diagCode === 'CURRENCY_MISMATCH' ||
                diagCode === 'RECIPIENT_MISMATCH' ||
                diagCode === 'FAILED'
              ? 'rose'
              : 'amber';
      setDiagnostic({
        paymentId: payment.uniquePaymentId,
        code: diagCode,
        message:
          res.message ||
          (diagCode === 'PAID'
            ? isKm
              ? 'Bakong បានបញ្ជាក់ និងបញ្ចូល Credit រួចរាល់។'
              : 'Confirmed with Bakong and auto-credited.'
            : isKm
              ? `ស្ថានភាពពិនិត្យ: ${diagCode}`
              : `Verification status: ${diagCode}`),
        tone,
      });
      void syncSingleRecord({
        tranId: payment.tran_id || payment.uniquePaymentId,
        paymentId: payment.id,
        userId: payment.userId,
      });
    } catch (err) {
      setDiagnostic({
        paymentId: payment.uniquePaymentId,
        code: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to re-check payment status.',
        tone: 'rose',
      });
    } finally {
      setRecheckingId(null);
    }
  };

  const handleConfirmPayment = async (payment: AdminPaymentRow) => {
    if (!session?.access_token) return;
    const key = payment.uniquePaymentId || payment.id;
    setConfirmingId(key);
    setDiagnostic(null);
    try {
      const res = await confirmAdminPaymentApi(
        {
          accessToken: session.access_token,
          userEmail: profile?.email,
          userName: profile?.full_name,
          adminCode: resolveAdminCode(),
        },
        {
          tranId: payment.tran_id || payment.uniquePaymentId || payment.id,
          expectedAmountUsd: payment.currency === 'USD' ? payment.amountUsd : undefined,
          sendMessageToUser: true,
          allowReconfirmFailed: true,
        }
      );
      setDiagnostic({
        paymentId: payment.uniquePaymentId,
        code: res.alreadyProcessed ? 'ALREADY_PAID' : 'CONFIRMED',
        message: res.alreadyProcessed
          ? isKm
            ? 'ប្រតិបត្តិការនេះត្រូវបានបញ្ជាក់រួចហើយ។'
            : 'Payment was already confirmed.'
          : isKm
            ? `បានបញ្ជាក់ និងបញ្ចូល +${res.creditsAdded.toLocaleString()} Credit ជូន ${payment.userName} រួចរាល់!`
            : `Confirmed & added +${res.creditsAdded.toLocaleString()} Credits for ${payment.userName}.`,
        tone: 'emerald',
      });
      if (selectedReceipt && selectedReceipt.id === payment.id) {
        setSelectedReceipt((prev) =>
          prev
            ? {
                ...prev,
                status: 'paid',
                isExpired: false,
                credits: res.creditsAdded > 0 ? res.creditsAdded : prev.credits,
                webhookVerifiedAt: new Date().toISOString(),
              }
            : null
        );
      }
      await syncSingleRecord({
        tranId: payment.tran_id || payment.uniquePaymentId,
        paymentId: payment.id,
        userId: payment.userId,
      });
      window.dispatchEvent(
        new CustomEvent('edu:admin-payments-updated', {
          detail: {
            tranId: payment.tran_id || payment.uniquePaymentId,
            paymentId: payment.id,
            userId: payment.userId,
          },
        })
      );
      window.dispatchEvent(new Event('edu:user-notifications-updated'));
      window.dispatchEvent(new Event('edu-wallet-updated'));
    } catch (err) {
      setDiagnostic({
        paymentId: payment.uniquePaymentId,
        code: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to confirm payment.',
        tone: 'rose',
      });
    } finally {
      setConfirmingId(null);
    }
  };

  useEffect(() => {
    const onUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<{
        tranId?: string;
        caseId?: string;
        paymentId?: string;
        userId?: string;
        deletedKeys?: string[];
      } | undefined>).detail;
      if (detail?.deletedKeys && detail.deletedKeys.length > 0) {
        const deletedList = detail.deletedKeys;
        setData((prev) => (prev ? removeAdminPaymentsInState(prev, deletedList) : prev));
        return;
      }
      if (detail?.tranId || detail?.caseId || detail?.paymentId) {
        void syncSingleRecord({
          tranId: detail.tranId,
          caseId: detail.caseId,
          paymentId: detail.paymentId,
          userId: detail.userId,
        });
      }
    };
    window.addEventListener('edu:admin-payments-updated', onUpdated);
    return () => window.removeEventListener('edu:admin-payments-updated', onUpdated);
  }, [setData, syncSingleRecord]);

  useEffect(() => {
    if (!selectedReceipt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedReceipt(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedReceipt]);

  useEffect(() => {
    if (!confirmDeleteIds) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingPayments) setConfirmDeleteIds(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDeleteIds, deletingPayments]);

  const summary = data?.summary;
  const payments = (data?.payments ?? []).filter(
    (p) =>
      !deletedKeysRef.current.has(p.id) &&
      !deletedKeysRef.current.has(p.uniquePaymentId) &&
      !(p.tran_id && deletedKeysRef.current.has(p.tran_id)) &&
      !(p.invoiceNumber && deletedKeysRef.current.has(p.invoiceNumber))
  );
  const qLower = searchQuery.trim().toLowerCase();
  const filteredPayments = payments.filter((p) => {
    const isPaid = p.status === 'paid' || p.status === 'credited';
    const isExp = Boolean(p.isExpired) || p.status === 'expired';
    if (statusFilter === 'unconfirmed' && isPaid) return false;
    if (statusFilter === 'paid' && !isPaid) return false;
    if (statusFilter === 'expired' && !isExp) return false;
    if (statusFilter === 'failed' && p.status !== 'failed') return false;
    if (!qLower) return true;
    return (
      (p.uniquePaymentId || '').toLowerCase().includes(qLower) ||
      (p.tran_id || '').toLowerCase().includes(qLower) ||
      (p.invoiceNumber || '').toLowerCase().includes(qLower) ||
      (p.userName || '').toLowerCase().includes(qLower) ||
      (p.userEmail || '').toLowerCase().includes(qLower) ||
      (p.method || '').toLowerCase().includes(qLower) ||
      (p.referenceCode || '').toLowerCase().includes(qLower) ||
      String(p.amountUsd).includes(qLower)
    );
  });

  const resolveAdminCode = (): string | null => {
    if (adminCode) return adminCode;
    try {
      return window.sessionStorage.getItem('edu_admin_code_value');
    } catch {
      return null;
    }
  };

  const executeDeletePayments = async (targetIds: string[]) => {
    if (!session?.access_token || targetIds.length === 0) return;
    const idSet = new Set(targetIds);
    const targetRows = payments.filter(
      (p) =>
        idSet.has(p.id) ||
        idSet.has(p.uniquePaymentId) ||
        (p.tran_id && idSet.has(p.tran_id))
    );
    const allKeysToDelete = new Set<string>(targetIds);
    for (const row of targetRows) {
      allKeysToDelete.add(row.id);
      if (row.uniquePaymentId) allKeysToDelete.add(row.uniquePaymentId);
      if (row.tran_id) allKeysToDelete.add(row.tran_id);
      if (row.invoiceNumber) allKeysToDelete.add(row.invoiceNumber);
    }
    for (const k of allKeysToDelete) {
      deletedKeysRef.current.add(k);
    }

    setData((prev) =>
      prev
        ? {
            ...prev,
            payments: prev.payments.filter(
              (p) =>
                !allKeysToDelete.has(p.id) &&
                !allKeysToDelete.has(p.uniquePaymentId) &&
                !(p.tran_id && allKeysToDelete.has(p.tran_id))
            ),
          }
        : prev
    );
    if (selectedReceipt && allKeysToDelete.has(selectedReceipt.id)) {
      setSelectedReceipt(null);
    }

    await deleteAdminPaymentsApi(
      {
        accessToken: session.access_token,
        userEmail: profile?.email,
        userName: profile?.full_name,
        adminCode: resolveAdminCode(),
      },
      Array.from(allKeysToDelete)
    );

    if (targetRows.length > 0) {
      const nowIso = new Date().toISOString();
      window.dispatchEvent(
        new CustomEvent('edu:admin-deletion-recorded', {
          detail: targetRows.map((row) => ({
            id: `payment:${row.id}:${nowIso}`,
            recordType: 'payment',
            label: row.invoiceNumber || row.uniquePaymentId || row.id,
            userEmail: row.userEmail || '',
            userName: row.userName || 'Student',
            amountUsd:
              row.currency === 'KHR'
                ? Math.round((Number(row.amountUsd || 0) / 4000) * 100) / 100
                : Number(row.amountUsd || 0),
            creditDelta: Number(row.credits || 0) || null,
            deletedAt: nowIso,
          })),
        })
      );
    }
    window.dispatchEvent(
      new CustomEvent('edu:admin-payments-updated', {
        detail: {
          deletedKeys: Array.from(allKeysToDelete),
        },
      })
    );
  };

  const handleDeleteSinglePayment = async (payment: AdminPaymentRow) => {
    if (!session?.access_token || deletingSinglePaymentId) return;
    setDeletingSinglePaymentId(payment.id);
    setDeleteError(null);
    try {
      await executeDeletePayments([payment.id]);
    } catch (err) {
      setDiagnostic({
        paymentId: payment.uniquePaymentId,
        code: 'DELETE_ERROR',
        message:
          err instanceof Error
            ? err.message
            : isKm
              ? 'មិនអាចលុបប្រតិបត្តិការទូទាត់បានទេ'
              : 'Unable to delete payment record.',
        tone: 'rose',
      });
    } finally {
      setDeletingSinglePaymentId(null);
    }
  };

  const handleConfirmDeletePayments = async () => {
    if (!session?.access_token || !confirmDeleteIds || confirmDeleteIds.length === 0) return;
    setDeletingPayments(true);
    setDeleteError(null);
    try {
      await executeDeletePayments(confirmDeleteIds);
      setConfirmDeleteIds(null);
    } catch (err) {
      setDeleteError(
        err instanceof Error
          ? err.message
          : isKm
            ? 'មិនអាចលុបប្រតិបត្តិការទូទាត់បានទេ'
            : 'Unable to delete payment records.'
      );
    } finally {
      setDeletingPayments(false);
    }
  };

  const diagToneClasses: Record<DiagnosticNotice['tone'], string> = {
    emerald:
      'border-emerald-500/30 bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300',
    sky: 'border-sky-500/30 bg-sky-50 text-sky-800 dark:bg-sky-500/10 dark:text-sky-300',
    amber:
      'border-amber-500/30 bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300',
    rose: 'border-rose-500/30 bg-rose-50 text-rose-800 dark:bg-rose-500/10 dark:text-rose-300',
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111A2E]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
            {dict.admin.auditTitle}
          </h2>
          {summary && (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {formatTemplate(dict.admin.unreadCount, { count: summary.unreadAlertsCount })}
              {' · '}
              {isKm
                ? 'បញ្ចូល Credit ដោយស្វ័យប្រវត្តិក្រោយ Bakong បញ្ជាក់ប៉ុណ្ណោះ'
                : 'Auto-credits only after server-side Bakong confirmation'}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleChime}
            aria-pressed={chimeEnabled}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              chimeEnabled
                ? 'border-emerald-500/40 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-300'
                : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
            title={
              isKm
                ? 'សំឡេងជូនដំណឹងពេលមានលេខទូទាត់ថ្មី'
                : 'Play a chime when a new payment ID arrives'
            }
          >
            {chimeEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            {isKm ? (chimeEnabled ? 'សំឡេង: បើក' : 'សំឡេង: បិទ') : chimeEnabled ? 'Sound: On' : 'Sound: Off'}
          </button>
          {summary && summary.unreadAlertsCount > 0 && (
            <button
              type="button"
              onClick={markAllRead}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {dict.admin.markAllRead}
            </button>
          )}
          <button
            type="button"
            onClick={reload}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {dict.admin.refresh}
          </button>
          {payments.length > 0 && (
            <button
              type="button"
              data-testid="admin-audit-delete-all-btn"
              onClick={() => {
                setDeleteError(null);
                setConfirmDeleteIds(payments.map((p) => p.id));
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-1.5 text-xs font-bold text-rose-600 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-400 dark:hover:bg-rose-950/50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {isKm ? `លុបទាំងអស់ (${payments.length})` : `Delete All (${payments.length})`}
            </button>
          )}
        </div>
      </div>

      {/* Summary Stats */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{dict.admin.statRevenue}</span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
            ${(summary?.totalRevenueUsd ?? 0).toFixed(2)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{dict.admin.statCreditsIssued}</span>
            <Coins className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-1 text-xl font-extrabold text-amber-600 dark:text-amber-300">
            {(summary?.totalCreditsIssued ?? 0).toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{dict.admin.statPending}</span>
            <Clock className="h-4 w-4 text-[#0088FF]" />
          </div>
          <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
            {summary?.pendingCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{dict.admin.statDuplicates}</span>
            <AlertTriangle className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
            {summary?.duplicateBlockedCount ?? 0}
          </p>
        </div>
      </div>

      {showBankCard && (
        <div className="mt-4">
          <BankReceivingCard canEdit defaultEditing />
        </div>
      )}

      {diagnostic && (
        <div
          className={`mt-4 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${diagToneClasses[diagnostic.tone]}`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-bold">{diagnostic.paymentId}</span>
            <span className="rounded bg-black/10 px-1.5 py-0.5 font-mono text-[10px] font-bold dark:bg-white/10">
              {diagnostic.code}
            </span>
            <span>{diagnostic.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setDiagnostic(null)}
            aria-label="Dismiss"
            className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-50 p-3 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Search & Status Filter Bar */}
      <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            data-testid="admin-audit-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isKm
                ? 'ស្វែងរកតាមលេខប្រតិបត្តិការ ឈ្មោះ Email វិធីទូទាត់ ឬចំនួនទឹកប្រាក់...'
                : 'Search by Tran ID, buyer name, email, reference, or amount...'
            }
            className="input !pl-9 !py-2 text-xs"
          />
        </div>
        <select
          aria-label={isKm ? 'ត្រងស្ថានភាពទូទាត់' : 'Filter payment status'}
          data-testid="admin-audit-status-filter"
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as 'all' | 'unconfirmed' | 'paid' | 'expired' | 'failed')
          }
          className="input sm:w-52 !py-2 text-xs font-semibold"
        >
          <option value="all">{isKm ? `ទាំងអស់ (${payments.length})` : `All (${payments.length})`}</option>
          <option value="unconfirmed">{isKm ? 'មិនទាន់បញ្ជាក់ (Pending/Expired/Failed)' : 'Unconfirmed / Pending / Old'}</option>
          <option value="paid">{isKm ? 'បានទូទាត់រួច (Paid)' : 'Paid / Credited'}</option>
          <option value="expired">{isKm ? 'ផុតកំណត់ (Expired)' : 'Expired'}</option>
          <option value="failed">{isKm ? 'បរាជ័យ (Failed)' : 'Failed'}</option>
        </select>
      </div>

      {/* Payments Audit Table */}
      <div
        data-testid="admin-payment-audit-scrollbox"
        className="mt-3 edu-table-scrollbox rounded-xl border border-slate-200 dark:border-slate-800"
      >
        {loading && !data ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-[#0088FF]" />
          </div>
        ) : filteredPayments.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {dict.admin.noPayments}
          </p>
        ) : (
          <table className="w-full min-w-[900px] text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-800 dark:bg-[#0B1220] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">{dict.admin.colPaymentId}</th>
                <th className="px-4 py-3 whitespace-nowrap">{dict.admin.colUser}</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">{dict.admin.colAmount}</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">{dict.admin.colCredits}</th>
                <th className="px-4 py-3 whitespace-nowrap">{dict.admin.colMethod}</th>
                <th className="px-4 py-3 whitespace-nowrap">{dict.admin.colStatus}</th>
                <th className="px-4 py-3 whitespace-nowrap">{dict.admin.colTime}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filteredPayments.map((payment) => {
                const rowKey = payment.uniquePaymentId || payment.id;
                const amountDisplay = formatPaymentAmount(payment);
                const statusBadge =
                  payment.webhookStatus === 'duplicate_blocked'
                    ? {
                        text: dict.admin.alertDuplicate,
                        cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
                      }
                    : payment.webhookStatus === 'partial_underpayment'
                      ? {
                          text: dict.admin.alertPartial,
                          cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                        }
                      : payment.webhookStatus === 'overpayment_review'
                        ? {
                            text: dict.admin.alertReview,
                            cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
                          }
                        : payment.status === 'paid'
                          ? {
                              text: dict.admin.statusPaid,
                              cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
                            }
                          : payment.status === 'failed'
                            ? {
                                text: dict.admin.statusFailed,
                                cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
                              }
                            : payment.isExpired
                              ? {
                                  text: isKm ? 'ផុតកំណត់' : 'Expired',
                                  cls: 'bg-slate-200/80 text-slate-600 dark:bg-slate-700/60 dark:text-slate-300',
                                }
                              : {
                                  text: dict.admin.statusPending,
                                  cls: 'bg-sky-500/15 text-[#0088FF]',
                                };

                const isRechecking = recheckingId === rowKey;
                const isConfirming = confirmingId === rowKey;
                const isUnconfirmed = payment.status !== 'paid' && payment.status !== 'credited';

                return (
                  <tr key={payment.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3">
                      <p className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        {payment.uniquePaymentId}
                      </p>
                      {payment.qrMd5 && (
                        <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                          MD5: {payment.qrMd5.slice(0, 10)}…
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {payment.userName}
                      </p>
                      {payment.userEmail && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {payment.userEmail}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <p className="font-bold text-slate-900 dark:text-white">
                        {amountDisplay.primary}
                      </p>
                      {amountDisplay.secondary && (
                        <p className="text-[10px] text-slate-400">{amountDisplay.secondary}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-amber-600 dark:text-amber-300">
                      {payment.status === 'paid' || payment.status === 'credited'
                        ? `+${payment.credits.toLocaleString()}`
                        : '0'}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-300">
                      {payment.method}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-bold ${statusBadge.cls}`}
                      >
                        {statusBadge.text}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500 dark:text-slate-400">
                      <p>{payment.createdAt.replace('T', ' ').slice(0, 19)}</p>
                      <div className="mt-1 flex items-center gap-1.5">
                        {isUnconfirmed && (
                          <button
                            type="button"
                            data-testid={`admin-audit-confirm-${payment.id}`}
                            disabled={isConfirming}
                            onClick={() => void handleConfirmPayment(payment)}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                            title={
                              isKm
                                ? 'បញ្ជាក់ការទូទាត់ និងបញ្ចូល Credit ជូនអ្នកប្រើ'
                                : 'Verify and confirm payment & grant credits'
                            }
                          >
                            {isConfirming ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3 w-3" />
                            )}
                            {isKm ? 'បញ្ជាក់' : 'Confirm'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedReceipt(payment)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          title={isKm ? 'មើលព័ត៌មានលម្អិត' : 'View receipt details'}
                        >
                          <Eye className="h-3 w-3" />
                          {isKm ? 'លម្អិត' : 'Receipt'}
                        </button>
                        {(payment.status === 'pending' || payment.status === 'verifying_manual') && payment.qrMd5 && (
                          <button
                            type="button"
                            disabled={isRechecking}
                            onClick={() => void handleRecheck(payment)}
                            className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0088FF] transition hover:bg-sky-100 disabled:opacity-60 dark:bg-sky-500/10"
                            title={
                              isKm
                                ? 'ពិនិត្យស្ថានភាព MD5 ជាមួយ Bakong ឡើងវិញ'
                                : 'Re-check transaction status via Bakong MD5'
                            }
                          >
                            <RefreshCw className={`h-3 w-3 ${isRechecking ? 'animate-spin' : ''}`} />
                            {isKm ? 'ពិនិត្យ MD5' : 'Re-check MD5'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={deletingSinglePaymentId === payment.id}
                          data-testid={`admin-audit-delete-${payment.id}`}
                          onClick={() => void handleDeleteSinglePayment(payment)}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60 dark:border-rose-500/30 dark:text-rose-400 dark:hover:bg-rose-950/40"
                          title={isKm ? 'លុបកំណត់ត្រា' : 'Delete record'}
                          aria-label={`${isKm ? 'លុប' : 'Delete'} ${payment.uniquePaymentId}`}
                        >
                          {deletingSinglePaymentId === payment.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Receipt / Diagnostic Details Modal (read-only + server-side MD5 re-check) */}
      {selectedReceipt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          onClick={() => setSelectedReceipt(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isKm ? 'ព័ត៌មានវិក្កយបត្រទូទាត់' : 'Payment receipt details'}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {isKm ? 'ព័ត៌មានវិក្កយបត្រទូទាត់' : 'Payment Receipt Details'}
                </h3>
                <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {selectedReceipt.uniquePaymentId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReceipt(null)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">{dict.admin.colUser}</dt>
                <dd className="text-right font-semibold text-slate-900 dark:text-white">
                  {selectedReceipt.userName}
                  {selectedReceipt.userEmail ? ` (${selectedReceipt.userEmail})` : ''}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">{dict.admin.colAmount}</dt>
                <dd className="font-bold text-slate-900 dark:text-white">
                  {formatPaymentAmount(selectedReceipt).primary}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">
                  {isKm ? 'Credit រំពឹងទុក / បានផ្តល់' : 'Expected / Issued Credit'}
                </dt>
                <dd className="font-bold text-amber-600 dark:text-amber-300">
                  {(selectedReceipt.creditsExpected ?? selectedReceipt.credits).toLocaleString()}
                  {' / '}
                  {selectedReceipt.status === 'paid'
                    ? `+${selectedReceipt.credits.toLocaleString()}`
                    : '0'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">{dict.admin.colMethod}</dt>
                <dd className="font-medium text-slate-800 dark:text-slate-200">
                  {selectedReceipt.method} ({selectedReceipt.provider || 'sandbox'})
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">{dict.admin.colStatus}</dt>
                <dd className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                  {selectedReceipt.status.toUpperCase()} · {selectedReceipt.webhookStatus}
                </dd>
              </div>
              {selectedReceipt.qrMd5 && (
                <div className="flex flex-col gap-0.5 rounded-lg bg-slate-50 p-2.5 dark:bg-[#0B1220]">
                  <dt className="text-[10px] font-semibold uppercase text-slate-400">MD5</dt>
                  <dd className="break-all font-mono text-[11px] text-slate-700 dark:text-slate-200">
                    {selectedReceipt.qrMd5}
                  </dd>
                </div>
              )}
              {selectedReceipt.gatewayRef && (
                <div className="flex flex-col gap-0.5 rounded-lg bg-slate-50 p-2.5 dark:bg-[#0B1220]">
                  <dt className="text-[10px] font-semibold uppercase text-slate-400">
                    Gateway Reference / Hash
                  </dt>
                  <dd className="break-all font-mono text-[11px] text-slate-700 dark:text-slate-200">
                    {selectedReceipt.gatewayRef}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">{dict.admin.colTime}</dt>
                <dd className="text-slate-700 dark:text-slate-200">
                  {selectedReceipt.createdAt.replace('T', ' ').slice(0, 19)}
                </dd>
              </div>
              {selectedReceipt.expiresAt && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500 dark:text-slate-400">
                    {isKm ? 'ផុតកំណត់នៅ' : 'Expires at'}
                  </dt>
                  <dd className="text-slate-700 dark:text-slate-200">
                    {selectedReceipt.expiresAt.replace('T', ' ').slice(0, 19)}
                  </dd>
                </div>
              )}
              {selectedReceipt.webhookVerifiedAt && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500 dark:text-slate-400">
                    {isKm ? 'បានបញ្ជាក់នៅ' : 'Verified at'}
                  </dt>
                  <dd className="text-emerald-600 dark:text-emerald-400">
                    {selectedReceipt.webhookVerifiedAt.replace('T', ' ').slice(0, 19)}
                  </dd>
                </div>
              )}
            </dl>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              {selectedReceipt.status !== 'paid' && selectedReceipt.status !== 'credited' && (
                <button
                  type="button"
                  data-testid="admin-audit-modal-confirm-btn"
                  disabled={confirmingId === (selectedReceipt.uniquePaymentId || selectedReceipt.id)}
                  onClick={() => void handleConfirmPayment(selectedReceipt)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                >
                  {confirmingId === (selectedReceipt.uniquePaymentId || selectedReceipt.id) ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {isKm ? 'បញ្ជាក់ការទូទាត់ & បញ្ចូល Credit' : 'Confirm Payment & Grant Credit'}
                </button>
              )}
              {(selectedReceipt.status === 'pending' || selectedReceipt.status === 'verifying_manual') && selectedReceipt.qrMd5 && (
                <button
                  type="button"
                  disabled={recheckingId === (selectedReceipt.uniquePaymentId || selectedReceipt.id)}
                  onClick={() => void handleRecheck(selectedReceipt)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0088FF] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#0286F9] disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      recheckingId === (selectedReceipt.uniquePaymentId || selectedReceipt.id)
                        ? 'animate-spin'
                        : ''
                    }`}
                  />
                  {isKm ? 'ពិនិត្យ MD5 ឡើងវិញ' : 'Re-check MD5'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedReceipt(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {isKm ? 'បិទ' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Confirm Delete Payment Audit Records Modal */}
      {confirmDeleteIds && confirmDeleteIds.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => !deletingPayments && setConfirmDeleteIds(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isKm ? 'បញ្ជាក់ការលុបប្រតិបត្តិការទូទាត់' : 'Confirm payment deletion'}
            data-testid="admin-audit-delete-confirm-modal"
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {isKm ? 'បញ្ជាក់ការលុបប្រតិបត្តិការ' : 'Confirm Delete Payments'}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {isKm
                    ? `តើអ្នកប្រាកដជាចង់លុបកំណត់ត្រាទូទាត់ចំនួន ${confirmDeleteIds.length} នេះមែនទេ? សកម្មភាពនេះមិនអាចត្រឡប់វិញបានទេ។`
                    : `Permanently delete ${confirmDeleteIds.length} payment audit record(s)? This cannot be undone.`}
                </p>
              </div>
            </div>
            {deleteError && (
              <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300">
                {deleteError}
              </div>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingPayments}
                onClick={() => setConfirmDeleteIds(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={deletingPayments}
                data-testid="admin-audit-confirm-delete-btn"
                onClick={() => void handleConfirmDeletePayments()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
              >
                {deletingPayments ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {isKm ? 'បញ្ជាក់ និងលុប' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
