import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Coins,
  DollarSign,
  ExternalLink,
  Eye,
  FileImage,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  Volume2,
  VolumeX,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import { subscribePaymentEventsStream } from '@/lib/paymentRealtimeClient';
import {
  ADMIN_SOUND_STORAGE_KEY,
  createEmptyAdminSnapshotState,
  detectAdminIncomingEvents,
  forceUnlockPaymentAlertAudio,
  isSoundAlertEnabled,
  playAdminReviewAlertSound,
  setSoundAlertEnabled,
  unlockPaymentAlertAudio,
  type AdminSnapshotState,
} from '@/lib/paymentSoundAlerts';
import {
  approveAdminManualCaseApi,
  confirmAdminPaymentApi,
  deleteAdminPaymentsApi,
  fetchAdminPayments,
  markAdminAlertsReadApi,
  notifyAdminPaymentUserApi,
  recheckAdminPayment,
  rejectAdminManualCaseApi,
  rejectAdminPaymentApi,
  type AdminAlertRow,
  type AdminManualCaseItem,
  type AdminPaymentRow,
  type AdminPaymentsResponse,
} from '@/lib/walletApi';
import BankReceivingCard from '@/components/BankReceivingCard';

const ADMIN_POLL_INTERVAL_MS = 10_000;

interface UseAdminPaymentsOptions {
  enablePolling?: boolean;
  onIncomingAlert?: (count: number) => void;
  onDataRefreshed?: () => void;
}

function useAdminPaymentsData(options?: UseAdminPaymentsOptions) {
  const { session, profile } = useAuth();
  const [data, setData] = useState<AdminPaymentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const snapshotStateRef = useRef<AdminSnapshotState>(createEmptyAdminSnapshotState());
  const onIncomingAlertRef = useRef(options?.onIncomingAlert);
  const onDataRefreshedRef = useRef(options?.onDataRefreshed);
  onIncomingAlertRef.current = options?.onIncomingAlert;
  onDataRefreshedRef.current = options?.onDataRefreshed;

  const load = useCallback(
    async (opts?: { silent?: boolean; reconcile?: boolean; notifyParent?: boolean }) => {
      if (!session?.access_token) return;
      if (!opts?.silent) setLoading(true);
      if (!opts?.silent) setError(null);
      try {
        const res = await fetchAdminPayments(
          {
            accessToken: session.access_token,
            userName: profile?.full_name ?? null,
            userEmail: session.user?.email ?? null,
          },
          { reconcile: opts?.reconcile !== false }
        );
        const { nextState, events } = detectAdminIncomingEvents(snapshotStateRef.current, res);
        snapshotStateRef.current = nextState;
        if (events.length > 0) {
          onIncomingAlertRef.current?.(events.length);
        }
        setData(res);
        setError(null);
        if (opts?.notifyParent) {
          onDataRefreshedRef.current?.();
        }
      } catch (err) {
        if (!opts?.silent) {
          setError(err instanceof Error ? err.message : 'Unable to load payment audit data.');
        }
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [profile?.full_name, session?.access_token, session?.user?.email]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!options?.enablePolling || !session?.access_token) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void load({ silent: true, reconcile: true });
    }, ADMIN_POLL_INTERVAL_MS);

    const stopSse = subscribePaymentEventsStream({
      accessToken: session.access_token,
      userEmail: session.user?.email ?? null,
      onMessage: (msg) => {
        if (
          msg.type === 'pending_purchase_created' ||
          msg.type === 'manual_case_created' ||
          msg.type === 'manual_case_resolved' ||
          msg.type === 'payment_approved' ||
          msg.type === 'payment_rejected' ||
          msg.type === 'wallet_updated'
        ) {
          if (msg.type === 'manual_case_created' || msg.type === 'pending_purchase_created') {
            onIncomingAlertRef.current?.(1);
          }
          void load({ silent: true, reconcile: false, notifyParent: true });
        }
      },
    });

    return () => {
      window.clearInterval(timer);
      stopSse();
    };
  }, [load, options?.enablePolling, session?.access_token, session?.user?.email]);

  const markAllRead = useCallback(async () => {
    if (!session?.access_token) return;
    try {
      await markAdminAlertsReadApi({
        accessToken: session.access_token,
        userName: profile?.full_name ?? null,
        userEmail: session.user?.email ?? null,
      });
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
  }, [profile?.full_name, session?.access_token, session?.user?.email]);

  return {
    data,
    loading,
    error,
    reload: (opts?: { notifyParent?: boolean }) =>
      void load({ silent: false, reconcile: true, notifyParent: opts?.notifyParent }),
    markAllRead,
  };
}

