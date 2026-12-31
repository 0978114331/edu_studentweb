import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Bot,
  CheckCheck,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Search,
  Send,
  Shield,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { isAdminRole } from '@/lib/rbac';
import { TelegramPlaneIcon } from '@/components/TelegramPlaneIcon';
import {
  approveAdminManualCaseApi,
  confirmAdminPaymentApi,
  fetchAdminPaymentRecord,
  fetchAdminPayments,
  fetchUserTelegramNotifications,
  fetchWalletMe,
  markUserTelegramNotificationsRead,
  notifyAdminPaymentUserApi,
  rejectAdminManualCaseApi,
  rejectAdminPaymentApi,
  type AdminManualCaseRow,
  type AdminPaymentRow,
  type UserNotificationItem,
  type WalletTransaction,
} from '@/lib/walletApi';
import {
  upsertSingleAdminPayment,
  upsertSingleManualCase,
} from '@/lib/adminPaymentIncremental';
import {
  buildAdminBotPaymentRequestMessages,
  countPendingAdminBotRequests,
  sortUserNotificationsChronological,
  type AdminBotPaymentRequestMessage,
  type AdminBotRequestFilter,
} from '@/lib/botPaymentChat';
import {
  AdminPaymentRequestChatBubble,
  UserPaymentChatBubble,
} from '@/components/BotPaymentChatMessages';
import { subscribePaymentEventsStream } from '@/lib/paymentRealtimeClient';
import {
  DEFAULT_TELEGRAM_BOT_CONFIG,
  buildTelegramReplyPayload,
  normalizeTelegramBotConfig,
  type TelegramBotConfig,
  type TelegramInlineButton,
} from '@/lib/telegramBot';

interface SimChatMessage {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  time: string;
  keyboard?: TelegramInlineButton[][];
}

function formatNowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export { TelegramPlaneIcon };

