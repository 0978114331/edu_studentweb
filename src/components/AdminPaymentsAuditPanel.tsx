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
  Eye,
  Loader2,
  MessageSquare,
  Pencil,
  RefreshCw,
  Send,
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
  approveAdminManualCaseApi,
  confirmAdminPaymentApi,
  deleteAdminPaymentsApi,
  fetchAdminPayments,
  markAdminAlertsReadApi,
  notifyAdminPaymentUserApi,
  recheckAdminPayment,
  rejectAdminManualCaseApi,
  rejectAdminPaymentApi,
  updateAdminPaymentApi,
  type AdminAlertRow,
  type AdminManualCaseRow,
  type AdminPaymentRow,
  type AdminPaymentsResponse,
  type PaymentMethod,
} from '@/lib/walletApi';
import { subscribePaymentEventsStream } from '@/lib/paymentRealtimeClient';
import { dispatchWalletUpdated } from '@/lib/paymentSoundAlerts';
import BankReceivingCard from '@/components/BankReceivingCard';

const CHIME_STORAGE_KEY = 'edu-admin-payment-chime';
const ADMIN_POLL_INTERVAL_MS = 12000;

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
  enableRealtime?: boolean;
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
        window.dispatchEvent(new CustomEvent('edu:admin-payments-updated', { detail: res.summary }));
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

  useEffect(() => {
    if (!options?.enableRealtime || !session?.access_token) return;
    return subscribePaymentEventsStream({
      accessToken: session.access_token,
      userEmail: session.user?.email ?? null,
      onMessage: (evt) => {
        if (
          evt.type === 'pending_purchase_created' ||
          evt.type === 'manual_case_created' ||
          evt.type === 'manual_case_resolved' ||
          evt.type === 'payment_approved' ||
          evt.type === 'payment_rejected'
        ) {
          void load({ silent: true, reconcile: false });
        }
      },
    });
  }, [load, options?.enableRealtime, session?.access_token, session?.user?.email]);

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
      window.dispatchEvent(new CustomEvent('edu:admin-payments-updated'));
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
  if (type === 'manual_verification') {
    return {
      label: 'Manual Review',
      className: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
      icon: Clock,
    };
  }
  if (type === 'webhook_duplicate') {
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
  const { session } = useAuth();
  const { lang } = useLang();
  const dict = getDashboardDict(lang);
  const isKm = lang === 'km';
  const { data, reload, markAllRead } = useAdminPaymentsData({ enableRealtime: true });
  const [open, setOpen] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [bellNotice, setBellNotice] = useState<string | null>(null);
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

  const paymentById = new Map<string, AdminPaymentRow>();
  for (const p of data?.payments ?? []) {
    if (p.uniquePaymentId) paymentById.set(p.uniquePaymentId, p);
    if (p.tran_id) paymentById.set(p.tran_id, p);
    if (p.id) paymentById.set(p.id, p);
  }

  const rawAlerts = data?.alerts ?? [];
  const seenAlertKeys = new Set<string>();
  const alerts: AdminAlertRow[] = [];
  for (const item of rawAlerts) {
    const key = `${item.paymentId}::${item.type}`;
    if (seenAlertKeys.has(key)) continue;
    seenAlertKeys.add(key);
    alerts.push(item);
  }

  const actionablePending = (data?.payments ?? []).filter(
    (p) => (p.status === 'pending' || p.status === 'verifying_manual') && !p.isExpired
  );
  const actionableCount = data?.summary?.actionableCount ?? actionablePending.length;
  const unreadAlertsCount = alerts.filter((a) => !a.isRead).length;
  const badgeCount = Math.max(actionableCount, unreadAlertsCount);

  const handleQuickConfirm = async (payment: AdminPaymentRow) => {
    if (!session?.access_token || confirmingId) return;
    const tranId = payment.tran_id || payment.uniquePaymentId;
    setConfirmingId(tranId);
    setBellNotice(null);
    try {
      const res = await confirmAdminPaymentApi(
        {
          accessToken: session.access_token,
          userEmail: session.user?.email ?? null,
        },
        {
          tranId,
          sendMessageToUser: true,
        }
      );
      dispatchWalletUpdated({ balance: res.balance, credit: res.credit });
      setBellNotice(
        isKm
          ? `បានបញ្ជាក់ ${tranId} (+${res.creditsAdded} CR)`
          : `Confirmed ${tranId} (+${res.creditsAdded} CR)`
      );
      reload();
    } catch (err) {
      setBellNotice(err instanceof Error ? err.message : 'Confirm failed');
    } finally {
      setConfirmingId(null);
    }
  };

  const inspectPayment = (paymentId: string) => {
    if (onOpenAudit) {
      onOpenAudit();
    }
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('edu:admin-inspect-payment', { detail: { tranId: paymentId } })
      );
    }, 60);
    setOpen(false);
  };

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
        data-testid="admin-alerts-bell-btn"
        className="btn-outline relative !py-2 !px-3 text-xs"
      >
        <Bell className="h-4 w-4 text-amber-500" />
        <span className="hidden sm:inline">{dict.admin.alertsTitle}</span>
        {badgeCount > 0 && (
          <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label={dict.admin.alertsTitle}
          className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111A2E] sm:w-[400px]"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                {dict.admin.alertsTitle}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {actionableCount > 0
                  ? isKm
                    ? `រង់ចាំផ្ទៀងផ្ទាត់ ${actionableCount} · មិនទាន់អាន ${unreadAlertsCount}`
                    : `${actionableCount} pending review · ${unreadAlertsCount} unread`
                  : formatTemplate(dict.admin.unreadCount, { count: unreadAlertsCount })}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {unreadAlertsCount > 0 && (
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

          {bellNotice && (
            <div className="border-b border-emerald-200 bg-emerald-50/80 px-4 py-2 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
              {bellNotice}
            </div>
          )}

          <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/70">
            {actionablePending.slice(0, 4).map((pendingPay) => {
              const tranId = pendingPay.tran_id || pendingPay.uniquePaymentId;
              const isBusy = confirmingId === tranId;
              return (
                <div
                  key={`pending-${tranId}`}
                  className="bg-amber-50/55 px-4 py-3 text-xs dark:bg-amber-500/10"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                      <Clock className="h-3 w-3" />
                      {pendingPay.status === 'verifying_manual'
                        ? isKm
                          ? 'វិក្កយបត្ររង់ចាំផ្ទៀងផ្ទាត់'
                          : 'Manual Review'
                        : isKm
                          ? 'ការទិញថ្មីរង់ចាំបញ្ជាក់'
                          : 'Pending Order'}
                    </span>
                    <span className="font-mono font-extrabold text-slate-900 dark:text-white">
                      {formatPaymentAmount(pendingPay).primary}
                    </span>
                  </div>
                  <p className="mt-1 font-semibold text-slate-800 dark:text-slate-100">
                    {pendingPay.userName} · <span className="font-mono text-[11px] text-slate-500">{tranId}</span>
                  </p>
                  {pendingPay.userEmail && (
                    <p className="mt-0.5 text-[11px] text-sky-700 dark:text-sky-300">
                      Email: {pendingPay.userEmail}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => inspectPayment(tranId)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <Eye className="h-3 w-3" />
                      {isKm ? 'ពិនិត្យលម្អិត' : 'Inspect Details'}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleQuickConfirm(pendingPay)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                    >
                      {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                      {isKm ? 'បញ្ជាក់ភ្ញៀវ' : 'Confirm'}
                    </button>
                  </div>
                </div>
              );
            })}

            {alerts.length === 0 && actionablePending.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {dict.admin.noAlerts}
              </p>
            ) : (
              alerts.slice(0, 10).map((alert) => {
                const meta = alertBadgeMeta(alert.type, dict);
                const Icon = meta.icon;
                const linkedPayment = paymentById.get(alert.paymentId);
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
                    {linkedPayment?.userEmail && (
                      <p className="mt-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                        Email: {linkedPayment.userEmail}
                      </p>
                    )}
                    {linkedPayment && (
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => inspectPayment(linkedPayment.tran_id || linkedPayment.uniquePaymentId)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          <Eye className="h-3 w-3" />
                          {isKm ? 'ពិនិត្យលម្អិត' : 'Inspect Details'}
                        </button>
                        {(linkedPayment.status === 'pending' || linkedPayment.status === 'verifying_manual') && (
                          <button
                            type="button"
                            disabled={confirmingId === (linkedPayment.tran_id || linkedPayment.uniquePaymentId)}
                            onClick={() => void handleQuickConfirm(linkedPayment)}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                          >
                            <Check className="h-3 w-3" />
                            {isKm ? 'បញ្ជាក់' : 'Confirm'}
                          </button>
                        )}
                      </div>
                    )}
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
}: {
  showBankCard?: boolean;
}) {
  const { session } = useAuth();
  const { lang } = useLang();
  const dict = getDashboardDict(lang);
  const isKm = lang === 'km';

  const [chimeEnabled, setChimeEnabled] = useState<boolean>(readInitialChimeEnabled);
  const chimeEnabledRef = useRef(chimeEnabled);
  chimeEnabledRef.current = chimeEnabled;
  const audioCtxRef = useRef<AudioContext | null>(null);

  const [recheckingId, setRecheckingId] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<DiagnosticNotice | null>(null);
  const [selectedReceipt, setSelectedReceipt] = useState<AdminPaymentRow | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reviewingCaseId, setReviewingCaseId] = useState<string | null>(null);
  const [rejectingCase, setRejectingCase] = useState<AdminManualCaseRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [previewReceiptImage, setPreviewReceiptImage] = useState<string | null>(null);
  const [paymentActionModal, setPaymentActionModal] = useState<{
    mode: 'confirm' | 'reject' | 'message';
    payment: AdminPaymentRow;
  } | null>(null);
  const [actionExpectedUsd, setActionExpectedUsd] = useState('');
  const [actionRejectReason, setActionRejectReason] = useState('');
  const [actionBotMessage, setActionBotMessage] = useState('');
  const [actionSendToBot, setActionSendToBot] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);

  const [editingPayment, setEditingPayment] = useState<AdminPaymentRow | null>(null);
  const [editAmountUsd, setEditAmountUsd] = useState('');
  const [editCredits, setEditCredits] = useState('');
  const [editStatus, setEditStatus] = useState<AdminPaymentRow['status']>('paid');
  const [editMethod, setEditMethod] = useState<PaymentMethod>('KHQR');
  const [editUserEmail, setEditUserEmail] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  const handleNewPaymentIds = useCallback((newIds: string[]) => {
    if (!chimeEnabledRef.current || newIds.length === 0) return;
    playPaymentChime(audioCtxRef);
  }, []);

  const { data, loading, error, reload, markAllRead } = useAdminPaymentsData({
    enablePolling: true,
    enableRealtime: true,
    onNewPaymentIds: handleNewPaymentIds,
  });

  useEffect(() => {
    const onInspect = (evt: Event) => {
      const tranId = (evt as CustomEvent<{ tranId?: string } | undefined>).detail?.tranId;
      if (!tranId || !data?.payments) return;
      const found = data.payments.find(
        (p) => p.uniquePaymentId === tranId || p.tran_id === tranId || p.id === tranId
      );
      if (found) setSelectedReceipt(found);
    };
    window.addEventListener('edu:admin-inspect-payment', onInspect);
    return () => window.removeEventListener('edu:admin-inspect-payment', onInspect);
  }, [data?.payments]);

  const openEditPaymentModal = (payment: AdminPaymentRow) => {
    setEditAmountUsd(String(payment.amountUsd ?? 0));
    setEditCredits(String(payment.credits ?? 0));
    setEditStatus(payment.status);
    setEditMethod(payment.method || 'KHQR');
    setEditUserEmail(payment.userEmail || '');
    setEditNotes(payment.adminNote || payment.rejectedReason || '');
    setEditingPayment(payment);
  };

  const handleSaveEditedPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session?.access_token || !editingPayment || editBusy) return;
    setEditBusy(true);
    try {
      const res = await updateAdminPaymentApi(
        {
          accessToken: session.access_token,
          userEmail: session.user?.email ?? null,
        },
        {
          tranId: editingPayment.tran_id || editingPayment.uniquePaymentId,
          amountUsd: Number(editAmountUsd),
          credits: Number(editCredits),
          status: editStatus,
          method: editMethod,
          userEmail: editUserEmail.trim() || undefined,
          notes: editNotes.trim() || null,
        }
      );
      setDiagnostic({
        paymentId: editingPayment.uniquePaymentId,
        code: 'UPDATED',
        message: isKm
          ? `បានកែប្រែប្រតិបត្តិការ ${editingPayment.uniquePaymentId} រួចរាល់${res.creditDeltaApplied !== 0 ? ` (${res.creditDeltaApplied > 0 ? '+' : ''}${res.creditDeltaApplied} CR)` : ''}។`
          : `Updated ${editingPayment.uniquePaymentId}${res.creditDeltaApplied !== 0 ? ` (${res.creditDeltaApplied > 0 ? '+' : ''}${res.creditDeltaApplied} CR)` : ''}.`,
        tone: 'emerald',
      });
      setEditingPayment(null);
      reload();
    } catch (err) {
      setDiagnostic({
        paymentId: editingPayment.uniquePaymentId,
        code: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to update payment.',
        tone: 'rose',
      });
    } finally {
      setEditBusy(false);
    }
  };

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

  useEffect(() => {
    if (!selectedReceipt && !confirmDeleteIds && !rejectingCase && !previewReceiptImage && !paymentActionModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewReceiptImage) setPreviewReceiptImage(null);
        else if (paymentActionModal && !actionBusy) setPaymentActionModal(null);
        else if (rejectingCase && !reviewingCaseId) setRejectingCase(null);
        else if (confirmDeleteIds && !deleting) setConfirmDeleteIds(null);
        else if (selectedReceipt) setSelectedReceipt(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedReceipt, confirmDeleteIds, deleting, rejectingCase, reviewingCaseId, previewReceiptImage, paymentActionModal, actionBusy]);

  const openPaymentActionModal = (mode: 'confirm' | 'reject' | 'message', payment: AdminPaymentRow) => {
    const expectedUsd =
      String(payment.currency || 'USD').toUpperCase() === 'KHR'
        ? payment.amountUsd / 4000
        : payment.amountUsd;
    const expectedCredits = payment.creditsExpected ?? payment.credits;
    setActionExpectedUsd(expectedUsd > 0 ? expectedUsd.toFixed(2) : '');
    setActionRejectReason('');
    setActionSendToBot(true);
    if (mode === 'confirm') {
      setActionBotMessage(
        isKm
          ? `ការទូទាត់ ${payment.uniquePaymentId} ចំនួន $${expectedUsd.toFixed(2)} ត្រូវបានបញ្ជាក់ជោគជ័យ! បានបន្ថែម +${expectedCredits.toLocaleString()} Credits ចូលគណនីរបស់អ្នក។`
          : `Payment ${payment.uniquePaymentId} ($${expectedUsd.toFixed(2)}) has been confirmed! +${expectedCredits.toLocaleString()} Credits added to your account.`
      );
    } else if (mode === 'reject') {
      setActionBotMessage(
        isKm
          ? `ការទូទាត់ ${payment.uniquePaymentId} ($${expectedUsd.toFixed(2)}) មិនត្រូវបានអនុម័តទេ។ សូមពិនិត្យវិក្កយបត្រ និងទាក់ទង Admin។`
          : `Payment ${payment.uniquePaymentId} ($${expectedUsd.toFixed(2)}) was not approved. Please check your receipt or contact Admin.`
      );
    } else {
      setActionBotMessage('');
    }
    setPaymentActionModal({ mode, payment });
  };

  const handleSubmitPaymentAction = async () => {
    if (!session?.access_token || !paymentActionModal || actionBusy) return;
    const { mode, payment } = paymentActionModal;
    const tranId = payment.tran_id || payment.uniquePaymentId;
    const authPayload = {
      accessToken: session.access_token,
      userEmail: session.user?.email ?? null,
    };
    setActionBusy(true);
    try {
      if (mode === 'confirm') {
        const parsedExpected = Number(actionExpectedUsd);
        const expectedAmountUsd =
          Number.isFinite(parsedExpected) && parsedExpected > 0 ? parsedExpected : undefined;
        const res = await confirmAdminPaymentApi(authPayload, {
          tranId,
          expectedAmountUsd,
          adminMessage: actionBotMessage.trim() || undefined,
          sendMessageToUser: actionSendToBot,
        });
        setDiagnostic({
          paymentId: payment.uniquePaymentId,
          code: res.alreadyProcessed ? 'ALREADY_PAID' : 'CONFIRMED',
          message: isKm
            ? `បានបញ្ជាក់ការទូទាត់ ${payment.uniquePaymentId} និងបញ្ចូល +${res.creditsAdded.toLocaleString()} Credits រួចរាល់${actionSendToBot ? ' (បានផ្ញើសារទៅ Bot អ្នកប្រើ)' : ''}។`
            : `Confirmed ${payment.uniquePaymentId} (+${res.creditsAdded.toLocaleString()} Credits)${actionSendToBot ? ' and notified user inbox' : ''}.`,
          tone: 'emerald',
        });
        dispatchWalletUpdated({ balance: res.balance, credit: res.credit });
      } else if (mode === 'reject') {
        const cleanReason =
          actionRejectReason.trim() ||
          (isKm ? 'ចំនួនទឹកប្រាក់ ឬវិក្កយបត្រមិនត្រឹមត្រូវ' : 'Payment verification failed');
        await rejectAdminPaymentApi(authPayload, {
          tranId,
          reason: cleanReason,
          adminMessage: actionBotMessage.trim() || undefined,
          sendMessageToUser: actionSendToBot,
        });
        setDiagnostic({
          paymentId: payment.uniquePaymentId,
          code: 'REJECTED',
          message: isKm
            ? `បានបដិសេធ ${payment.uniquePaymentId}: ${cleanReason}`
            : `Rejected ${payment.uniquePaymentId}: ${cleanReason}`,
          tone: 'amber',
        });
      } else {
        const cleanMsg = actionBotMessage.trim();
        if (!cleanMsg) return;
        const isPaid = payment.status === 'paid' || payment.status === 'credited';
        const isFailed = payment.status === 'failed';
        await notifyAdminPaymentUserApi(authPayload, {
          userId: payment.userId,
          userEmail: payment.userEmail,
          tranId: payment.uniquePaymentId,
          status: isPaid ? 'success' : isFailed ? 'failed' : 'info',
          amountUsd: payment.amountUsd,
          currency: payment.currency || 'USD',
          credits: payment.creditsExpected ?? payment.credits,
          message: cleanMsg,
        });
        setDiagnostic({
          paymentId: payment.uniquePaymentId,
          code: 'BOT_SENT',
          message: isKm
            ? `បានផ្ញើសារទៅកាន់ Telegram Bot របស់ ${payment.userEmail || payment.userName} រួចរាល់។`
            : `Sent message to ${payment.userEmail || payment.userName}'s Telegram Bot inbox.`,
          tone: 'emerald',
        });
      }
      setPaymentActionModal(null);
      setSelectedReceipt(null);
      reload();
    } catch (err) {
      setDiagnostic({
        paymentId: payment.uniquePaymentId,
        code: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to complete payment action.',
        tone: 'rose',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleApproveManualCase = async (manualCase: AdminManualCaseRow) => {
    if (!session?.access_token || reviewingCaseId) return;
    setReviewingCaseId(manualCase.caseId);
    try {
      const res = await approveAdminManualCaseApi(
        { accessToken: session.access_token },
        manualCase.caseId
      );
      setDiagnostic({
        paymentId: manualCase.tranId,
        code: res.alreadyProcessed ? 'ALREADY_APPROVED' : 'APPROVED',
        message: isKm
          ? `បានអនុម័តករណី ${manualCase.caseId} (+${res.creditsAdded} Credits)`
          : `Approved ${manualCase.caseId} (+${res.creditsAdded} Credits)`,
        tone: 'emerald',
      });
      reload();
    } catch (err) {
      setDiagnostic({
        paymentId: manualCase.tranId,
        code: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to approve manual verification case.',
        tone: 'rose',
      });
    } finally {
      setReviewingCaseId(null);
    }
  };

  const handleConfirmRejectManualCase = async () => {
    if (!session?.access_token || !rejectingCase || reviewingCaseId) return;
    const cleanReason = rejectReason.trim();
    if (!cleanReason) return;
    setReviewingCaseId(rejectingCase.caseId);
    try {
      await rejectAdminManualCaseApi(
        { accessToken: session.access_token },
        rejectingCase.caseId,
        cleanReason
      );
      setDiagnostic({
        paymentId: rejectingCase.tranId,
        code: 'REJECTED',
        message: isKm
          ? `បានបដិសេធករណី ${rejectingCase.caseId}: ${cleanReason}`
          : `Rejected ${rejectingCase.caseId}: ${cleanReason}`,
        tone: 'amber',
      });
      setRejectingCase(null);
      setRejectReason('');
      reload();
    } catch (err) {
      setDiagnostic({
        paymentId: rejectingCase.tranId,
        code: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to reject manual verification case.',
        tone: 'rose',
      });
    } finally {
      setReviewingCaseId(null);
    }
  };

  const summary = data?.summary;
  const payments = data?.payments ?? [];
  const openManualCases = (data?.manualCases ?? []).filter((c) => c.status === 'open');
  const allRowKeys = payments.map((p) => p.uniquePaymentId || p.id);
  const allSelected = allRowKeys.length > 0 && allRowKeys.every((k) => selectedKeys.has(k));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(allRowKeys));
    }
  };

  const toggleSelectRow = (rowKey: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteIds || confirmDeleteIds.length === 0 || !session?.access_token) return;
    setDeleting(true);
    try {
      await deleteAdminPaymentsApi({ accessToken: session.access_token }, confirmDeleteIds);
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const id of confirmDeleteIds) next.delete(id);
        return next;
      });
      setConfirmDeleteIds(null);
      setDiagnostic({
        paymentId: confirmDeleteIds.length === 1 ? confirmDeleteIds[0] : `${confirmDeleteIds.length} items`,
        code: 'DELETED',
        message: isKm
          ? `បានលុបទិន្នន័យទូទាត់ចំនួន ${confirmDeleteIds.length} រួចរាល់។`
          : `Deleted ${confirmDeleteIds.length} payment record(s).`,
        tone: 'emerald',
      });
      reload();
    } catch (err) {
      setDiagnostic({
        paymentId: 'DELETE',
        code: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to delete payment records.',
        tone: 'rose',
      });
    } finally {
      setDeleting(false);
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

      {/* Editable Bank & Account Receiving Info */}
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

      {/* Open Manual Verification Cases Queue */}
      {openManualCases.length > 0 && (
        <div
          data-testid="admin-manual-cases-queue"
          className="mt-4 rounded-xl border border-amber-400/40 bg-amber-50/70 p-3.5 dark:border-amber-500/30 dark:bg-amber-500/10"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-amber-900 dark:text-amber-200">
              {isKm
                ? `វិក្កយបត្ររង់ចាំផ្ទៀងផ្ទាត់ (${openManualCases.length})`
                : `Manual Receipts Awaiting Review (${openManualCases.length})`}
            </p>
          </div>
          <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
            {openManualCases.map((mc) => {
              const busy = reviewingCaseId === mc.caseId;
              const amt =
                mc.currency === 'KHR'
                  ? `${Number(mc.amountUsd ?? 0).toLocaleString()} KHR`
                  : `$${Number(mc.amountUsd ?? 0).toFixed(2)}`;
              return (
                <div
                  key={mc.caseId}
                  className="flex items-start gap-3 rounded-xl border border-amber-300/60 bg-white p-3 text-xs shadow-xs dark:border-slate-700 dark:bg-[#0B1220]"
                >
                  {mc.receiptImageData && (
                    <button
                      type="button"
                      onClick={() => setPreviewReceiptImage(mc.receiptImageData)}
                      className="shrink-0 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700"
                      title={isKm ? 'ចុចដើម្បីពង្រីករូបភាព' : 'Click to enlarge receipt'}
                    >
                      <img
                        src={mc.receiptImageData}
                        alt={mc.caseId}
                        className="h-14 w-14 object-cover"
                      />
                    </button>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-white">
                        {mc.caseId}
                      </span>
                      <span className="font-mono font-bold text-amber-600 dark:text-amber-300">
                        {amt} (+{Number(mc.credits ?? 0).toLocaleString()})
                      </span>
                    </div>
                    <p className="truncate font-semibold text-slate-700 dark:text-slate-200">
                      {mc.userName} {mc.userEmail ? `(${mc.userEmail})` : ''}
                    </p>
                    {mc.referenceCode && (
                      <p className="truncate font-mono text-[10px] text-slate-500">
                        Ref: {mc.referenceCode}
                      </p>
                    )}
                    {mc.receiptUrl && (
                      <a
                        href={mc.receiptUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block truncate text-[10px] font-semibold text-[#0088FF] underline"
                      >
                        {mc.receiptUrl}
                      </a>
                    )}
                    {mc.notes && (
                      <p className="line-clamp-2 text-[10px] text-slate-500">{mc.notes}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApproveManualCase(mc)}
                        className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                      >
                        {isKm ? 'អនុម័ត' : 'Approve'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRejectingCase(mc);
                          setRejectReason('');
                        }}
                        className="rounded-lg border border-rose-300 px-2.5 py-1 text-[11px] font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60 dark:border-rose-500/40 dark:text-rose-400 dark:hover:bg-rose-500/10"
                      >
                        {isKm ? 'បដិសេធ' : 'Reject'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Selection Toolbar & Row Counter */}
      {payments.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs dark:border-slate-800 dark:bg-[#0B1220]">
          <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer font-semibold select-none">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleSelectAll}
                className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              <span>{isKm ? 'ជ្រើសរើសទាំងអស់' : 'Select All'}</span>
            </label>
            <span className="text-slate-400">·</span>
            <span className="tabular-nums font-semibold">
              {isKm ? `សរុប ${payments.length} ប្រតិបត្តិការ` : `${payments.length} transactions`}
            </span>
            {selectedKeys.size > 0 && (
              <span className="rounded-md bg-brand-500/15 px-2 py-0.5 font-bold text-brand-700 dark:text-brand-300 tabular-nums">
                {isKm ? `បានជ្រើស ${selectedKeys.size}` : `${selectedKeys.size} selected`}
              </span>
            )}
          </div>

          {selectedKeys.size > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedKeys(new Set())}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {isKm ? 'បោះបង់' : 'Clear'}
              </button>
              <button
                type="button"
                data-testid="admin-payments-delete-selected"
                onClick={() => setConfirmDeleteIds(Array.from(selectedKeys))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1 text-[11px] font-bold text-white shadow-xs transition hover:bg-rose-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isKm ? `លុបដែលបានជ្រើស (${selectedKeys.size})` : `Delete Selected (${selectedKeys.size})`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Scrollable Excel-style Payments Audit Table */}
      <div
        data-testid="admin-payments-audit-scrollbox"
        className="mt-2.5 max-h-[430px] overflow-y-auto overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800"
      >
        {loading && !data ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-[#0088FF]" />
          </div>
        ) : payments.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {dict.admin.noPayments}
          </p>
        ) : (
          <table className="edu-excel-table min-w-[900px] text-left text-xs">
            <thead>
              <tr>
                <th className="w-10 text-center">
                  <input
                    type="checkbox"
                    aria-label={isKm ? 'ជ្រើសរើសទាំងអស់' : 'Select all'}
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                </th>
                <th className="w-11 text-center">#</th>
                <th>{dict.admin.colPaymentId}</th>
                <th>{dict.admin.colUser}</th>
                <th className="text-right">{dict.admin.colAmount}</th>
                <th className="text-right">{dict.admin.colCredits}</th>
                <th>{dict.admin.colMethod}</th>
                <th>{dict.admin.colStatus}</th>
                <th>{dict.admin.colTime}</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment, rowIdx) => {
                const rowKey = payment.uniquePaymentId || payment.id || `payment-row-${rowIdx}`;
                const isSelected = selectedKeys.has(rowKey);
                const amountDisplay = formatPaymentAmount(payment);
                const statusBadge =
                  payment.webhookStatus === 'duplicate_blocked'
                    ? {
                        text: dict.admin.alertDuplicate,
                        cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
                      }
                    : payment.status === 'paid' || payment.status === 'credited'
                      ? {
                          text: dict.admin.statusPaid,
                          cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
                        }
                      : payment.status === 'verifying_manual'
                        ? {
                            text: isKm ? 'កំពុងផ្ទៀងផ្ទាត់' : 'Manual Review',
                            cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
                          }
                        : payment.status === 'failed'
                          ? {
                              text: dict.admin.statusFailed,
                              cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
                            }
                          : payment.isExpired || payment.status === 'expired'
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
                  <tr
                    key={rowKey}
                    className={isSelected ? '!bg-brand-50/80 dark:!bg-brand-950/35' : undefined}
                  >
                    <td className="text-center">
                      <input
                        type="checkbox"
                        aria-label={`${isKm ? 'ជ្រើសរើស' : 'Select'} ${payment.uniquePaymentId}`}
                        checked={isSelected}
                        onChange={() => toggleSelectRow(rowKey)}
                        className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                      />
                    </td>
                    <td className="text-center font-mono text-[11px] text-slate-400 tabular-nums">
                      {rowIdx + 1}
                    </td>
                    <td>
                      <p className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        {payment.uniquePaymentId}
                      </p>
                      {payment.qrMd5 && (
                        <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                          MD5: {payment.qrMd5.slice(0, 10)}…
                        </p>
                      )}
                    </td>
                    <td>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {payment.userName}
                      </p>
                      {payment.userEmail && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {payment.userEmail}
                        </p>
                      )}
                    </td>
                    <td className="text-right tabular-nums">
                      <p className="font-bold text-slate-900 dark:text-white">
                        {amountDisplay.primary}
                      </p>
                      {amountDisplay.secondary && (
                        <p className="text-[10px] text-slate-400">{amountDisplay.secondary}</p>
                      )}
                    </td>
                    <td className="text-right font-bold tabular-nums text-amber-600 dark:text-amber-300">
                      {payment.status === 'paid' || payment.status === 'credited'
                        ? `+${payment.credits.toLocaleString()}`
                        : '0'}
                    </td>
                    <td className="font-medium text-slate-700 dark:text-slate-300">
                      {payment.method}
                    </td>
                    <td>
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-bold ${statusBadge.cls}`}
                      >
                        {statusBadge.text}
                      </span>
                    </td>
                    <td className="whitespace-nowrap text-slate-500 dark:text-slate-400">
                      <p className="tabular-nums">{payment.createdAt.replace('T', ' ').slice(0, 19)}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedReceipt(payment)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          title={isKm ? 'មើលព័ត៌មានលម្អិត' : 'View receipt details'}
                        >
                          <Eye className="h-3 w-3" />
                          {isKm ? 'លម្អិត' : 'Receipt'}
                        </button>
                        {payment.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => void handleRecheck(payment)}
                            disabled={isRechecking}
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
                        {(payment.status === 'pending' || payment.status === 'verifying_manual') && (
                          <>
                            <button
                              type="button"
                              data-testid={`admin-payment-confirm-${rowKey}`}
                              onClick={() => openPaymentActionModal('confirm', payment)}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white shadow-xs transition hover:bg-emerald-500"
                              title={
                                isKm
                                  ? 'បញ្ជាក់ការទូទាត់ និងបញ្ចូល Credit ដោយផ្ទាល់'
                                  : 'Confirm payment & credit user'
                              }
                            >
                              <Check className="h-3 w-3" />
                              {isKm ? 'បញ្ជាក់' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              data-testid={`admin-payment-reject-${rowKey}`}
                              onClick={() => openPaymentActionModal('reject', payment)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 transition hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300"
                              title={isKm ? 'បដិសេធការទូទាត់' : 'Reject payment'}
                            >
                              <XCircle className="h-3 w-3" />
                              {isKm ? 'បដិសេធ' : 'Reject'}
                            </button>
                          </>
                        )}
                        {(payment.userEmail || payment.userId) && (
                          <button
                            type="button"
                            data-testid={`admin-payment-message-${rowKey}`}
                            onClick={() => openPaymentActionModal('message', payment)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#229ED9]/35 bg-[#229ED9]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#1b86ba] transition hover:bg-[#229ED9]/20 dark:text-sky-300"
                            title={
                              isKm
                                ? 'ផ្ញើសារជូនដំណឹងទៅ Telegram Bot របស់អ្នកប្រើ'
                                : 'Send message to user Telegram Bot inbox'
                            }
                          >
                            <MessageSquare className="h-3 w-3" />
                            {isKm ? 'ផ្ញើសារ Bot' : 'Message'}
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid={`admin-payment-edit-${rowKey}`}
                          onClick={() => openEditPaymentModal(payment)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          title={isKm ? 'កែប្រែទឹកប្រាក់ / ស្ថានភាព' : 'Edit amount / status'}
                        >
                          <Pencil className="h-3 w-3" />
                          {isKm ? 'កែ' : 'Edit'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteIds([rowKey])}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 transition hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-400 dark:hover:bg-rose-500/10"
                          title={isKm ? 'លុបប្រតិបត្តិការនេះ' : 'Delete payment record'}
                          aria-label={isKm ? `លុប ${payment.uniquePaymentId}` : `Delete ${payment.uniquePaymentId}`}
                        >
                          <Trash2 className="h-3 w-3" />
                          {isKm ? 'លុប' : 'Delete'}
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

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              {selectedReceipt.status === 'pending' && (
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
              {(selectedReceipt.status === 'pending' ||
                selectedReceipt.status === 'verifying_manual') && (
                <>
                  <button
                    type="button"
                    onClick={() => openPaymentActionModal('confirm', selectedReceipt)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-500"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {isKm ? 'បញ្ជាក់ការទូទាត់' : 'Confirm Payment'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openPaymentActionModal('reject', selectedReceipt)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-600 transition hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    {isKm ? 'បដិសេធ' : 'Reject'}
                  </button>
                </>
              )}
              {(selectedReceipt.userEmail || selectedReceipt.userId) && (
                <button
                  type="button"
                  onClick={() => openPaymentActionModal('message', selectedReceipt)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#229ED9]/40 bg-[#229ED9]/10 px-3 py-2 text-xs font-bold text-[#1b86ba] transition hover:bg-[#229ED9]/20 dark:text-sky-300"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  {isKm ? 'ផ្ញើសារ Bot' : 'Message User'}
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

      {/* Delete Confirmation Modal */}
      {confirmDeleteIds && confirmDeleteIds.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => !deleting && setConfirmDeleteIds(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isKm ? 'បញ្ជាក់ការលុបប្រតិបត្តិការ' : 'Confirm payment deletion'}
            data-testid="admin-payments-delete-confirm-modal"
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {isKm ? 'បញ្ជាក់ការលុបទិន្នន័យទូទាត់' : 'Confirm Delete Payment Record'}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {isKm
                    ? `តើអ្នកប្រាកដជាចង់លុបប្រតិបត្តិការចំនួន ${confirmDeleteIds.length} នេះចេញពីតារាងមែនទេ? សកម្មភាពនេះមិនអាចត្រឡប់វិញបានទេ។`
                    : `Are you sure you want to permanently delete ${confirmDeleteIds.length} selected payment record(s)? This cannot be undone.`}
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteIds(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={deleting}
                data-testid="admin-payments-confirm-delete-btn"
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                {isKm ? 'បញ្ជាក់ និងលុប' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Receipt Image Lightbox Modal */}
      {previewReceiptImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setPreviewReceiptImage(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isKm ? 'រូបភាពវិក្កយបត្រទូទាត់' : 'Receipt image preview'}
            className="relative max-h-[90vh] max-w-2xl overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewReceiptImage(null)}
              aria-label={isKm ? 'បិទ' : 'Close'}
              className="absolute right-3 top-3 rounded-full bg-black/60 p-1.5 text-white transition hover:bg-black/80"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={previewReceiptImage}
              alt={isKm ? 'រូបភាពវិក្កយបត្រ' : 'Uploaded receipt'}
              className="max-h-[82vh] w-auto rounded-xl object-contain"
            />
          </div>
        </div>
      )}

      {/* Reject Manual Verification Reason Modal */}
      {rejectingCase && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => !reviewingCaseId && setRejectingCase(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isKm ? 'បដិសេធវិក្កយបត្រផ្ទៀងផ្ទាត់' : 'Reject manual verification'}
            data-testid="admin-manual-case-reject-modal"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {isKm ? 'បញ្ជាក់ការបដិសេធវិក្កយបត្រ' : 'Reject Manual Verification'}
                </h3>
                <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {rejectingCase.caseId} · {rejectingCase.userName}
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(reviewingCaseId)}
                onClick={() => setRejectingCase(null)}
                aria-label={isKm ? 'បិទ' : 'Close'}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {(isKm
                  ? [
                      'រូបភាពវិក្កយបត្រមិនច្បាស់',
                      'មិនទាន់ឃើញទឹកប្រាក់ចូលក្នុងគណនី',
                      'ចំនួនទឹកប្រាក់មិនត្រឹមត្រូវ',
                    ]
                  : [
                      'Receipt screenshot is unclear',
                      'Transfer not received in bank account',
                      'Amount does not match invoice',
                    ]
                ).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRejectReason(preset)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:border-rose-400 hover:bg-rose-50 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-rose-500/10"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div>
                <label
                  htmlFor="manual-reject-reason-input"
                  className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {isKm ? 'មូលហេតុនៃការបដិសេធ' : 'Rejection reason'}
                </label>
                <textarea
                  id="manual-reject-reason-input"
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder={
                    isKm
                      ? 'សូមសរសេរមូលហេតុខ្លីៗសម្រាប់អ្នកប្រើប្រាស់...'
                      : 'Enter a clear reason shown to the user...'
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-rose-500 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                />
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(reviewingCaseId)}
                onClick={() => setRejectingCase(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
                <button
                  type="button"
                  disabled={Boolean(reviewingCaseId) || !rejectReason.trim()}
                  onClick={() => void handleConfirmRejectManualCase()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
                >
                  {reviewingCaseId === rejectingCase.caseId ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  {isKm ? 'បញ្ជាក់បដិសេធ' : 'Confirm Reject'}
                </button>
              </div>
            </div>
          </div>
        )}

      {/* Unified Admin Confirm / Reject / Message User via Bot Modal */}
      {paymentActionModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => !actionBusy && setPaymentActionModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            data-testid="admin-payment-action-modal"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {paymentActionModal.mode === 'confirm'
                    ? isKm
                      ? 'បញ្ជាក់ការទូទាត់ & បញ្ចូល Credit'
                      : 'Confirm Payment & Credit User'
                    : paymentActionModal.mode === 'reject'
                      ? isKm
                        ? 'បដិសេធការទូទាត់'
                        : 'Reject Payment'
                      : isKm
                        ? 'ផ្ញើសារទៅ Telegram Bot របស់អ្នកប្រើ'
                        : 'Send Message to User Bot Inbox'}
                </h3>
                <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {paymentActionModal.payment.uniquePaymentId} ·{' '}
                  {paymentActionModal.payment.userEmail || paymentActionModal.payment.userName}
                </p>
              </div>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setPaymentActionModal(null)}
                aria-label={isKm ? 'បិទ' : 'Close'}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-slate-800 dark:bg-[#0B1220]">
                <span className="text-slate-500 dark:text-slate-400">
                  {isKm ? 'ទឹកប្រាក់ & Credit' : 'Amount & Credits'}
                </span>
                <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                  {formatPaymentAmount(paymentActionModal.payment).primary} · +
                  {(
                    paymentActionModal.payment.creditsExpected ?? paymentActionModal.payment.credits
                  ).toLocaleString()}{' '}
                  CR
                </span>
              </div>

              {paymentActionModal.mode === 'confirm' && (
                <div>
                  <label
                    htmlFor="admin-confirm-expected-usd"
                    className="mb-1 block font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {isKm ? 'ផ្ទៀងផ្ទាត់ចំនួន USD ដែលទទួលបាន' : 'Verify received amount (USD)'}
                  </label>
                  <input
                    id="admin-confirm-expected-usd"
                    data-testid="admin-confirm-expected-usd"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={actionExpectedUsd}
                    onChange={(e) => setActionExpectedUsd(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-bold tabular-nums text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                  />
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {isKm
                      ? 'បើចំនួន USD ត្រឹមត្រូវ ប្រព័ន្ធនឹងបញ្ចូល Credit ចូលគណនីអ្នកទិញភ្លាមៗ។'
                      : 'When USD matches the order, credits are issued immediately.'}
                  </p>
                </div>
              )}

              {paymentActionModal.mode === 'reject' && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {(isKm
                      ? [
                          'ចំនួនទឹកប្រាក់មិនត្រឹមត្រូវ',
                          'មិនឃើញប្រតិបត្តិការក្នុងធនាគារ',
                          'រូបភាពវិក្កយបត្រមិនច្បាស់',
                        ]
                      : [
                          'Payment amount mismatch',
                          'Transaction not found in bank',
                          'Receipt screenshot is unclear',
                        ]
                    ).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setActionRejectReason(preset)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:border-rose-400 hover:bg-rose-50 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div>
                    <label
                      htmlFor="admin-reject-payment-reason"
                      className="mb-1 block font-semibold text-slate-700 dark:text-slate-200"
                    >
                      {isKm ? 'មូលហេតុបដិសេធ' : 'Rejection reason'}
                    </label>
                    <input
                      id="admin-reject-payment-reason"
                      type="text"
                      value={actionRejectReason}
                      onChange={(e) => setActionRejectReason(e.target.value)}
                      placeholder={isKm ? 'បញ្ចូលមូលហេតុ...' : 'Enter rejection reason...'}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-rose-500 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                    />
                  </div>
                </div>
              )}

              {paymentActionModal.mode !== 'message' && (
                <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={actionSendToBot}
                    onChange={(e) => setActionSendToBot(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#229ED9] focus:ring-[#229ED9]"
                  />
                  <span>
                    {isKm
                      ? 'ផ្ញើសារជូនដំណឹងទៅ Telegram Bot របស់អ្នកប្រើប្រាស់'
                      : 'Send notification to user Telegram Bot inbox'}
                  </span>
                </label>
              )}

              {(paymentActionModal.mode === 'message' || actionSendToBot) && (
                <div>
                  <label
                    htmlFor="admin-bot-message-textarea"
                    className="mb-1 block font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {isKm ? 'សារជូនដំណឹងទៅគណនីអ្នកប្រើ' : 'Message delivered to user Telegram Bot'}
                  </label>
                  <textarea
                    id="admin-bot-message-textarea"
                    rows={3}
                    value={actionBotMessage}
                    onChange={(e) => setActionBotMessage(e.target.value)}
                    placeholder={
                      isKm
                        ? 'សរសេរសារសម្រាប់ផ្ញើទៅកាន់ Telegram Bot របស់អ្នកប្រើ...'
                        : 'Write a message for the user...'
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#229ED9] dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                  />
                </div>
              )}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setPaymentActionModal(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="button"
                data-testid="admin-payment-action-submit"
                disabled={
                  actionBusy ||
                  (paymentActionModal.mode === 'message' && !actionBotMessage.trim())
                }
                onClick={() => void handleSubmitPaymentAction()}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-white transition disabled:opacity-60 ${
                  paymentActionModal.mode === 'confirm'
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : paymentActionModal.mode === 'reject'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-[#229ED9] hover:bg-[#1c8cc2]'
                }`}
              >
                {actionBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : paymentActionModal.mode === 'confirm' ? (
                  <Check className="h-3.5 w-3.5" />
                ) : paymentActionModal.mode === 'reject' ? (
                  <XCircle className="h-3.5 w-3.5" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>
                  {paymentActionModal.mode === 'confirm'
                    ? isKm
                      ? 'បញ្ជាក់ & បញ្ចូល Credit'
                      : 'Confirm & Credit'
                    : paymentActionModal.mode === 'reject'
                      ? isKm
                        ? 'បញ្ជាក់បដិសេធ'
                        : 'Confirm Reject'
                      : isKm
                        ? 'ផ្ញើសារឥឡូវ'
                        : 'Send Message'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Edit Payment Modal */}
      {editingPayment && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => !editBusy && setEditingPayment(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            data-testid="admin-payment-edit-modal"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {isKm ? 'កែប្រែទិន្នន័យទូទាត់' : 'Edit Payment Record'}
                </h3>
                <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {editingPayment.uniquePaymentId} · {editingPayment.userName}
                </p>
              </div>
              <button
                type="button"
                disabled={editBusy}
                onClick={() => setEditingPayment(null)}
                aria-label="Close"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveEditedPayment(e)} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                    {isKm ? `ចំនួន (${editingPayment.currency || 'USD'})` : `Amount (${editingPayment.currency || 'USD'})`}
                  </label>
                  <input
                    type="number"
                    step={editingPayment.currency === 'KHR' ? '1' : '0.01'}
                    min="0"
                    required
                    value={editAmountUsd}
                    onChange={(e) => setEditAmountUsd(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-900 outline-none focus:border-brand-500 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                    Credits
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    required
                    value={editCredits}
                    onChange={(e) => setEditCredits(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-900 outline-none focus:border-brand-500 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                    {isKm ? 'ស្ថានភាព' : 'Status'}
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as AdminPaymentRow['status'])}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-brand-500 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                  >
                    <option value="paid">{isKm ? 'បានទូទាត់ (Paid)' : 'Paid'}</option>
                    <option value="credited">{isKm ? 'បញ្ចូល Credit (Credited)' : 'Credited'}</option>
                    <option value="pending">{isKm ? 'កំពុងរង់ចាំ (Pending)' : 'Pending'}</option>
                    <option value="verifying_manual">{isKm ? 'ផ្ទៀងផ្ទាត់វិក្កយបត្រ' : 'Manual Review'}</option>
                    <option value="failed">{isKm ? 'បរាជ័យ (Failed)' : 'Failed'}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                    {isKm ? 'វិធីបង់ប្រាក់' : 'Method'}
                  </label>
                  <select
                    value={editMethod}
                    onChange={(e) => setEditMethod(e.target.value as PaymentMethod)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-brand-500 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                  >
                    <option value="KHQR">KHQR</option>
                    <option value="ABA Pay">ABA Pay</option>
                    <option value="Wing">Wing</option>
                    <option value="Visa">Visa</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                  {isKm ? 'Email អ្នកទិញ' : 'Buyer Email'}
                </label>
                <input
                  type="email"
                  value={editUserEmail}
                  onChange={(e) => setEditUserEmail(e.target.value)}
                  placeholder="student@example.com"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-brand-500 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                  {isKm ? 'កំណត់ចំណាំ (Note)' : 'Admin Note'}
                </label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder={isKm ? 'បញ្ចូលកំណត់ចំណាំ...' : 'Optional adjustment note...'}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-brand-500 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={editBusy}
                  onClick={() => setEditingPayment(null)}
                  className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {isKm ? 'បោះបង់' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={editBusy}
                  data-testid="admin-payment-edit-submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-brand-700 disabled:opacity-60"
                >
                  {editBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  {isKm ? 'រក្សាទុក' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
