import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BellRing,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  LayoutGrid,
  Loader2,
  MessageSquareText,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useToast } from '@/components/ToastProvider';
import {
  approveAdminManualCaseApi,
  confirmAdminPaymentApi,
  fetchAdminPaymentRecord,
  fetchAdminPayments,
  notifyAdminPaymentUserApi,
  rejectAdminManualCaseApi,
  rejectAdminPaymentApi,
  type AdminManualCaseRow,
  type AdminPaymentRow,
} from '@/lib/walletApi';
import {
  upsertSingleAdminPayment,
  upsertSingleManualCase,
} from '@/lib/adminPaymentIncremental';
import {
  buildAdminBotPaymentRequestMessages,
  countPendingAdminBotRequests,
  type AdminBotPaymentRequestMessage,
  type AdminBotRequestFilter,
} from '@/lib/botPaymentChat';
import { AdminPaymentRequestChatBubble } from '@/components/BotPaymentChatMessages';
import { subscribePaymentEventsStream } from '@/lib/paymentRealtimeClient';
import {
  DEFAULT_TELEGRAM_BOT_CONFIG,
  buildTelegramReplyPayload,
  detectTelegramBotSelfChatWarning,
  normalizeTelegramAdminChatId,
  normalizeTelegramBotConfig,
  normalizeTelegramBotTokenInput,
  validateTelegramWebhookSecret,
  type TelegramAutoReplyRule,
  type TelegramBotConfig,
  type TelegramInlineButton,
  type TelegramMenuActionType,
  type TelegramMenuButton,
} from '@/lib/telegramBot';

interface SimChatMessage {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  time: string;
  keyboard?: TelegramInlineButton[][];
  badge?: string;
}

interface BotActivityLog {
  id: string;
  timestamp: string;
  chatIdMask: string;
  senderLabel: string;
  incomingPreview: string;
  matchedType: string;
  delivered: boolean;
}

interface TelegramDetectedChat {
  chatId: string;
  username?: string;
  firstName?: string;
  seenAt: string;
}

const EMOJI_SUGGESTIONS = ['📚', '🤖', '💳', '📊', '✨', '📞', '🎓', '🌐', '⚡', '🧾'];

function formatNowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function AdminTelegramBotManager() {
  const { session } = useAuth();
  const { lang } = useLang();
  const { showToast } = useToast();
  const isKm = lang === 'km';

  const [config, setConfig] = useState<TelegramBotConfig>(DEFAULT_TELEGRAM_BOT_CONFIG);
  const [activeEditorTab, setActiveEditorTab] = useState<'menu' | 'rules' | 'connect'>('menu');
  const [tokenConfigured, setTokenConfigured] = useState(false);
  const [tokenPreview, setTokenPreview] = useState<string | null>(null);
  const [webhookSecretConfigured, setWebhookSecretConfigured] = useState(false);
  const [webhookSecretValid, setWebhookSecretValid] = useState(true);
  const [adminChatIdConfigured, setAdminChatIdConfigured] = useState(false);
  const [recentLogs, setRecentLogs] = useState<BotActivityLog[]>([]);
  const [recentChats, setRecentChats] = useState<TelegramDetectedChat[]>([]);
  const [botTokenInput, setBotTokenInput] = useState('');
  const [webhookSecretInput, setWebhookSecretInput] = useState('');
  const [showBotToken, setShowBotToken] = useState(false);
  const [showWebhookSecret, setShowWebhookSecret] = useState(false);
  const [guideOpen, setGuideOpen] = useState(true);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [detectingChats, setDetectingChats] = useState(false);
  const [sendingTestAlert, setSendingTestAlert] = useState(false);
  const [clearingInvalidSecret, setClearingInvalidSecret] = useState(false);
  const [detectNote, setDetectNote] = useState<string | null>(null);
  const [testAlertStatus, setTestAlertStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // Additive: live user payment request messages inside Admin Telegram Manager
  const [payManualCases, setPayManualCases] = useState<AdminManualCaseRow[]>([]);
  const [payOrders, setPayOrders] = useState<AdminPaymentRow[]>([]);
  const [payFilter, setPayFilter] = useState<AdminBotRequestFilter>('pending');
  const [paySearchQuery, setPaySearchQuery] = useState('');
  const [payBusyId, setPayBusyId] = useState<string | null>(null);

  const loadPaymentRequestsFeed = async () => {
    if (!session?.access_token) return;
    try {
      const res = await fetchAdminPayments(
        { accessToken: session.access_token, userEmail: session.user?.email ?? null },
        { reconcile: false }
      );
      setPayManualCases(Array.isArray(res.manualCases) ? res.manualCases : []);
      setPayOrders(Array.isArray(res.payments) ? res.payments : []);
    } catch {
      // Keep quiet on transient hiccups
    }
  };

  const syncSinglePaymentRequest = async (params: {
    tranId?: string | null;
    caseId?: string | null;
    paymentId?: string | null;
    userId?: string | null;
  }) => {
    if (!session?.access_token) return;
    if (!params.tranId && !params.caseId && !params.paymentId) return;
    try {
      const res = await fetchAdminPaymentRecord(
        { accessToken: session.access_token, userEmail: session.user?.email ?? null },
        params
      );
      if (res.manualCase) {
        const nextCase = res.manualCase;
        setPayManualCases((prev) => upsertSingleManualCase(prev, nextCase));
      }
      if (res.payment) {
        const nextPay = res.payment;
        setPayOrders((prev) => upsertSingleAdminPayment(prev, nextPay));
      }
    } catch {
      // Keep current feed intact on transient lookup hiccups
    }
  };

  useEffect(() => {
    if (!session?.access_token) return;
    void loadPaymentRequestsFeed();
    const stopSse = subscribePaymentEventsStream({
      accessToken: session.access_token,
      userEmail: session.user?.email ?? null,
      userId: session.user?.id ?? null,
      isAdmin: true,
      onMessage: (msg) => {
        if (
          msg.type === 'payments_updated' &&
          (msg.action === 'deleted' || msg.action === 'purchases_deleted')
        ) {
          const ids = Array.isArray(msg.ids) ? msg.ids.map((v) => String(v)) : [];
          const keySet = new Set(
            [typeof msg.tranId === 'string' ? msg.tranId : '', ...ids].filter(Boolean)
          );
          if (keySet.size > 0) {
            setPayManualCases((prev) =>
              prev.filter((c) => !keySet.has(c.caseId) && !keySet.has(c.tranId))
            );
            setPayOrders((prev) =>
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
          void syncSinglePaymentRequest({
            tranId: typeof msg.tranId === 'string' ? msg.tranId : null,
            caseId: typeof msg.caseId === 'string' ? msg.caseId : null,
            userId: typeof msg.userId === 'string' ? msg.userId : null,
          });
        }
      },
    });
    const onUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<{
        tranId?: string;
        caseId?: string;
        paymentId?: string;
        userId?: string;
        deletedKeys?: string[];
      } | undefined>).detail;
      if (detail?.deletedKeys && detail.deletedKeys.length > 0) {
        const keySet = new Set(detail.deletedKeys);
        setPayManualCases((prev) =>
          prev.filter((c) => !keySet.has(c.caseId) && !keySet.has(c.tranId))
        );
        setPayOrders((prev) =>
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
        void syncSinglePaymentRequest({
          tranId: detail.tranId,
          caseId: detail.caseId,
          paymentId: detail.paymentId,
          userId: detail.userId,
        });
      }
    };
    window.addEventListener('edu:admin-payments-updated', onUpdated);
    return () => {
      stopSse();
      window.removeEventListener('edu:admin-payments-updated', onUpdated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.access_token, session?.user?.email, session?.user?.id]);

  const pendingPayReqCount = useMemo(
    () => countPendingAdminBotRequests({ manualCases: payManualCases, payments: payOrders }),
    [payManualCases, payOrders]
  );

  const filteredPayReqMessages = useMemo(
    () =>
      buildAdminBotPaymentRequestMessages({
        manualCases: payManualCases,
        payments: payOrders,
        filter: payFilter,
        searchQuery: paySearchQuery,
      }),
    [payManualCases, payOrders, payFilter, paySearchQuery]
  );

  async function handleApprovePayReq(item: AdminBotPaymentRequestMessage) {
    if (!session?.access_token || payBusyId) return;
    setPayBusyId(item.id);
    const auth = { accessToken: session.access_token, userEmail: session.user?.email ?? null };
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
      showToast({
        title: isKm
          ? `បានបញ្ជាក់ & បញ្ចូល +${item.credits} Credit ជូន ${item.userName}`
          : `Confirmed & added +${item.credits} Credits for ${item.userName}`,
        variant: 'success',
      });
      await syncSinglePaymentRequest({
        tranId: item.tranId || null,
        caseId: item.caseId || null,
      });
      window.dispatchEvent(new Event('edu:user-notifications-updated'));
      window.dispatchEvent(
        new CustomEvent('edu:admin-payments-updated', {
          detail: { tranId: item.tranId || null, caseId: item.caseId || null },
        })
      );
      window.dispatchEvent(new Event('edu-wallet-updated'));
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Failed to confirm payment',
        variant: 'error',
      });
    } finally {
      setPayBusyId(null);
    }
  }

  async function handleRejectPayReq(item: AdminBotPaymentRequestMessage, reason: string) {
    if (!session?.access_token || payBusyId) return;
    setPayBusyId(item.id);
    const auth = { accessToken: session.access_token, userEmail: session.user?.email ?? null };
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
      showToast({
        title: isKm ? `បានបដិសេធសំណើ ${item.tranId}` : `Rejected ${item.tranId}`,
        variant: 'info',
      });
      await syncSinglePaymentRequest({
        tranId: item.tranId || null,
        caseId: item.caseId || null,
      });
      window.dispatchEvent(new Event('edu:user-notifications-updated'));
      window.dispatchEvent(
        new CustomEvent('edu:admin-payments-updated', {
          detail: { tranId: item.tranId || null, caseId: item.caseId || null },
        })
      );
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Failed to reject request',
        variant: 'error',
      });
    } finally {
      setPayBusyId(null);
    }
  }

  async function handleReplyPayReq(item: AdminBotPaymentRequestMessage, message: string) {
    if (!session?.access_token || payBusyId) return;
    setPayBusyId(item.id);
    const auth = { accessToken: session.access_token, userEmail: session.user?.email ?? null };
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
      showToast({
        title: isKm
          ? `បានឆ្លើយតបក្នុង Bot ជូន ${item.userEmail || item.userName}`
          : `Sent Bot reply to ${item.userEmail || item.userName}`,
        variant: 'success',
      });
      await loadPaymentRequestsFeed();
      window.dispatchEvent(new Event('edu:user-notifications-updated'));
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : 'Failed to send reply',
        variant: 'error',
      });
    } finally {
      setPayBusyId(null);
    }
  }

  const webhookSecretCheck = useMemo(
    () => validateTelegramWebhookSecret(webhookSecretInput),
    [webhookSecretInput]
  );
  const selfBotIdWarning = useMemo(
    () => detectTelegramBotSelfChatWarning(botTokenInput, config.adminAlerts.adminChatId, isKm),
    [botTokenInput, config.adminAlerts.adminChatId, isKm]
  );

  const [simInput, setSimInput] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [simMessages, setSimMessages] = useState<SimChatMessage[]>(() => {
    const initial = buildTelegramReplyPayload(DEFAULT_TELEGRAM_BOT_CONFIG, {
      text: '/start',
      baseUrl: typeof window !== 'undefined' ? window.location.origin : undefined,
      lang: isKm ? 'km' : 'en',
    });
    return [
      { id: 'init_user', sender: 'user', text: '/start', time: formatNowTime() },
      {
        id: 'init_bot',
        sender: 'bot',
        text: initial.text,
        keyboard: initial.inlineKeyboard,
        time: formatNowTime(),
        badge: 'Menu',
      },
    ];
  });

  const chatScrollRef = useRef<HTMLDivElement>(null);

  const webhookUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://your-domain.com/api/telegram/webhook';
    return `${window.location.origin}/api/telegram/webhook`;
  }, []);

  useEffect(() => {
    let active = true;
    async function loadBotConfig() {
      setLoadingConfig(true);
      try {
        const headers: Record<string, string> = {};
        if (session?.access_token) {
          headers.Authorization = `Bearer ${session.access_token}`;
        }
        const res = await fetch('/api/telegram/config', { headers });
        if (!res.ok) return;
        const data = (await res.json()) as {
          config?: TelegramBotConfig;
          tokenConfigured?: boolean;
          tokenPreview?: string | null;
          webhookSecretConfigured?: boolean;
          webhookSecretValid?: boolean;
          adminChatIdConfigured?: boolean;
          activeAdminChatId?: string;
          recentLogs?: BotActivityLog[];
          recentChats?: TelegramDetectedChat[];
        };
        if (!active) return;
        if (data.config) {
          const normalized = normalizeTelegramBotConfig(data.config);
          if (!normalized.adminAlerts.adminChatId && data.activeAdminChatId) {
            normalized.adminAlerts.adminChatId = data.activeAdminChatId;
          }
          setConfig(normalized);
          const welcome = buildTelegramReplyPayload(normalized, {
            text: '/start',
            baseUrl: typeof window !== 'undefined' ? window.location.origin : undefined,
            lang: isKm ? 'km' : 'en',
          });
          setSimMessages([
            { id: 'init_user', sender: 'user', text: '/start', time: formatNowTime() },
            {
              id: 'init_bot',
              sender: 'bot',
              text: welcome.text,
              keyboard: welcome.inlineKeyboard,
              time: formatNowTime(),
              badge: 'Menu',
            },
          ]);
        }
        setTokenConfigured(Boolean(data.tokenConfigured));
        setTokenPreview(data.tokenPreview ?? null);
        setWebhookSecretConfigured(Boolean(data.webhookSecretConfigured));
        setWebhookSecretValid(data.webhookSecretValid !== false);
        setAdminChatIdConfigured(Boolean(data.adminChatIdConfigured));
        setRecentLogs(Array.isArray(data.recentLogs) ? data.recentLogs : []);
        setRecentChats(Array.isArray(data.recentChats) ? data.recentChats : []);
      } catch {
        // ignore transient network errors
      } finally {
        if (active) setLoadingConfig(false);
      }
    }
    loadBotConfig();
    return () => {
      active = false;
    };
  }, [session?.access_token, isKm]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [simMessages]);

  async function runSimulatorInteraction(payload: {
    text?: string;
    callbackData?: string;
    userEcho: string;
  }) {
    const userMsg: SimChatMessage = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender: 'user',
      text: payload.userEcho,
      time: formatNowTime(),
    };
    setSimMessages((prev) => [...prev, userMsg]);
    setSimBusy(true);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
      const res = await fetch('/api/telegram/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: payload.text,
          callbackData: payload.callbackData,
          lang: isKm ? 'km' : 'en',
          config,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          reply?: {
            text: string;
            inlineKeyboard?: TelegramInlineButton[][];
            matchedType?: string;
          };
        };
        if (data.reply) {
          setSimMessages((prev) => [
            ...prev,
            {
              id: `b_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              sender: 'bot',
              text: data.reply!.text,
              keyboard: data.reply!.inlineKeyboard,
              time: formatNowTime(),
              badge: data.reply!.matchedType,
            },
          ]);
          return;
        }
      }
    } catch {
      // fall through to local reply preview
    } finally {
      setSimBusy(false);
    }

    const localReply = buildTelegramReplyPayload(config, {
      text: payload.text,
      callbackData: payload.callbackData,
      baseUrl: typeof window !== 'undefined' ? window.location.origin : undefined,
      lang: isKm ? 'km' : 'en',
    });
    setSimMessages((prev) => [
      ...prev,
      {
        id: `b_${Date.now()}`,
        sender: 'bot',
        text: localReply.text,
        keyboard: localReply.inlineKeyboard,
        time: formatNowTime(),
        badge: localReply.matchedType,
      },
    ]);
  }

  function handleSimSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = simInput.trim();
    if (!trimmed || simBusy) return;
    setSimInput('');
    runSimulatorInteraction({ text: trimmed, userEcho: trimmed });
  }

  function handleAddMenuButton() {
    if (config.menuButtons.length >= 12) {
      showToast({
        title: isKm ? 'ម៉ឺនុយអាចបន្ថែមបានច្រើនបំផុត ១២ ប៊ូតុង។' : 'Maximum 12 menu buttons allowed.',
        variant: 'info',
      });
      return;
    }
    const idx = config.menuButtons.length + 1;
    const newBtn: TelegramMenuButton = {
      id: `btn_${Date.now()}`,
      emoji: '📌',
      labelKm: `ម៉ឺនុយថ្មី ${idx}`,
      labelEn: `Menu ${idx}`,
      callbackData: `menu_custom_${idx}`,
      actionType: 'reply',
      replyTextKm: 'សូមអរគុណសម្រាប់ការចុចម៉ឺនុយនេះ!',
      replyTextEn: 'Thank you for selecting this menu button!',
    };
    setConfig((prev) => ({
      ...prev,
      menuButtons: [...prev.menuButtons, newBtn],
    }));
  }

  function handleUpdateMenuButton(id: string, patch: Partial<TelegramMenuButton>) {
    setConfig((prev) => ({
      ...prev,
      menuButtons: prev.menuButtons.map((b) => (b.id === id ? { ...b, ...patch } : b)),
    }));
  }

  function handleMoveMenuButton(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= config.menuButtons.length) return;
    setConfig((prev) => {
      const next = [...prev.menuButtons];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, menuButtons: next };
    });
  }

  function handleRemoveMenuButton(id: string) {
    if (config.menuButtons.length <= 1) {
      showToast({
        title: isKm ? 'ត្រូវរក្សាម៉ឺនុយយ៉ាងតិច ១ ប៊ូតុង។' : 'Keep at least 1 menu button.',
        variant: 'info',
      });
      return;
    }
    setConfig((prev) => ({
      ...prev,
      menuButtons: prev.menuButtons.filter((b) => b.id !== id),
    }));
  }

  function handleAddRule() {
    const idx = config.autoReplies.length + 1;
    const rule: TelegramAutoReplyRule = {
      id: `rule_${Date.now()}`,
      keyword: isKm ? `ពាក្យគន្លឹះ ${idx}` : `keyword${idx}`,
      matchMode: 'contains',
      replyKm: 'នេះជាការឆ្លើយតបស្វ័យប្រវត្តិពី EDU assistant។',
      replyEn: 'This is an automatic response from EDU assistant.',
      attachMainMenu: true,
    };
    setConfig((prev) => ({
      ...prev,
      autoReplies: [...prev.autoReplies, rule],
    }));
  }

  function handleUpdateRule(id: string, patch: Partial<TelegramAutoReplyRule>) {
    setConfig((prev) => ({
      ...prev,
      autoReplies: prev.autoReplies.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  }

  function handleRemoveRule(id: string) {
    setConfig((prev) => ({
      ...prev,
      autoReplies: prev.autoReplies.filter((r) => r.id !== id),
    }));
  }

  async function handleSaveConfig() {
    if (webhookSecretInput.trim() && !webhookSecretCheck.valid) {
      showToast({
        title:
          (isKm ? webhookSecretCheck.reasonKm : webhookSecretCheck.reasonEn) ||
          (isKm ? 'Webhook Secret មិនត្រឹមត្រូវ' : 'Invalid Webhook Secret'),
        variant: 'error',
      });
      setActiveEditorTab('connect');
      return;
    }

    const normalized = normalizeTelegramBotConfig({
      ...config,
      adminAlerts: {
        ...config.adminAlerts,
        adminChatId: normalizeTelegramAdminChatId(config.adminAlerts.adminChatId),
      },
    });
    setConfig(normalized);
    if (!session?.access_token) {
      showToast({
        title: isKm ? 'សូមចូលជា Admin ជាមុនសិន' : 'Please sign in as Admin first',
        variant: 'error',
      });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/telegram/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          config: normalized,
          botToken: botTokenInput.trim() || undefined,
          webhookSecret: webhookSecretInput.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        config?: TelegramBotConfig;
        tokenConfigured?: boolean;
        tokenPreview?: string | null;
        webhookSecretConfigured?: boolean;
        webhookSecretValid?: boolean;
        adminChatIdConfigured?: boolean;
      };
      if (!res.ok || !data.ok) {
        showToast({
          title: data.error || (isKm ? 'មិនអាចរក្សាទុកបានទេ' : 'Failed to save'),
          variant: 'error',
        });
        return;
      }
      if (data.config) setConfig(data.config);
      setTokenConfigured(Boolean(data.tokenConfigured));
      setTokenPreview(data.tokenPreview ?? null);
      setWebhookSecretConfigured(Boolean(data.webhookSecretConfigured));
      setWebhookSecretValid(data.webhookSecretValid !== false);
      setAdminChatIdConfigured(Boolean(data.adminChatIdConfigured));
      setBotTokenInput('');
      setWebhookSecretInput('');
      showToast({
        title: isKm
          ? 'បានរក្សាទុកការកំណត់ Telegram Bot ដោយជោគជ័យ!'
          : 'Telegram Bot settings saved successfully!',
        variant: 'success',
      });
    } catch {
      showToast({
        title: isKm ? 'មានបញ្ហាក្នុងការរក្សាទុក' : 'Error saving bot settings',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleClearStoredWebhookSecret() {
    if (!session?.access_token) return;
    setClearingInvalidSecret(true);
    try {
      const res = await fetch('/api/telegram/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ clearWebhookSecret: true }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        webhookSecretConfigured?: boolean;
        webhookSecretValid?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        showToast({
          title: data.error || (isKm ? 'មិនអាចសម្អាត Secret បានទេ' : 'Failed to clear secret'),
          variant: 'error',
        });
        return;
      }
      setWebhookSecretConfigured(Boolean(data.webhookSecretConfigured));
      setWebhookSecretValid(data.webhookSecretValid !== false);
      setWebhookSecretInput('');
      showToast({
        title: isKm
          ? 'បានសម្អាត Webhook Secret ចាស់រួចរាល់! ឥឡូវអ្នកអាចចុច Sync Menu & Webhook បានហើយ។'
          : 'Cleared invalid Webhook Secret. You can now click Sync Menu & Webhook.',
        variant: 'success',
      });
    } catch {
      showToast({
        title: isKm ? 'មានបញ្ហាក្នុងការសម្អាត Secret' : 'Error clearing secret',
        variant: 'error',
      });
    } finally {
      setClearingInvalidSecret(false);
    }
  }

  async function handleDetectChats() {
    if (!session?.access_token) return;
    const cleanToken = normalizeTelegramBotTokenInput(botTokenInput);
    setDetectingChats(true);
    setDetectNote(null);
    try {
      const res = await fetch('/api/telegram/detect-chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          botToken: cleanToken || undefined,
          lang: isKm ? 'km' : 'en',
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        chats?: TelegramDetectedChat[];
        botUsername?: string;
        tokenConfigured?: boolean;
        tokenPreview?: string | null;
        note?: string;
        error?: string;
      };
      if (data.tokenConfigured) {
        setTokenConfigured(true);
        if (data.tokenPreview) setTokenPreview(data.tokenPreview);
        if (cleanToken) setBotTokenInput('');
      }
      const chats = Array.isArray(data.chats) ? data.chats : [];
      setRecentChats(chats);
      if (data.botUsername) {
        setConfig((prev) => ({ ...prev, botUsername: data.botUsername! }));
      }
      if (chats.length > 0 && !config.adminAlerts.adminChatId) {
        setConfig((prev) => ({
          ...prev,
          adminAlerts: { ...prev.adminAlerts, adminChatId: chats[0].chatId },
        }));
      }
      if (data.note || data.error) {
        setDetectNote(data.note || data.error || null);
      } else if (chats.length === 0) {
        setDetectNote(
          isKm
            ? 'មិនទាន់ឃើញសារចូលនៅឡើយទេ — សូមបើក Bot ក្នុង Telegram ហើយផ្ញើ /start រួចចុចម្តងទៀត។'
            : 'No chats detected yet — open your bot in Telegram, send /start, then click Detect again.'
        );
      } else {
        showToast({
          title: isKm
            ? `រកឃើញ Chat ID ចំនួន ${chats.length} រួចរាល់! សូមចុច «សាកល្បងផ្ញើ Alert»។`
            : `Detected ${chats.length} Telegram chat(s). Click Send Test Alert to verify.`,
          variant: 'success',
        });
      }
    } catch {
      setDetectNote(
        isKm ? 'មិនអាចភ្ជាប់ទៅ Telegram getUpdates បានទេ។' : 'Unable to reach Telegram chat detection.'
      );
    } finally {
      setDetectingChats(false);
    }
  }

  async function handleSendTestAlert() {
    if (!session?.access_token) return;
    const cleanChatId = normalizeTelegramAdminChatId(config.adminAlerts.adminChatId);
    const cleanToken = normalizeTelegramBotTokenInput(botTokenInput);
    setSendingTestAlert(true);
    setTestAlertStatus(null);
    try {
      const res = await fetch('/api/telegram/test-alert', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          chatId: cleanChatId || undefined,
          botToken: cleanToken || undefined,
          lang: isKm ? 'km' : 'en',
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        delivered?: boolean;
        tokenConfigured?: boolean;
        tokenPreview?: string | null;
        adminChatIdConfigured?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        const msg =
          data.error ||
          (isKm
            ? 'មិនអាចផ្ញើ Test Alert បានទេ — សូមពិនិត្យ Bot Token, Admin Chat ID និងចុច /start ក្នុង Bot ជាមុនសិន។'
            : 'Test alert failed — verify Bot Token, Admin Chat ID, and send /start to the bot first.');
        setTestAlertStatus({ ok: false, text: msg });
        showToast({ title: msg, variant: 'error' });
        return;
      }
      if (data.tokenConfigured) {
        setTokenConfigured(true);
        if (data.tokenPreview) setTokenPreview(data.tokenPreview);
        if (cleanToken) setBotTokenInput('');
      }
      if (data.adminChatIdConfigured || cleanChatId) {
        setAdminChatIdConfigured(true);
      }
      const okMsg = isKm
        ? 'បានផ្ញើសារសាកល្បងទៅ Telegram Admin ជោគជ័យ! សូមពិនិត្យ Telegram របស់អ្នក។'
        : 'Test Alert delivered to Telegram! Check your Telegram chat.';
      setTestAlertStatus({ ok: true, text: okMsg });
      showToast({ title: okMsg, variant: 'success' });
    } catch {
      const errMsg = isKm ? 'មានបញ្ហាភ្ជាប់ Telegram Alert API' : 'Failed to call test-alert endpoint';
      setTestAlertStatus({ ok: false, text: errMsg });
      showToast({ title: errMsg, variant: 'error' });
    } finally {
      setSendingTestAlert(false);
    }
  }

  async function handleSyncTelegram() {
    if (!session?.access_token) return;
    const cleanToken = normalizeTelegramBotTokenInput(botTokenInput);
    setSyncing(true);
    try {
      const res = await fetch('/api/telegram/sync-commands', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          webhookUrl,
          botToken: cleanToken || undefined,
          webhookSecret: webhookSecretInput.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        commandsSynced?: boolean;
        webhookSynced?: boolean;
        botUsername?: string;
        tokenConfigured?: boolean;
        tokenPreview?: string | null;
        webhookNote?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        showToast({
          title: data.error || (isKm ? 'ភ្ជាប់ទៅ Telegram API មិនបានជោគជ័យ' : 'Telegram sync failed'),
          variant: 'error',
        });
        return;
      }
      if (data.tokenConfigured) {
        setTokenConfigured(true);
        if (data.tokenPreview) setTokenPreview(data.tokenPreview);
        if (cleanToken) setBotTokenInput('');
      }
      if (data.botUsername) {
        setConfig((prev) => ({ ...prev, botUsername: data.botUsername! }));
      }
      showToast({
        title:
          data.webhookNote ||
          (isKm
            ? `បានភ្ជាប់ប៊ូតុង Menu${data.webhookSynced ? ' និង Webhook' : ''} ទៅ Telegram រួចរាល់!`
            : `Telegram commands${data.webhookSynced ? ' & webhook' : ''} synced successfully!`),
        variant: 'success',
      });
    } catch {
      showToast({
        title: isKm ? 'មានបញ្ហាភ្ជាប់ Telegram API' : 'Failed to reach Telegram sync endpoint',
        variant: 'error',
      });
    } finally {
      setSyncing(false);
    }
  }

  function handleCopyWebhook() {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard.writeText(webhookUrl).then(() => {
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 1800);
    });
  }

  return (
    <div data-testid="admin-telegram-bot-manager" className="space-y-5">
      {/* Admin Top Banner */}
      <div className="card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#2AABEE] to-[#229ED9] text-white shadow-sm">
            <Send className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                {isKm ? 'គ្រប់គ្រង និងដំឡើង Telegram Bot (សម្រាប់ Admin)' : 'Telegram Bot Admin Studio'}
              </h2>
              <span
                className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  tokenConfigured
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-[#229ED9]/15 text-[#229ED9] dark:text-sky-400'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    tokenConfigured ? 'bg-emerald-500' : 'bg-[#229ED9]'
                  }`}
                />
                {tokenConfigured
                  ? isKm
                    ? 'ភ្ជាប់ Token រួចរាល់'
                    : 'Token Connected'
                  : isKm
                    ? 'រង់ចាំ Token'
                    : 'Token Required'}
              </span>
              <span
                className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  adminChatIdConfigured || Boolean(config.adminAlerts.adminChatId)
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                }`}
              >
                <BellRing className="h-3 w-3 shrink-0" />
                {adminChatIdConfigured || Boolean(config.adminAlerts.adminChatId)
                  ? isKm
                    ? 'Admin Alert សកម្ម'
                    : 'Admin Alerts Active'
                  : isKm
                    ? 'ត្រូវដាក់ Admin Chat ID'
                    : 'Set Admin Chat ID'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isKm
                ? 'រៀបចំប៊ូតុង ចំនួនឆ្លើយ Auto ក្នុង ១ ថ្ងៃ និងភ្ជាប់ Token ពី @BotFather នៅទីនេះ — សិស្សនឹងឃើញតែផ្ទាំងសន្ទនា និងប៊ូតុងប្រើប្រាស់ប៉ុណ្ណោះ។'
                : 'Configure bot buttons, daily auto-reply quota, and @BotFather credentials here. Students only see the chat & menu buttons.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {config.botUsername && (
            <a
              href={`https://t.me/${config.botUsername.replace(/^@/, '')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-[#229ED9] hover:text-[#229ED9] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <span>t.me/{config.botUsername.replace(/^@/, '')}</span>
              <ExternalLink className="h-3 w-3 opacity-60" />
            </a>
          )}
          <button
            type="button"
            data-testid="admin-telegram-save-btn"
            onClick={handleSaveConfig}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#229ED9] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#1c8cc2] disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            <span>{isKm ? 'រក្សាទុក Bot' : 'Save Bot'}</span>
          </button>
        </div>
      </div>

      {/* Editor + Live Preview Grid */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 xl:items-start">
        <div className="xl:col-span-7 space-y-4">
          {/* Sub-tabs + Setup Guide Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex rounded-xl border border-slate-200/80 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
              {[
                {
                  id: 'menu' as const,
                  icon: LayoutGrid,
                  label: isKm ? `ប៊ូតុង (${config.menuButtons.length})` : `Buttons (${config.menuButtons.length})`,
                },
                {
                  id: 'rules' as const,
                  icon: MessageSquareText,
                  label: isKm ? `ឆ្លើយ Auto (${config.autoReplies.length})` : `Auto-Reply (${config.autoReplies.length})`,
                },
                {
                  id: 'connect' as const,
                  icon: KeyRound,
                  label: isKm ? 'Token & Webhook' : 'Token & Webhook',
                },
              ].map((tb) => {
                const Icon = tb.icon;
                const active = activeEditorTab === tb.id;
                return (
                  <button
                    key={tb.id}
                    type="button"
                    data-testid={`admin-telegram-subtab-${tb.id}`}
                    onClick={() => setActiveEditorTab(tb.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tb.label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              data-testid="admin-telegram-guide-toggle"
              onClick={() => setGuideOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#229ED9]/35 bg-[#229ED9]/10 px-3 py-2 text-xs font-semibold text-[#229ED9] transition hover:bg-[#229ED9]/20 dark:text-sky-300"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>{isKm ? 'របៀបភ្ជាប់ BotFather' : 'BotFather Setup Guide'}</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${guideOpen ? 'rotate-180' : ''}`} />
            </button>
          </div>

          {guideOpen && (
            <div
              data-testid="admin-telegram-guide"
              className="rounded-xl border border-[#229ED9]/30 bg-[#229ED9]/[0.06] p-4 space-y-2.5 dark:border-[#229ED9]/25 dark:bg-[#229ED9]/[0.08]"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                  {isKm
                    ? '📘 របៀបបង្កើត និងធ្វើឱ្យ Bot ឆ្លើយ Auto ពិតប្រាកដ'
                    : '📘 How to Connect Your Real Telegram Bot'}
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveEditorTab('connect')}
                  className="text-[11px] font-semibold text-[#229ED9] hover:underline"
                >
                  {isKm ? 'ទៅបញ្ចូល Token →' : 'Open Token Tab →'}
                </button>
              </div>
              <ol className="space-y-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300 list-decimal list-inside">
                <li>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {isKm ? 'យក Token ពី @BotFather៖' : 'Get Token from @BotFather:'}
                  </span>{' '}
                  {isKm
                    ? 'បើក Telegram → @BotFather → វាយ /mybots → រើស Bot របស់អ្នក (ឧ. @edukh_ai_bot) → ចុច API Token រួចចម្លងទុក។'
                    : 'Open @BotFather in Telegram → /mybots → select your bot → API Token → copy it.'}
                </li>
                <li>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {isKm ? 'កំណត់ប៊ូតុង និងចំនួនឆ្លើយ Auto៖' : 'Set Buttons & Auto-Reply Limit:'}
                  </span>{' '}
                  {isKm
                    ? 'រៀបចំប៊ូតុងនៅ Tab «ប៊ូតុង» និងកំណត់ច្បាប់ពាក្យគន្លឹះ ឬចំនួនឆ្លើយ Auto ក្នុង ១ ថ្ងៃនៅ Tab «ឆ្លើយ Auto»។'
                    : 'Configure buttons, keyword rules, and daily auto-reply quota per user.'}
                </li>
                <li>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {isKm ? 'ភ្ជាប់ Token & Webhook៖' : 'Save & Sync Webhook:'}
                  </span>{' '}
                  {isKm
                    ? 'ចូល Tab «Token & Webhook» → បិទភ្ជាប់ Bot Token → ទុក Webhook Secret ទទេ ឬដាក់តែអក្សរ A-Z/0-9/_/- (ហាមដាក់ ID: ...) → ចុច «រក្សាទុក Bot» → ចុច «Sync Menu & Webhook»។'
                    : 'Paste Token in Token & Webhook → leave Webhook Secret blank or A-Z/0-9/_/- only (never put Chat ID there) → Save → Sync Menu & Webhook.'}
                </li>
                <li>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {isKm ? 'បើក Admin Alert (ចាប់ Email, មតិ & បញ្ហា System)៖' : 'Enable Real-Time Admin Alerts:'}
                  </span>{' '}
                  {isKm
                    ? 'បើក Bot របស់អ្នកក្នុង Telegram រួចផ្ញើពាក្យ /start → ចុច «រក Chat ID ស្វ័យប្រវត្តិ» → ជ្រើសរើស Chat ID → ចុច «រក្សាទុក Bot» → ចុច «សាកល្បងផ្ញើ Alert»។'
                    : 'Send /start to your bot in Telegram → click Detect Chat ID → select your Chat ID → Save Bot → click Send Test Alert.'}
                </li>
              </ol>
            </div>
          )}

          {loadingConfig ? (
            <div className="card p-8 text-center">
              <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#229ED9]" />
            </div>
          ) : (
            <>
              {activeEditorTab === 'menu' && (
                <div className="space-y-4">
                  <div className="card p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold">
                        {isKm ? 'សារស្វាគមន៍ (/start) & ចំនួនជួរឈរប៊ូតុង' : 'Welcome (/start) & Layout'}
                      </h3>
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="text-slate-500 dark:text-slate-400">
                          {isKm ? 'ជួរឈរ៖' : 'Columns:'}
                        </span>
                        {([2, 1] as const).map((cols) => (
                          <button
                            key={cols}
                            type="button"
                            onClick={() => setConfig((prev) => ({ ...prev, menuColumns: cols }))}
                            className={`rounded-md px-2.5 py-1 font-semibold transition ${
                              config.menuColumns === cols
                                ? 'bg-[#229ED9] text-white'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {cols === 2 ? (isKm ? '២ ជួរ' : '2 Cols') : isKm ? '១ ជួរ' : '1 Col'}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                          {isKm ? 'សារស្វាគមន៍ (ខ្មែរ)' : 'Welcome Message (Khmer)'}
                        </label>
                        <textarea
                          rows={3}
                          value={config.welcomeMessageKm}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, welcomeMessageKm: e.target.value }))
                          }
                          className="input text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                          {isKm ? 'សារស្វាគមន៍ (English)' : 'Welcome Message (English)'}
                        </label>
                        <textarea
                          rows={3}
                          value={config.welcomeMessageEn}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, welcomeMessageEn: e.target.value }))
                          }
                          className="input text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="card p-4 sm:p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold">
                        {isKm ? 'បញ្ជីប៊ូតុងសម្រាប់ User ចុចប្រើ' : 'User Menu Buttons'}
                      </h3>
                      <button
                        type="button"
                        onClick={handleAddMenuButton}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{isKm ? 'បន្ថែមប៊ូតុង' : 'Add Button'}</span>
                      </button>
                    </div>

                    <div className="space-y-3">
                      {config.menuButtons.map((btn, idx) => (
                        <div
                          key={btn.id}
                          className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-2.5 dark:border-slate-800 dark:bg-slate-900/50"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <select
                                aria-label="Emoji"
                                value={btn.emoji}
                                onChange={(e) => handleUpdateMenuButton(btn.id, { emoji: e.target.value })}
                                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
                              >
                                {[btn.emoji, ...EMOJI_SUGGESTIONS]
                                  .filter((v, i, arr) => arr.indexOf(v) === i)
                                  .map((em) => (
                                    <option key={em} value={em}>
                                      {em}
                                    </option>
                                  ))}
                              </select>
                              <span className="text-xs font-mono text-slate-400">
                                #{idx + 1} · {btn.callbackData}
                              </span>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleMoveMenuButton(idx, -1)}
                                disabled={idx === 0}
                                aria-label="Move up"
                                className="rounded-md p-1 text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:hover:bg-slate-800"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMoveMenuButton(idx, 1)}
                                disabled={idx === config.menuButtons.length - 1}
                                aria-label="Move down"
                                className="rounded-md p-1 text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:hover:bg-slate-800"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveMenuButton(btn.id)}
                                aria-label="Remove button"
                                className="rounded-md p-1 text-rose-500 hover:bg-rose-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="grid gap-2 sm:grid-cols-3">
                            <input
                              type="text"
                              value={btn.labelKm}
                              onChange={(e) => handleUpdateMenuButton(btn.id, { labelKm: e.target.value })}
                              placeholder="ឈ្មោះប៊ូតុង (ខ្មែរ)"
                              className="input !py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              value={btn.labelEn}
                              onChange={(e) => handleUpdateMenuButton(btn.id, { labelEn: e.target.value })}
                              placeholder="Button label (EN)"
                              className="input !py-1.5 text-xs"
                            />
                            <select
                              value={btn.actionType}
                              onChange={(e) =>
                                handleUpdateMenuButton(btn.id, {
                                  actionType: e.target.value as TelegramMenuActionType,
                                })
                              }
                              className="input !py-1.5 text-xs"
                            >
                              <option value="reply">{isKm ? 'ឆ្លើយតបសារ + តំណ' : 'Reply Message'}</option>
                              <option value="link">{isKm ? 'បើកតំណភ្ជាប់ផ្ទាល់' : 'Direct URL Link'}</option>
                              <option value="ai_prompt">{isKm ? 'បើក AI Tutor' : 'AI Tutor Mode'}</option>
                            </select>
                          </div>

                          <div className="grid gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              value={btn.replyTextKm}
                              onChange={(e) => handleUpdateMenuButton(btn.id, { replyTextKm: e.target.value })}
                              placeholder="សារឆ្លើយតប (ខ្មែរ)"
                              className="input !py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              value={btn.linkPath || ''}
                              onChange={(e) => handleUpdateMenuButton(btn.id, { linkPath: e.target.value })}
                              placeholder="/courses ឬ /toolai (ជម្រើស)"
                              className="input !py-1.5 font-mono text-xs"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {activeEditorTab === 'rules' && (
                <div className="space-y-4">
                  {/* Daily Auto-Reply Count Limit & AI Toggle */}
                  <div className="card p-4 sm:p-5 space-y-4">
                    <div>
                      <h3 className="text-sm font-bold">
                        {isKm ? 'កំណត់ចំនួនឆ្លើយ Auto & AI ឆ្លាតវៃ' : 'Auto-Reply Quota & AI Smart Reply'}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {isKm
                          ? 'កំណត់ចំនួនដងដែល Bot ឆ្លើយ Auto ក្នុង ១ ថ្ងៃសម្រាប់អ្នកប្រើម្នាក់ (ដាក់ 0 = មិនកំណត់ចំនួន)។'
                          : 'Control maximum auto-replies per user per day (0 = Unlimited).'}
                      </p>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="telegram-max-autoreplies"
                          className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1"
                        >
                          {isKm ? 'ចំនួនឆ្លើយ Auto អតិបរមា / ថ្ងៃ (0 = មិនកំណត់)' : 'Max Auto-Replies / Day (0 = Unlimited)'}
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="telegram-max-autoreplies"
                            data-testid="admin-telegram-quota-input"
                            type="number"
                            min={0}
                            max={500}
                            value={config.maxAutoRepliesPerDay}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                maxAutoRepliesPerDay: Math.max(
                                  0,
                                  Math.min(500, Math.floor(Number(e.target.value) || 0))
                                ),
                              }))
                            }
                            className="input !py-2 text-xs font-mono w-28"
                          />
                          <div className="flex flex-wrap gap-1">
                            {[0, 5, 10, 20, 50].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() =>
                                  setConfig((prev) => ({ ...prev, maxAutoRepliesPerDay: preset }))
                                }
                                className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                                  config.maxAutoRepliesPerDay === preset
                                    ? 'bg-[#229ED9] text-white'
                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                              >
                                {preset === 0 ? (isKm ? 'គ្មានកំណត់' : 'Unlimited') : preset}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-end">
                        <label className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
                          <span className="flex items-center gap-2 text-xs font-medium">
                            <Sparkles className="h-4 w-4 text-[#229ED9] shrink-0" />
                            <span>
                              {isKm
                                ? 'បើក AI Tutor ឆ្លើយសំណួរសេរី Auto'
                                : 'AI Tutor auto-reply for open questions'}
                            </span>
                          </span>
                          <input
                            type="checkbox"
                            checked={config.aiFallbackEnabled}
                            onChange={(e) =>
                              setConfig((prev) => ({ ...prev, aiFallbackEnabled: e.target.checked }))
                            }
                            className="h-4 w-4 accent-[#229ED9]"
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* Keyword Rules */}
                  <div className="card p-4 sm:p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold">
                          {isKm ? 'ច្បាប់ឆ្លើយ Auto តាមពាក្យគន្លឹះ' : 'Keyword Auto-Reply Rules'}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {isKm
                            ? 'ពេល User វាយពាក្យគន្លឹះ Bot នឹងឆ្លើយតបភ្លាមៗដោយស្វ័យប្រវត្តិ។'
                            : 'Bot replies automatically when incoming messages match these keywords.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddRule}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{isKm ? 'បន្ថែមច្បាប់' : 'Add Rule'}</span>
                      </button>
                    </div>

                    <div className="space-y-3">
                      {config.autoReplies.map((rule) => (
                        <div
                          key={rule.id}
                          className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-2.5 dark:border-slate-800 dark:bg-slate-900/50"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={rule.keyword}
                              onChange={(e) => handleUpdateRule(rule.id, { keyword: e.target.value })}
                              placeholder={isKm ? 'ពាក្យគន្លឹះ (ឧ. តម្លៃ)' : 'Keyword (e.g. price)'}
                              className="input !py-1.5 flex-1 min-w-[140px] text-xs font-semibold"
                            />
                            <select
                              value={rule.matchMode}
                              onChange={(e) =>
                                handleUpdateRule(rule.id, {
                                  matchMode: e.target.value === 'exact' ? 'exact' : 'contains',
                                })
                              }
                              className="input !py-1.5 w-auto text-xs"
                            >
                              <option value="contains">{isKm ? 'មានពាក្យនេះ' : 'Contains'}</option>
                              <option value="exact">{isKm ? 'ត្រូវគ្នាទាំងស្រុង' : 'Exact match'}</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => handleRemoveRule(rule.id)}
                              aria-label="Remove auto-reply rule"
                              className="rounded-md p-1.5 text-rose-500 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <textarea
                              rows={2}
                              value={rule.replyKm}
                              onChange={(e) => handleUpdateRule(rule.id, { replyKm: e.target.value })}
                              placeholder="សារឆ្លើយតប (ខ្មែរ)"
                              className="input !py-1.5 text-xs"
                            />
                            <textarea
                              rows={2}
                              value={rule.replyEn}
                              onChange={(e) => handleUpdateRule(rule.id, { replyEn: e.target.value })}
                              placeholder="Reply text (EN)"
                              className="input !py-1.5 text-xs"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {activeEditorTab === 'connect' && (
                <div className="space-y-4">
                  {webhookSecretConfigured && !webhookSecretValid && (
                    <div
                      data-testid="telegram-invalid-secret-banner"
                      className="rounded-xl border border-rose-300 bg-rose-50 p-4 flex flex-wrap items-center justify-between gap-3 dark:border-rose-500/40 dark:bg-rose-950/35"
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
                        <div className="text-xs leading-relaxed text-rose-800 dark:text-rose-200">
                          <div className="font-bold">
                            {isKm
                              ? 'Webhook Secret ដែលបានរក្សាទុកចាស់មានតួអក្សរខុសទម្រង់ (មូលហេតុ Error: secret token contains illegal characters)'
                              : 'Stored Webhook Secret contains illegal characters for Telegram setWebhook'}
                          </div>
                          <p className="mt-0.5 opacity-90">
                            {isKm
                              ? 'Telegram មិនអនុញ្ញាតឱ្យដាក់ដកឃ្លា ឬ «:» (ដូចជា ID: 9051876956) ក្នុង Webhook Secret ទេ។ សូមចុចប៊ូតុងសម្អាតខាងស្តាំ រួចដាក់លេខ 9051876956 ក្នុងប្រអប់ Admin Alert Chat ID ខាងក្រោមវិញ។'
                              : 'Telegram forbids spaces or ":" (such as "ID: 9051876956") in Webhook Secret. Click Clear below and place your numeric ID in Admin Alert Chat ID instead.'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid="clear-invalid-secret-btn"
                        disabled={clearingInvalidSecret}
                        onClick={handleClearStoredWebhookSecret}
                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 shrink-0"
                      >
                        {clearingInvalidSecret
                          ? isKm
                            ? 'កំពុងសម្អាត...'
                            : 'Clearing...'
                          : isKm
                            ? 'សម្អាត Secret ចាស់'
                            : 'Clear Invalid Secret'}
                      </button>
                    </div>
                  )}

                  <div className="card p-4 sm:p-5 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold">
                          {isKm ? 'ភ្ជាប់ Token & Webhook (@BotFather)' : 'Telegram Bot API Connection'}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {isKm
                            ? 'Token ត្រូវបានរក្សាទុកដោយសុវត្ថិភាពលើ Server សម្រាប់តែ Admin ប៉ុណ្ណោះ។'
                            : 'Tokens are stored strictly server-side and masked after saving.'}
                        </p>
                      </div>
                      <ShieldCheck className="h-5 w-5 text-emerald-500 shrink-0" />
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                          {isKm ? 'ឈ្មោះ Bot' : 'Bot Name'}
                        </label>
                        <input
                          type="text"
                          value={config.botName}
                          onChange={(e) => setConfig((prev) => ({ ...prev, botName: e.target.value }))}
                          className="input !py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                          {isKm ? 'Username Bot (@username)' : 'Bot Username'}
                        </label>
                        <input
                          type="text"
                          value={config.botUsername}
                          onChange={(e) =>
                            setConfig((prev) => ({
                              ...prev,
                              botUsername: e.target.value.replace(/^@/, ''),
                            }))
                          }
                          placeholder="edukh_ai_bot"
                          className="input !py-2 font-mono text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                        Telegram Webhook URL (HTTPS)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={webhookUrl}
                          className="input !py-2 flex-1 font-mono text-xs text-slate-600 dark:text-slate-300"
                        />
                        <button
                          type="button"
                          onClick={handleCopyWebhook}
                          className="btn-outline !py-2 !px-3 text-xs shrink-0"
                        >
                          {copiedWebhook ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                          <span>{copiedWebhook ? (isKm ? 'បានចម្លង' : 'Copied') : isKm ? 'ចម្លង' : 'Copy'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                          {isKm ? 'Bot Token (ពី @BotFather)' : 'Bot Token (from @BotFather)'}
                        </label>
                        <div className="relative">
                          <input
                            type={showBotToken ? 'text' : 'password'}
                            value={botTokenInput}
                            onChange={(e) => setBotTokenInput(e.target.value)}
                            placeholder={tokenPreview ? `Configured: ${tokenPreview}` : '123456:ABC-DEF...'}
                            className="input !py-2 !pr-9 font-mono text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => setShowBotToken((v) => !v)}
                            aria-label={showBotToken ? 'Hide token' : 'Show token'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            {showBotToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                          {isKm ? 'Webhook Secret (ស្រេចចិត្ត — មិនមែន Chat ID)' : 'Webhook Secret (optional — A-Z, 0-9, _, -)'}
                        </label>
                        <div className="relative">
                          <input
                            type={showWebhookSecret ? 'text' : 'password'}
                            data-testid="telegram-webhook-secret-input"
                            value={webhookSecretInput}
                            onChange={(e) => setWebhookSecretInput(e.target.value)}
                            placeholder={
                              webhookSecretConfigured
                                ? 'Secret configured (leave blank to keep)'
                                : isKm
                                  ? 'ទុកទទេ ឬឧ. edu_secret_2026'
                                  : 'Leave blank or e.g. edu_secret_2026'
                            }
                            className={`input !py-2 !pr-9 font-mono text-xs ${
                              webhookSecretInput.trim() && !webhookSecretCheck.valid
                                ? '!border-rose-500 focus:!ring-rose-500/30'
                                : ''
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowWebhookSecret((v) => !v)}
                            aria-label={showWebhookSecret ? 'Hide webhook secret' : 'Show webhook secret'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            {showWebhookSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                        {webhookSecretInput.trim() && !webhookSecretCheck.valid && (
                          <p
                            data-testid="telegram-webhook-secret-error"
                            className="mt-1 text-[11px] leading-snug text-rose-600 dark:text-rose-400"
                          >
                            {isKm ? webhookSecretCheck.reasonKm : webhookSecretCheck.reasonEn}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSaveConfig}
                        disabled={saving || (Boolean(webhookSecretInput.trim()) && !webhookSecretCheck.valid)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-white dark:text-slate-950"
                      >
                        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                        <span>{isKm ? 'រក្សាទុក Token & Bot' : 'Save Token & Bot'}</span>
                      </button>

                      <button
                        type="button"
                        data-testid="telegram-sync-webhook-btn"
                        onClick={handleSyncTelegram}
                        disabled={syncing}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#229ED9]/40 bg-[#229ED9]/10 px-3.5 py-2 text-xs font-semibold text-[#229ED9] hover:bg-[#229ED9]/20"
                      >
                        {syncing ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        <span>{isKm ? 'Sync Menu & Webhook ទៅ Telegram' : 'Sync Menu & Webhook'}</span>
                      </button>
                    </div>

                    <div
                      data-testid="telegram-local-vs-hosted-note"
                      className="rounded-lg border border-sky-200/80 bg-sky-50/70 px-3 py-2 text-[11px] leading-relaxed text-sky-900 dark:border-sky-500/25 dark:bg-sky-950/30 dark:text-sky-200"
                    >
                      {isKm ? (
                        <>
                          <span className="font-bold">Local ទល់នឹង Host (Git / Vercel)៖</span> ការផ្ញើ{' '}
                          <span className="font-semibold">Test Alert, Email &amp; System Alerts</span> និង{' '}
                          <span className="font-semibold">រក Chat ID</span> ដំណើរការក្នុង Local ភ្លាមៗដោយមិនចាំបាច់ Host ជាមុនទេ (គ្រាន់តែបើក Bot ក្នុង Telegram ហើយចុច <code className="font-mono">/start</code> ម្តង)។ ចំណែកការឆ្លើយតប Webhook ២-ផ្លូវ នឹងដំណើរការពេលភ្ជាប់លើ URL HTTPS (ពេល Host)។
                        </>
                      ) : (
                        <>
                          <span className="font-bold">Local vs Hosted:</span>{' '}
                          <span className="font-semibold">Send Test Alert, Email/System Alerts &amp; Detect Chat</span> work directly in Local (just press <code className="font-mono">/start</code> in your bot once). Two-way Telegram Webhook replies activate on a hosted <code className="font-mono">https://</code> URL.
                        </>
                      )}
                    </div>
                    <div
                      data-testid="telegram-vercel-env-guide"
                      className="rounded-lg border border-indigo-200/80 bg-indigo-50/60 px-3.5 py-2.5 text-[11px] leading-relaxed text-indigo-950 dark:border-indigo-500/25 dark:bg-indigo-950/30 dark:text-indigo-200 space-y-1"
                    >
                      <div className="font-bold">
                        {isKm
                          ? 'ការដាក់លើ Vercel (Environment Variables ដើម្បីឱ្យដើរជាប់រហូត)៖'
                          : 'Vercel Deployment (Environment Variables):'}
                      </div>
                      {isKm ? (
                        <ol className="list-decimal pl-4 space-y-0.5">
                          <li>
                            ចូល Vercel Dashboard &rarr; ជ្រើស Project &rarr; <span className="font-semibold">Settings &rarr; Environment Variables</span>
                          </li>
                          <li>
                            បន្ថែមឈ្មោះ <code className="font-mono font-semibold">TELEGRAM_BOT_TOKEN</code> (តម្លៃជា Bot Token ពី @BotFather) និង <code className="font-mono font-semibold">TELEGRAM_ADMIN_CHAT_ID</code> (តម្លៃជា Chat ID គណនី Telegram ផ្ទាល់ខ្លួន — <span className="font-semibold">កុំដាក់ ID របស់ Bot ទេ</span>)
                          </li>
                          <li>
                            ធីក Production + Preview &rarr; Save &rarr; ចុច <span className="font-semibold">Deployments &rarr; Redeploy</span> ដើម្បីឱ្យ Vercel ចាប់យកការកំណត់ថ្មី។
                          </li>
                        </ol>
                      ) : (
                        <ol className="list-decimal pl-4 space-y-0.5">
                          <li>Open Vercel Dashboard &rarr; Project &rarr; Settings &rarr; Environment Variables.</li>
                          <li>Add <code className="font-mono font-semibold">TELEGRAM_BOT_TOKEN</code> and <code className="font-mono font-semibold">TELEGRAM_ADMIN_CHAT_ID</code> (your personal Chat ID, NOT the Bot ID).</li>
                          <li>Save for Production &amp; Preview, then trigger a <span className="font-semibold">Redeploy</span>.</li>
                        </ol>
                      )}
                    </div>
                  </div>

                  {/* Admin Alerts & Real-Time Notification Card */}
                  <div
                    data-testid="telegram-admin-alerts-card"
                    className="card p-4 sm:p-5 space-y-4 border-[#229ED9]/25"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#229ED9]/15 text-[#229ED9]">
                          <BellRing className="h-4 w-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold">
                            {isKm
                              ? 'ប្រព័ន្ធផ្ញើ Alert មក Telegram Admin ដោយស្វ័យប្រវត្តិ'
                              : 'Real-Time Telegram Admin Alerts'}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {isKm
                              ? 'ចាប់យកសមាជិកចុះឈ្មោះថ្មី មតិពីអ្នកប្រើ បញ្ហា System និងការសាកល្បង Hack ភ្លាមៗទៅកាន់ Telegram របស់អ្នក។'
                              : 'Forward new user signups, feedback messages, system errors, and security/hack alerts to Admin Telegram.'}
                          </p>
                        </div>
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.adminAlerts.enabled}
                          onChange={(e) =>
                            setConfig((prev) => ({
                              ...prev,
                              adminAlerts: { ...prev.adminAlerts, enabled: e.target.checked },
                            }))
                          }
                          className="h-4 w-4 accent-[#229ED9]"
                        />
                        <span>{isKm ? 'បើក Alert' : 'Enable Alerts'}</span>
                      </label>
                    </div>

                    <div className="space-y-2">
                      <label
                        htmlFor="admin-alert-chat-id"
                        className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                      >
                        {isKm
                          ? 'Admin Personal Chat ID (លេខគណនី Telegram ផ្ទាល់ខ្លួន — មិនមែនលេខ ID របស់ Bot ទេ! ចុច /start ក្នុង Bot រួចចុច «រក Chat ID»)'
                          : 'Admin Personal Chat ID (your personal Telegram account ID — NOT the Bot ID! Send /start to your bot then click Detect Chat)'}
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          id="admin-alert-chat-id"
                          data-testid="telegram-admin-chat-id-input"
                          type="text"
                          value={config.adminAlerts.adminChatId}
                          onChange={(e) =>
                            setConfig((prev) => ({
                              ...prev,
                              adminAlerts: {
                                ...prev.adminAlerts,
                                adminChatId: e.target.value,
                              },
                            }))
                          }
                          onBlur={(e) =>
                            setConfig((prev) => ({
                              ...prev,
                              adminAlerts: {
                                ...prev.adminAlerts,
                                adminChatId: normalizeTelegramAdminChatId(e.target.value),
                              },
                            }))
                          }
                          placeholder={isKm ? 'ឧ. 741852963 (Chat ID ផ្ទាល់ខ្លួន)' : 'e.g. 741852963 (personal Chat ID)'}
                          className={`input !py-2 flex-1 min-w-[180px] font-mono text-xs ${
                            selfBotIdWarning ? '!border-rose-500 focus:!ring-rose-500/30' : ''
                          }`}
                        />
                        <button
                          type="button"
                          data-testid="telegram-detect-chat-btn"
                          onClick={handleDetectChats}
                          disabled={detectingChats}
                          className="btn-outline !py-2 !px-3 text-xs shrink-0"
                        >
                          {detectingChats ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#229ED9]" />
                          ) : (
                            <Search className="h-3.5 w-3.5 text-[#229ED9]" />
                          )}
                          <span>{isKm ? 'រក Chat ID ស្វ័យប្រវត្តិ' : 'Detect Chat'}</span>
                        </button>
                        <button
                          type="button"
                          data-testid="telegram-test-alert-btn"
                          onClick={handleSendTestAlert}
                          disabled={sendingTestAlert}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#229ED9] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1c8cc2] disabled:opacity-60 shrink-0"
                        >
                          {sendingTestAlert ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          <span>{isKm ? 'សាកល្បងផ្ញើ Alert' : 'Send Test Alert'}</span>
                        </button>
                      </div>

                      {selfBotIdWarning && (
                        <p
                          data-testid="telegram-bot-self-id-warning"
                          className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/30 dark:text-rose-200"
                        >
                          {selfBotIdWarning}
                        </p>
                      )}

                      {recentChats.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {isKm ? 'ជ្រើសរើស Chat ដែលរកឃើញ៖' : 'Detected chats:'}
                          </span>
                          {recentChats.map((ch) => (
                            <button
                              key={ch.chatId}
                              type="button"
                              onClick={() =>
                                setConfig((prev) => ({
                                  ...prev,
                                  adminAlerts: { ...prev.adminAlerts, adminChatId: ch.chatId },
                                }))
                              }
                              className={`rounded-lg border px-2 py-1 text-[11px] font-mono transition ${
                                config.adminAlerts.adminChatId === ch.chatId
                                  ? 'border-[#229ED9] bg-[#229ED9]/15 text-[#229ED9] font-bold'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#229ED9]/50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {ch.firstName ? `${ch.firstName} · ` : ''}
                              {ch.username ? `${ch.username} · ` : ''}
                              {ch.chatId}
                            </button>
                          ))}
                        </div>
                      )}

                      {detectNote && (
                        <p className="rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
                          {detectNote}
                        </p>
                      )}

                      {testAlertStatus && (
                        <p
                          data-testid="telegram-test-alert-status"
                          className={`rounded-lg border px-3 py-2 text-[11px] font-medium ${
                            testAlertStatus.ok
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-950/30 dark:text-emerald-200'
                              : 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/30 dark:text-rose-200'
                          }`}
                        >
                          {testAlertStatus.text}
                        </p>
                      )}
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2 pt-1">
                      {[
                        {
                          key: 'notifyOnNewUser' as const,
                          labelKm: 'សមាជិកថ្មីចុះឈ្មោះ & ចាប់យក Email',
                          labelEn: 'New User Signups + Email',
                        },
                        {
                          key: 'notifyOnUserActivity' as const,
                          labelKm: 'ការទូទាត់ & សកម្មភាពគណនី (Payments)',
                          labelEn: 'Payments & Account Activity',
                        },
                        {
                          key: 'notifyOnFeedback' as const,
                          labelKm: 'មតិ & សារទំនាក់ទំនងពី User',
                          labelEn: 'User Feedback & Contact Messages',
                        },
                        {
                          key: 'notifyOnSystemError' as const,
                          labelKm: 'បញ្ហា System ឬ Server Errors',
                          labelEn: 'System Issues & Server Errors',
                        },
                      ].map((item) => (
                        <label
                          key={item.key}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs font-medium cursor-pointer dark:border-slate-800 dark:bg-slate-900/50"
                        >
                          <span>{isKm ? item.labelKm : item.labelEn}</span>
                          <input
                            type="checkbox"
                            checked={config.adminAlerts[item.key]}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                adminAlerts: {
                                  ...prev.adminAlerts,
                                  [item.key]: e.target.checked,
                                },
                              }))
                            }
                            className="h-4 w-4 accent-[#229ED9]"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  {recentLogs.length > 0 && (
                    <div className="card p-4 sm:p-5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                        {isKm ? 'ប្រវត្តិសារ Webhook ចុងក្រោយ' : 'Recent Webhook Activity'}
                      </p>
                      <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200/80 dark:divide-slate-800 dark:border-slate-800">
                        {recentLogs.map((log) => (
                          <div key={log.id} className="flex items-center justify-between px-3 py-2 text-[11px]">
                            <span className="truncate font-medium">
                              {log.senderLabel} ({log.chatIdMask}): {log.incomingPreview}
                            </span>
                            <span className="shrink-0 font-mono text-emerald-500">
                              {log.delivered ? 'sent' : log.matchedType}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Right Pane: Admin Live Preview Simulator */}
        <div className="xl:col-span-5">
          <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-[#229ED9] px-4 py-3 text-white dark:border-white/[0.08] dark:bg-[#17212B]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/20 text-white">
                  <Bot className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-bold">{config.botName}</span>
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sky-200" />
                  </div>
                  <p className="truncate text-[11px] text-white/80">
                    @{config.botUsername} · {isKm ? 'មើលជាមុន Admin' : 'Admin preview'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => runSimulatorInteraction({ text: '/start', userEcho: '/start' })}
                className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/25 transition"
              >
                /start
              </button>
            </div>

            <div
              ref={chatScrollRef}
              className="h-[420px] overflow-y-auto bg-[#EBF3FA] p-3.5 space-y-3 dark:bg-[#0E1621]"
            >
              {simMessages.map((msg) => {
                const isUser = msg.sender === 'user';
                return (
                  <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-sm whitespace-pre-line ${
                        isUser
                          ? 'rounded-br-sm bg-[#229ED9] text-white dark:bg-[#2B5278]'
                          : 'rounded-bl-sm bg-white text-slate-800 dark:bg-[#182533] dark:text-zinc-100'
                      }`}
                    >
                      <p>{msg.text}</p>
                      <div
                        className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${
                          isUser ? 'text-white/75' : 'text-slate-400 dark:text-zinc-400'
                        }`}
                      >
                        {msg.badge && <span className="uppercase opacity-75">{msg.badge}</span>}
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
                                    runSimulatorInteraction({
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
              {simBusy && (
                <div className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-[11px] text-slate-500 shadow-sm dark:bg-[#182533] dark:text-zinc-300">
                  <Loader2 className="h-3 w-3 animate-spin text-[#229ED9]" />
                  <span>{isKm ? 'Bot កំពុងឆ្លើយតប...' : 'Bot is typing...'}</span>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200/80 bg-white px-3 py-2.5 space-y-2 dark:border-white/[0.08] dark:bg-[#17212B]">
              <form onSubmit={handleSimSubmit} className="flex items-center gap-2">
                <input
                  type="text"
                  value={simInput}
                  onChange={(e) => setSimInput(e.target.value)}
                  placeholder={isKm ? 'សរសេរសារសាកល្បងជាមួយ Bot...' : 'Test a bot message...'}
                  className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-[#229ED9] focus:outline-none dark:border-white/[0.1] dark:bg-[#0E1621] dark:text-zinc-100"
                />
                <button
                  type="submit"
                  disabled={!simInput.trim() || simBusy}
                  aria-label="Send test"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#229ED9] text-white transition hover:bg-[#1c8cc2] disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          </div>

          {/* Additive: All User Payment Request Messages Feed in Admin Telegram Bot Tab */}
          <div
            data-testid="admin-telegram-payment-requests-feed"
            className="mt-5 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="space-y-2 border-b border-slate-200/80 px-4 py-3 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <BellRing className="h-4 w-4 shrink-0 text-[#229ED9]" />
                  <span className="truncate text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    {isKm ? 'សំណើទូទាត់ពីអ្នកប្រើប្រាស់ (Bot Feed)' : 'User Payment Requests (Bot Feed)'}
                  </span>
                  {pendingPayReqCount > 0 && (
                    <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white tabular-nums">
                      {pendingPayReqCount}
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
                      onClick={() => setPayFilter(tab.id)}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition ${
                        payFilter === tab.id
                          ? 'bg-[#229ED9] text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-zinc-300'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void loadPaymentRequestsFeed()}
                    aria-label="Refresh payment requests"
                    className="ml-1 grid h-6 w-6 place-items-center rounded-md border border-slate-200 text-slate-500 hover:text-[#229ED9] dark:border-slate-700"
                  >
                    <RefreshCw className="h-3 w-3" />
                  </button>
                </div>
              </div>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  data-testid="admin-telegram-payment-search"
                  value={paySearchQuery}
                  onChange={(e) => setPaySearchQuery(e.target.value)}
                  placeholder={
                    isKm
                      ? 'ស្វែងរកសំណើចាស់/ថ្មី តាមលេខប្រតិបត្តិការ ឈ្មោះ ឬ Email...'
                      : 'Search old/new orders by Tran ID, name, email, or reference...'
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-2.5 py-1.5 text-[11px] text-slate-900 focus:border-[#229ED9] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
            </div>

            {filteredPayReqMessages.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-slate-500 dark:text-zinc-400">
                {payFilter === 'pending'
                  ? isKm
                    ? 'មិនមានសំណើទូទាត់កំពុងរង់ចាំបញ្ជាក់ទេ។'
                    : 'No pending payment requests right now.'
                  : isKm
                    ? 'មិនមានសារសំណើទូទាត់នៅឡើយទេ។'
                    : 'No payment request messages yet.'}
              </p>
            ) : (
              <div className="max-h-96 overflow-y-auto bg-[#EBF3FA] p-3 space-y-2.5 dark:bg-[#0E1621]">
                {filteredPayReqMessages.map((reqItem) => (
                  <AdminPaymentRequestChatBubble
                    key={reqItem.id}
                    item={reqItem}
                    isKm={isKm}
                    accessToken={session?.access_token || ''}
                    busyId={payBusyId}
                    onApprove={handleApprovePayReq}
                    onReject={handleRejectPayReq}
                    onReply={handleReplyPayReq}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
