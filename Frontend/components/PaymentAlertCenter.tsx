import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileImage,
  Loader2,
  Volume2,
  VolumeX,
  Wallet,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import {
  approveAdminManualCaseApi,
  fetchAdminPaymentRecord,
  fetchAdminPayments,
  fetchWalletMe,
  rejectAdminManualCaseApi,
  type AdminManualCaseRow,
} from '@/lib/walletApi';
import { subscribePaymentEventsStream } from '@/lib/paymentRealtimeClient';
import {
  ADMIN_SOUND_STORAGE_KEY,
  USER_PAYMENT_SUBMITTED_EVENT,
  USER_SOUND_STORAGE_KEY,
  claimPersistedUserPaymentEvent,
  detectUserPaymentTransitions,
  dispatchPaymentResolved,
  dispatchWalletUpdated,
  forceUnlockPaymentAlertAudio,
  formatAlertAmount,
  isSoundAlertEnabled,
  playAdminReviewAlertSound,
  playUserConfirmedSound,
  playUserRejectedSound,
  setSoundAlertEnabled,
  showBrowserNotificationIfAllowed,
  subscribePaymentAudioState,
  unlockPaymentAlertAudio,
  type PaymentAudioState,
  type UserPaymentTransitionEvent,
} from '@/lib/paymentSoundAlerts';

const USER_POLL_FAST_MS = 6_000;
const ADMIN_LOUD_REPEAT_MS = 6_000;
const USER_ALERT_DURATION_MS = 14_000;
const USER_STORAGE_PREFIX = 'edu-user-payment-statuses:';