export default function TelegramBotPage() {
  const { session, profile } = useAuth();
  const { lang } = useLang();
  const isKm = lang === 'km';
  const isAdmin = isAdminRole(profile?.role);

  const [config, setConfig] = useState<TelegramBotConfig>(DEFAULT_TELEGRAM_BOT_CONFIG);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [messages, setMessages] = useState<SimChatMessage[]>(() => {
    const initial = buildTelegramReplyPayload(DEFAULT_TELEGRAM_BOT_CONFIG, {
      text: '/start',
      baseUrl: typeof window !== 'undefined' ? window.location.origin : undefined,
      lang: isKm ? 'km' : 'en',
    });
    return [
      {
        id: 'init_bot',
        sender: 'bot',
        text: initial.text,
        keyboard: initial.inlineKeyboard,
        time: formatNowTime(),
      },
    ];
  });

  const chatScrollRef = useRef<HTMLDivElement>(null);
  const [botNotifications, setBotNotifications] = useState<UserNotificationItem[]>([]);
  const [creditHistoryRows, setCreditHistoryRows] = useState<WalletTransaction[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [markingRead, setMarkingRead] = useState(false);

  // Additive Admin payment request chat state (all user payment requests to confirm)
  const [adminManualCases, setAdminManualCases] = useState<AdminManualCaseRow[]>([]);
  const [adminPayments, setAdminPayments] = useState<AdminPaymentRow[]>([]);
  const [adminFilter, setAdminFilter] = useState<AdminBotRequestFilter>('pending');
  const [adminSearchQuery, setAdminSearchQuery] = useState('');
  const [adminActionBusyId, setAdminActionBusyId] = useState<string | null>(null);
  const [adminActionFeedback, setAdminActionFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const loadUserNotifications = useCallback(async () => {
    if (!session?.access_token) {
      setBotNotifications([]);
      setCreditHistoryRows([]);
      setUnreadNotifCount(0);
      return;
    }
    try {
      const authPayload = {
        accessToken: session.access_token,
        userName: profile?.full_name ?? null,
        userEmail: session.user?.email ?? null,
      };
      const [notifRes, walletRes] = await Promise.all([
        fetchUserTelegramNotifications(authPayload),
        fetchWalletMe(authPayload, 1, 40, { reconcile: false }).catch(() => null),
      ]);
      setBotNotifications(Array.isArray(notifRes.notifications) ? notifRes.notifications : []);
      setUnreadNotifCount(Math.max(0, notifRes.unreadCount ?? 0));
      if (walletRes && Array.isArray(walletRes.transactions)) {
        setCreditHistoryRows(walletRes.transactions);
      }
    } catch {
      // Keep inbox silent on transient network hiccups
    }
  }, [profile?.full_name, session?.access_token, session?.user?.email]);

  const loadAdminPaymentRequests = useCallback(async () => {
    if (!session?.access_token || !isAdmin) {
      setAdminManualCases([]);
      setAdminPayments([]);
      return;
    }
    try {
      const res = await fetchAdminPayments(
        {
          accessToken: session.access_token,
          userName: profile?.full_name ?? null,
          userEmail: session.user?.email ?? null,
        },
        { reconcile: false }
      );
      setAdminManualCases(Array.isArray(res.manualCases) ? res.manualCases : []);
      setAdminPayments(Array.isArray(res.payments) ? res.payments : []);
    } catch {
      // Stay silent on transient network hiccups
    }
  }, [isAdmin, profile?.full_name, session?.access_token, session?.user?.email]);

  const syncSingleAdminPaymentRequest = useCallback(
    async (params: {
      tranId?: string | null;
      caseId?: string | null;
      paymentId?: string | null;
      userId?: string | null;
    }) => {
      if (!session?.access_token || !isAdmin) return;
      if (!params.tranId && !params.caseId && !params.paymentId) return;
      try {
        const res = await fetchAdminPaymentRecord(
          {
            accessToken: session.access_token,
            userName: profile?.full_name ?? null,
            userEmail: session.user?.email ?? null,
          },
          params
        );
        if (res.manualCase) {
          const nextCase = res.manualCase;
          setAdminManualCases((prev) => upsertSingleManualCase(prev, nextCase));
        }
        if (res.payment) {
          const nextPay = res.payment;
          setAdminPayments((prev) => upsertSingleAdminPayment(prev, nextPay));
        }
      } catch {
        // Stay silent on transient lookup hiccups
      }
    },
    [isAdmin, profile?.full_name, session?.access_token, session?.user?.email]
  );

  useEffect(() => {
    void loadUserNotifications();
  }, [loadUserNotifications]);

  useEffect(() => {
    void loadAdminPaymentRequests();
  }, [loadAdminPaymentRequests]);

  useEffect(() => {
    if (!session?.access_token) return;
    const stopSse = subscribePaymentEventsStream({
      accessToken: session.access_token,
      userEmail: session.user?.email ?? null,
      userId: session.user?.id ?? null,
      isAdmin,
      onMessage: (msg) => {
        if (
          msg.type === 'user_notification' ||
          msg.type === 'payment_approved' ||
          msg.type === 'payment_rejected' ||
          msg.type === 'wallet_updated'
        ) {
          void loadUserNotifications();
        }
        if (isAdmin) {
          if (
            msg.type === 'payments_updated' &&
            (msg.action === 'deleted' || msg.action === 'purchases_deleted')
          ) {
            const ids = Array.isArray(msg.ids) ? msg.ids.map((v) => String(v)) : [];
            const keySet = new Set(
              [typeof msg.tranId === 'string' ? msg.tranId : '', ...ids].filter(Boolean)
            );
            if (keySet.size > 0) {
              setAdminManualCases((prev) =>
                prev.filter((c) => !keySet.has(c.caseId) && !keySet.has(c.tranId))
              );
              setAdminPayments((prev) =>
                prev.filter(
                  (p) =>
                    !keySet.has(p.id) &&
                    !keySet.has(p.uniquePaymentId) &&
                    !(p.tran_id && keySet.has(p.tran_id))
                )
              );
            }
            return;
          }
          if (
            msg.type === 'pending_purchase_created' ||
            msg.type === 'manual_case_created' ||
            msg.type === 'manual_case_resolved' ||
            msg.type === 'payments_updated' ||
            msg.type === 'payment_approved' ||
            msg.type === 'payment_rejected'
          ) {
            void syncSingleAdminPaymentRequest({
              tranId: typeof msg.tranId === 'string' ? msg.tranId : null,
              caseId: typeof msg.caseId === 'string' ? msg.caseId : null,
              userId: typeof msg.userId === 'string' ? msg.userId : null,
            });
          }
        }
      },
    });
    const onUserUpdated = () => {
      void loadUserNotifications();
    };
    const onAdminUpdated = (evt: Event) => {
      if (!isAdmin) return;
      const detail = (evt as CustomEvent<{
        tranId?: string;
        caseId?: string;
        paymentId?: string;
        userId?: string;
        deletedKeys?: string[];
      } | undefined>).detail;
      if (detail?.deletedKeys && detail.deletedKeys.length > 0) {
        const keySet = new Set(detail.deletedKeys);
        setAdminManualCases((prev) =>
          prev.filter((c) => !keySet.has(c.caseId) && !keySet.has(c.tranId))
        );
        setAdminPayments((prev) =>
          prev.filter(
            (p) =>
              !keySet.has(p.id) &&
              !keySet.has(p.uniquePaymentId) &&
              !(p.tran_id && keySet.has(p.tran_id))
          )
        );
        return;
      }
      if (detail?.tranId || detail?.caseId || detail?.paymentId) {
        void syncSingleAdminPaymentRequest({
          tranId: detail.tranId,
          caseId: detail.caseId,
          paymentId: detail.paymentId,
          userId: detail.userId,
        });
      }
    };
    window.addEventListener('edu:user-notifications-updated', onUserUpdated);
    window.addEventListener('edu:admin-payments-updated', onAdminUpdated);
    window.addEventListener('edu-wallet-updated', onUserUpdated);
    return () => {
      stopSse();
      window.removeEventListener('edu:user-notifications-updated', onUserUpdated);
      window.removeEventListener('edu:admin-payments-updated', onAdminUpdated);
      window.removeEventListener('edu-wallet-updated', onUserUpdated);
    };
  }, [
    isAdmin,
    loadAdminPaymentRequests,
    loadUserNotifications,
    session?.access_token,
    session?.user?.email,
    session?.user?.id,
    syncSingleAdminPaymentRequest,
  ]);

  async function handleAdminApproveRequest(item: AdminBotPaymentRequestMessage) {
    if (!session?.access_token || adminActionBusyId) return;
    setAdminActionBusyId(item.id);
    setAdminActionFeedback(null);
    const auth = {
      accessToken: session.access_token,
      userName: profile?.full_name ?? null,
      userEmail: session.user?.email ?? null,
    };
    try {
      if (item.kind === 'manual_case' && item.caseId && item.status === 'pending') {
        await approveAdminManualCaseApi(auth, item.caseId);
      } else {
        await confirmAdminPaymentApi(auth, {
          tranId: item.tranId || item.caseId || item.id,
          expectedAmountUsd: item.currency === 'USD' ? item.amountUsd : undefined,
          sendMessageToUser: true,
          allowReconfirmFailed: true,
        });
      }
      setAdminActionFeedback({
        kind: 'success',
        text: isKm
          ? `បានបញ្ជាក់ និងបញ្ចូល +${item.credits} Credit ជូន ${item.userName} រួចរាល់!`
          : `Confirmed & added +${item.credits} Credits for ${item.userName}.`,
      });
      await Promise.all([
        syncSingleAdminPaymentRequest({ tranId: item.tranId || null, caseId: item.caseId || null }),
        loadUserNotifications(),
      ]);
      window.dispatchEvent(new Event('edu:user-notifications-updated'));
      window.dispatchEvent(
        new CustomEvent('edu:admin-payments-updated', {
          detail: { tranId: item.tranId || null, caseId: item.caseId || null },
        })
      );
      window.dispatchEvent(new Event('edu-wallet-updated'));
    } catch (err) {
      setAdminActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : isKm ? 'មិនអាចបញ្ជាក់បានទេ' : 'Failed to confirm payment',
      });
    } finally {
      setAdminActionBusyId(null);
    }
  }

  async function handleAdminRejectRequest(item: AdminBotPaymentRequestMessage, reason: string) {
    if (!session?.access_token || adminActionBusyId) return;
    setAdminActionBusyId(item.id);
    setAdminActionFeedback(null);
    const auth = {
      accessToken: session.access_token,
      userName: profile?.full_name ?? null,
      userEmail: session.user?.email ?? null,
    };
    try {
      if (item.kind === 'manual_case' && item.caseId) {
        await rejectAdminManualCaseApi(auth, item.caseId, reason);
      } else {
        await rejectAdminPaymentApi(auth, {
          tranId: item.tranId,
          reason,
          sendMessageToUser: true,
        });
      }
      setAdminActionFeedback({
        kind: 'success',
        text: isKm
          ? `បានបដិសេធសំណើ ${item.tranId} និងផ្ញើសារជូនអ្នកប្រើប្រាស់។`
          : `Rejected ${item.tranId} and notified the user.`,
      });
      await Promise.all([
        syncSingleAdminPaymentRequest({ tranId: item.tranId || null, caseId: item.caseId || null }),
        loadUserNotifications(),
      ]);
      window.dispatchEvent(new Event('edu:user-notifications-updated'));
      window.dispatchEvent(
        new CustomEvent('edu:admin-payments-updated', {
          detail: { tranId: item.tranId || null, caseId: item.caseId || null },
        })
      );
    } catch (err) {
      setAdminActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : isKm ? 'មិនអាចបដិសេធបានទេ' : 'Failed to reject request',
      });
    } finally {
      setAdminActionBusyId(null);
    }
  }

  async function handleAdminReplyRequest(item: AdminBotPaymentRequestMessage, message: string) {
    if (!session?.access_token || adminActionBusyId) return;
    setAdminActionBusyId(item.id);
    setAdminActionFeedback(null);
    const auth = {
      accessToken: session.access_token,
      userName: profile?.full_name ?? null,
      userEmail: session.user?.email ?? null,
    };
    try {
      await notifyAdminPaymentUserApi(auth, {
        userId: item.userId || undefined,
        userEmail: item.userEmail || undefined,
        tranId: item.tranId || undefined,
        status: item.status === 'approved' ? 'success' : item.status === 'rejected' ? 'failed' : 'info',
        amountUsd: item.amountUsd,
        currency: item.currency,
        credits: item.credits,
        title: isKm
          ? `សារឆ្លើយតបពី Admin (#${item.tranId})`
          : `Admin Reply (#${item.tranId})`,
        message,
      });
      setAdminActionFeedback({
        kind: 'success',
        text: isKm
          ? `បានផ្ញើសារឆ្លើយតបក្នុង Bot ជូន ${item.userEmail || item.userName}`
          : `Sent Bot reply to ${item.userEmail || item.userName}.`,
      });
      await Promise.all([loadAdminPaymentRequests(), loadUserNotifications()]);
      window.dispatchEvent(new Event('edu:user-notifications-updated'));
    } catch (err) {
      setAdminActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : isKm ? 'មិនអាចផ្ញើសារបានទេ' : 'Failed to send reply',
      });
    } finally {
      setAdminActionBusyId(null);
    }
  }

  async function handleMarkAllNotificationsRead() {
    if (!session?.access_token || markingRead) return;
    setMarkingRead(true);
    try {
      await markUserTelegramNotificationsRead({
        accessToken: session.access_token,
        userName: profile?.full_name ?? null,
        userEmail: session.user?.email ?? null,
      });
      setBotNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
      setUnreadNotifCount(0);
      window.dispatchEvent(
        new CustomEvent('edu:user-notifications-updated', { detail: { unreadCount: 0 } })
      );
    } catch {
      // Keep responsive
    } finally {
      setMarkingRead(false);
    }
  }

  useEffect(() => {
    let active = true;
    async function loadPublicBotConfig() {
      setLoadingConfig(true);
      try {
        const res = await fetch('/api/telegram/config');
        if (!res.ok) return;
        const data = (await res.json()) as {
          config?: TelegramBotConfig;
        };
        if (!active || !data.config) return;
        const normalized = normalizeTelegramBotConfig(data.config);
        setConfig(normalized);
        const welcome = buildTelegramReplyPayload(normalized, {
          text: '/start',
          baseUrl: typeof window !== 'undefined' ? window.location.origin : undefined,
          lang: isKm ? 'km' : 'en',
        });
        setMessages([
          {
            id: 'init_bot',
            sender: 'bot',
            text: welcome.text,
            keyboard: welcome.inlineKeyboard,
            time: formatNowTime(),
          },
        ]);
      } catch {
        // Keep clean defaults when offline
      } finally {
        if (active) setLoadingConfig(false);
      }
    }
    loadPublicBotConfig();
    return () => {
      active = false;
    };
  }, [isKm]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages, botNotifications.length, adminManualCases.length, adminPayments.length, adminFilter]);

  async function sendToBot(payload: { text?: string; callbackData?: string; userEcho: string }) {
    const userMsg: SimChatMessage = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender: 'user',
      text: payload.userEcho,
      time: formatNowTime(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setChatBusy(true);

    try {
      const res = await fetch('/api/telegram/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: payload.text,
          callbackData: payload.callbackData,
          lang: isKm ? 'km' : 'en',
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          reply?: {
            text: string;
            inlineKeyboard?: TelegramInlineButton[][];
          };
        };
        if (data.reply) {
          setMessages((prev) => [
            ...prev,
            {
              id: `b_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              sender: 'bot',
              text: data.reply!.text,
              keyboard: data.reply!.inlineKeyboard,
              time: formatNowTime(),
            },
          ]);
          return;
        }
      }
    } catch {
      // Fallback safely to local reply builder
    } finally {
      setChatBusy(false);
    }

    const localReply = buildTelegramReplyPayload(config, {
      text: payload.text,
      callbackData: payload.callbackData,
      baseUrl: typeof window !== 'undefined' ? window.location.origin : undefined,
      lang: isKm ? 'km' : 'en',
    });
    setMessages((prev) => [
      ...prev,
      {
        id: `b_${Date.now()}`,
        sender: 'bot',
        text: localReply.text,
        keyboard: localReply.inlineKeyboard,
        time: formatNowTime(),
      },
    ]);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed || chatBusy) return;
    setChatInput('');
    sendToBot({ text: trimmed, userEcho: trimmed });
  }

  const cleanUsername = config.botUsername.replace(/^@/, '') || 'edukh_ai_bot';
  const chronologicalUserNotifications = sortUserNotificationsChronological(botNotifications);
  const pendingAdminRequestCount = isAdmin
    ? countPendingAdminBotRequests({
        manualCases: adminManualCases,
        payments: adminPayments,
      })
    : 0;
  const adminRequestMessages = isAdmin
    ? buildAdminBotPaymentRequestMessages({
        manualCases: adminManualCases,
        payments: adminPayments,
        filter: adminFilter,
        searchQuery: adminSearchQuery,
      })
    : [];

  return (
    <div
      data-testid="telegram-bot-page"
      className="min-h-screen pt-16 pb-24 md:pb-12 bg-transparent text-slate-900 dark:text-zinc-100"
    >
      <div className="section py-6 space-y-6 max-w-5xl mx-auto">
        {/* Clean User-Focused Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 pb-4 dark:border-white/[0.08]">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to={session ? '/dashboard' : '/'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-zinc-200 dark:hover:bg-[#262626]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{isKm ? 'ត្រឡប់' : 'Back'}</span>
            </Link>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#2AABEE] to-[#229ED9] text-white shadow-sm shadow-[#229ED9]/30">
              <TelegramPlaneIcon className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold tracking-tight truncate">
                  {config.botName}
                </h1>
                <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                  {isKm ? 'ដំណើរការ ២៤/៧' : 'Online 24/7'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                {isKm
                  ? 'ចុចប៊ូតុងខាងក្រោម ឬវាយសួរសំណួរទៅកាន់ជំនួយការសិក្សា Telegram Bot បានភ្លាមៗ'
                  : 'Tap any quick button or ask a study question right here, or chat in Telegram'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <Link
                to="/admin?tab=telegram"
                data-testid="telegram-open-admin-btn"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-brand-500 hover:text-brand-600 dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-zinc-200"
              >
                <Shield className="h-3.5 w-3.5 text-brand-500" />
                <span>{isKm ? 'កែសម្រួលក្នុង Admin' : 'Manage in Admin'}</span>
              </Link>
            )}
            <a
              href={`https://t.me/${cleanUsername}`}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="telegram-open-app-link"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#229ED9] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#1c8cc2]"
            >
              <TelegramPlaneIcon className="h-3.5 w-3.5" />
              <span>{isKm ? `បើក @${cleanUsername}` : `Open @${cleanUsername}`}</span>
              <ExternalLink className="h-3 w-3 opacity-80" />
            </a>
          </div>
        </div>


        {/* User View: Quick Buttons + Interactive Bot Chat */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Quick Clickable Bot Buttons */}
          <div className="lg:col-span-4 space-y-4">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 space-y-3.5 dark:border-white/[0.08] dark:bg-[#1E1E1E]">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#229ED9]" />
                <h2 className="text-sm font-bold">
                  {isKm ? 'ប៊ូតុងចុចប្រើរហ័ស' : 'Quick Bot Buttons'}
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {isKm
                  ? 'ជ្រើសរើសប៊ូតុងណាមួយខាងក្រោម ដើម្បីទទួលព័ត៌មានភ្លាមៗ៖'
                  : 'Click any button below to interact with the bot instantly:'}
              </p>

              {loadingConfig ? (
                <div className="py-6 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#229ED9]" />
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
                  {config.menuButtons.map((btn) => (
                    <div key={btn.id} className="flex items-stretch gap-1.5">
                      <button
                        type="button"
                        data-testid={`user-bot-btn-${btn.callbackData}`}
                        onClick={() =>
                          sendToBot({
                            callbackData: btn.callbackData,
                            userEcho: `${btn.emoji} ${isKm ? btn.labelKm : btn.labelEn}`,
                          })
                        }
                        className="flex flex-1 min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 transition hover:border-[#229ED9]/60 hover:bg-[#229ED9]/5 active:scale-[0.99] dark:border-white/[0.08] dark:bg-[#171717] dark:text-zinc-100 dark:hover:border-[#229ED9]/50"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span className="text-base leading-none">{btn.emoji}</span>
                          <span className="truncate">{isKm ? btn.labelKm : btn.labelEn}</span>
                        </span>
                        <span className="text-[11px] text-[#229ED9] shrink-0">→</span>
                      </button>
                      {btn.linkPath && btn.linkPath.startsWith('/') ? (
                        <Link
                          to={btn.linkPath}
                          title={isKm ? 'បើកទំព័រនេះផ្ទាល់' : 'Open page'}
                          aria-label={isKm ? `បើក ${btn.labelKm}` : `Open ${btn.labelEn}`}
                          className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[#229ED9]/30 bg-[#229ED9]/10 px-2.5 text-[11px] font-semibold text-[#229ED9] transition hover:bg-[#229ED9] hover:text-white"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      ) : btn.linkPath ? (
                        <a
                          href={btn.linkPath}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={isKm ? 'បើកតំណភ្ជាប់' : 'Open link'}
                          aria-label={isKm ? `បើក ${btn.labelKm}` : `Open ${btn.labelEn}`}
                          className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[#229ED9]/30 bg-[#229ED9]/10 px-2.5 text-[11px] font-semibold text-[#229ED9] transition hover:bg-[#229ED9] hover:text-white"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Interactive Chat Box */}
          <div className="lg:col-span-8">
            <div
              data-testid="telegram-user-chat"
              className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-white/[0.1] dark:bg-[#1E1E1E]"
            >
              {/* Telegram Chat Header */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/80 bg-[#229ED9] px-4 py-3 text-white dark:border-white/[0.08] dark:bg-[#17212B]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/20 text-white">
                    <Bot className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold">{config.botName}</span>
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sky-200" />
                      {session && unreadNotifCount > 0 && (
                        <span
                          data-testid="telegram-inbox-unread-badge"
                          className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white tabular-nums shadow-xs"
                        >
                          {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-white/80">
                      @{cleanUsername} · bot
                      {session?.user?.email ? ` · ${session.user.email}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {session && unreadNotifCount > 0 && (
                    <button
                      type="button"
                      data-testid="telegram-mark-notifs-read-btn"
                      disabled={markingRead}
                      onClick={() => void handleMarkAllNotificationsRead()}
                      className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-white/25 disabled:opacity-60"
                    >
                      {markingRead ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <CheckCheck className="h-3 w-3 text-emerald-200" />
                      )}
                      <span>{isKm ? 'សម្គាល់ថាបានអាន' : 'Mark all read'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => sendToBot({ text: '/start', userEcho: '/start' })}
                    className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/25 transition"
                  >
                    /start
                  </button>
                </div>
              </div>

              {/* Additive Admin Filter Strip (only visible to Admin) */}
              {session && isAdmin && (
                <div
                  data-testid="telegram-chat-admin-filter-bar"
                  className="space-y-2 border-b border-slate-200/80 bg-slate-50 px-3 py-2 text-[11px] dark:border-white/[0.08] dark:bg-[#131C26]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-zinc-200">
                      <Shield className="h-3.5 w-3.5 text-[#229ED9]" />
                      <span>
                        {isKm ? 'សំណើទូទាត់ពីអ្នកប្រើប្រាស់៖' : 'Payment requests:'}
                      </span>
                      {pendingAdminRequestCount > 0 && (
                        <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white tabular-nums">
                          {pendingAdminRequestCount}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'pending', label: isKm ? 'រង់ចាំ' : 'Pending' },
                          { id: 'all', label: isKm ? 'ទាំងអស់' : 'All' },
                          { id: 'done', label: isKm ? 'បានពិនិត្យ' : 'Done' },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          data-testid={`telegram-admin-filter-${tab.id}`}
                          onClick={() => setAdminFilter(tab.id)}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                            adminFilter === tab.id
                              ? 'bg-[#229ED9] text-white'
                              : 'bg-white text-slate-600 hover:bg-slate-200/70 dark:bg-[#1E2A38] dark:text-zinc-300 dark:hover:bg-[#253546]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      data-testid="telegram-admin-search-input"
                      value={adminSearchQuery}
                      onChange={(e) => setAdminSearchQuery(e.target.value)}
                      placeholder={
                        isKm
                          ? 'ស្វែងរកសំណើចាស់/ថ្មី តាមលេខប្រតិបត្តិការ ឈ្មោះ ឬ Email...'
                          : 'Search old/new orders by Tran ID, name, email, or reference...'
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 py-1 text-[11px] text-slate-800 focus:border-[#229ED9] focus:outline-none dark:border-white/[0.1] dark:bg-[#0E1621] dark:text-zinc-100"
                    />
                  </div>
                </div>
              )}

              {adminActionFeedback && (
                <div
                  className={`border-b px-3.5 py-2 text-[11px] font-semibold ${
                    adminActionFeedback.kind === 'success'
                      ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {adminActionFeedback.text}
                </div>
              )}

              {/* Messages Feed */}
              <div
                ref={chatScrollRef}
                data-testid="telegram-bot-chat-feed"
                className="h-[430px] overflow-y-auto bg-[#EBF3FA] p-3.5 space-y-3 dark:bg-[#0E1621]"
              >
                {messages.map((msg) => {
                  const isUser = msg.sender === 'user';
                  return (
                    <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                      <div
                        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed shadow-sm whitespace-pre-line ${
                          isUser
                            ? 'rounded-br-sm bg-[#229ED9] text-white dark:bg-[#2B5278]'
                            : 'rounded-bl-sm bg-white text-slate-800 dark:bg-[#182533] dark:text-zinc-100'
                        }`}
                      >
                        <p>{msg.text}</p>
                        <div
                          className={`mt-1 flex items-center justify-end text-[10px] ${
                            isUser ? 'text-white/75' : 'text-slate-400 dark:text-zinc-400'
                          }`}
                        >
                          <span>{msg.time}</span>
                        </div>
                      </div>

                      {!isUser && msg.keyboard && msg.keyboard.length > 0 && (
                        <div className="mt-1.5 w-[88%] space-y-1.5">
                          {msg.keyboard.map((row, rIdx) => (
                            <div
                              key={rIdx}
                              className={`grid gap-1.5 ${row.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}
                            >
                              {row.map((btn, bIdx) => {
                                const appOrigin =
                                  typeof window !== 'undefined' ? window.location.origin : '';
                                const internalTarget =
                                  btn.internalPath && btn.internalPath.startsWith('/')
                                    ? btn.internalPath
                                    : btn.url && appOrigin && btn.url.startsWith(appOrigin)
                                      ? btn.url.slice(appOrigin.length) || '/'
                                      : undefined;

                                if (
                                  internalTarget &&
                                  (!btn.callback_data || btn.callback_data === 'menu_home')
                                ) {
                                  return (
                                    <Link
                                      key={bIdx}
                                      to={internalTarget}
                                      className="flex items-center justify-center gap-1 rounded-xl bg-white/95 px-2.5 py-2 text-[11px] font-semibold text-[#229ED9] shadow-sm transition hover:bg-white dark:bg-[#233242] dark:text-sky-300 dark:hover:bg-[#2B3E52]"
                                    >
                                      <span className="truncate">{btn.text}</span>
                                      <ExternalLink className="h-3 w-3 shrink-0" />
                                    </Link>
                                  );
                                }

                                if (btn.url && !btn.callback_data) {
                                  return (
                                    <a
                                      key={bIdx}
                                      href={btn.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="flex items-center justify-center gap-1 rounded-xl bg-white/95 px-2.5 py-2 text-[11px] font-semibold text-[#229ED9] shadow-sm transition hover:bg-white dark:bg-[#233242] dark:text-sky-300 dark:hover:bg-[#2B3E52]"
                                    >
                                      <span className="truncate">{btn.text}</span>
                                      <ExternalLink className="h-3 w-3 shrink-0" />
                                    </a>
                                  );
                                }

                                return (
                                  <button
                                    key={bIdx}
                                    type="button"
                                    onClick={() =>
                                      sendToBot({
                                        callbackData: btn.callback_data || 'menu_home',
                                        userEcho: btn.text,
                                      })
                                    }
                                    className="flex items-center justify-center gap-1 rounded-xl bg-white/95 px-2.5 py-2 text-[11px] font-semibold text-slate-800 shadow-sm transition hover:bg-white active:scale-[0.98] dark:bg-[#233242] dark:text-zinc-100 dark:hover:bg-[#2B3E52]"
                                  >
                                    <span className="truncate">{btn.text}</span>
                                  </button>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {/* Additive Admin Payment Requests Feed inside Bot Chat */}
                {session && isAdmin && (adminRequestMessages.length > 0 || adminSearchQuery.trim()) && (
                  <div
                    data-testid="telegram-chat-admin-requests-thread"
                    className="space-y-2.5 pt-2"
                  >
                    <div className="flex justify-center">
                      <span className="rounded-full bg-slate-900/10 px-3 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-white/10 dark:text-zinc-300">
                        {isKm
                          ? `សំណើទូទាត់ពីអ្នកប្រើប្រាស់ (${adminRequestMessages.length})`
                          : `User Payment Requests (${adminRequestMessages.length})`}
                      </span>
                    </div>
                    {adminRequestMessages.length === 0 ? (
                      <p className="text-center text-[11px] text-slate-500 dark:text-zinc-400 py-2">
                        {isKm ? 'រកមិនឃើញសំណើដែលត្រូវនឹងការស្វែងរកទេ។' : 'No matching payment requests found.'}
                      </p>
                    ) : (
                      adminRequestMessages.map((reqItem) => (
                        <AdminPaymentRequestChatBubble
                          key={reqItem.id}
                          item={reqItem}
                          isKm={isKm}
                          accessToken={session.access_token}
                          busyId={adminActionBusyId}
                          onApprove={handleAdminApproveRequest}
                          onReject={handleAdminRejectRequest}
                          onReply={handleAdminReplyRequest}
                        />
                      ))
                    )}
                  </div>
                )}

                {/* Additive User Credit, Edit & Deletion Message Bubbles inside Bot Chat */}
                {session && chronologicalUserNotifications.length > 0 && (
                  <div
                    data-testid="telegram-chat-user-payment-thread"
                    className="space-y-2.5 pt-2"
                  >
                    <div className="flex justify-center">
                      <span className="rounded-full bg-slate-900/10 px-3 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-white/10 dark:text-zinc-300">
                        {isKm
                          ? `សារ Credit ប្រវត្តិកែប្រែ & ការលុប (${chronologicalUserNotifications.length})`
                          : `Credit, Edit & Deletion Messages (${chronologicalUserNotifications.length})`}
                      </span>
                    </div>
                    {chronologicalUserNotifications.map((notif) => (
                      <UserPaymentChatBubble
                        key={notif.id}
                        item={notif}
                        isKm={isKm}
                      />
                    ))}
                  </div>
                )}

                {/* User Credit History Thread inside Telegram Bot Chat */}
                {session && creditHistoryRows.length > 0 && (
                  <div
                    data-testid="telegram-chat-credit-history-thread"
                    className="space-y-2 pt-2"
                  >
                    <div className="flex justify-center">
                      <span className="rounded-full bg-slate-900/10 px-3 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-white/10 dark:text-zinc-300">
                        {isKm
                          ? `ប្រវត្តិ Credit (${creditHistoryRows.length})`
                          : `Credit History (${creditHistoryRows.length})`}
                      </span>
                    </div>
                    {[...creditHistoryRows]
                      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
                      .map((tx) => {
                        const isPositive = tx.creditDelta >= 0;
                        return (
                          <div key={tx.id} className="flex flex-col items-start">
                            <div className="w-full max-w-[92%] rounded-2xl rounded-bl-sm border border-slate-200/80 bg-white/95 px-3.5 py-2.5 text-xs shadow-xs dark:border-white/[0.08] dark:bg-[#182533] dark:text-zinc-100">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span
                                  className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                                    isPositive
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  }`}
                                >
                                  {isPositive ? `+${tx.creditDelta}` : tx.creditDelta} CR
                                </span>
                                <div className="flex items-center gap-2 font-mono text-[10px] text-slate-500 dark:text-zinc-400 tabular-nums">
                                  {tx.amountUsd != null && (
                                    <span className="font-semibold text-slate-700 dark:text-zinc-200">
                                      ${Number(tx.amountUsd).toFixed(2)}
                                    </span>
                                  )}
                                  <span>{tx.createdAt.slice(0, 16).replace('T', ' ')}</span>
                                </div>
                              </div>
                              <p className="mt-1 font-medium text-slate-800 dark:text-zinc-100">
                                {tx.description}
                              </p>
                              {session.user?.email && (
                                <p className="mt-0.5 text-[10px] text-slate-500 dark:text-zinc-400">
                                  {session.user.email}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}

                {chatBusy && (
                  <div className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-[11px] text-slate-500 shadow-sm dark:bg-[#182533] dark:text-zinc-300">
                    <Loader2 className="h-3 w-3 animate-spin text-[#229ED9]" />
                    <span>{isKm ? 'Bot កំពុងឆ្លើយតប...' : 'Bot is typing...'}</span>
                  </div>
                )}
              </div>

              {/* Quick Suggestions + User Question Composer */}
              <div className="border-t border-slate-200/80 bg-white px-3 py-2.5 space-y-2 dark:border-white/[0.08] dark:bg-[#17212B]">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {['/start', 'តម្លៃ', 'credit', '/help'].map((cmd) => (
                    <button
                      key={cmd}
                      type="button"
                      onClick={() => sendToBot({ text: cmd, userEcho: cmd })}
                      className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 hover:border-[#229ED9] hover:text-[#229ED9] dark:border-white/[0.1] dark:bg-[#233242] dark:text-zinc-300"
                    >
                      {cmd}
                    </button>
                  ))}
                </div>
                <form onSubmit={handleSubmit} className="flex items-center gap-2">
                  <input
                    type="text"
                    data-testid="user-telegram-chat-input"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder={isKm ? 'សរសេរសំណួររបស់អ្នកទៅ Bot...' : 'Ask the bot a question...'}
                    className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-[#229ED9] focus:outline-none dark:border-white/[0.1] dark:bg-[#0E1621] dark:text-zinc-100"
                  />
                  <button
                    type="submit"
                    data-testid="user-telegram-chat-send"
                    disabled={!chatInput.trim() || chatBusy}
                    aria-label={isKm ? 'ផ្ញើសារ' : 'Send message'}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#229ED9] text-white transition hover:bg-[#1c8cc2] disabled:opacity-40"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
