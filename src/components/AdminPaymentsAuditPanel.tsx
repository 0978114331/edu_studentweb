import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  DollarSign,
  ExternalLink,
  Eye,
  FileImage,
  History,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import {
  approveAdminManualCase,
  fetchAdminPayments,
  markAdminAlertsReadApi,
  recheckAdminPayment,
  rejectAdminManualCase,
  type AdminAlertRow,
  type AdminManualCaseRow,
  type AdminPaymentRow,
  type AdminPaymentsResponse,
} from '@/lib/walletApi';
import BankReceivingCard from '@/components/BankReceivingCard';
import {
  ADMIN_SOUND_STORAGE_KEY,
  createEmptyAdminSnapshotState,
  detectAdminIncomingEvents,
  isSoundAlertEnabled,
  playAdminReviewAlertSound,
  setSoundAlertEnabled,
  shouldNotifyPaymentEvent,
  unlockPaymentAlertAudio,
  type AdminSnapshotState,
} from '@/lib/paymentSoundAlerts';

const ADMIN_POLL_INTERVAL_MS = 12000;

interface UseAdminPaymentsOptions {
  enablePolling?: boolean;
  onIncomingAlert?: (hasManualReview: boolean) => void;
}

function useAdminPaymentsData(options?: UseAdminPaymentsOptions) {
  const { session } = useAuth();
  const [data, setData] = useState<AdminPaymentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const snapshotRef = useRef<AdminSnapshotState>(createEmptyAdminSnapshotState());
  const onIncomingAlertRef = useRef(options?.onIncomingAlert);
  onIncomingAlertRef.current = options?.onIncomingAlert;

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
        const { nextState, events } = detectAdminIncomingEvents(snapshotRef.current, res);
        snapshotRef.current = nextState;
        const fresh = events.filter((ev) => shouldNotifyPaymentEvent(ev.eventKey));
        if (fresh.length > 0) {
          onIncomingAlertRef.current?.(fresh.some((ev) => ev.kind === 'manual_case_submitted'));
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

  useEffect(() => {
    if (!options?.enablePolling || !session?.access_token) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void load({ silent: true, reconcile: true });
    }, ADMIN_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load, options?.enablePolling, session?.access_token]);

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

  return { data, loading, error, reload: () => void load({ silent: false, reconcile: true }), markAllRead };
}

