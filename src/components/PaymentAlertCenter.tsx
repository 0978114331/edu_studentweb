import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BellRing,
  CheckCircle2,
  FileImage,
  Volume2,
  VolumeX,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { fetchAdminPayments, fetchWalletMe } from '@/lib/walletApi';
import {
  ADMIN_SOUND_STORAGE_KEY,
  USER_PAYMENT_SUBMITTED_EVENT,
  USER_SOUND_STORAGE_KEY,
  createEmptyAdminSnapshotState,
  detectAdminIncomingEvents,
  detectUserPaymentTransitions,
  dispatchWalletUpdated,
  formatAlertAmount,
  isSoundAlertEnabled,
  playAdminReviewAlertSound,
  playUserConfirmedSound,
  playUserRejectedSound,
  setSoundAlertEnabled,
  shouldNotifyPaymentEvent,
  showBrowserNotificationIfAllowed,
  unlockPaymentAlertAudio,
  type AdminIncomingAlertEvent,
  type AdminSnapshotState,
  type UserPaymentTransitionEvent,
} from '@/lib/paymentSoundAlerts';

const USER_POLL_FAST_MS = 9_000;
const USER_POLL_IDLE_MS = 45_000;
const ADMIN_WATCH_POLL_MS = 10_000;
const USER_STORAGE_PREFIX = 'edu-user-payment-statuses:';

