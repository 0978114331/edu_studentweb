import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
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
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useToast } from '@/components/ToastProvider';
import { isAdminRole } from '@/lib/rbac';
import {
  DEFAULT_TELEGRAM_BOT_CONFIG,
  buildTelegramReplyPayload,
  normalizeTelegramBotConfig,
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

const LOCAL_BOT_DRAFT_KEY = 'edu_telegram_bot_draft_v1';
const EMOJI_SUGGESTIONS = ['📚', '🤖', '💳', '📊', '✨', '📞', '🎓', '🌐', '⚡', '🧾'];

function formatNowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function TelegramPlaneIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M21.94 4.66a1.15 1.15 0 0 0-1.2-.2L2.64 11.45a1.12 1.12 0 0 0 .08 2.11l4.46 1.48 1.72 5.4c.17.54.82.74 1.27.38l2.57-2.09 4.53 3.31c.54.39 1.3.1 1.44-.55l3.38-15.72a1.15 1.15 0 0 0-.15-1.11ZM9.51 15.17l-.39 3.16-1.12-3.51 9.57-6.12-8.06 6.47Z" />
    </svg>
  );
}

export default function TelegramBotPage() {
  const { session, profile } = useAuth();
  const { lang } = useLang();
  const { showToast } = useToast();
  const isKm = lang === 'km';
  const isAdmin = isAdminRole(profile?.role);

  const [config, setConfig] = useState<TelegramBotConfig>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_BOT_DRAFT_KEY);
      if (saved) return normalizeTelegramBotConfig(JSON.parse(saved));
    } catch {
      // ignore storage errors
    }
    return DEFAULT_TELEGRAM_BOT_CONFIG;
  });

  const [activeEditorTab, setActiveEditorTab] = useState<'menu' | 'rules' | 'connect'>('menu');
  const [canEditServer, setCanEditServer] = useState(false);
  const [tokenConfigured, setTokenConfigured] = useState(false);
  const [tokenPreview, setTokenPreview] = useState<string | null>(null);
  const [webhookSecretConfigured, setWebhookSecretConfigured] = useState(false);
  const [recentLogs, setRecentLogs] = useState<BotActivityLog[]>([]);
  const [botTokenInput, setBotTokenInput] = useState('');
  const [webhookSecretInput, setWebhookSecretInput] = useState('');
  const [showBotToken, setShowBotToken] = useState(false);
  const [showWebhookSecret, setShowWebhookSecret] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const [simInput, setSimInput] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [simMessages, setSimMessages] = useState<SimChatMessage[]>(() => {
    const initial = buildTelegramReplyPayload(DEFAULT_TELEGRAM_BOT_CONFIG, {
      text: '/start',
      lang: isKm ? 'km' : 'en',
    });
    return [
      {
        id: 'init_user',
        sender: 'user',
        text: '/start',
        time: formatNowTime(),
      },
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
          canEditServer?: boolean;
          config?: TelegramBotConfig;
          tokenConfigured?: boolean;
          tokenPreview?: string | null;
          webhookSecretConfigured?: boolean;
          recentLogs?: BotActivityLog[];
        };
        if (!active) return;
        if (data.config) {
          const normalized = normalizeTelegramBotConfig(data.config);
          setConfig(normalized);
          const welcome = buildTelegramReplyPayload(normalized, {
            text: '/start',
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
        setCanEditServer(Boolean(data.canEditServer || isAdmin));
        setTokenConfigured(Boolean(data.tokenConfigured));
        setTokenPreview(data.tokenPreview ?? null);
        setWebhookSecretConfigured(Boolean(data.webhookSecretConfigured));
        setRecentLogs(Array.isArray(data.recentLogs) ? data.recentLogs : []);
      } catch {
        // Keep local draft when offline
      } finally {
        if (active) setLoadingConfig(false);
      }
    }
    loadBotConfig();
    return () => {
      active = false;
    };
  }, [session?.access_token, isAdmin, isKm]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_BOT_DRAFT_KEY, JSON.stringify(config));
    } catch {
      // ignore storage errors
    }
  }, [config]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [simMessages]);

  async function runSimulatorInteraction(payload: { text?: string; callbackData?: string; userEcho: string }) {
    const userMsg: SimChatMessage = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender: 'user',
      text: payload.userEcho,
      time: formatNowTime(),
    };
    setSimMessages((prev) => [...prev, userMsg]);
    setSimBusy(true);

    try {
      const res = await fetch('/api/telegram/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
      // Fall through to pure local engine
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
      replyKm: 'នេះជាការឆ្លើយតបស្វ័យប្រវត្តិពី EDU Bot។',
      replyEn: 'This is an automatic response from EDU Bot.',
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
    const normalized = normalizeTelegramBotConfig(config);
    setConfig(normalized);
    if (!canEditServer || !session?.access_token) {
      showToast({
        title: isKm
          ? 'បានរក្សាទុកការកំណត់ក្នុង Simulator រួចរាល់ (ចូលជា Admin ដើម្បីរក្សាទុកលើ Server ផ្ទាល់)។'
          : 'Saved to live Simulator preview (sign in as Admin to push to live server bot).',
        variant: 'success',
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
      setBotTokenInput('');
      setWebhookSecretInput('');
      showToast({
        title: isKm
          ? 'បានរក្សាទុកការកំណត់ Telegram Bot ទៅ Server ដោយជោគជ័យ!'
          : 'Telegram Bot settings saved to server!',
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

  async function handleSyncTelegram() {
    if (!canEditServer || !session?.access_token) {
      showToast({
        title: isKm
          ? 'សូមចូលជា Admin ដើម្បីភ្ជាប់ Webhook ទៅ Telegram API។'
          : 'Sign in as Admin to sync with Telegram Bot API.',
        variant: 'info',
      });
      return;
    }
    setSyncing(true);
    try {
      const res = await fetch('/api/telegram/sync-commands', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ webhookUrl }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        commandsSynced?: boolean;
        webhookSynced?: boolean;
        botUsername?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        showToast({
          title: data.error || (isKm ? 'ភ្ជាប់ទៅ Telegram API មិនបានជោគជ័យ' : 'Telegram sync failed'),
          variant: 'error',
        });
        return;
      }
      if (data.botUsername) {
        setConfig((prev) => ({ ...prev, botUsername: data.botUsername! }));
      }
      showToast({
        title: isKm
          ? `បានភ្ជាប់ប៊ូតុង Menu${data.webhookSynced ? ' និង Webhook' : ''} ទៅ Telegram រួចរាល់!`
          : `Telegram commands${data.webhookSynced ? ' & webhook' : ''} synced successfully!`,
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
    <div
      data-testid="telegram-bot-page"
      className="min-h-screen pt-16 pb-24 md:pb-12 bg-slate-50 dark:bg-[#171717] text-slate-900 dark:text-zinc-100"
    >
      <div className="section py-6 space-y-6">
        {/* Top Studio Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 pb-4 dark:border-white/[0.08]">
          <div className="flex items-center gap-3">
            <Link
              to={session ? '/dashboard' : '/'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-zinc-200 dark:hover:bg-[#262626]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{isKm ? 'ត្រឡប់' : 'Back'}</span>
            </Link>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#2AABEE] to-[#229ED9] text-white shadow-sm shadow-[#229ED9]/30">
              <TelegramPlaneIcon className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold tracking-tight">
                  {isKm ? 'បង្កើត និងគ្រប់គ្រង Telegram Bot' : 'Telegram Bot Studio'}
                </h1>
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
                      ? 'Simulator & Builder'
                      : 'Menu Builder Ready'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                {isKm
                  ? 'កំណត់ប៊ូតុង Menu, សារឆ្លើយតបស្វ័យប្រវត្តិ និងភ្ជាប់ Telegram Bot សម្រាប់សិស្ស'
                  : 'Configure interactive Telegram inline menus, auto-replies, AI fallback, and live webhook'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                document
                  .querySelector('[data-testid="telegram-live-simulator"]')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
              className="lg:hidden inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-[#229ED9] hover:text-[#229ED9] dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-zinc-200"
            >
              <MessageSquareText className="h-3.5 w-3.5 text-[#229ED9]" />
              <span>{isKm ? 'សាកល្បង Chat' : 'Test Chat'}</span>
            </button>
            {config.botUsername && (
              <a
                href={`https://t.me/${config.botUsername.replace(/^@/, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-[#229ED9] hover:text-[#229ED9] dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-zinc-200"
              >
                <TelegramPlaneIcon className="h-3.5 w-3.5 text-[#229ED9]" />
                <span>@{config.botUsername.replace(/^@/, '')}</span>
                <ExternalLink className="h-3 w-3 opacity-60" />
              </a>
            )}
            <button
              type="button"
              data-testid="telegram-save-config-btn"
              onClick={handleSaveConfig}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#229ED9] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#1c8cc2] disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              <span>{isKm ? 'រក្សាទុក Bot' : 'Save Bot'}</span>
            </button>
          </div>
        </div>

        {/* Main 2-Pane Builder + Live Telegram Simulator */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Left Pane: Configurator */}
          <div className="lg:col-span-7 space-y-5">
            {/* Sub-Navigation Pills + Quick Guide Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="inline-flex rounded-xl border border-slate-200/80 bg-white p-1 dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                {[
                  {
                    id: 'menu' as const,
                    icon: LayoutGrid,
                    label: isKm ? `ប៊ូតុង Menu (${config.menuButtons.length})` : `Menu Buttons (${config.menuButtons.length})`,
                  },
                  {
                    id: 'rules' as const,
                    icon: MessageSquareText,
                    label: isKm ? `ឆ្លើយស្វ័យប្រវត្តិ (${config.autoReplies.length})` : `Auto-Replies (${config.autoReplies.length})`,
                  },
                  {
                    id: 'connect' as const,
                    icon: KeyRound,
                    label: isKm ? 'កំណត់ Token & Webhook' : 'Bot Setup & Webhook',
                  },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = activeEditorTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-testid={`telegram-editor-tab-${tab.id}`}
                      onClick={() => setActiveEditorTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'bg-slate-900 text-white dark:bg-[#2F2F2F] dark:text-white'
                          : 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                data-testid="telegram-guide-toggle-btn"
                onClick={() => setGuideOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#229ED9]/35 bg-[#229ED9]/10 px-3 py-2 text-xs font-semibold text-[#229ED9] transition hover:bg-[#229ED9]/20 dark:text-sky-300"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                <span>{isKm ? 'របៀបភ្ជាប់ & ប្រើ Bot' : 'How to Setup Bot'}</span>
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${guideOpen ? 'rotate-180' : ''}`} />
              </button>
            </div>

            {guideOpen && (
              <div
                data-testid="telegram-setup-guide"
                className="rounded-xl border border-[#229ED9]/30 bg-[#229ED9]/[0.06] p-4 sm:p-5 space-y-3 dark:border-[#229ED9]/25 dark:bg-[#229ED9]/[0.08]"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    {isKm
                      ? '📘 មគ្គុទ្ទេសក៍ភ្ជាប់ Telegram Bot ជាជំហានៗ'
                      : '📘 Step-by-Step Guide to Connect Your Telegram Bot'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveEditorTab('connect')}
                    className="text-[11px] font-semibold text-[#229ED9] hover:underline"
                  >
                    {isKm ? 'ទៅកំណត់ Token →' : 'Go to Bot Setup →'}
                  </button>
                </div>
                <ol className="space-y-2 text-xs leading-relaxed text-slate-700 dark:text-zinc-300 list-decimal list-inside">
                  <li>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {isKm ? 'បង្កើត Bot លើ Telegram៖' : 'Create Bot on Telegram:'}
                    </span>{' '}
                    {isKm
                      ? 'បើកកម្មវិធី Telegram ស្វែងរក @BotFather → ចុច Start → វាយពាក្យបញ្ជា /newbot → ដាក់ឈ្មោះ Bot និង Username (ត្រូវបញ្ចប់ដោយ _bot ឧ. edu_helper_bot) → ចម្លងលេខកូដ HTTP API Token ទុក។'
                      : 'Open Telegram, message @BotFather, send /newbot, set a display name & username ending in _bot, and copy your HTTP API Token.'}
                  </li>
                  <li>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {isKm ? 'រៀបចំប៊ូតុង Menu & ឆ្លើយតបស្វ័យប្រវត្តិ៖' : 'Configure Menu & Auto-Replies:'}
                    </span>{' '}
                    {isKm
                      ? 'បន្ថែមប៊ូតុង Menu (ដូចជា មេរៀនសិក្សា, ឧបករណ៍ AI, គម្រោង & Credit ឬ AI Tutor) រួចសាកល្បងចុចផ្ទាល់នៅក្នុង Live Chat Simulator ខាងស្តាំ។'
                      : 'Customize your inline menu buttons (Courses, AI Tools, Credit, or AI Tutor) and test them immediately in the Live Chat Simulator.'}
                  </li>
                  <li>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {isKm ? 'ភ្ជាប់ Token & Webhook ទៅ Server (Admin)៖' : 'Save Token & Sync Webhook (Admin):'}
                    </span>{' '}
                    {isKm
                      ? 'ចូលដោយគណនី Admin → ចុច Tab «កំណត់ Token & Webhook» → បិទភ្ជាប់ Bot Token (លាក់ដោយសុវត្ថិភាព) → ចុច «រក្សាទុក Token & Menu» → ចុច «Sync Menu & Webhook ទៅ Telegram» ជាការស្រេច!'
                      : 'Sign in as Admin, open Bot Setup & Webhook, paste your Bot Token (stored & masked server-side), click Save Token & Menu, then click Sync Menu & Webhook.'}
                  </li>
                </ol>
              </div>
            )}

            {loadingConfig ? (
              <div className="rounded-xl border border-slate-200/80 bg-white p-8 text-center dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#229ED9]" />
              </div>
            ) : (
              <>
                {/* TAB 1: MENU BUTTONS BUILDER */}
                {activeEditorTab === 'menu' && (
                  <div className="space-y-4">
                    {/* Welcome & Layout Card */}
                    <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 space-y-4 dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-bold">
                          {isKm ? 'សារស្វាគមន៍ (/start) & ទម្រង់ Menu' : 'Welcome Greeting (/start) & Menu Layout'}
                        </h2>
                        <div className="flex items-center gap-1.5 text-xs">
                          <span className="text-slate-500 dark:text-zinc-400">
                            {isKm ? 'ជួរឈរ Menu:' : 'Columns:'}
                          </span>
                          {([2, 1] as const).map((cols) => (
                            <button
                              key={cols}
                              type="button"
                              onClick={() => setConfig((prev) => ({ ...prev, menuColumns: cols }))}
                              className={`rounded-md px-2.5 py-1 font-semibold transition ${
                                config.menuColumns === cols
                                  ? 'bg-[#229ED9] text-white'
                                  : 'bg-slate-100 text-slate-600 dark:bg-[#262626] dark:text-zinc-300'
                              }`}
                            >
                              {cols === 2 ? (isKm ? '២ ជួរ' : '2 Cols') : isKm ? '១ ជួរ' : '1 Col'}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">
                            {isKm ? 'សារស្វាគមន៍ (ខ្មែរ)' : 'Welcome Message (Khmer)'}
                          </label>
                          <textarea
                            rows={3}
                            value={config.welcomeMessageKm}
                            onChange={(e) =>
                              setConfig((prev) => ({ ...prev, welcomeMessageKm: e.target.value }))
                            }
                            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-[#229ED9] focus:outline-none dark:border-white/[0.1] dark:bg-[#171717] dark:text-zinc-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">
                            {isKm ? 'សារស្វាគមន៍ (English)' : 'Welcome Message (English)'}
                          </label>
                          <textarea
                            rows={3}
                            value={config.welcomeMessageEn}
                            onChange={(e) =>
                              setConfig((prev) => ({ ...prev, welcomeMessageEn: e.target.value }))
                            }
                            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-[#229ED9] focus:outline-none dark:border-white/[0.1] dark:bg-[#171717] dark:text-zinc-100"
                          />
                        </div>
                      </div>

                      <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-200/70 bg-slate-50/70 px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-[#171717]">
                        <span className="flex items-center gap-2 text-xs font-medium">
                          <Sparkles className="h-4 w-4 text-[#229ED9]" />
                          <span>
                            {isKm
                              ? 'បើក AI Tutor ឆ្លើយតបស្វ័យប្រវត្តិពេលសិស្សសួរសំណួរសេរី'
                              : 'Enable AI Tutor smart reply for open student questions'}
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

                    {/* Menu Buttons List */}
                    <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 space-y-3 dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-sm font-bold">
                          {isKm ? 'បញ្ជីប៊ូតុង Menu ក្នុង Bot' : 'Interactive Inline Menu Buttons'}
                        </h2>
                        <button
                          type="button"
                          data-testid="telegram-add-menu-btn"
                          onClick={handleAddMenuButton}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-white dark:text-zinc-950"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{isKm ? 'បន្ថែមប៊ូតុង' : 'Add Button'}</span>
                        </button>
                      </div>

                      <div className="space-y-3">
                        {config.menuButtons.map((btn, idx) => (
                          <div
                            key={btn.id}
                            className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-2.5 dark:border-white/[0.08] dark:bg-[#171717]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label="Emoji"
                                  value={btn.emoji}
                                  onChange={(e) => handleUpdateMenuButton(btn.id, { emoji: e.target.value })}
                                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm dark:border-white/[0.1] dark:bg-[#1E1E1E]"
                                >
                                  {[btn.emoji, ...EMOJI_SUGGESTIONS]
                                    .filter((v, i, arr) => arr.indexOf(v) === i)
                                    .map((em) => (
                                      <option key={em} value={em}>
                                        {em}
                                      </option>
                                    ))}
                                </select>
                                <span className="text-xs font-mono text-slate-400 dark:text-zinc-500">
                                  #{idx + 1} · {btn.callbackData}
                                </span>
                              </div>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleMoveMenuButton(idx, -1)}
                                  disabled={idx === 0}
                                  aria-label="Move up"
                                  className="rounded-md p-1 text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-white/[0.08]"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMoveMenuButton(idx, 1)}
                                  disabled={idx === config.menuButtons.length - 1}
                                  aria-label="Move down"
                                  className="rounded-md p-1 text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-white/[0.08]"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveMenuButton(btn.id)}
                                  aria-label="Remove menu button"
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
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
                              />
                              <input
                                type="text"
                                value={btn.labelEn}
                                onChange={(e) => handleUpdateMenuButton(btn.id, { labelEn: e.target.value })}
                                placeholder="Button label (EN)"
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
                              />
                              <select
                                value={btn.actionType}
                                onChange={(e) =>
                                  handleUpdateMenuButton(btn.id, {
                                    actionType: e.target.value as TelegramMenuActionType,
                                  })
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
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
                                onChange={(e) =>
                                  handleUpdateMenuButton(btn.id, { replyTextKm: e.target.value })
                                }
                                placeholder="សារឆ្លើយតប (ខ្មែរ)"
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
                              />
                              <input
                                type="text"
                                value={btn.linkPath || ''}
                                onChange={(e) =>
                                  handleUpdateMenuButton(btn.id, { linkPath: e.target.value })
                                }
                                placeholder="/courses ឬ /toolai (ជម្រើស)"
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 2: AUTO-REPLY RULES */}
                {activeEditorTab === 'rules' && (
                  <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 space-y-4 dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold">
                          {isKm ? 'ច្បាប់ឆ្លើយតបតាមពាក្យគន្លឹះ (Auto-Reply)' : 'Keyword Auto-Reply Rules'}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                          {isKm
                            ? 'ពេលអ្នកប្រើវាយពាក្យគន្លឹះ Bot នឹងឆ្លើយតបភ្លាមៗដោយស្វ័យប្រវត្តិ។'
                            : 'Bot replies immediately whenever incoming student messages match these keywords.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddRule}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-white dark:text-zinc-950"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{isKm ? 'បន្ថែមច្បាប់' : 'Add Rule'}</span>
                      </button>
                    </div>

                    <div className="space-y-3">
                      {config.autoReplies.map((rule) => (
                        <div
                          key={rule.id}
                          className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-2.5 dark:border-white/[0.08] dark:bg-[#171717]"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={rule.keyword}
                              onChange={(e) => handleUpdateRule(rule.id, { keyword: e.target.value })}
                              placeholder={isKm ? 'ពាក្យគន្លឹះ (ឧ. តម្លៃ)' : 'Keyword (e.g. price)'}
                              className="flex-1 min-w-[140px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-white/[0.1] dark:bg-[#1E1E1E]"
                            />
                            <select
                              value={rule.matchMode}
                              onChange={(e) =>
                                handleUpdateRule(rule.id, {
                                  matchMode: e.target.value === 'exact' ? 'exact' : 'contains',
                                })
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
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
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
                            />
                            <textarea
                              rows={2}
                              value={rule.replyEn}
                              onChange={(e) => handleUpdateRule(rule.id, { replyEn: e.target.value })}
                              placeholder="Reply text (EN)"
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-white/[0.1] dark:bg-[#1E1E1E]"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* TAB 3: BOT TOKEN & WEBHOOK CONNECTION */}
                {activeEditorTab === 'connect' && (
                  <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 space-y-4 dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-bold">
                          {isKm ? 'ការភ្ជាប់ Telegram Bot (@BotFather)' : 'Telegram Bot API Connection (@BotFather)'}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                          {isKm
                            ? 'Token ត្រូវបានរក្សាទុកដោយសុវត្ថិភាពលើ Server ប៉ុណ្ណោះ (មិនបង្ហាញលើ Browser ទេ)។'
                            : 'Bot tokens are stored strictly server-side and masked after saving.'}
                        </p>
                      </div>
                      <ShieldCheck className="h-5 w-5 text-emerald-500 shrink-0" />
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">
                          {isKm ? 'ឈ្មោះ Bot' : 'Bot Display Name'}
                        </label>
                        <input
                          type="text"
                          value={config.botName}
                          onChange={(e) => setConfig((prev) => ({ ...prev, botName: e.target.value }))}
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-white/[0.1] dark:bg-[#171717]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">
                          {isKm ? 'ឈ្មោះគណនី Bot (@username)' : 'Bot Username (@username)'}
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
                          placeholder="edu_studentweb_bot"
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs dark:border-white/[0.1] dark:bg-[#171717]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">
                        {isKm ? 'Telegram Webhook URL (HTTPS)' : 'Telegram Webhook URL (HTTPS)'}
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={webhookUrl}
                          className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-600 dark:border-white/[0.1] dark:bg-[#171717] dark:text-zinc-300"
                        />
                        <button
                          type="button"
                          onClick={handleCopyWebhook}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-white/[0.1] dark:bg-[#262626]"
                        >
                          {copiedWebhook ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                          <span>{copiedWebhook ? (isKm ? 'បានចម្លង' : 'Copied') : isKm ? 'ចម្លង' : 'Copy'}</span>
                        </button>
                      </div>
                    </div>

                    {canEditServer ? (
                      <div className="space-y-3 border-t border-slate-200/80 pt-4 dark:border-white/[0.08]">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">
                              {isKm ? 'Bot Token ថ្មី (ពី @BotFather)' : 'New Bot Token (from @BotFather)'}
                            </label>
                            <div className="relative">
                              <input
                                type={showBotToken ? 'text' : 'password'}
                                value={botTokenInput}
                                onChange={(e) => setBotTokenInput(e.target.value)}
                                placeholder={tokenPreview ? `Configured: ${tokenPreview}` : '123456:ABC-DEF...'}
                                className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-3 pr-9 py-2 font-mono text-xs dark:border-white/[0.1] dark:bg-[#171717]"
                              />
                              <button
                                type="button"
                                onClick={() => setShowBotToken((v) => !v)}
                                aria-label={showBotToken ? 'Hide token' : 'Show token'}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                              >
                                {showBotToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">
                              {isKm ? 'Webhook Secret Token (ជម្រើស)' : 'Webhook Secret Token (optional)'}
                            </label>
                            <div className="relative">
                              <input
                                type={showWebhookSecret ? 'text' : 'password'}
                                value={webhookSecretInput}
                                onChange={(e) => setWebhookSecretInput(e.target.value)}
                                placeholder={
                                  webhookSecretConfigured
                                    ? 'Secret configured'
                                    : isKm
                                      ? 'លេខសម្ងាត់ផ្ទៀងផ្ទាត់ Webhook'
                                      : 'Webhook verification secret'
                                }
                                className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-3 pr-9 py-2 font-mono text-xs dark:border-white/[0.1] dark:bg-[#171717]"
                              />
                              <button
                                type="button"
                                onClick={() => setShowWebhookSecret((v) => !v)}
                                aria-label={showWebhookSecret ? 'Hide webhook secret' : 'Show webhook secret'}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                              >
                                {showWebhookSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleSaveConfig}
                            disabled={saving}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-950"
                          >
                            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                            <span>{isKm ? 'រក្សាទុក Token & Menu' : 'Save Token & Menu'}</span>
                          </button>

                          <button
                            type="button"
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

                        {recentLogs.length > 0 && (
                          <div className="pt-2">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                              {isKm ? 'ប្រវត្តិសារ Webhook ចុងក្រោយ' : 'Recent Live Webhook Activity'}
                            </p>
                            <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200/80 dark:divide-white/[0.06] dark:border-white/[0.08]">
                              {recentLogs.map((log) => (
                                <div key={log.id} className="flex items-center justify-between px-3 py-2 text-[11px]">
                                  <span className="truncate font-medium">
                                    {log.senderLabel} ({log.chatIdMask}): {log.incomingPreview}
                                  </span>
                                  <span className="shrink-0 font-mono text-emerald-500">
                                    {log.delivered ? 'sent' : 'logged'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-amber-400/30 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                        {isKm
                          ? 'សម្គាល់៖ អ្នកអាចកែ និងសាកល្បង Menu ក្នុង Live Simulator ខាងស្តាំបានភ្លាមៗ។ ដើម្បីរក្សាទុក Bot Token លើ Server ផ្ទាល់ សូមចូលដោយគណនី Admin ឬកំណត់ TELEGRAM_BOT_TOKEN ក្នុង Settings → Secrets។'
                          : 'Note: You can design and test all menus in the Live Simulator. Sign in as Admin to persist Bot Tokens server-side or set TELEGRAM_BOT_TOKEN in environment secrets.'}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Right Pane: Live Telegram Interactive Simulator */}
          <div className="lg:col-span-5">
            <div
              data-testid="telegram-live-simulator"
              className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-white/[0.1] dark:bg-[#1E1E1E]"
            >
              {/* Authentic Telegram Chat Header */}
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
                      @{config.botUsername} · bot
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

              {/* Chat Canvas */}
              <div
                ref={chatScrollRef}
                className="h-[430px] overflow-y-auto bg-[#EBF3FA] p-3.5 space-y-3 dark:bg-[#0E1621]"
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

                      {/* Telegram Inline Keyboard Menu Rendered Under Bot Message */}
                      {!isUser && msg.keyboard && msg.keyboard.length > 0 && (
                        <div className="mt-1.5 w-[88%] space-y-1.5">
                          {msg.keyboard.map((row, rIdx) => (
                            <div
                              key={rIdx}
                              className={`grid gap-1.5 ${row.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}
                            >
                              {row.map((btn, bIdx) =>
                                btn.url && !btn.callback_data ? (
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
                                ) : (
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
                                )
                              )}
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

              {/* Quick Command Bar + Composer */}
              <div className="border-t border-slate-200/80 bg-white px-3 py-2.5 space-y-2 dark:border-white/[0.08] dark:bg-[#17212B]">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {['/menu', 'តម្លៃ', 'credit', '/help'].map((cmd) => (
                    <button
                      key={cmd}
                      type="button"
                      onClick={() => runSimulatorInteraction({ text: cmd, userEcho: cmd })}
                      className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 hover:border-[#229ED9] hover:text-[#229ED9] dark:border-white/[0.1] dark:bg-[#233242] dark:text-zinc-300"
                    >
                      {cmd}
                    </button>
                  ))}
                </div>
                <form onSubmit={handleSimSubmit} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={simInput}
                    onChange={(e) => setSimInput(e.target.value)}
                    placeholder={isKm ? 'សរសេរសារសាកល្បងជាមួយ Bot...' : 'Type a message to test bot...'}
                    className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-[#229ED9] focus:outline-none dark:border-white/[0.1] dark:bg-[#0E1621] dark:text-zinc-100"
                  />
                  <button
                    type="submit"
                    disabled={!simInput.trim() || simBusy}
                    aria-label={isKm ? 'ផ្ញើសារសាកល្បង' : 'Send test message'}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#229ED9] text-white transition hover:bg-[#1c8cc2] disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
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