function readStoredUserStatuses(userId: string): Record<string, string> | null {
  try {
    const raw = window.localStorage.getItem(`${USER_STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : null;
  } catch {
    return null;
  }
}

function writeStoredUserStatuses(userId: string, statuses: Record<string, string>): void {
  try {
    window.localStorage.setItem(`${USER_STORAGE_PREFIX}${userId}`, JSON.stringify(statuses));
  } catch {
    // Ignore storage quota errors
  }
}

function formatAlertTimestamp(iso?: string | null, isKm?: boolean): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleString(isKm ? 'km-KH' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return date.toLocaleTimeString();
  }
}

function usePaymentAudioState(): PaymentAudioState {
  const [state, setState] = useState<PaymentAudioState>('running');
  useEffect(() => {
    unlockPaymentAlertAudio();
    return subscribePaymentAudioState(setState);
  }, []);
  return state;
}

/**
 * Authenticated image loader for admin proof thumbnails (fetches via Bearer header).
 */
function AdminProofThumbnail({
  caseItem,
  accessToken,
  onZoom,
  isKm,
}: {
  caseItem: AdminManualCaseRow;
  accessToken: string;
  onZoom: (src: string, title: string) => void;
  isKm: boolean;
}) {
  const [src, setSrc] = useState<string | null>(caseItem.receiptImageData ?? null);
  const [loading, setLoading] = useState<boolean>(false);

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
      <div className="grid h-16 w-16 shrink-0 place-items-center rounded-xl border border-amber-400/40 bg-amber-500/10 text-amber-500">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  if (src) {
    return (
      <button
        type="button"
        onClick={() => onZoom(src, `${caseItem.userName} · ${caseItem.caseId}`)}
        className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-amber-400/50 bg-slate-900/10 focus:outline-none focus:ring-2 focus:ring-amber-400"
        title={isKm ? 'ចុចមើលរូបធំ' : 'View proof image'}
      >
        <img src={src} alt={caseItem.caseId} className="h-full w-full object-cover" />
        <span className="absolute inset-0 grid place-items-center bg-black/0 text-white opacity-0 transition group-hover:bg-black/45 group-hover:opacity-100">
          <ZoomIn className="h-4 w-4" />
        </span>
      </button>
    );
  }

  return (
    <div className="grid h-16 w-16 shrink-0 place-items-center rounded-xl border border-amber-400/40 bg-amber-500/15 text-amber-500">
      <FileImage className="h-6 w-6" />
    </div>
  );
}

/**
 * Global real-time watcher for signed-in users.
 * Connects to authenticated SSE stream `/api/payments/events` with polling fallback.
 * Uses localStorage so offline users see their approval/rejection card once when returning.
 * Dispatches PAYMENT_RESOLVED_EVENT first so any open QR/waiting modal closes automatically.
 */
export function UserPaymentAlertWatcher() {
  const { session, profile, refreshProfile } = useAuth();
  const { lang } = useLang();
  const navigate = useNavigate();
  const isKm = lang === 'km';
  const audioState = usePaymentAudioState();

  const [alerts, setAlerts] = useState<UserPaymentTransitionEvent[]>([]);
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundAlertEnabled(USER_SOUND_STORAGE_KEY));
  const statusMapRef = useRef<Record<string, string> | null>(null);
  const hasWaitingRef = useRef<boolean>(false);
  const pollTimerRef = useRef<number | null>(null);
  const dismissTimersRef = useRef<Map<string, number>>(new Map());
  const activeUserId = session?.user?.id ?? null;

  useEffect(() => {
    const timers = dismissTimersRef.current;
    return () => {
      for (const id of timers.values()) {
        window.clearTimeout(id);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!activeUserId) {
      statusMapRef.current = null;
      hasWaitingRef.current = false;
      setAlerts([]);
      return;
    }
    statusMapRef.current = readStoredUserStatuses(activeUserId);
  }, [activeUserId]);

  const dismissAlert = useCallback((eventKey: string) => {
    const existingTimer = dismissTimersRef.current.get(eventKey);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      dismissTimersRef.current.delete(eventKey);
    }
    setAlerts((prev) => prev.filter((item) => item.eventKey !== eventKey));
  }, []);

  const presentUserEvents = useCallback(
    (incoming: UserPaymentTransitionEvent[]) => {
      if (!activeUserId || incoming.length === 0) return;
      const fresh = incoming.filter((ev) => claimPersistedUserPaymentEvent(activeUserId, ev.eventKey));
      if (fresh.length === 0) return;

      // 1) Close open QR / waiting modal FIRST before showing the floating result card
      for (const ev of fresh) {
        dispatchPaymentResolved({
          tranId: ev.tranId,
          status: ev.kind === 'confirmed' ? 'approved' : 'rejected',
          amountUsd: ev.amountUsd,
          currency: ev.currency,
          creditsAdded: ev.credits,
          newBalance: ev.newBalance,
          newCredit: ev.newCredit,
          plan: ev.plan,
          proExpiresAt: ev.proExpiresAt,
          rejectedReason: ev.rejectedReason,
        });
      }

      // 2) Update wallet balance & Pro plan immediately without refresh & play LOUD sound
      const confirmedEv = fresh.find((ev) => ev.kind === 'confirmed');
      const rejectedEv = fresh.find((ev) => ev.kind === 'rejected');

      if (confirmedEv) {
        dispatchWalletUpdated({
          balance: confirmedEv.newBalance,
          credit: confirmedEv.newCredit,
          plan: confirmedEv.plan,
          proExpiresAt: confirmedEv.proExpiresAt,
        });
        void refreshProfile();
        playUserConfirmedSound();
      } else if (rejectedEv) {
        playUserRejectedSound();
      }

      // 3) Show card slightly on next tick so the QR modal exits first
      window.setTimeout(() => {
        setAlerts((prev) => {
          const seen = new Set(prev.map((p) => p.eventKey));
          const merged = [...fresh.filter((f) => !seen.has(f.eventKey)), ...prev];
          return merged.slice(0, 4);
        });

        for (const ev of fresh) {
          const prevTimer = dismissTimersRef.current.get(ev.eventKey);
          if (prevTimer !== undefined) window.clearTimeout(prevTimer);
          const timerId = window.setTimeout(() => {
            dismissAlert(ev.eventKey);
          }, USER_ALERT_DURATION_MS);
          dismissTimersRef.current.set(ev.eventKey, timerId);
        }
      }, 60);

      const top = fresh[0];
      if (top.kind === 'confirmed') {
        showBrowserNotificationIfAllowed(
          isKm ? 'Admin បានបញ្ជាក់ការទូទាត់!' : 'Payment confirmed by Admin!',
          isKm
            ? `${formatAlertAmount(top.amountUsd, top.currency)} · +${Number(top.credits ?? 0).toLocaleString()} Credits — សូមពិនិត្យគណនីរបស់អ្នក!`
            : `${formatAlertAmount(top.amountUsd, top.currency)} · +${Number(top.credits ?? 0).toLocaleString()} Credits — please check your credit balance!`
        );
      } else {
        showBrowserNotificationIfAllowed(
          isKm ? 'ការទូទាត់មិនត្រូវបានអនុម័ត' : 'Payment not approved',
          top.rejectedReason || top.tranId
        );
      }
    },
    [activeUserId, dismissAlert, isKm, refreshProfile]
  );

  const toggleSound = () => {
    setSoundOn((prev) => {
      const next = !prev;
      setSoundAlertEnabled(USER_SOUND_STORAGE_KEY, next);
      if (next) {
        void forceUnlockPaymentAlertAudio().then(() => playUserConfirmedSound({ force: true }));
      }
      return next;
    });
  };

  const handleEnableSound = async (kind: 'confirmed' | 'rejected') => {
    await forceUnlockPaymentAlertAudio();
    if (kind === 'confirmed') playUserConfirmedSound({ force: true });
    else playUserRejectedSound({ force: true });
  };

  const checkUpdates = useCallback(async () => {
    if (!session?.access_token || !activeUserId) return;
    try {
      const summary = await fetchWalletMe(
        {
          accessToken: session.access_token,
          userName: profile?.full_name ?? null,
          userEmail: session.user?.email ?? null,
        },
        1,
        10,
        { reconcile: false }
      );

      const updates = summary.recentPaymentUpdates ?? [];
      hasWaitingRef.current =
        (summary.pendingPayments?.length ?? 0) > 0 ||
        updates.some((item) => item.status === 'pending' || item.status === 'verifying_manual');

      const enriched = updates.map((u) => ({
        ...u,
        newBalance: typeof u.newBalance === 'number' ? u.newBalance : summary.balance,
        newCredit: typeof u.newCredit === 'number' ? u.newCredit : summary.credit,
        plan: summary.user?.plan,
        proExpiresAt: summary.user?.proExpiresAt ?? null,
      }));

      const { nextStatuses, events } = detectUserPaymentTransitions(statusMapRef.current, enriched);
      statusMapRef.current = nextStatuses;
      writeStoredUserStatuses(activeUserId, nextStatuses);

      if (events.length > 0) {
        presentUserEvents(events);
      }
    } catch {
      // Silent background poll retry
    }
  }, [activeUserId, presentUserEvents, profile?.full_name, session?.access_token, session?.user?.email]);

  useEffect(() => {
    if (!session?.access_token || !activeUserId) return;
    let cancelled = false;

    const schedulePendingCheck = () => {
      if (cancelled || !hasWaitingRef.current) return;
      if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = window.setTimeout(() => {
        if (cancelled || !hasWaitingRef.current) return;
        if (!document.hidden) {
          void checkUpdates().finally(() => {
            if (hasWaitingRef.current) schedulePendingCheck();
          });
        } else {
          schedulePendingCheck();
        }
      }, USER_POLL_FAST_MS);
    };

    void checkUpdates().finally(() => {
      if (hasWaitingRef.current) schedulePendingCheck();
    });

    const stopSse = subscribePaymentEventsStream({
      accessToken: session.access_token,
      userEmail: session.user?.email ?? null,
      userId: activeUserId,
      isAdmin: false,
      onMessage: (msg) => {
        if (msg.type === 'user_notification') {
          window.dispatchEvent(new CustomEvent('edu:user-notifications-updated', { detail: msg }));
          if (hasWaitingRef.current || !msg.tranId) {
            void checkUpdates();
          }
          return;
        }
        if (msg.type === 'wallet_updated') {
          if (typeof msg.credit === 'number' || typeof msg.balance === 'number') {
            dispatchWalletUpdated({
              balance: typeof msg.balance === 'number' ? msg.balance : undefined,
              credit: typeof msg.credit === 'number' ? msg.credit : undefined,
              plan: msg.plan === 'pro' || msg.plan === 'free' ? msg.plan : undefined,
              proExpiresAt:
                typeof msg.proExpiresAt === 'string' || msg.proExpiresAt === null
                  ? msg.proExpiresAt
                  : undefined,
            });
          }
          return;
        }
        if (msg.type === 'payment_approved') {
          const tranId = String(msg.tranId || '');
          if (!tranId) return;
          const prev = { ...(statusMapRef.current ?? {}) };
          prev[tranId] = 'paid';
          statusMapRef.current = prev;
          writeStoredUserStatuses(activeUserId, prev);
          window.dispatchEvent(new CustomEvent('edu:user-notifications-updated', { detail: msg }));
          presentUserEvents([
            {
              eventKey: `user-confirmed:${tranId}`,
              kind: 'confirmed',
              tranId,
              amountUsd: Number(msg.amountUsd ?? 0),
              currency: String(msg.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
              credits: Number(msg.creditsAdded ?? msg.credits ?? 0),
              verifiedBy: typeof msg.verifiedBy === 'string' ? msg.verifiedBy : null,
              rejectedReason: null,
              newBalance: typeof msg.newBalance === 'number' ? msg.newBalance : undefined,
              newCredit: typeof msg.newCredit === 'number' ? msg.newCredit : undefined,
              plan: msg.plan === 'pro' || msg.plan === 'free' ? msg.plan : undefined,
              proExpiresAt:
                typeof msg.proExpiresAt === 'string'
                  ? msg.proExpiresAt
                  : msg.proExpiresAt === null
                    ? null
                    : undefined,
              updatedAt: typeof msg.updatedAt === 'string' ? msg.updatedAt : null,
            },
          ]);
        } else if (msg.type === 'payment_rejected') {
          const tranId = String(msg.tranId || '');
          if (!tranId) return;
          const reason = String(msg.rejectedReason || 'Payment not approved');
          const prev = { ...(statusMapRef.current ?? {}) };
          prev[tranId] = 'failed';
          statusMapRef.current = prev;
          writeStoredUserStatuses(activeUserId, prev);
          window.dispatchEvent(new CustomEvent('edu:user-notifications-updated', { detail: msg }));
          presentUserEvents([
            {
              eventKey: `user-rejected:${tranId}:${reason.slice(0, 24)}`,
              kind: 'rejected',
              tranId,
              amountUsd: Number(msg.amountUsd ?? 0),
              currency: String(msg.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
              credits: Number(msg.credits ?? 0),
              verifiedBy: typeof msg.verifiedBy === 'string' ? msg.verifiedBy : null,
              rejectedReason: reason,
              updatedAt: typeof msg.updatedAt === 'string' ? msg.updatedAt : null,
            },
          ]);
        }
      },
    });

    const onSubmitted = () => {
      hasWaitingRef.current = true;
      void checkUpdates().finally(() => {
        if (hasWaitingRef.current) schedulePendingCheck();
      });
    };
    window.addEventListener(USER_PAYMENT_SUBMITTED_EVENT, onSubmitted);

    return () => {
      cancelled = true;
      stopSse();
      if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current);
      window.removeEventListener(USER_PAYMENT_SUBMITTED_EVENT, onSubmitted);
    };
  }, [activeUserId, checkUpdates, presentUserEvents, session?.access_token, session?.user?.email]);

  if (alerts.length === 0) return null;

  return (
    <div
      data-testid="user-payment-alert-stack"
      aria-live="assertive"
      className="pointer-events-none fixed inset-x-0 top-3 z-[98] flex flex-col items-center gap-2.5 px-3 sm:top-5"
    >
      {alerts.map((alert) => {
        const isConfirmed = alert.kind === 'confirmed';
        const showEnableSound = audioState === 'suspended' && soundOn;
        return (
          <div
            key={alert.eventKey}
            role="alert"
            className={`pointer-events-auto animate-edu-alert-in relative w-full max-w-md overflow-hidden rounded-2xl border p-4 shadow-2xl backdrop-blur-xl ${
              isConfirmed
                ? 'border-emerald-500/45 bg-white/95 text-slate-900 dark:bg-[#0B1F19]/95 dark:text-white'
                : 'border-rose-500/45 bg-white/95 text-slate-900 dark:bg-[#241016]/95 dark:text-white'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`animate-edu-success-pop grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-white shadow-md ${
                  isConfirmed ? 'bg-emerald-500' : 'bg-rose-500'
                }`}
              >
                {isConfirmed ? <CheckCircle2 className="h-6 w-6" /> : <XCircle className="h-6 w-6" />}
              </div>

              <div className="min-w-0 flex-1">
                <p className="text-sm font-extrabold">
                  {isConfirmed
                    ? isKm
                      ? 'បញ្ចូល Credit ជោគជ័យ!'
                      : 'Top-up successful!'
                    : isKm
                      ? 'ការទូទាត់មិនត្រូវបានអនុម័ត'
                      : 'Payment not approved'}
                </p>

                {isConfirmed ? (
                  <div className="mt-1 space-y-0.5 text-xs">
                    <p className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-300">
                      {formatAlertAmount(alert.amountUsd, alert.currency)} · +{Number(alert.credits ?? 0).toLocaleString()} Credits
                    </p>
                    <p className="font-medium text-emerald-700/90 dark:text-emerald-200/90">
                      {isKm
                        ? 'Admin បានបញ្ជាក់ហើយ! សូមពិនិត្យ Credit ក្នុងគណនីរបស់អ្នក។'
                        : 'Confirmed! Please check your credited balance in your account.'}
                    </p>
                    {(typeof alert.newCredit === 'number' || typeof alert.newBalance === 'number') && (
                      <p className="font-medium text-slate-600 dark:text-slate-300">
                        {isKm ? 'សមតុល្យថ្មី៖ ' : 'New balance: '}
                        <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                          {typeof alert.newBalance === 'number' ? `$${alert.newBalance.toFixed(2)}` : ''}
                          {typeof alert.newBalance === 'number' && typeof alert.newCredit === 'number' ? ' · ' : ''}
                          {typeof alert.newCredit === 'number' ? `${alert.newCredit.toLocaleString()} Credits` : ''}
                        </span>
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-300">
                    {formatAlertAmount(alert.amountUsd, alert.currency)} ·{' '}
                    {alert.rejectedReason || (isKm ? 'មិនមាន Credit ត្រូវបានបន្ថែមទេ' : 'No credit was added')}
                  </p>
                )}

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {showEnableSound && (
                    <button
                      type="button"
                      onClick={() => void handleEnableSound(alert.kind)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-500 px-2.5 text-[11px] font-bold text-white transition hover:bg-amber-400 active:scale-95"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>{isKm ? 'បើកសំឡេង' : 'Enable sound'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      dismissAlert(alert.eventKey);
                      navigate('/dashboard?tab=account');
                    }}
                    className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold text-white transition active:scale-95 ${
                      isConfirmed ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'
                    }`}
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    <span>{isKm ? 'មើលគណនី' : 'View wallet'}</span>
                  </button>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={toggleSound}
                  aria-label={soundOn ? 'Mute alert sound' : 'Unmute alert sound'}
                  title={soundOn ? (isKm ? 'បិទសំឡេង' : 'Mute') : isKm ? 'បើកសំឡេង' : 'Unmute'}
                  className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 active:scale-95 dark:text-slate-300 dark:hover:bg-white/10"
                >
                  {soundOn ? <Volume2 className="h-4 w-4 text-emerald-500" /> : <VolumeX className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => dismissAlert(alert.eventKey)}
                  aria-label={isKm ? 'បិទ' : 'Dismiss'}
                  className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 active:scale-95 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface AdminReviewAlertWatcherProps {
  onOpenQueue: () => void;
  onPendingCasesCount?: (count: number) => void;
}

const QUICK_REJECT_REASONS = [
  { km: 'រូបវិក្កយបត្រមិនច្បាស់', en: 'Receipt image is unclear' },
  { km: 'ចំនួនទឹកប្រាក់មិនត្រូវគ្នា', en: 'Payment amount mismatch' },
  { km: 'មិនឃើញប្រតិបត្តិការក្នុងធនាគារ', en: 'Transaction not found in bank' },
];

/**
 * Global Admin incoming-review watcher mounted whenever an Admin is logged in (ANY page).
 * Connects to authenticated SSE `/api/payments/events` with 6s polling fallback.
 * - Stacks ALL pending payment proofs as separate cards with username, amount, credit, time, proof image,
 *   and inline Confirm / Reject buttons.
 * - Plays a LOUD alert sound every 5 seconds until ALL pending cards are handled (from web OR bot).
 */
export function AdminReviewAlertWatcher({
  onOpenQueue,
  onPendingCasesCount,
}: AdminReviewAlertWatcherProps) {
  const { session } = useAuth();
  const { lang } = useLang();
  const isKm = lang === 'km';
  const audioState = usePaymentAudioState();

  const [openCases, setOpenCases] = useState<AdminManualCaseRow[]>([]);
  const [popupDismissed, setPopupDismissed] = useState(false);
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundAlertEnabled(ADMIN_SOUND_STORAGE_KEY));
  const [busyCaseId, setBusyCaseId] = useState<string | null>(null);
  const [rejectingCaseId, setRejectingCaseId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [zoomImage, setZoomImage] = useState<{ src: string; title: string } | null>(null);

  const onPendingCasesCountRef = useRef(onPendingCasesCount);
  onPendingCasesCountRef.current = onPendingCasesCount;
  const knownCaseIdsRef = useRef<Set<string>>(new Set());
  const chimedBatchKeyRef = useRef<string>('');

  const syncOpenCases = useCallback(async () => {
    if (!session?.access_token) return;
    try {
      const res = await fetchAdminPayments(
        { accessToken: session.access_token },
        { reconcile: false }
      );
      const nextOpen = (res.manualCases ?? []).filter((c) => c.status === 'open');
      onPendingCasesCountRef.current?.(nextOpen.length);

      const newCases = nextOpen.filter((c) => !knownCaseIdsRef.current.has(c.caseId));
      knownCaseIdsRef.current = new Set(nextOpen.map((c) => c.caseId));
      setOpenCases(nextOpen);

      if (newCases.length > 0) {
        setPopupDismissed(false);
        const top = newCases[0];
        showBrowserNotificationIfAllowed(
          isKm ? 'មានវិក្កយបត្រថ្មីរង់ចាំបញ្ជាក់!' : 'New Payment Proof Pending!',
          `${top.userName || top.userEmail || 'Student'} · ${formatAlertAmount(top.amountUsd, top.currency)} (+${Number(top.credits ?? 0).toLocaleString()} Credits)`
        );
      }
    } catch {
      // Silent retry
    }
  }, [isKm, session?.access_token]);

  // Initial open-case hydration on mount + push updates via SSE / Supabase Realtime (no 8s polling)
  useEffect(() => {
    if (!session?.access_token) {
      setOpenCases([]);
      knownCaseIdsRef.current.clear();
      return;
    }

    let cancelled = false;
    void syncOpenCases();

    const upsertIncomingOpenCase = (incomingCase: AdminManualCaseRow) => {
      if (cancelled || incomingCase.status !== 'open') return;
      setOpenCases((prev) => {
        const exists = prev.some((c) => c.caseId === incomingCase.caseId);
        const next = exists
          ? prev.map((c) => (c.caseId === incomingCase.caseId ? { ...c, ...incomingCase } : c))
          : [incomingCase, ...prev];
        onPendingCasesCountRef.current?.(next.length);
        return next;
      });
      setPopupDismissed(false);
      knownCaseIdsRef.current.add(incomingCase.caseId);
      showBrowserNotificationIfAllowed(
        isKm ? 'មានវិក្កយបត្រថ្មីរង់ចាំបញ្ជាក់!' : 'New Payment Proof Pending!',
        `${incomingCase.userName || incomingCase.userEmail || 'Student'} · ${formatAlertAmount(incomingCase.amountUsd, incomingCase.currency)} (+${Number(incomingCase.credits ?? 0).toLocaleString()} Credits)`
      );
    };

    const removeOpenCaseByKeys = (keys: string[]) => {
      const keySet = new Set(keys.map((k) => k.trim()).filter(Boolean));
      if (keySet.size === 0) return;
      for (const k of keySet) knownCaseIdsRef.current.delete(k);
      setOpenCases((prev) => {
        const next = prev.filter((c) => !keySet.has(c.caseId) && !keySet.has(c.tranId));
        if (next.length !== prev.length) {
          onPendingCasesCountRef.current?.(next.length);
        }
        return next;
      });
      setRejectingCaseId((curr) => (curr && keySet.has(curr) ? null : curr));
    };

    const stopSse = subscribePaymentEventsStream({
      accessToken: session.access_token,
      userEmail: session.user?.email ?? null,
      userId: session.user?.id ?? null,
      isAdmin: true,
      onMessage: (msg) => {
        if (msg.type === 'manual_case_created') {
          const caseId = String(msg.caseId || '');
          const tranId = String(msg.tranId || '');
          const userId = typeof msg.userId === 'string' ? msg.userId : undefined;
          if (!caseId) return;

          const hasRichPayload =
            typeof msg.amountUsd === 'number' &&
            msg.amountUsd > 0 &&
            typeof msg.userName === 'string' &&
            !msg.fromRealtimeSignal &&
            !msg.fromRealtimeDb;

          if (hasRichPayload) {
            upsertIncomingOpenCase({
              caseId,
              tranId,
              userId: userId || '',
              userName: String(msg.userName || 'Student'),
              userEmail: String(msg.userEmail || ''),
              amountUsd: Number(msg.amountUsd ?? 0),
              currency: String(msg.currency || 'USD').toUpperCase() === 'KHR' ? 'KHR' : 'USD',
              credits: Number(msg.credits ?? 0),
              provider: 'bakong',
              referenceCode: typeof msg.referenceCode === 'string' ? msg.referenceCode : null,
              receiptUrl: null,
              receiptImageData: null,
              receiptFileName: null,
              receiptMime: null,
              receiptSize: null,
              hasReceiptImage: Boolean(msg.hasReceiptImage),
              notes: typeof msg.notes === 'string' ? msg.notes : null,
              status: 'open',
              reviewedBy: null,
              reviewedAt: null,
              rejectedReason: null,
              createdAt: typeof msg.createdAt === 'string' ? msg.createdAt : new Date().toISOString(),
              updatedAt: typeof msg.createdAt === 'string' ? msg.createdAt : new Date().toISOString(),
            });
          } else {
            void fetchAdminPaymentRecord(
              { accessToken: session.access_token },
              { caseId, tranId: tranId || undefined, userId }
            )
              .then((res) => {
                if (res.manualCase) upsertIncomingOpenCase(res.manualCase);
              })
              .catch(() => undefined);
          }
        } else if (
          msg.type === 'manual_case_resolved' ||
          msg.type === 'payment_approved' ||
          msg.type === 'payment_rejected'
        ) {
          removeOpenCaseByKeys([
            typeof msg.caseId === 'string' ? msg.caseId : '',
            typeof msg.tranId === 'string' ? msg.tranId : '',
          ]);
        } else if (
          msg.type === 'payments_updated' &&
          (msg.action === 'deleted' || msg.action === 'purchases_deleted')
        ) {
          const ids = Array.isArray(msg.ids) ? msg.ids.map((v) => String(v)) : [];
          removeOpenCaseByKeys([typeof msg.tranId === 'string' ? msg.tranId : '', ...ids]);
        } else if (msg.type === 'user_deleted' && typeof msg.userId === 'string') {
          const deletedUid = msg.userId;
          setOpenCases((prev) => {
            const next = prev.filter((c) => c.userId !== deletedUid);
            if (next.length !== prev.length) {
              onPendingCasesCountRef.current?.(next.length);
            }
            return next;
          });
        }
      },
    });

    return () => {
      cancelled = true;
      stopSse();
    };
  }, [isKm, session?.access_token, session?.user?.email, session?.user?.id, syncOpenCases]);

  // LOUD repeating chime every 6s while any pending payment report awaits Admin review
  useEffect(() => {
    if (openCases.length === 0 || !soundOn || popupDismissed) return;
    const batchKey = openCases.map((c) => c.caseId).sort().join(',');
    chimedBatchKeyRef.current = batchKey;
    playAdminReviewAlertSound();
    const repeatId = window.setInterval(() => {
      playAdminReviewAlertSound();
    }, ADMIN_LOUD_REPEAT_MS);
    return () => {
      window.clearInterval(repeatId);
    };
  }, [openCases, soundOn, popupDismissed]);

  const toggleSound = () => {
    setSoundOn((prev) => {
      const next = !prev;
      setSoundAlertEnabled(ADMIN_SOUND_STORAGE_KEY, next);
      if (next) {
        void forceUnlockPaymentAlertAudio().then(() => playAdminReviewAlertSound({ force: true }));
      }
      return next;
    });
  };

  const handleEnableSound = async () => {
    await forceUnlockPaymentAlertAudio();
    playAdminReviewAlertSound({ force: true });
  };

  const handleApprove = async (caseItem: AdminManualCaseRow) => {
    if (!session?.access_token || busyCaseId) return;
    setBusyCaseId(caseItem.caseId);
    setActionErrors((prev) => ({ ...prev, [caseItem.caseId]: '' }));
    try {
      await approveAdminManualCaseApi({ accessToken: session.access_token }, caseItem.caseId);
      knownCaseIdsRef.current.delete(caseItem.caseId);
      setOpenCases((prev) => {
        const next = prev.filter((c) => c.caseId !== caseItem.caseId);
        onPendingCasesCountRef.current?.(next.length);
        return next;
      });
      setRejectingCaseId((curr) => (curr === caseItem.caseId ? null : curr));
      dispatchWalletUpdated();
    } catch (err) {
      setActionErrors((prev) => ({
        ...prev,
        [caseItem.caseId]: err instanceof Error ? err.message : 'Failed to confirm payment.',
      }));
    } finally {
      setBusyCaseId(null);
    }
  };

  const handleReject = async (caseItem: AdminManualCaseRow, reasonText: string) => {
    if (!session?.access_token || busyCaseId) return;
    const cleanReason = reasonText.trim() || (isKm ? 'វិក្កយបត្រមិនត្រឹមត្រូវ' : 'Receipt not approved');
    setBusyCaseId(caseItem.caseId);
    setActionErrors((prev) => ({ ...prev, [caseItem.caseId]: '' }));
    try {
      await rejectAdminManualCaseApi(
        { accessToken: session.access_token },
        caseItem.caseId,
        cleanReason
      );
      knownCaseIdsRef.current.delete(caseItem.caseId);
      setOpenCases((prev) => {
        const next = prev.filter((c) => c.caseId !== caseItem.caseId);
        onPendingCasesCountRef.current?.(next.length);
        return next;
      });
      setRejectingCaseId(null);
      setRejectReason('');
    } catch (err) {
      setActionErrors((prev) => ({
        ...prev,
        [caseItem.caseId]: err instanceof Error ? err.message : 'Failed to reject payment.',
      }));
    } finally {
      setBusyCaseId(null);
    }
  };

  if (openCases.length === 0 || popupDismissed) return null;

  const showEnableSound = audioState === 'suspended' && soundOn;

  return (
    <>
      <div
        data-testid="admin-review-alert-stack"
        aria-live="assertive"
        className="pointer-events-none fixed right-2.5 top-14 z-[96] flex max-h-[calc(100vh-4.5rem)] w-[calc(100%-1.25rem)] max-w-sm flex-col gap-2.5 overflow-y-auto pb-2 sm:right-5 sm:top-16 sm:max-w-md"
      >
        {/* Stack Header */}
        <div className="pointer-events-auto flex items-center justify-between gap-2 rounded-xl border border-amber-400/50 bg-amber-500/95 px-3 py-2 text-white shadow-lg backdrop-blur-xl">
          <div className="flex min-w-0 items-center gap-2">
            <BellRing className="animate-edu-bell-ring h-4 w-4 shrink-0" />
            <span className="truncate text-xs font-extrabold">
              {isKm
                ? `រង់ចាំបញ្ជាក់ការទូទាត់ (${openCases.length})`
                : `Pending Payments (${openCases.length})`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {showEnableSound && (
              <button
                type="button"
                onClick={() => void handleEnableSound()}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-white px-2 text-[11px] font-bold text-amber-700 shadow transition hover:bg-amber-50 active:scale-95"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>{isKm ? 'បើកសំឡេង' : 'Enable sound'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleSound}
              aria-label={soundOn ? 'Mute admin sound' : 'Unmute admin sound'}
              className="grid h-7 w-7 place-items-center rounded-lg bg-white/20 text-white transition hover:bg-white/30 active:scale-95"
            >
              {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={onOpenQueue}
              title={isKm ? 'បើកតារាងទូទាត់' : 'Open payment queue'}
              className="grid h-7 w-7 place-items-center rounded-lg bg-white/20 text-white transition hover:bg-white/30 active:scale-95"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="admin-review-dismiss-btn"
              onClick={() => setPopupDismissed(true)}
              title={isKm ? 'បិទសិន' : 'Dismiss popup'}
              aria-label={isKm ? 'បិទសិន' : 'Dismiss popup'}
              className="grid h-7 w-7 place-items-center rounded-lg bg-white/20 text-white transition hover:bg-white/30 active:scale-95"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Stacked Pending Payment Cards */}
        {openCases.map((caseItem) => {
          const isBusy = busyCaseId === caseItem.caseId;
          const isRejecting = rejectingCaseId === caseItem.caseId;
          const errMsg = actionErrors[caseItem.caseId];
          return (
            <div
              key={caseItem.caseId}
              role="alert"
              className="pointer-events-auto animate-edu-alert-in rounded-2xl border border-amber-400/50 bg-white/95 p-3 shadow-2xl backdrop-blur-xl dark:bg-[#131C30]/95"
            >
              <div className="flex items-start gap-3">
                <AdminProofThumbnail
                  caseItem={caseItem}
                  accessToken={session?.access_token || ''}
                  onZoom={(src, title) => setZoomImage({ src, title })}
                  isKm={isKm}
                />

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate text-sm font-extrabold text-slate-900 dark:text-white">
                      {caseItem.userName || caseItem.userEmail || 'Student'}
                    </p>
                    <span className="shrink-0 rounded-md bg-amber-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      {formatAlertAmount(caseItem.amountUsd, caseItem.currency)}
                    </span>
                  </div>

                  <p className="mt-0.5 text-xs font-bold text-emerald-600 dark:text-emerald-300">
                    +{Number(caseItem.credits ?? Math.round((Number(caseItem.amountUsd) || 0) * 20)).toLocaleString()} Credits
                  </p>

                  <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <Clock className="h-3 w-3 shrink-0" />
                    <span className="truncate">{formatAlertTimestamp(caseItem.createdAt, isKm)}</span>
                    <span className="truncate font-mono opacity-80">· {caseItem.caseId}</span>
                  </p>

                  {caseItem.notes && (
                    <p className="mt-1 line-clamp-2 text-[11px] text-slate-600 dark:text-slate-300">
                      {caseItem.notes}
                    </p>
                  )}
                </div>
              </div>

              {errMsg && (
                <p className="mt-2 rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-600 dark:text-rose-300">
                  {errMsg}
                </p>
              )}

              {!isRejecting ? (
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleApprove(caseItem)}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white shadow transition hover:bg-emerald-500 active:scale-95 disabled:opacity-60"
                  >
                    {isBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4" />
                    )}
                    <span>{isKm ? 'បញ្ជាក់' : 'Confirm'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setRejectingCaseId(caseItem.caseId);
                      setRejectReason('');
                    }}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-bold text-white shadow transition hover:bg-rose-500 active:scale-95 disabled:opacity-60"
                  >
                    <X className="h-4 w-4" />
                    <span>{isKm ? 'បដិសេធ' : 'Reject'}</span>
                  </button>
                </div>
              ) : (
                <div className="mt-3 space-y-2 rounded-xl border border-rose-400/30 bg-rose-500/5 p-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_REJECT_REASONS.map((preset) => {
                      const label = isKm ? preset.km : preset.en;
                      return (
                        <button
                          key={preset.en}
                          type="button"
                          onClick={() => setRejectReason(label)}
                          className="rounded-lg border border-rose-400/40 bg-white/80 px-2 py-1 text-[10px] font-semibold text-rose-700 transition hover:bg-rose-50 dark:bg-white/10 dark:text-rose-200"
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder={isKm ? 'មូលហេតុបដិសេធ...' : 'Rejection reason...'}
                    className="h-8 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-rose-400 focus:outline-none dark:border-white/15 dark:bg-slate-900 dark:text-white"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleReject(caseItem, rejectReason)}
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-rose-600 px-2.5 text-xs font-bold text-white transition hover:bg-rose-500 active:scale-95 disabled:opacity-60"
                    >
                      {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      <span>{isKm ? 'បញ្ជាក់បដិសេធ' : 'Confirm Reject'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setRejectingCaseId(null);
                        setRejectReason('');
                      }}
                      className="inline-flex h-8 items-center justify-center rounded-lg border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10"
                    >
                      {isKm ? 'បោះបង់' : 'Cancel'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Proof Image Zoom Lightbox */}
      {zoomImage && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setZoomImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-3xl overflow-hidden rounded-2xl border border-white/20 bg-slate-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-2.5 text-white">
              <span className="truncate text-xs font-bold">{zoomImage.title}</span>
              <button
                type="button"
                onClick={() => setZoomImage(null)}
                className="grid h-7 w-7 place-items-center rounded-lg bg-white/10 hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={zoomImage.src}
              alt={zoomImage.title}
              className="max-h-[80vh] w-auto object-contain"
            />
          </div>
        </div>
      )}
    </>
  );
}