function readStoredUserStatuses(userId: string): Record<string, string> | null {
  try {
    const raw = window.sessionStorage.getItem(`${USER_STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : null;
  } catch {
    return null;
  }
}

function writeStoredUserStatuses(userId: string, statuses: Record<string, string>): void {
  try {
    window.sessionStorage.setItem(`${USER_STORAGE_PREFIX}${userId}`, JSON.stringify(statuses));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Global real-time watcher for signed-in users.
 * Polls `/api/wallet/me?reconcile=false` (zero Bakong quota!) so as soon as Admin approves
 * or rejects a payment, the user hears a loud alert sound and sees an animated Facebook-style
 * floating confirmation card anywhere in the app.
 */
export function UserPaymentAlertWatcher() {
  const { session, profile, refreshProfile } = useAuth();
  const { lang } = useLang();
  const navigate = useNavigate();
  const isKm = lang === 'km';

  const [alerts, setAlerts] = useState<UserPaymentTransitionEvent[]>([]);
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundAlertEnabled(USER_SOUND_STORAGE_KEY));
  const statusMapRef = useRef<Record<string, string> | null>(null);
  const hasWaitingRef = useRef<boolean>(false);
  const pollTimerRef = useRef<number | null>(null);
  const activeUserId = session?.user?.id ?? null;

  useEffect(() => {
    unlockPaymentAlertAudio();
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
    setAlerts((prev) => prev.filter((item) => item.eventKey !== eventKey));
  }, []);

  const toggleSound = () => {
    setSoundOn((prev) => {
      const next = !prev;
      setSoundAlertEnabled(USER_SOUND_STORAGE_KEY, next);
      if (next) playUserConfirmedSound({ force: true });
      return next;
    });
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

      const { nextStatuses, events } = detectUserPaymentTransitions(statusMapRef.current, updates);
      statusMapRef.current = nextStatuses;
      writeStoredUserStatuses(activeUserId, nextStatuses);

      const fresh = events.filter((ev) => shouldNotifyPaymentEvent(ev.eventKey));
      if (fresh.length === 0) return;

      const hasConfirmed = fresh.some((ev) => ev.kind === 'confirmed');
      const hasRejected = fresh.some((ev) => ev.kind === 'rejected');

      if (hasConfirmed) {
        playUserConfirmedSound();
        dispatchWalletUpdated();
        void refreshProfile();
      } else if (hasRejected) {
        playUserRejectedSound();
      }

      setAlerts((prev) => [...fresh, ...prev].slice(0, 3));

      const top = fresh[0];
      if (top.kind === 'confirmed') {
        showBrowserNotificationIfAllowed(
          isKm ? 'ការទូទាត់បានបញ្ជាក់!' : 'Payment Confirmed!',
          `${formatAlertAmount(top.amountUsd, top.currency)} · +${top.credits.toLocaleString()} Credits`
        );
      } else {
        showBrowserNotificationIfAllowed(
          isKm ? 'វិក្កយបត្រត្រូវបានបដិសេធ' : 'Receipt Not Approved',
          top.rejectedReason || top.tranId
        );
      }
    } catch {
      // Silent background poll retry
    }
  }, [activeUserId, isKm, profile?.full_name, refreshProfile, session?.access_token, session?.user?.email]);

  useEffect(() => {
    if (!session?.access_token || !activeUserId) return;
    let cancelled = false;

    const schedule = (delayMs: number) => {
      if (cancelled) return;
      if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        if (!document.hidden) {
          void checkUpdates().finally(() => {
            schedule(hasWaitingRef.current ? USER_POLL_FAST_MS : USER_POLL_IDLE_MS);
          });
        } else {
          schedule(USER_POLL_IDLE_MS);
        }
      }, delayMs);
    };

    void checkUpdates().finally(() => {
      schedule(hasWaitingRef.current ? USER_POLL_FAST_MS : USER_POLL_IDLE_MS);
    });

    const onSubmitted = () => {
      hasWaitingRef.current = true;
      void checkUpdates().finally(() => schedule(USER_POLL_FAST_MS));
    };
    window.addEventListener(USER_PAYMENT_SUBMITTED_EVENT, onSubmitted);

    return () => {
      cancelled = true;
      if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current);
      window.removeEventListener(USER_PAYMENT_SUBMITTED_EVENT, onSubmitted);
    };
  }, [activeUserId, checkUpdates, session?.access_token]);

  if (alerts.length === 0) return null;

  return (
    <div
      data-testid="user-payment-alert-stack"
      aria-live="assertive"
      className="pointer-events-none fixed inset-x-0 top-3 z-[95] flex flex-col items-center gap-2.5 px-3 sm:top-5"
    >
      {alerts.map((alert) => {
        const isConfirmed = alert.kind === 'confirmed';
        return (
          <div
            key={alert.eventKey}
            role="alert"
            className={`pointer-events-auto animate-edu-alert-in flex w-full max-w-md items-center gap-3 rounded-2xl border p-3.5 shadow-2xl backdrop-blur-xl ${
              isConfirmed
                ? 'border-emerald-500/40 bg-white/95 text-slate-900 dark:bg-[#0B1F19]/95 dark:text-white'
                : 'border-rose-500/40 bg-white/95 text-slate-900 dark:bg-[#241016]/95 dark:text-white'
            }`}
          >
            <div
              className={`animate-edu-success-pop grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-white shadow-md ${
                isConfirmed ? 'bg-emerald-500' : 'bg-rose-500'
              }`}
            >
              {isConfirmed ? <CheckCircle2 className="h-6 w-6" /> : <XCircle className="h-6 w-6" />}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-sm font-extrabold">
                  {isConfirmed
                    ? isKm
                      ? 'Admin បានបញ្ជាក់!'
                      : 'Payment Confirmed!'
                    : isKm
                      ? 'បានបដិសេធវិក្កយបត្រ'
                      : 'Receipt Rejected'}
                </p>
              </div>
              <p className="mt-0.5 truncate text-xs font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-300">
                {isConfirmed ? (
                  <>
                    {formatAlertAmount(alert.amountUsd, alert.currency)} · +
                    {alert.credits.toLocaleString()} Credits
                  </>
                ) : (
                  <span className="font-sans font-medium text-rose-600 dark:text-rose-300">
                    {alert.rejectedReason || alert.tranId}
                  </span>
                )}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={toggleSound}
                aria-label={soundOn ? 'Mute alert sound' : 'Unmute alert sound'}
                title={soundOn ? (isKm ? 'បិទសំឡេង' : 'Mute') : isKm ? 'បើកសំឡេង' : 'Unmute'}
                className="grid h-9 w-9 place-items-center rounded-xl text-slate-500 transition hover:bg-slate-100 active:scale-95 dark:text-slate-300 dark:hover:bg-white/10"
              >
                {soundOn ? <Volume2 className="h-4 w-4 text-emerald-500" /> : <VolumeX className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  dismissAlert(alert.eventKey);
                  navigate('/dashboard?tab=account');
                }}
                className={`inline-flex h-9 items-center gap-1 rounded-xl px-3 text-xs font-bold text-white transition active:scale-95 ${
                  isConfirmed
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : 'bg-rose-600 hover:bg-rose-500'
                }`}
              >
                <Wallet className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{isKm ? 'មើល' : 'View'}</span>
              </button>
              <button
                type="button"
                onClick={() => dismissAlert(alert.eventKey)}
                aria-label={isKm ? 'បិទ' : 'Dismiss'}
                className="grid h-9 w-9 place-items-center rounded-xl text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 active:scale-95 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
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

/**
 * Global Admin incoming-review watcher mounted on every Admin Dashboard tab.
 * Uses `?reconcile=false` (zero Bakong quota!) and rings a loud double-bell chime
 * whenever a user submits a payment/receipt ready for Admin confirmation.
 */
export function AdminReviewAlertWatcher({
  onOpenQueue,
  onPendingCasesCount,
}: AdminReviewAlertWatcherProps) {
  const { session } = useAuth();
  const { lang } = useLang();
  const isKm = lang === 'km';

  const [incoming, setIncoming] = useState<AdminIncomingAlertEvent[]>([]);
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundAlertEnabled(ADMIN_SOUND_STORAGE_KEY));
  const stateRef = useRef<AdminSnapshotState>(createEmptyAdminSnapshotState());
  const onPendingCasesCountRef = useRef(onPendingCasesCount);
  onPendingCasesCountRef.current = onPendingCasesCount;

  useEffect(() => {
    unlockPaymentAlertAudio();
  }, []);

  const dismiss = useCallback((eventKey: string) => {
    setIncoming((prev) => prev.filter((item) => item.eventKey !== eventKey));
  }, []);

  const toggleSound = () => {
    setSoundOn((prev) => {
      const next = !prev;
      setSoundAlertEnabled(ADMIN_SOUND_STORAGE_KEY, next);
      if (next) playAdminReviewAlertSound({ force: true });
      return next;
    });
  };

  useEffect(() => {
    if (!session?.access_token) return;
    let cancelled = false;

    const poll = async () => {
      if (cancelled || document.hidden) return;
      try {
        const res = await fetchAdminPayments(
          { accessToken: session.access_token },
          { reconcile: false }
        );
        if (cancelled) return;

        const openCount = (res.manualCases ?? []).filter((c) => c.status === 'open').length;
        onPendingCasesCountRef.current?.(openCount);

        const { nextState, events } = detectAdminIncomingEvents(stateRef.current, res);
        stateRef.current = nextState;

        const fresh = events.filter((ev) => shouldNotifyPaymentEvent(ev.eventKey));
        if (fresh.length === 0) return;

        playAdminReviewAlertSound();
        setIncoming((prev) => [...fresh, ...prev].slice(0, 3));

        const top = fresh[0];
        showBrowserNotificationIfAllowed(
          top.kind === 'manual_case_submitted'
            ? isKm
              ? 'មានវិក្កយបត្រថ្មីរង់ចាំបញ្ជាក់!'
              : 'New Receipt Ready to Confirm!'
            : isKm
              ? 'មានការទូទាត់ថ្មី'
              : 'New Payment',
          `${top.userName} · ${formatAlertAmount(top.amountUsd, top.currency)}`
        );
      } catch {
        // Silent background poll retry
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), ADMIN_WATCH_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isKm, session?.access_token]);

  if (incoming.length === 0) return null;

  return (
    <div
      data-testid="admin-review-alert-stack"
      aria-live="assertive"
      className="pointer-events-none fixed right-3 top-16 z-[95] flex w-[calc(100%-1.5rem)] max-w-sm flex-col gap-2.5 sm:right-5 sm:top-20"
    >
      {incoming.map((ev) => {
        const isReview = ev.kind === 'manual_case_submitted';
        return (
          <div
            key={ev.eventKey}
            role="alert"
            className="pointer-events-auto animate-edu-alert-in flex items-center gap-3 rounded-2xl border border-amber-400/50 bg-white/95 p-3 shadow-2xl backdrop-blur-xl dark:bg-[#161F33]/95"
          >
            {ev.receiptImageData ? (
              <img
                src={ev.receiptImageData}
                alt={ev.id}
                className="h-12 w-12 shrink-0 rounded-xl border border-amber-400/40 object-cover"
              />
            ) : (
              <div
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-white shadow-md ${
                  isReview ? 'bg-amber-500' : 'bg-[#0088FF]'
                }`}
              >
                {isReview ? (
                  <BellRing className="animate-edu-bell-ring h-5 w-5" />
                ) : (
                  <FileImage className="h-5 w-5" />
                )}
              </div>
            )}

            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-extrabold text-slate-900 dark:text-white">
                {isReview
                  ? isKm
                    ? 'រង់ចាំ Admin បញ្ជាក់!'
                    : 'Ready to Confirm!'
                  : isKm
                    ? 'ការទូទាត់ថ្មី'
                    : 'New Payment'}
              </p>
              <p className="truncate text-[11px] font-medium text-slate-600 dark:text-slate-300">
                {ev.userName} ·{' '}
                <span className="font-mono font-bold tabular-nums text-amber-600 dark:text-amber-300">
                  {formatAlertAmount(ev.amountUsd, ev.currency)}
                </span>
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={toggleSound}
                aria-label={soundOn ? 'Mute admin sound' : 'Unmute admin sound'}
                className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 active:scale-95 dark:text-slate-300 dark:hover:bg-white/10"
              >
                {soundOn ? <Volume2 className="h-4 w-4 text-emerald-500" /> : <VolumeX className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  dismiss(ev.eventKey);
                  onOpenQueue();
                }}
                className="inline-flex h-8 items-center gap-1 rounded-xl bg-amber-500 px-2.5 text-xs font-bold text-white transition hover:bg-amber-400 active:scale-95"
              >
                <span>{isKm ? 'ពិនិត្យ' : 'Review'}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => dismiss(ev.eventKey)}
                aria-label={isKm ? 'បិទ' : 'Dismiss'}
                className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 active:scale-95 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