function alertBadgeMeta(alert: AdminAlertRow, dict: ReturnType<typeof getDashboardDict>) {
  if (alert.type === 'manual_verification') {
    return {
      label: dict.admin.alertReview,
      className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      icon: FileImage,
    };
  }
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

function formatPaymentAmount(payment: Pick<AdminPaymentRow, 'amountUsd' | 'currency'>): {
  primary: string;
  secondary: string | null;
} {
  if (String(payment.currency || 'USD').toUpperCase() === 'KHR') {
    return {
      primary: `${payment.amountUsd.toLocaleString()} KHR`,
      secondary: `≈ $${(payment.amountUsd / 4000).toFixed(2)}`,
    };
  }
  return {
    primary: `$${Number(payment.amountUsd ?? 0).toFixed(2)}`,
    secondary: null,
  };
}

function ManualReceiptThumbnail({
  caseItem,
  accessToken,
  isKm,
  onZoom,
  sizeClass = 'h-16 w-16',
}: {
  caseItem: AdminManualCaseItem;
  accessToken: string;
  isKm: boolean;
  onZoom: (src: string, title: string) => void;
  sizeClass?: string;
}) {
  const [src, setSrc] = useState<string | null>(caseItem.receiptImageData ?? null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (caseItem.receiptImageData) {
      setSrc(caseItem.receiptImageData);
      return;
    }
    if (!caseItem.hasReceiptImage || !accessToken) {
      setSrc(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setLoading(true);
    fetch(`/api/admin/manual-cases/${encodeURIComponent(caseItem.caseId)}/receipt`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setSrc(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [caseItem.caseId, caseItem.hasReceiptImage, caseItem.receiptImageData, accessToken]);

  if (loading) {
    return (
      <div
        className={`grid ${sizeClass} shrink-0 place-items-center rounded-xl border border-amber-400/40 bg-amber-500/10 text-amber-500`}
      >
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  if (src) {
    return (
      <button
        type="button"
        onClick={() => onZoom(src, `${caseItem.userName} · ${caseItem.caseId}`)}
        className={`group relative ${sizeClass} shrink-0 overflow-hidden rounded-xl border border-amber-400/50 bg-slate-900/10 focus:outline-none focus:ring-2 focus:ring-amber-400`}
        title={isKm ? 'ចុចមើលរូបភាពធំ' : 'Click to zoom receipt'}
      >
        <img src={src} alt={caseItem.caseId} className="h-full w-full object-cover" />
        <span className="absolute inset-0 grid place-items-center bg-black/0 text-white opacity-0 transition group-hover:bg-black/45 group-hover:opacity-100">
          <ZoomIn className="h-4 w-4" />
        </span>
      </button>
    );
  }

  return (
    <div
      className={`grid ${sizeClass} shrink-0 place-items-center rounded-xl border border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-700 dark:bg-[#0B1220]`}
    >
      <FileImage className="h-5 w-5" />
    </div>
  );
}

export function AdminPaymentAlertsBell({ onOpenAudit }: { onOpenAudit?: () => void }) {
  const { lang } = useLang();
  const dict = getDashboardDict(lang);
  const { data, reload, markAllRead } = useAdminPaymentsData();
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

  const unreadCount = data?.summary.unreadAlertsCount ?? 0;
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
  onPaymentsChanged,
}: {
  showBankCard?: boolean;
  onPaymentsChanged?: () => void;
} = {}) {
  const { session, profile } = useAuth();
  const { lang } = useLang();
  const dict = getDashboardDict(lang);
  const isKm = lang === 'km';

  const [chimeEnabled, setChimeEnabled] = useState<boolean>(() =>
    isSoundAlertEnabled(ADMIN_SOUND_STORAGE_KEY)
  );
  const chimeEnabledRef = useRef(chimeEnabled);
  chimeEnabledRef.current = chimeEnabled;

  const [recheckingId, setRecheckingId] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<DiagnosticNotice | null>(null);
  const [selectedReceipt, setSelectedReceipt] = useState<AdminPaymentRow | null>(null);
  const [selectedManualCase, setSelectedManualCase] = useState<AdminManualCaseItem | null>(null);

  // Manual cases queue filter + reject/notify/delete UI states
  const [caseFilter, setCaseFilter] = useState<'open' | 'approved' | 'rejected' | 'all'>('open');
  const [rejectTarget, setRejectTarget] = useState<{
    kind: 'case' | 'payment';
    id: string;
    label: string;
  } | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [notifyTarget, setNotifyTarget] = useState<AdminPaymentRow | null>(null);
  const [notifyMessage, setNotifyMessage] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [zoomedReceipt, setZoomedReceipt] = useState<{ src: string; title: string } | null>(null);

  useEffect(() => {
    unlockPaymentAlertAudio();
  }, []);

  const handleIncomingAlert = useCallback((count: number) => {
    if (!chimeEnabledRef.current || count <= 0) return;
    playAdminReviewAlertSound();
  }, []);

  const { data, loading, error, reload, markAllRead } = useAdminPaymentsData({
    enablePolling: true,
    onIncomingAlert: handleIncomingAlert,
    onDataRefreshed: onPaymentsChanged,
  });

  const adminAuth = {
    accessToken: session?.access_token,
    userName: profile?.full_name ?? null,
    userEmail: session?.user?.email ?? null,
  };

  const toggleChime = () => {
    const next = !chimeEnabled;
    setChimeEnabled(next);
    setSoundAlertEnabled(ADMIN_SOUND_STORAGE_KEY, next);
    if (next) {
      void forceUnlockPaymentAlertAudio().then(() => {
        playAdminReviewAlertSound({ force: true });
      });
    }
  };

  const handleRecheck = async (payment: AdminPaymentRow) => {
    if (!session?.access_token) return;
    const key = payment.uniquePaymentId || payment.id;
    setRecheckingId(key);
    setDiagnostic(null);
    try {
      const res = await recheckAdminPayment(adminAuth, {
        tranId: payment.tran_id || payment.uniquePaymentId,
        md5: payment.qrMd5,
      });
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
      reload({ notifyParent: true });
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

  const handleApproveCase = async (caseItem: AdminManualCaseItem) => {
    if (!session?.access_token || busyActionId) return;
    setBusyActionId(caseItem.caseId);
    setDiagnostic(null);
    try {
      const res = await approveAdminManualCaseApi(adminAuth, caseItem.caseId);
      setDiagnostic({
        paymentId: caseItem.tranId,
        code: res.alreadyProcessed ? 'ALREADY_APPROVED' : 'APPROVED',
        message: isKm
          ? `បានអនុម័ត ${caseItem.caseId} និងបញ្ចូល +${res.creditsAdded} Credit ជូន ${caseItem.userName} រួចរាល់!`
          : `Approved ${caseItem.caseId} and added +${res.creditsAdded} Credits for ${caseItem.userName}.`,
        tone: 'emerald',
      });
      reload({ notifyParent: true });
      window.dispatchEvent(new Event('edu-wallet-updated'));
      setSelectedManualCase((prev) => (prev?.caseId === caseItem.caseId ? null : prev));
    } catch (err) {
      setDiagnostic({
        paymentId: caseItem.tranId,
        code: 'APPROVE_ERROR',
        message: err instanceof Error ? err.message : 'Failed to approve case.',
        tone: 'rose',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleConfirmPaymentRow = async (payment: AdminPaymentRow) => {
    if (!session?.access_token || busyActionId) return;
    const key = payment.uniquePaymentId || payment.id;
    setBusyActionId(key);
    setDiagnostic(null);
    try {
      const res = await confirmAdminPaymentApi(adminAuth, {
        tranId: payment.tran_id || payment.uniquePaymentId,
        expectedAmountUsd: payment.currency === 'KHR' ? undefined : payment.amountUsd,
        sendMessageToUser: true,
      });
      setDiagnostic({
        paymentId: payment.uniquePaymentId,
        code: res.alreadyProcessed ? 'ALREADY_CREDITED' : 'CONFIRMED',
        message: isKm
          ? `បានបញ្ជាក់ និងបញ្ចូល +${res.creditsAdded} Credit ជូន ${payment.userName} រួចរាល់!`
          : `Confirmed & added +${res.creditsAdded} Credits for ${payment.userName}.`,
        tone: 'emerald',
      });
      reload({ notifyParent: true });
      window.dispatchEvent(new Event('edu-wallet-updated'));
    } catch (err) {
      setDiagnostic({
        paymentId: payment.uniquePaymentId,
        code: 'CONFIRM_ERROR',
        message: err instanceof Error ? err.message : 'Failed to confirm payment.',
        tone: 'rose',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSubmitReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session?.access_token || !rejectTarget || busyActionId) return;
    const reason = rejectReason.trim() || (isKm ? 'វិក្កយបត្រមិនត្រឹមត្រូវ' : 'Receipt verification failed');
    setBusyActionId(rejectTarget.id);
    setDiagnostic(null);
    try {
      if (rejectTarget.kind === 'case') {
        const res = await rejectAdminManualCaseApi(adminAuth, rejectTarget.id, reason);
        setDiagnostic({
          paymentId: res.tranId,
          code: 'REJECTED',
          message: isKm
            ? `បានបដិសេធសំណើ ${rejectTarget.id} (${res.reason})`
            : `Rejected ${rejectTarget.id}: ${res.reason}`,
          tone: 'amber',
        });
      } else {
        const res = await rejectAdminPaymentApi(adminAuth, {
          tranId: rejectTarget.id,
          reason,
          sendMessageToUser: true,
        });
        setDiagnostic({
          paymentId: res.tranId,
          code: 'REJECTED',
          message: isKm
            ? `បានបដិសេធ ${res.tranId} និងផ្ញើសារជូនអ្នកប្រើប្រាស់`
            : `Rejected ${res.tranId} and notified the user.`,
          tone: 'amber',
        });
      }
      setRejectTarget(null);
      setRejectReason('');
      if (rejectTarget.kind === 'case') {
        setSelectedManualCase((prev) => (prev?.caseId === rejectTarget.id ? null : prev));
      }
      reload({ notifyParent: true });
      window.dispatchEvent(new Event('edu-wallet-updated'));
    } catch (err) {
      setDiagnostic({
        paymentId: rejectTarget.label,
        code: 'REJECT_ERROR',
        message: err instanceof Error ? err.message : 'Failed to reject payment.',
        tone: 'rose',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSendNotify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session?.access_token || !notifyTarget || !notifyMessage.trim() || busyActionId) return;
    setBusyActionId(notifyTarget.uniquePaymentId);
    try {
      await notifyAdminPaymentUserApi(adminAuth, {
        userId: notifyTarget.userId,
        userEmail: notifyTarget.userEmail,
        tranId: notifyTarget.tran_id || notifyTarget.uniquePaymentId,
        status: notifyTarget.status === 'paid' || notifyTarget.status === 'credited' ? 'success' : 'info',
        amountUsd: notifyTarget.amountUsd,
        currency: notifyTarget.currency || 'USD',
        credits: notifyTarget.creditsExpected ?? notifyTarget.credits,
        message: notifyMessage.trim(),
      });
      setDiagnostic({
        paymentId: notifyTarget.uniquePaymentId,
        code: 'NOTIFIED',
        message: isKm
          ? `បានផ្ញើសារជូន ${notifyTarget.userName} (ទាំងក្នុង App និង Telegram)`
          : `Sent notification to ${notifyTarget.userName} (in-app & Telegram).`,
        tone: 'sky',
      });
      setNotifyTarget(null);
      setNotifyMessage('');
    } catch (err) {
      setDiagnostic({
        paymentId: notifyTarget.uniquePaymentId,
        code: 'NOTIFY_ERROR',
        message: err instanceof Error ? err.message : 'Failed to send notification.',
        tone: 'rose',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDeletePayment = async (payment: AdminPaymentRow) => {
    if (!session?.access_token || busyActionId) return;
    const key = payment.uniquePaymentId || payment.id;
    setBusyActionId(key);
    try {
      await deleteAdminPaymentsApi(adminAuth, [payment.id, payment.uniquePaymentId]);
      setConfirmDeleteId(null);
      setDiagnostic({
        paymentId: payment.uniquePaymentId,
        code: 'DELETED',
        message: isKm ? `បានលុបកំណត់ត្រា ${payment.uniquePaymentId}` : `Deleted payment ${payment.uniquePaymentId}.`,
        tone: 'amber',
      });
      reload({ notifyParent: true });
    } catch (err) {
      setDiagnostic({
        paymentId: payment.uniquePaymentId,
        code: 'DELETE_ERROR',
        message: err instanceof Error ? err.message : 'Failed to delete payment record.',
        tone: 'rose',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  useEffect(() => {
    if (!selectedReceipt && !selectedManualCase && !zoomedReceipt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zoomedReceipt) setZoomedReceipt(null);
        else if (selectedManualCase) setSelectedManualCase(null);
        else setSelectedReceipt(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedReceipt, selectedManualCase, zoomedReceipt]);

  const summary = data?.summary;
  const payments = data?.payments ?? [];
  const manualCases = data?.manualCases ?? [];
  const openCasesCount = manualCases.filter((c) => c.status === 'open').length;
  const filteredCases =
    caseFilter === 'all' ? manualCases : manualCases.filter((c) => c.status === caseFilter);

  const selectedCaseForReceipt = selectedReceipt
    ? manualCases.find(
        (c) =>
          (selectedReceipt.manualCaseId && c.caseId === selectedReceipt.manualCaseId) ||
          c.tranId === selectedReceipt.uniquePaymentId ||
          c.tranId === selectedReceipt.tran_id
      ) ?? null
    : null;

  const activeManualCase = selectedManualCase
    ? manualCases.find((c) => c.caseId === selectedManualCase.caseId) ?? selectedManualCase
    : null;

  const matchedPaymentForManualCase = activeManualCase
    ? payments.find(
        (p) =>
          p.uniquePaymentId === activeManualCase.tranId ||
          p.tran_id === activeManualCase.tranId ||
          (p.manualCaseId && p.manualCaseId === activeManualCase.caseId)
      ) ?? null
    : null;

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
                ? 'បញ្ចូល Credit តែក្រោយពេលផ្ទៀងផ្ទាត់ Bakong ឬ Admin អនុម័តប៉ុណ្ណោះ'
                : 'Credits are added only after Bakong verification or Admin approval'}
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
                ? 'សំឡេងជូនដំណឹងពេលមានសំណើទូទាត់ ឬវិក្កយបត្រថ្មី'
                : 'Play a sound alert when a new payment or receipt arrives'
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
            onClick={() => reload({ notifyParent: true })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {dict.admin.refresh}
          </button>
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
            {(summary?.pendingCount ?? 0) + openCasesCount}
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

      {/* Manual Receipt Verification Queue */}
      {manualCases.length > 0 && (
        <div className="mt-5 rounded-2xl border border-amber-400/35 bg-amber-50/40 p-4 dark:border-amber-400/25 dark:bg-[#0B1220]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-amber-200/70 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <FileImage className="h-4 w-4 text-amber-500" />
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {isKm ? 'ជួររង់ចាំផ្ទៀងផ្ទាត់វិក្កយបត្រ (Manual Receipts)' : 'Receipt Verification Queue'}
              </h3>
              {openCasesCount > 0 && (
                <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950">
                  {openCasesCount}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'open', label: isKm ? `រង់ចាំ (${openCasesCount})` : `Open (${openCasesCount})` },
                  { id: 'approved', label: isKm ? 'បានអនុម័ត' : 'Approved' },
                  { id: 'rejected', label: isKm ? 'បានបដិសេធ' : 'Rejected' },
                  { id: 'all', label: isKm ? 'ទាំងអស់' : 'All' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCaseFilter(tab.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                    caseFilter === tab.id
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-white text-slate-600 hover:bg-slate-100 dark:bg-[#111A2E] dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredCases.length === 0 ? (
            <p className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
              {isKm ? 'មិនមានសំណើវិក្កយបត្រក្នុងប្រភេទនេះទេ។' : 'No receipt cases in this filter.'}
            </p>
          ) : (
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {filteredCases.slice(0, 12).map((caseItem) => {
                const isBusy = busyActionId === caseItem.caseId;
                const amt = formatPaymentAmount(caseItem);
                return (
                  <div
                    key={caseItem.caseId}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-[#111A2E]"
                  >
                    <div className="flex items-start gap-3">
                      <ManualReceiptThumbnail
                        caseItem={caseItem}
                        accessToken={session?.access_token ?? ''}
                        isKm={isKm}
                        onZoom={(src, title) => setZoomedReceipt({ src, title })}
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-mono text-[11px] font-bold text-slate-800 dark:text-slate-100">
                            {caseItem.caseId}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              caseItem.status === 'approved'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                                : caseItem.status === 'rejected'
                                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {caseItem.status.toUpperCase()}
                          </span>
                        </div>
                        <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                          {caseItem.userName}{' '}
                          {caseItem.userEmail ? (
                            <span className="font-normal text-slate-500 dark:text-slate-400">
                              ({caseItem.userEmail})
                            </span>
                          ) : null}
                        </p>
                        <p className="text-xs font-extrabold text-emerald-600 dark:text-emerald-300">
                          {amt.primary} · +{caseItem.credits.toLocaleString()} {dict.header.creditUnit}
                        </p>
                        <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {caseItem.tranId}
                          {caseItem.referenceCode ? ` · Ref: ${caseItem.referenceCode}` : ''}
                        </p>
                        {caseItem.notes && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">
                            Note: {caseItem.notes}
                          </p>
                        )}
                        {caseItem.status === 'rejected' && caseItem.rejectedReason && (
                          <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-300">
                            {caseItem.rejectedReason}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                      <button
                        type="button"
                        data-testid={`manual-case-view-details-${caseItem.caseId}`}
                        onClick={() => setSelectedManualCase(caseItem)}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-50 px-3 py-1.5 text-[11px] font-bold text-[#0088FF] transition hover:bg-sky-100 dark:bg-sky-500/10 dark:text-sky-300"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        {isKm ? 'មើលព័ត៌មានលម្អិត' : 'View Details'}
                      </button>

                      {caseItem.status === 'open' ? (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleApproveCase(caseItem)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            {isKm ? 'អនុម័ត & បញ្ចូល Credit' : 'Approve & Credit'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectReason('');
                              setRejectTarget({
                                kind: 'case',
                                id: caseItem.caseId,
                                label: `${caseItem.userName} · ${caseItem.caseId}`,
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-50 px-3 py-1.5 text-[11px] font-bold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60 dark:bg-rose-500/10 dark:text-rose-300"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            {isKm ? 'បដិសេធ' : 'Reject'}
                          </button>
                        </div>
                      ) : (
                        caseItem.reviewedBy && (
                          <p className="text-[10px] text-slate-400">
                            {caseItem.reviewedBy} · {caseItem.reviewedAt?.replace('T', ' ').slice(0, 16)}
                          </p>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Payments Audit Table */}
      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        {loading && !data ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-[#0088FF]" />
          </div>
        ) : payments.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {dict.admin.noPayments}
          </p>
        ) : (
          <table className="w-full min-w-[920px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-800 dark:bg-[#0B1220] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">{dict.admin.colPaymentId}</th>
                <th className="px-4 py-3">{dict.admin.colUser}</th>
                <th className="px-4 py-3 text-right">{dict.admin.colAmount}</th>
                <th className="px-4 py-3 text-right">{dict.admin.colCredits}</th>
                <th className="px-4 py-3">{dict.admin.colMethod}</th>
                <th className="px-4 py-3">{dict.admin.colStatus}</th>
                <th className="px-4 py-3">{dict.admin.colTime}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {payments.map((payment) => {
                const rowKey = payment.uniquePaymentId || payment.id;
                const amountDisplay = formatPaymentAmount(payment);
                const isPaid = payment.status === 'paid' || payment.status === 'credited';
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
                        : payment.status === 'verifying_manual'
                          ? {
                              text: isKm ? 'កំពុងផ្ទៀងផ្ទាត់វិក្កយបត្រ' : 'Receipt Submitted',
                              cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                            }
                          : isPaid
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
                const isRowBusy = busyActionId === rowKey;
                const canReviewRow = !isPaid && payment.status !== 'failed';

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
                      {payment.manualCaseId && (
                        <p className="mt-0.5 font-mono text-[10px] text-amber-600 dark:text-amber-300">
                          {payment.manualCaseId}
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
                      {isPaid ? `+${payment.credits.toLocaleString()}` : '0'}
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
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedReceipt(payment)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          title={isKm ? 'មើលព័ត៌មានលម្អិត' : 'View receipt details'}
                        >
                          <Eye className="h-3 w-3" />
                          {isKm ? 'លម្អិត' : 'Receipt'}
                        </button>
                        {(payment.status === 'pending' || payment.status === 'verifying_manual') && (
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
                            {isKm ? 'MD5' : 'MD5'}
                          </button>
                        )}
                        {canReviewRow && (
                          <>
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => void handleConfirmPaymentRow(payment)}
                              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-60 dark:bg-emerald-500/10 dark:text-emerald-300"
                            >
                              <Check className="h-3 w-3" />
                              {isKm ? 'អនុម័ត' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => {
                                setRejectReason('');
                                setRejectTarget({
                                  kind: 'payment',
                                  id: payment.tran_id || payment.uniquePaymentId,
                                  label: `${payment.userName} · ${payment.uniquePaymentId}`,
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60 dark:bg-rose-500/10 dark:text-rose-300"
                            >
                              <XCircle className="h-3 w-3" />
                              {isKm ? 'បដិសេធ' : 'Reject'}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={() => {
                            setNotifyTarget(payment);
                            setNotifyMessage('');
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          title={isKm ? 'ផ្ញើសារជូនអ្នកប្រើប្រាស់' : 'Notify user'}
                        >
                          <Bell className="h-3 w-3" />
                        </button>
                        {confirmDeleteId === rowKey ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => void handleDeletePayment(payment)}
                              className="rounded-md bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-rose-500"
                            >
                              {isKm ? 'លុប?' : 'Delete?'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-md border border-slate-200 px-1 py-0.5 text-[10px] text-slate-500 dark:border-slate-700"
                            >
                              ×
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rowKey)}
                            className="inline-flex items-center rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] text-rose-500 transition hover:bg-rose-50 dark:border-slate-700 dark:hover:bg-rose-500/10"
                            title={isKm ? 'លុបប្រតិបត្តិការ' : 'Delete record'}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => setRejectTarget(null)}
        >
          <form
            onSubmit={handleSubmitReject}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-3 dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {isKm ? 'បដិសេធការទូទាត់' : 'Reject Payment Request'}
              </h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {rejectTarget.label}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {(isKm
                ? ['ចំនួនទឹកប្រាក់មិនត្រឹមត្រូវ', 'រូបភាពវិក្កយបត្រមិនច្បាស់', 'វិក្កយបត្រស្ទួន / ផុតកំណត់']
                : ['Incorrect amount', 'Unclear receipt screenshot', 'Duplicate / invalid receipt']
              ).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setRejectReason(preset)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-rose-400 dark:border-slate-700 dark:bg-[#0B1220] dark:text-slate-200"
                >
                  {preset}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder={isKm ? 'បញ្ចូលមូលហេតុបដិសេធ...' : 'Enter rejection reason for user...'}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={Boolean(busyActionId)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-60"
              >
                <XCircle className="h-3.5 w-3.5" />
                {isKm ? 'បញ្ជាក់បដិសេធ' : 'Confirm Reject'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick User Notification Modal */}
      {notifyTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => setNotifyTarget(null)}
        >
          <form
            onSubmit={handleSendNotify}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-3 dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {isKm ? 'ផ្ញើសារជូនដំណឹងអ្នកប្រើប្រាស់' : 'Send Payment Notification'}
              </h3>
              <button
                type="button"
                onClick={() => setNotifyTarget(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {notifyTarget.userName} ({notifyTarget.userEmail || notifyTarget.userId}) · {notifyTarget.uniquePaymentId}
            </p>
            <textarea
              rows={3}
              required
              value={notifyMessage}
              onChange={(e) => setNotifyMessage(e.target.value)}
              placeholder={isKm ? 'សរសេរសារជូនអ្នកប្រើប្រាស់...' : 'Write a message to this user...'}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0088FF] focus:outline-none dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNotifyTarget(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={Boolean(busyActionId) || !notifyMessage.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0088FF] px-4 py-2 text-xs font-bold text-white hover:bg-[#0286F9] disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                {isKm ? 'ផ្ញើសារ' : 'Send'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Receipt Inspection (View Details) Modal — Strict Inspect-Only Until Admin Confirms */}
      {activeManualCase && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 backdrop-blur-sm"
          onClick={() => setSelectedManualCase(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            data-testid="manual-case-details-modal"
            aria-label={isKm ? 'ព័ត៌មានលម្អិតវិក្កយបត្រទូទាត់' : 'Manual receipt inspection details'}
            className="flex w-full max-w-lg max-h-[90dvh] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Fixed Modal Header */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {isKm ? 'ពិនិត្យព័ត៌មានលម្អិតវិក្កយបត្រ' : 'Receipt Verification Details'}
                  </h3>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      activeManualCase.status === 'approved'
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                        : activeManualCase.status === 'rejected'
                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {activeManualCase.status.toUpperCase()}
                  </span>
                </div>
                <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {activeManualCase.caseId} · {activeManualCase.tranId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedManualCase(null)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Vertically Scrollable Body */}
            <div className="flex-1 overflow-y-auto space-y-4 p-4 sm:p-5">
              {activeManualCase.status === 'open' && (
                <div className="rounded-xl border border-amber-400/40 bg-amber-50/80 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                  {isKm
                    ? 'ការមើលព័ត៌មានលម្អិតនេះសម្រាប់ពិនិត្យប៉ុណ្ណោះ — ប្រព័ន្ធមិនទាន់បញ្ចូល Credit ទេ រហូតដល់ Admin ចុច "បញ្ជាក់ & អនុម័ត"។'
                    : 'Inspection mode only — no credits are added until you explicitly click Confirm / Approve.'}
                </div>
              )}

              {/* Payment Amount & Requested Credits Summary */}
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {isKm ? 'ចំនួនទឹកប្រាក់' : 'Payment Amount'}
                  </p>
                  <p className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                    {formatPaymentAmount(activeManualCase).primary}
                  </p>
                  {formatPaymentAmount(activeManualCase).secondary && (
                    <p className="text-[11px] text-slate-400">
                      {formatPaymentAmount(activeManualCase).secondary}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {isKm ? 'Credit ដែលស្នើសុំ' : 'Requested Credits'}
                  </p>
                  <p className="mt-1 text-lg font-extrabold text-emerald-600 dark:text-emerald-300 tabular-nums">
                    +{activeManualCase.credits.toLocaleString()} {dict.header.creditUnit}
                  </p>
                  <p className="text-[10px] text-slate-400 tabular-nums">
                    $1 = 20 {dict.header.creditUnit}
                  </p>
                </div>
              </div>

              {/* User Information */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
                <h4 className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isKm ? 'ព័ត៌មានអ្នកប្រើប្រាស់' : 'User Information'}
                </h4>
                <dl className="space-y-1.5 text-xs">
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">{isKm ? 'ឈ្មោះ' : 'Name'}</dt>
                    <dd className="text-right font-bold text-slate-900 dark:text-white">
                      {activeManualCase.userName}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">Email</dt>
                    <dd className="break-all text-right font-medium text-slate-700 dark:text-slate-200">
                      {activeManualCase.userEmail || '—'}
                    </dd>
                  </div>
                  {(matchedPaymentForManualCase?.userId || activeManualCase.userId) && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400">User ID</dt>
                      <dd className="break-all text-right font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {matchedPaymentForManualCase?.userId || activeManualCase.userId}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>

              {/* Receipt Screenshot Preview */}
              <div className="rounded-xl border border-amber-400/35 bg-amber-50/40 p-3.5 dark:border-amber-400/25 dark:bg-[#0B1220]">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                    {isKm ? 'រូបភាពវិក្កយបត្រ' : 'Receipt Screenshot'}
                  </h4>
                  {activeManualCase.receiptUrl && /^https?:\/\//i.test(activeManualCase.receiptUrl) && (
                    <a
                      href={activeManualCase.receiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0088FF] hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" />
                      {isKm ? 'បើកតំណដើម' : 'Open URL'}
                    </a>
                  )}
                </div>
                <div className="flex flex-col items-center justify-center gap-2">
                  {activeManualCase.hasReceiptImage ||
                  activeManualCase.receiptImageData ||
                  (activeManualCase.receiptUrl && activeManualCase.receiptUrl.startsWith('data:image/')) ? (
                    <>
                      <ManualReceiptThumbnail
                        caseItem={activeManualCase}
                        accessToken={session?.access_token ?? ''}
                        isKm={isKm}
                        sizeClass="h-52 w-full max-w-[280px]"
                        onZoom={(src, title) => setZoomedReceipt({ src, title })}
                      />
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        {isKm ? 'ចុចលើរូបភាពដើម្បីពង្រីកមើលធំ' : 'Click receipt image to zoom full size'}
                      </p>
                    </>
                  ) : (
                    <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      {isKm
                        ? 'មិនមានរូបភាពវិក្កយបត្រភ្ជាប់មកជាមួយទេ (សូមពិនិត្យលេខយោង)'
                        : 'No receipt screenshot image attached (check reference code).'}
                    </p>
                  )}
                </div>
              </div>

              {/* Transaction & Verification Metadata */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
                <h4 className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isKm ? 'ព័ត៌មានប្រតិបត្តិការ' : 'Transaction Details'}
                </h4>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">Case ID</dt>
                    <dd className="text-right font-mono font-bold text-slate-800 dark:text-slate-100">
                      {activeManualCase.caseId}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">Transaction ID</dt>
                    <dd className="break-all text-right font-mono text-[11px] text-slate-700 dark:text-slate-200">
                      {activeManualCase.tranId}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">
                      {isKm ? 'លេខយោងធនាគារ' : 'Bank Reference'}
                    </dt>
                    <dd className="break-all text-right font-mono font-semibold text-slate-800 dark:text-slate-100">
                      {activeManualCase.referenceCode || '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">{dict.admin.colMethod}</dt>
                    <dd className="text-right font-medium text-slate-700 dark:text-slate-200">
                      {matchedPaymentForManualCase?.method || 'KHQR'} ({activeManualCase.provider || 'bakong'})
                    </dd>
                  </div>
                  {matchedPaymentForManualCase?.qrMd5 && (
                    <div className="flex flex-col gap-0.5 rounded-lg bg-slate-50 p-2 dark:bg-[#111A2E]">
                      <dt className="text-[10px] font-semibold uppercase text-slate-400">MD5</dt>
                      <dd className="break-all font-mono text-[11px] text-slate-700 dark:text-slate-200">
                        {matchedPaymentForManualCase.qrMd5}
                      </dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">
                      {isKm ? 'បានដាក់ស្នើនៅ' : 'Submitted At'}
                    </dt>
                    <dd className="text-right text-slate-700 dark:text-slate-200">
                      {activeManualCase.createdAt.replace('T', ' ').slice(0, 19)}
                    </dd>
                  </div>
                  {activeManualCase.notes && (
                    <div className="rounded-lg bg-slate-50 p-2 dark:bg-[#111A2E]">
                      <dt className="text-[10px] font-semibold uppercase text-slate-400">
                        {isKm ? 'កំណត់ចំណាំអ្នកប្រើប្រាស់' : 'User Notes'}
                      </dt>
                      <dd className="mt-0.5 text-slate-700 dark:text-slate-200">
                        {activeManualCase.notes}
                      </dd>
                    </div>
                  )}
                  {activeManualCase.reviewedBy && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400">
                        {isKm ? 'ត្រួតពិនិត្យដោយ' : 'Reviewed By'}
                      </dt>
                      <dd className="text-right text-slate-700 dark:text-slate-200">
                        {activeManualCase.reviewedBy}
                        {activeManualCase.reviewedChannel ? ` (${activeManualCase.reviewedChannel})` : ''}
                      </dd>
                    </div>
                  )}
                  {activeManualCase.reviewedAt && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400">
                        {isKm ? 'ពេលវេលាត្រួតពិនិត្យ' : 'Reviewed At'}
                      </dt>
                      <dd className="text-right text-slate-700 dark:text-slate-200">
                        {activeManualCase.reviewedAt.replace('T', ' ').slice(0, 19)}
                      </dd>
                    </div>
                  )}
                  {activeManualCase.rejectedReason && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-50/70 p-2 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
                      <dt className="text-[10px] font-bold uppercase">
                        {isKm ? 'មូលហេតុបដិសេធ' : 'Rejection Reason'}
                      </dt>
                      <dd className="mt-0.5 font-semibold">{activeManualCase.rejectedReason}</dd>
                    </div>
                  )}
                </dl>
              </div>
            </div>

            {/* Sticky Modal Action Footer */}
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-[#0B1220]">
              {activeManualCase.status === 'open' && (
                <>
                  <button
                    type="button"
                    data-testid="manual-case-details-approve-btn"
                    disabled={busyActionId === activeManualCase.caseId}
                    onClick={() => void handleApproveCase(activeManualCase)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                  >
                    {busyActionId === activeManualCase.caseId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    {isKm ? 'បញ្ជាក់ & អនុម័ត' : 'Confirm / Approve'}
                  </button>
                  <button
                    type="button"
                    data-testid="manual-case-details-reject-btn"
                    disabled={Boolean(busyActionId)}
                    onClick={() => {
                      setRejectReason('');
                      setRejectTarget({
                        kind: 'case',
                        id: activeManualCase.caseId,
                        label: `${activeManualCase.userName} · ${activeManualCase.caseId}`,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-500 disabled:opacity-60"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    {isKm ? 'បដិសេធ' : 'Reject'}
                  </button>
                </>
              )}
              <button
                type="button"
                data-testid="manual-case-details-close-btn"
                onClick={() => setSelectedManualCase(null)}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#111A2E] dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {isKm ? 'បិទ' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Receipt / Diagnostic Details Modal */}
      {selectedReceipt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          onClick={() => setSelectedReceipt(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isKm ? 'ព័ត៌មានវិក្កយបត្រទូទាត់' : 'Payment receipt details'}
            className="flex w-full max-w-md max-h-[90dvh] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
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

            <div className="flex-1 overflow-y-auto p-5">
            {selectedCaseForReceipt && (
              <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-400/35 bg-amber-50/70 p-3 dark:bg-amber-500/10">
                <ManualReceiptThumbnail
                  caseItem={selectedCaseForReceipt}
                  accessToken={session?.access_token ?? ''}
                  isKm={isKm}
                  sizeClass="h-20 w-20"
                  onZoom={(src, title) => setZoomedReceipt({ src, title })}
                />
                <div className="min-w-0 flex-1 text-xs space-y-1">
                  <p className="font-mono font-bold text-amber-800 dark:text-amber-300">
                    {selectedCaseForReceipt.caseId}
                  </p>
                  {selectedCaseForReceipt.referenceCode && (
                    <p className="font-mono text-[11px] text-slate-700 dark:text-slate-200">
                      Ref: {selectedCaseForReceipt.referenceCode}
                    </p>
                  )}
                  {selectedCaseForReceipt.notes && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      {selectedCaseForReceipt.notes}
                    </p>
                  )}
                </div>
              </div>
            )}

            <dl className="space-y-2.5 text-xs">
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
                  {selectedReceipt.status === 'paid' || selectedReceipt.status === 'credited'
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
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-[#0B1220]">
              {selectedReceipt.status !== 'paid' &&
                selectedReceipt.status !== 'credited' &&
                selectedReceipt.status !== 'failed' && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busyActionId)}
                      onClick={() => {
                        const target = selectedReceipt;
                        setSelectedReceipt(null);
                        void handleConfirmPaymentRow(target);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {isKm ? 'អនុម័ត & បញ្ចូល Credit' : 'Approve & Credit'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedReceipt;
                        setSelectedReceipt(null);
                        setRejectReason('');
                        setRejectTarget({
                          kind: 'payment',
                          id: target.tran_id || target.uniquePaymentId,
                          label: `${target.userName} · ${target.uniquePaymentId}`,
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-500"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      {isKm ? 'បដិសេធ' : 'Reject'}
                    </button>
                  </>
                )}
              {(selectedReceipt.status === 'pending' ||
                selectedReceipt.status === 'verifying_manual') && (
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

      {/* Fullscreen Receipt Lightbox */}
      {zoomedReceipt && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setZoomedReceipt(null)}
        >
          <div
            className="relative max-h-[90dvh] max-w-2xl overflow-hidden rounded-2xl border border-white/15 bg-slate-950 p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-4 px-1 text-white">
              <p className="truncate text-xs font-bold">{zoomedReceipt.title}</p>
              <button
                type="button"
                onClick={() => setZoomedReceipt(null)}
                className="rounded-lg p-1 text-white/80 hover:bg-white/15 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={zoomedReceipt.src}
              alt={zoomedReceipt.title}
              className="max-h-[80dvh] w-auto rounded-xl object-contain"
            />
          </div>
        </div>
      )}
    </section>
  );
}