function alertBadgeMeta(type: AdminAlertRow['type'], dict: ReturnType<typeof getDashboardDict>) {
  if (type === 'payment_success') {
    return {
      label: dict.admin.alertSuccess,
      className: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      icon: CheckCircle2,
    };
  }
  if (type === 'webhook_duplicate') {
    return {
      label: dict.admin.alertDuplicate,
      className: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
      icon: ShieldAlert,
    };
  }
  if (type === 'manual_verification') {
    return {
      label: dict.admin.alertManualReview,
      className: 'bg-sky-500/15 text-[#0088FF]',
      icon: Clock,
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
                const meta = alertBadgeMeta(alert.type, dict);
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

export default function AdminPaymentsAuditPanel() {
  const { session } = useAuth();
  const { lang } = useLang();
  const dict = getDashboardDict(lang);
  const isKm = lang === 'km';

  const [chimeEnabled, setChimeEnabled] = useState<boolean>(() =>
    isSoundAlertEnabled(ADMIN_SOUND_STORAGE_KEY)
  );
  const chimeEnabledRef = useRef(chimeEnabled);
  chimeEnabledRef.current = chimeEnabled;

  useEffect(() => {
    unlockPaymentAlertAudio();
  }, []);

  const [recheckingId, setRecheckingId] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<DiagnosticNotice | null>(null);
  const [selectedReceipt, setSelectedReceipt] = useState<AdminPaymentRow | null>(null);
  const [busyCaseId, setBusyCaseId] = useState<string | null>(null);
  const [rejectingCaseId, setRejectingCaseId] = useState<string | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState<string>('');
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title: string } | null>(null);
  const [showActionLogs, setShowActionLogs] = useState<boolean>(false);

  const handleIncomingAlert = useCallback(() => {
    if (!chimeEnabledRef.current) return;
    playAdminReviewAlertSound();
  }, []);

  const { data, loading, error, reload, markAllRead } = useAdminPaymentsData({
    enablePolling: true,
    onIncomingAlert: handleIncomingAlert,
  });

  const toggleChime = () => {
    setChimeEnabled((prev) => {
      const next = !prev;
      setSoundAlertEnabled(ADMIN_SOUND_STORAGE_KEY, next);
      if (next) {
        playAdminReviewAlertSound({ force: true });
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
      reload();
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

  const handleApproveCase = async (c: AdminManualCaseRow) => {
    if (!session?.access_token || busyCaseId) return;
    setBusyCaseId(c.caseId);
    setDiagnostic(null);
    try {
      const res = await approveAdminManualCase({ accessToken: session.access_token }, c.caseId);
      setDiagnostic({
        paymentId: c.caseId,
        code: res.alreadyProcessed ? 'ALREADY_APPROVED' : 'APPROVED',
        message: res.message,
        tone: 'emerald',
      });
      reload();
    } catch (err) {
      setDiagnostic({
        paymentId: c.caseId,
        code: 'ERROR',
        message: err instanceof Error ? err.message : 'Failed to approve case.',
        tone: 'rose',
      });
    } finally {
      setBusyCaseId(null);
    }
  };

  const handleConfirmRejectCase = async (c: AdminManualCaseRow) => {
    if (!session?.access_token || busyCaseId) return;
    const cleanReason = rejectReasonInput.trim();
    if (cleanReason.length < 2) {
      setDiagnostic({
        paymentId: c.caseId,
        code: 'REASON_REQUIRED',
        message: isKm ? 'សូមបញ្ចូលមូលហេតុបដិសេធ (យ៉ាងតិច ២ តួអក្សរ)។' : 'Please enter a rejection reason (at least 2 characters).',
        tone: 'amber',
      });
      return;
    }
    setBusyCaseId(c.caseId);
    setDiagnostic(null);
    try {
      const res = await rejectAdminManualCase(
        { accessToken: session.access_token },
        c.caseId,
        cleanReason
      );
      setRejectingCaseId(null);
      setRejectReasonInput('');
      setDiagnostic({
        paymentId: c.caseId,
        code: res.alreadyProcessed ? 'ALREADY_REJECTED' : 'REJECTED',
        message: res.message,
        tone: 'amber',
      });
      reload();
    } catch (err) {
      setDiagnostic({
        paymentId: c.caseId,
        code: 'ERROR',
        message: err instanceof Error ? err.message : 'Failed to reject case.',
        tone: 'rose',
      });
    } finally {
      setBusyCaseId(null);
    }
  };

  useEffect(() => {
    if (!selectedReceipt && !lightboxImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxImage(null);
        setSelectedReceipt(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedReceipt, lightboxImage]);

  const summary = data?.summary;
  const payments = data?.payments ?? [];
  const manualCases = [...(data?.manualCases ?? [])].sort((a, b) => {
    if (a.status === 'open' && b.status !== 'open') return -1;
    if (a.status !== 'open' && b.status === 'open') return 1;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
  const openCasesCount = manualCases.filter((c) => c.status === 'open').length;
  const adminActionLogs = data?.adminActionLogs ?? [];
  const linkedManualCase = selectedReceipt?.manualCaseId
    ? manualCases.find((c) => c.caseId === selectedReceipt.manualCaseId) ?? null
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
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-600/10 text-brand-600 dark:bg-brand-500/20 dark:text-brand-300">
            <Coins className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              {dict.admin.auditTitle}
            </h2>
            {summary && (
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {formatTemplate(dict.admin.unreadCount, { count: summary.unreadAlertsCount })}
                {openCasesCount > 0 ? ` · ${openCasesCount} ${isKm ? 'រង់ចាំបញ្ជាក់' : 'pending review'}` : ''}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={toggleChime}
            aria-pressed={chimeEnabled}
            data-testid="admin-sound-toggle-btn"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-all duration-150 active:scale-95 ${
              chimeEnabled
                ? 'border-emerald-500/40 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
            title={isKm ? 'បើក/បិទសំឡេងជូនដំណឹងខ្លាំង' : 'Toggle loud alert sound'}
          >
            {chimeEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            <span className="hidden sm:inline">
              {isKm ? (chimeEnabled ? 'សំឡេង' : 'បិទសំឡេង') : chimeEnabled ? 'Alert Sound' : 'Muted'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => playAdminReviewAlertSound({ force: true })}
            aria-label={isKm ? 'សាកល្បងសំឡេង' : 'Test alert sound'}
            title={isKm ? 'សាកល្បងសំឡេងជូនដំណឹងខ្លាំង' : 'Test loud alert sound'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-50 text-amber-600 transition-all duration-150 hover:bg-amber-100 active:scale-95 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20"
          >
            <BellRing className="h-4 w-4" />
          </button>
          {summary && summary.unreadAlertsCount > 0 && (
            <button
              type="button"
              onClick={markAllRead}
              aria-label={dict.admin.markAllRead}
              title={dict.admin.markAllRead}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition-all duration-150 hover:bg-slate-100 active:scale-95 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <CheckCheck className="h-4 w-4" />
              <span className="hidden md:inline">{dict.admin.markAllRead}</span>
            </button>
          )}
          <button
            type="button"
            onClick={reload}
            aria-label={dict.admin.refresh}
            title={dict.admin.refresh}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition-all duration-150 hover:bg-slate-100 active:scale-95 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{dict.admin.refresh}</span>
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
            {summary?.pendingCount ?? 0}
          </p>
          {(summary?.verifyingManualCount ?? 0) > 0 && (
            <p className="mt-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300">
              {summary?.verifyingManualCount} {dict.admin.alertManualReview}
            </p>
          )}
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

      {/* Editable Bank & Account Receiving Info */}
      <div className="mt-4">
        <BankReceivingCard canEdit defaultEditing />
      </div>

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

      {/* Manual Receipt Photo Reviews Queue */}
      {manualCases.length > 0 && (
        <div className="mt-5 rounded-xl border border-amber-400/40 bg-amber-50/50 p-4 dark:border-amber-500/30 dark:bg-amber-500/5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileImage className="h-4 w-4 text-amber-600 dark:text-amber-300" />
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {isKm ? 'ពិនិត្យរូបថតវិក្កយបត្រដោយដៃ' : 'Manual Receipt Reviews'}
              </h3>
              {openCasesCount > 0 && (
                <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white">
                  {openCasesCount} {isKm ? 'រង់ចាំ' : 'pending'}
                </span>
              )}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {manualCases.map((c) => {
              const isBusy = busyCaseId === c.caseId;
              const isRejecting = rejectingCaseId === c.caseId;
              const amountText =
                c.currency === 'KHR'
                  ? `${Math.round(c.amountUsd ?? 0).toLocaleString()} KHR`
                  : `$${Number(c.amountUsd ?? 0).toFixed(2)}`;
              const statusCls =
                c.status === 'approved'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : c.status === 'rejected'
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'bg-amber-500/20 text-amber-800 dark:text-amber-200';
              const statusText =
                c.status === 'approved'
                  ? isKm ? 'បានអនុម័ត' : 'Approved'
                  : c.status === 'rejected'
                    ? isKm ? 'បានបដិសេធ' : 'Rejected'
                    : isKm ? 'រង់ចាំពិនិត្យ' : 'Pending Review';

              return (
                <div
                  key={c.caseId}
                  className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm dark:border-slate-700 dark:bg-[#0B1220]"
                >
                  <div className="flex gap-3">
                    {c.receiptImageData ? (
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxImage({
                            src: c.receiptImageData!,
                            title: `${c.caseId} · ${c.tranId}`,
                          })
                        }
                        className="group relative h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-[#111A2E]"
                        title={isKm ? 'ចុចដើម្បីពង្រីករូប' : 'Click to enlarge'}
                      >
                        <img
                          src={c.receiptImageData}
                          alt={c.caseId}
                          className="h-full w-full object-cover transition group-hover:scale-105"
                        />
                        <span className="absolute inset-x-0 bottom-0 bg-black/60 py-0.5 text-center text-[9px] font-semibold text-white">
                          {isKm ? 'ពង្រីក' : 'Zoom'}
                        </span>
                      </button>
                    ) : (
                      <div className="flex h-24 w-24 shrink-0 flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-[10px] text-slate-400 dark:border-slate-700 dark:bg-[#111A2E]">
                        <FileImage className="mb-1 h-5 w-5" />
                        <span>{isKm ? 'គ្មានរូបថត' : 'No photo'}</span>
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-1 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-white">
                          {c.caseId}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusCls}`}>
                          {statusText}
                        </span>
                      </div>
                      <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                        {c.userName || 'Student'}
                        {c.userEmail ? ` · ${c.userEmail}` : ''}
                      </p>
                      <p className="text-[11px] font-bold text-amber-600 dark:text-amber-300">
                        {amountText} (+{(c.credits ?? 0).toLocaleString()} Credits) · {c.method || 'KHQR'}
                      </p>
                      <p className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        TXN: {c.tranId}
                      </p>
                      {c.referenceCode && (
                        <p className="truncate font-mono text-[10px] text-slate-600 dark:text-slate-300">
                          Ref: {c.referenceCode}
                        </p>
                      )}
                      {c.receiptUrl && (
                        <a
                          href={c.receiptUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#0088FF] hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" />
                          {isKm ? 'បើកតំណវិក្កយបត្រ' : 'Open receipt link'}
                        </a>
                      )}
                    </div>
                  </div>

                  {c.notes && (
                    <p className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600 dark:bg-[#111A2E] dark:text-slate-300">
                      {c.notes}
                    </p>
                  )}

                  {c.status === 'rejected' && c.rejectedReason && (
                    <p className="rounded-lg border border-rose-500/30 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
                      {isKm ? 'មូលហេតុបដិសេធ' : 'Rejected reason'}: {c.rejectedReason}
                    </p>
                  )}

                  {c.reviewedBy && c.status !== 'open' && (
                    <p className="text-[10px] text-slate-400">
                      {isKm ? 'ពិនិត្យដោយ' : 'Reviewed by'}: {c.reviewedBy}
                      {c.reviewedAt ? ` · ${c.reviewedAt.replace('T', ' ').slice(0, 19)}` : ''}
                    </p>
                  )}

                  {c.status === 'open' && (
                    <div className="space-y-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                      {isRejecting ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={rejectReasonInput}
                            onChange={(e) => setRejectReasonInput(e.target.value)}
                            placeholder={
                              isKm
                                ? 'បញ្ចូលមូលហេតុបដិសេធ (ឧ. រូបភាពមិនច្បាស់)...'
                                : 'Rejection reason (e.g. unclear photo, wrong amount)...'
                            }
                            maxLength={300}
                            className="w-full rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-rose-500 dark:border-rose-500/40 dark:bg-[#111A2E] dark:text-white"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingCaseId(null);
                                setRejectReasonInput('');
                              }}
                              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                            >
                              {isKm ? 'បោះបង់' : 'Cancel'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleConfirmRejectCase(c)}
                              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-rose-500 disabled:opacity-60"
                            >
                              {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                              {isKm ? 'បញ្ជាក់បដិសេធ' : 'Confirm Reject'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingCaseId(c.caseId);
                              setRejectReasonInput('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-700 transition-all duration-150 hover:bg-rose-100 active:scale-95 disabled:opacity-60 dark:bg-rose-500/10 dark:text-rose-300"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            {isKm ? 'បដិសេធ' : 'Reject'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleApproveCase(c)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-[11px] font-bold text-white shadow-sm shadow-emerald-600/20 transition-all duration-150 hover:bg-emerald-500 active:scale-95 disabled:opacity-60"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            {isKm ? 'អនុម័ត' : 'Approve'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Immutable Admin Action Log */}
      {adminActionLogs.length > 0 && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-[#0B1220]">
          <button
            type="button"
            onClick={() => setShowActionLogs((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200"
          >
            <span className="inline-flex items-center gap-2">
              <History className="h-3.5 w-3.5 text-[#0088FF]" />
              {isKm
                ? `ប្រវត្តិសកម្មភាព Admin (${adminActionLogs.length})`
                : `Admin Action Log (${adminActionLogs.length})`}
            </span>
            {showActionLogs ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showActionLogs && (
            <div className="max-h-60 overflow-y-auto border-t border-slate-200 px-4 py-2 dark:border-slate-800">
              <ul className="divide-y divide-slate-200/70 text-[11px] dark:divide-slate-800">
                {adminActionLogs.map((log) => (
                  <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          log.action === 'approve'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {log.action}
                      </span>
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {log.caseId}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        by {log.actor} ({log.channel === 'telegram_bot' ? 'Telegram Bot' : 'Dashboard'})
                      </span>
                      {log.creditsAdded > 0 && (
                        <span className="font-bold text-amber-600 dark:text-amber-300">
                          +{log.creditsAdded} cr
                        </span>
                      )}
                      {log.reason && (
                        <span className="text-slate-600 dark:text-slate-300">· {log.reason}</span>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-slate-400">
                      {log.createdAt.replace('T', ' ').slice(0, 19)}
                    </span>
                  </li>
                ))}
              </ul>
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
          <table className="w-full min-w-[820px] text-left text-xs">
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
                const isSettled = payment.status === 'paid' || payment.status === 'credited';
                const canRecheck = payment.status === 'pending' || payment.status === 'verifying_manual';
                const statusBadge =
                  payment.webhookStatus === 'duplicate_blocked'
                    ? {
                        text: dict.admin.alertDuplicate,
                        cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
                      }
                    : isSettled
                      ? {
                          text:
                            payment.status === 'credited'
                              ? dict.admin.statusCredited
                              : dict.admin.statusPaid,
                          cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
                        }
                      : payment.status === 'verifying_manual'
                        ? {
                            text: dict.admin.statusVerifyingManual,
                            cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                          }
                        : payment.status === 'failed'
                          ? {
                              text: dict.admin.statusFailed,
                              cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
                            }
                          : payment.status === 'expired' || payment.isExpired
                            ? {
                                text: isKm ? 'ផុតកំណត់' : 'Expired',
                                cls: 'bg-slate-200/80 text-slate-600 dark:bg-slate-700/60 dark:text-slate-300',
                              }
                            : {
                                text: dict.admin.statusPending,
                                cls: 'bg-sky-500/15 text-[#0088FF]',
                              };

                const isRechecking = recheckingId === rowKey;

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
                        <p className="mt-0.5 font-mono text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                          Case: {payment.manualCaseId}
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
                      {isSettled ? `+${payment.credits.toLocaleString()}` : '0'}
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
                      {payment.verifiedBy && (
                        <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                          {payment.verifiedBy}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500 dark:text-slate-400">
                      <p>{payment.createdAt.replace('T', ' ').slice(0, 19)}</p>
                      <div className="mt-1 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedReceipt(payment)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          title={isKm ? 'មើលព័ត៌មានលម្អិត' : 'View receipt details'}
                        >
                          <Eye className="h-3 w-3" />
                          {isKm ? 'លម្អិត' : 'Receipt'}
                        </button>
                        {canRecheck && (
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
              {selectedReceipt.verifiedBy && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500 dark:text-slate-400">
                    {isKm ? 'បានផ្ទៀងផ្ទាត់ដោយ' : 'Verified by'}
                  </dt>
                  <dd className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    {selectedReceipt.verifiedBy}
                  </dd>
                </div>
              )}
              {selectedReceipt.manualCaseId && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500 dark:text-slate-400">
                    {dict.topup.modalCaseIdLabel}
                  </dt>
                  <dd className="font-mono font-semibold text-amber-600 dark:text-amber-300">
                    {selectedReceipt.manualCaseId}
                  </dd>
                </div>
              )}
              {selectedReceipt.referenceCode && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500 dark:text-slate-400">
                    {dict.topup.modalRefLabel}
                  </dt>
                  <dd className="break-all font-mono text-slate-700 dark:text-slate-200">
                    {selectedReceipt.referenceCode}
                  </dd>
                </div>
              )}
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
              {linkedManualCase?.receiptImageData && (
                <div className="pt-1">
                  <dt className="mb-1 text-[10px] font-semibold uppercase text-slate-400">
                    {isKm ? 'រូបថតវិក្កយបត្រ' : 'Uploaded Receipt Photo'}
                  </dt>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxImage({
                        src: linkedManualCase.receiptImageData!,
                        title: `${linkedManualCase.caseId} · ${linkedManualCase.tranId}`,
                      })
                    }
                    className="w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-[#0B1220]"
                  >
                    <img
                      src={linkedManualCase.receiptImageData}
                      alt={linkedManualCase.caseId}
                      className="max-h-56 w-full object-contain"
                    />
                  </button>
                </div>
              )}
            </dl>

            <div className="mt-5 flex items-center justify-end gap-2">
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

      {/* Full-size Receipt Photo Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-3xl overflow-hidden rounded-2xl border border-slate-700 bg-[#0B1220] p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-3 px-1">
              <span className="font-mono text-xs font-bold text-white">{lightboxImage.title}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close"
                className="rounded-lg p-1 text-slate-300 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={lightboxImage.src}
              alt={lightboxImage.title}
              className="max-h-[80vh] w-auto max-w-full rounded-xl object-contain"
            />
          </div>
        </div>
      )}
    </section>
  );
}
