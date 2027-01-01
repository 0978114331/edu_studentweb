import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import {
  Sparkles,
  Trash2,
  AlertCircle,
  RotateCcw,
  Square,
  Copy,
  Check,
  FileText,
  Image as ImageIcon,
  ArrowUp,
  History,
  Pencil,
  Plus,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { supabase, type AITool } from '@/lib/supabase';
import { isCatalogFallbackId } from '@/lib/toolCatalogSync';
import { getEffectiveDailyQuota, isProActive } from '@/lib/subscriptionEngine';
import { useToolPermissions } from '@/lib/useToolPermissions';
import { AiClientError, streamAssistantChat, type AiChatMessage, type WalletUpdateDetail } from '@/lib/aiClient';
import { fetchWalletMe } from '@/lib/walletApi';
import {
  formatFileSize,
  MAX_ATTACHMENTS,
  readFileAsAttachment,
  type ChatAttachment,
} from '@/lib/fileAttachments';
import { formatFriendlyAiError } from '@/lib/toolPrompts';
import {
  clearChatHistoryStorage,
  deleteChatSession,
  loadChatHistory,
  saveChatHistory,
  upsertChatSession,
  type ChatHistoryMessage,
  type ChatSession,
} from '@/lib/chatHistory';
import {
  clearToolMemory,
  loadToolMemory,
  saveToolMemory,
  type StoredMemoryMessage,
} from '@/lib/userMemory';
import {
  resolveFloatingVisibilityFromScroll,
  resolveFloatingVisibilityFromTouch,
} from '@/lib/floatingHeader';
import {
  LONG_PRESS_DURATION_MS,
  canSaveEditedMessage,
  sliceConversationForEdit,
} from '@/lib/chatMessageEdit';
import { useVisualViewportHeight } from '@/lib/useVisualViewportHeight';
import FormattedMessage from '@/components/FormattedMessage';
import { AttachmentPreviewList, AttachmentTriggerButton } from '@/components/AttachmentBar';
import CameraCaptureButton from '@/components/CameraCaptureButton';
import FloatingWorkspaceBar from '@/components/FloatingWorkspaceBar';
import VoiceInputButton from '@/components/VoiceInputButton';
import ToolSystemStatusModal from '@/components/ToolSystemStatusModal';
import InsufficientCreditModal from '@/components/InsufficientCreditModal';

interface UiChatMessage {
  role: 'user' | 'assistant';
  content: string;
  attachments?: ChatAttachment[];
}

const SUGGESTIONS_EN = [
  'Build a responsive HTML profile card with CSS',
  'Explain photosynthesis with a clean summary',
  'Solve: 2x + 5 = 15 step by step',
  'Write a Python function to reverse a string',
];

const SUGGESTIONS_KM = [
  'សរសេរកូដ HTML និង CSS បង្កើតកាតប្រវត្តិរូបស្អាតមួយ',
  'ពន្យល់អំពីរស្មីសំយោគដោយសង្ខេប និងមានលំដាប់',
  'ដោះស្រាយសមីការ: 2x + 5 = 15 តាមជំហាន',
  'តើអ្នកអាចប្រាប់ខ្ញុំអំពីការរៀន មុខវិជ្ជា IT បានដែរឬទេ',
];

function createSessionId(): string {
  return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function AssistantPage() {
  const { session, profile } = useAuth();
  const { lang, t } = useLang();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<
    'none' | 'dailyLimit' | 'outOfCredits' | 'aiError' | 'custom'
  >('none');
  const [limitBannerDismissed, setLimitBannerDismissed] = useState(false);
  const [lastFailedTurn, setLastFailedTurn] = useState<{
    prompt: string;
    attachments: ChatAttachment[];
  } | null>(null);
  const [copiedMsgIdx, setCopiedMsgIdx] = useState<number | null>(null);

  const [historySessions, setHistorySessions] = useState<ChatSession[]>(() => loadChatHistory());
  const [activeSessionId, setActiveSessionId] = useState<string>(() => createSessionId());
  const [historyOpen, setHistoryOpen] = useState(false);
  const [floatingBackVisible, setFloatingBackVisible] = useState(true);
  const [editingMsgIdx, setEditingMsgIdx] = useState<number | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [revealedEditIdx, setRevealedEditIdx] = useState<number | null>(null);
  const [accountMemoryHydratedId, setAccountMemoryHydratedId] = useState<string | null>(null);
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<
    null | { kind: 'single'; item: ChatSession } | { kind: 'all' }
  >(null);
  const [chatTool, setChatTool] = useState<AITool | null>(null);
  const [usageToday, setUsageToday] = useState(0);
  const [walletCredit, setWalletCredit] = useState<number | null>(null);
  const [walletCreditPerUsd, setWalletCreditPerUsd] = useState<number>(20);
  const [walletUnlockedTools, setWalletUnlockedTools] = useState<string[]>([]);
  const [walletTrialUsage, setWalletTrialUsage] = useState<Record<string, number>>({});
  const [systemStatusOpen, setSystemStatusOpen] = useState(false);
  const [insufficientCreditOpen, setInsufficientCreditOpen] = useState(false);

  const workspaceRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const initialQueryHandledRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const programmaticScrollUntilRef = useRef(0);
  const longPressTimerRef = useRef<number | null>(null);
  const wasNearBottomRef = useRef(true);
  const { topPx, heightPx, keyboardOpen } = useVisualViewportHeight(64, 56);

  const isKm = lang === 'km';
  const suggestions = isKm ? SUGGESTIONS_KM : SUGGESTIONS_EN;
  const { canAccessTool, getQuotaParamsForTool, getProTrialInfoForTool, resolveToolPlan } =
    useToolPermissions();
  const effectivePlan = resolveToolPlan(
    chatTool ?? { slug: 'ai-chat', is_pro: false, price: 0 },
    walletCreditPerUsd
  );
  const assistantTrialInfo = getProTrialInfoForTool(
    'ai-chat',
    effectivePlan.is_pro,
    walletTrialUsage
  );
  const hasAssistantBypass =
    profile?.role === 'admin' ||
    profile?.role === 'teacher' ||
    isProActive(profile) ||
    walletUnlockedTools.includes('ai-chat');
  const quotaState = getEffectiveDailyQuota({
    profile,
    ...getQuotaParamsForTool('ai-chat'),
    toolLimitFree: null,
    usedToday: usageToday,
  });
  const isAssistantBlockedByAdmin =
    !canAccessTool('ai-chat') ||
    (quotaState.hasConfiguredLimit && (quotaState.limit ?? 0) === 0);

  useEffect(() => {
    let active = true;
    const loadChatTool = () => {
      supabase
        .from('ai_tools')
        .select('*')
        .eq('slug', 'ai-chat')
        .maybeSingle()
        .then(({ data }) => {
          if (active && data) setChatTool(data as AITool);
        });
    };
    loadChatTool();
    window.addEventListener('edu-tool-settings-updated', loadChatTool);
    window.addEventListener('edu-site-content-updated', loadChatTool);
    return () => {
      active = false;
      window.removeEventListener('edu-tool-settings-updated', loadChatTool);
      window.removeEventListener('edu-site-content-updated', loadChatTool);
    };
  }, []);

  useEffect(() => {
    const token = session?.access_token;
    if (!token) {
      setWalletCredit(null);
      setWalletUnlockedTools([]);
      setWalletTrialUsage({});
      return;
    }
    let active = true;
    const syncWallet = () => {
      fetchWalletMe({
        accessToken: token,
        userEmail: session?.user?.email,
        userName: profile?.full_name,
      })
        .then((res) => {
          if (!active) return;
          setWalletCredit(Number(res.credit ?? res.user?.credit ?? 0) || 0);
          if (res.creditPerUsd) setWalletCreditPerUsd(res.creditPerUsd);
          setWalletUnlockedTools(Array.isArray(res.user?.unlockedTools) ? res.user.unlockedTools : []);
          setWalletTrialUsage(
            res.user?.toolTrialUsage && typeof res.user.toolTrialUsage === 'object'
              ? res.user.toolTrialUsage
              : {}
          );
        })
        .catch(() => {
          // keep last known credit
        });
    };
    syncWallet();
    const onWalletUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<WalletUpdateDetail | undefined>).detail;
      if (detail && detail.toolTrialUsage) {
        setWalletTrialUsage(detail.toolTrialUsage);
      }
      if (detail && typeof detail.credit === 'number') {
        setWalletCredit(detail.credit);
        if (typeof detail.creditPerUsd === 'number') setWalletCreditPerUsd(detail.creditPerUsd);
        if (detail.trialUsed && !detail.toolTrialUsage) {
          syncWallet();
        }
      } else {
        syncWallet();
      }
    };
    window.addEventListener('edu-wallet-updated', onWalletUpdated);
    window.addEventListener('edu-tool-settings-updated', syncWallet);
    return () => {
      active = false;
      window.removeEventListener('edu-wallet-updated', onWalletUpdated);
      window.removeEventListener('edu-tool-settings-updated', syncWallet);
    };
  }, [session?.access_token, session?.user?.email, profile?.full_name]);

  useEffect(() => {
    if (!session?.user || !chatTool?.id) {
      setUsageToday(0);
      return;
    }
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    supabase
      .from('usage_logs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', session.user.id)
      .eq('tool_id', chatTool.id)
      .gte('created_at', start.toISOString())
      .then(({ count }) => setUsageToday(count ?? 0));
  }, [session?.user, chatTool?.id]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevOverscroll = document.documentElement.style.overscrollBehaviorY;
    document.documentElement.style.overscrollBehaviorY = 'none';
    return () => {
      document.documentElement.style.overscrollBehaviorY = prevOverscroll;
    };
  }, []);

  useEffect(() => {
    const el = workspaceRef.current;
    if (!el) return;
    el.style.top = topPx !== null ? `${topPx}px` : '';
    el.style.height = heightPx !== null ? `${heightPx}px` : '';

    if (keyboardOpen && typeof window !== 'undefined' && window.scrollY > 0) {
      window.scrollTo(0, 0);
    }

    if (wasNearBottomRef.current) {
      window.requestAnimationFrame(() => {
        const scroller = scrollRef.current;
        if (scroller) {
          scroller.scrollTop = scroller.scrollHeight;
        }
      });
    }
  }, [topPx, heightPx, keyboardOpen]);

  // Restore persistent per-account AI Tutor memory across devices & logins
  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) {
      setAccountMemoryHydratedId(null);
      return;
    }
    let cancelled = false;
    loadToolMemory(userId, 'ai-tutor').then((stored) => {
      if (cancelled) return;
      if (stored.length > 0) {
        setMessages((prev) =>
          prev.length > 0
            ? prev
            : stored.map((m) => ({
                role: m.role,
                content: m.content,
              }))
        );
      }
      setAccountMemoryHydratedId(userId);
    });
    return () => {
      cancelled = true;
    };
  }, [session?.user?.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    programmaticScrollUntilRef.current = Date.now() + 450;
    if (messages.length === 0 && !error) {
      setFloatingBackVisible(true);
      el.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    if (el.scrollHeight > el.clientHeight + 56) {
      setFloatingBackVisible(false);
    }
  }, [messages, loading, error]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    };
  }, []);

  // Auto-save finished conversations to localStorage AND per-account cloud memory
  useEffect(() => {
    if (loading || messages.length === 0) return;
    const hasCompletedContent = messages.some(
      (m) => m.content.trim().length > 0 || (m.attachments && m.attachments.length > 0)
    );
    if (!hasCompletedContent) return;

    const historyMessages: ChatHistoryMessage[] = messages
      .filter((m) => m.content.trim().length > 0 || (m.attachments && m.attachments.length > 0))
      .map((m, idx) => ({
        id: `${activeSessionId}-m-${idx}`,
        role: m.role,
        content: m.content,
        attachmentNames: m.attachments?.map((a) => a.name),
      }));

    if (historyMessages.length === 0) return;
    setHistorySessions((prev) => {
      const next = upsertChatSession(prev, {
        id: activeSessionId,
        messages: historyMessages,
      });
      saveChatHistory(next);
      return next;
    });

    if (session?.user?.id && accountMemoryHydratedId === session.user.id) {
      const memPayload: StoredMemoryMessage[] = historyMessages.map((hm) => ({
        id: hm.id,
        role: hm.role,
        content: hm.content,
        attachmentNames: hm.attachmentNames,
        createdAt: new Date().toISOString(),
      }));
      void saveToolMemory(session.user.id, 'ai-tutor', memPayload);
    }
  }, [messages, loading, activeSessionId, session?.user?.id, accountMemoryHydratedId]);

  // Support optional ?q=... or ?prompt=... query param
  useEffect(() => {
    if (initialQueryHandledRef.current) return;
    const qParam = searchParams.get('q') || searchParams.get('prompt');
    if (qParam && qParam.trim()) {
      initialQueryHandledRef.current = true;
      setSearchParams({}, { replace: true });
      send(qParam.trim());
    }
  }, [searchParams]);

  async function send(
    text: string,
    overrideAttachments?: ChatAttachment[],
    baseMessages?: UiChatMessage[]
  ) {
    const content = text.trim();
    const attached = overrideAttachments ?? attachments;
    if ((!content && attached.length === 0) || loading) return;

    const currentQuota = getEffectiveDailyQuota({
      profile,
      ...getQuotaParamsForTool('ai-chat'),
      toolLimitFree: null,
      usedToday: usageToday,
    });
    if (!canAccessTool('ai-chat') || (currentQuota.hasConfiguredLimit && currentQuota.limit === 0)) {
      setError(null);
      setSystemStatusOpen(true);
      return;
    }

    if (effectivePlan.is_pro) {
      if (!session?.user) {
        navigate('/login', { state: { from: '/assistant' } });
        return;
      }
      if (
        !hasAssistantBypass &&
        effectivePlan.creditCost > 0 &&
        walletCredit !== null &&
        walletCredit < effectivePlan.creditCost &&
        !assistantTrialInfo.hasFreeTrialAvailable
      ) {
        setError(null);
        setInsufficientCreditOpen(true);
        return;
      }
    }

    if (currentQuota.reachedLimit) {
      setErrorKind('dailyLimit');
      setError(
        t('toolStatus.dailyLimit.message', {
          used: usageToday,
          limit: currentQuota.limit ?? 0,
        })
      );
      return;
    }

    const prior = baseMessages ?? messages;
    const userMessage: UiChatMessage = {
      role: 'user',
      content,
      attachments: attached.length > 0 ? attached : undefined,
    };
    const nextHistory: UiChatMessage[] = [...prior, userMessage];

    setError(null);
    setErrorKind('none');
    setLastFailedTurn(null);
    setMessages([...nextHistory, { role: 'assistant', content: '' }]);
    if (!baseMessages) {
      setInput('');
      setAttachments([]);
    }
    setLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let receivedAnyText = false;

    const apiPayload: AiChatMessage[] = nextHistory.map((m) => ({
      role: m.role,
      content: m.content,
      attachments: m.attachments?.map(({ name, mimeType, kind, data }) => ({
        name,
        mimeType,
        kind,
        data,
      })),
    }));

    try {
      await streamAssistantChat({
        messages: apiPayload,
        lang,
        signal: controller.signal,
        onChunk: (chunk) => {
          receivedAnyText = true;
          setMessages((prev) => {
            const updated = [...prev];
            const lastIdx = updated.length - 1;
            if (lastIdx >= 0 && updated[lastIdx].role === 'assistant') {
              updated[lastIdx] = {
                ...updated[lastIdx],
                content: updated[lastIdx].content + chunk,
              };
            }
            return updated;
          });
        },
      });

      if (!receivedAnyText) {
        setMessages(nextHistory);
        setErrorKind('aiError');
        setError(t('toolStatus.aiError.message'));
        setLastFailedTurn({ prompt: content, attachments: attached });
      } else if (session?.user) {
        if (chatTool && !isCatalogFallbackId(chatTool.id)) {
          await supabase.from('usage_logs').insert({
            tool_id: chatTool.id,
            user_id: session.user.id,
          });
        }
        setUsageToday((prev) => prev + 1);
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        if (!receivedAnyText) {
          setMessages(nextHistory);
        }
      } else {
        if (!receivedAnyText) {
          setMessages(nextHistory);
        }
        const errCode = err instanceof AiClientError ? err.code ?? null : null;
        if (err instanceof AiClientError && typeof err.credit === 'number') {
          setWalletCredit(err.credit);
        }
        if (errCode === 'TOOL_DISABLED') {
          setError(null);
          setErrorKind('none');
          setLastFailedTurn(null);
          setSystemStatusOpen(true);
        } else if (errCode === 'INSUFFICIENT_CREDIT') {
          setError(null);
          setErrorKind('outOfCredits');
          setLastFailedTurn(null);
          setInsufficientCreditOpen(true);
        } else if (errCode === 'DAILY_LIMIT_REACHED') {
          setErrorKind('dailyLimit');
          setError(
            t('toolStatus.dailyLimit.message', {
              used: usageToday,
              limit: quotaState.limit ?? 0,
            })
          );
          setLastFailedTurn(null);
        } else if (errCode === 'AUTH_REQUIRED') {
          setErrorKind('custom');
          const raw = err instanceof Error ? err.message : 'Unable to reach AI service.';
          setError(formatFriendlyAiError(raw, isKm, err));
          setLastFailedTurn({ prompt: content, attachments: attached });
        } else {
          setErrorKind('aiError');
          setError(t('toolStatus.aiError.message'));
          setLastFailedTurn({ prompt: content, attachments: attached });
        }
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  }

  function stopStreaming() {
    abortRef.current?.abort();
  }

  function retryLast() {
    if (!lastFailedTurn || loading) return;
    const lastMsg = messages[messages.length - 1];
    const base =
      lastMsg && lastMsg.role === 'user' && lastMsg.content === lastFailedTurn.prompt
        ? messages.slice(0, -1)
        : messages;
    send(lastFailedTurn.prompt, lastFailedTurn.attachments, base);
  }

  function startNewChat() {
    abortRef.current?.abort();
    setMessages([]);
    setAttachments([]);
    setError(null);
    setLastFailedTurn(null);
    setEditingMsgIdx(null);
    setRevealedEditIdx(null);
    setActiveSessionId(createSessionId());
    setHistoryOpen(false);
  }

  function startEditMessage(idx: number) {
    if (loading) return;
    const target = messages[idx];
    if (!target || target.role !== 'user') return;
    setEditingMsgIdx(idx);
    setEditingMsgText(target.content);
    setRevealedEditIdx(null);
  }

  function cancelEditMessage() {
    setEditingMsgIdx(null);
    setEditingMsgText('');
  }

  function saveEditedMessage(idx: number) {
    if (loading) return;
    const target = messages[idx];
    if (!target || target.role !== 'user') return;
    const origAttachments = target.attachments ?? [];
    if (!canSaveEditedMessage(editingMsgText, origAttachments.length > 0)) return;
    const trimmed = editingMsgText.trim();
    const base = sliceConversationForEdit(messages, idx);
    setEditingMsgIdx(null);
    setEditingMsgText('');
    setRevealedEditIdx(null);
    void send(trimmed, origAttachments, base);
  }

  function startBubbleLongPress(idx: number) {
    if (loading || editingMsgIdx !== null) return;
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setRevealedEditIdx(idx);
      longPressTimerRef.current = null;
    }, LONG_PRESS_DURATION_MS);
  }

  function cancelBubbleLongPress() {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }

  function openSavedSession(saved: ChatSession) {
    abortRef.current?.abort();
    setActiveSessionId(saved.id);
    setMessages(
      saved.messages.map((m) => ({
        role: m.role,
        content: m.content,
      }))
    );
    setAttachments([]);
    setError(null);
    setLastFailedTurn(null);
    setEditingMsgIdx(null);
    setRevealedEditIdx(null);
    setHistoryOpen(false);
  }

  function handleDeleteHistoryItem(sessionId: string) {
    setHistorySessions((prev) => {
      const next = deleteChatSession(prev, sessionId);
      saveChatHistory(next);
      return next;
    });
    if (sessionId === activeSessionId) {
      setMessages([]);
      setActiveSessionId(createSessionId());
      if (session?.user?.id) {
        void clearToolMemory(session.user.id, 'ai-tutor');
      }
    }
  }

  function handleClearAllHistory() {
    clearChatHistoryStorage();
    setHistorySessions([]);
    setMessages([]);
    setHistoryOpen(false);
    if (session?.user?.id) {
      void clearToolMemory(session.user.id, 'ai-tutor');
    }
  }

  function confirmDeleteHistory() {
    if (!deleteConfirmTarget) return;
    if (deleteConfirmTarget.kind === 'single') {
      handleDeleteHistoryItem(deleteConfirmTarget.item.id);
    } else {
      handleClearAllHistory();
    }
    setDeleteConfirmTarget(null);
  }

  async function handleCopyMessage(idx: number, content: string) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMsgIdx(idx);
      setTimeout(() => setCopiedMsgIdx(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  async function appendFiles(files: File[]) {
    if (files.length === 0) return;
    const remaining = MAX_ATTACHMENTS - attachments.length;
    if (remaining <= 0) {
      setError(
        isKm
          ? `អាចភ្ជាប់ឯកសារបានច្រើនបំផុត ${MAX_ATTACHMENTS} ឯកសារប៉ុណ្ណោះ។`
          : `You can attach up to ${MAX_ATTACHMENTS} files at once.`
      );
      return;
    }

    const loaded: ChatAttachment[] = [];
    for (const file of files.slice(0, remaining)) {
      try {
        loaded.push(await readFileAsAttachment(file));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to attach file.');
      }
    }
    if (loaded.length > 0) {
      setError(null);
      setAttachments((prev) => [...prev, ...loaded]);
    }
  }

  async function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    await appendFiles(Array.from(e.dataTransfer.files ?? []));
  }

  async function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items ?? []);
    const pastedImages: File[] = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          pastedImages.push(file);
        }
      }
    }
    if (pastedImages.length > 0) {
      e.preventDefault();
      await appendFiles(pastedImages);
    }
  }

  function handleStreamScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const currentTop = el.scrollTop;
    const prevTop = lastScrollTopRef.current;
    lastScrollTopRef.current = currentTop;
    wasNearBottomRef.current = el.scrollHeight - currentTop - el.clientHeight < 140;

    if (Date.now() < programmaticScrollUntilRef.current) {
      return;
    }

    setFloatingBackVisible((vis) =>
      resolveFloatingVisibilityFromScroll({
        scrollTop: currentTop,
        prevScrollTop: prevTop,
        currentlyVisible: vis,
      })
    );
  }

  function handleStreamTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 1) {
      touchStartYRef.current = e.touches[0].clientY;
    }
  }

  function handleStreamTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length !== 1 || touchStartYRef.current === null) return;
    const currentY = e.touches[0].clientY;
    const deltaY = currentY - touchStartYRef.current;
    if (Math.abs(deltaY) < 4) return;
    const scrollTop = scrollRef.current?.scrollTop ?? 0;
    setFloatingBackVisible((vis) => resolveFloatingVisibilityFromTouch(deltaY, scrollTop, vis));
    touchStartYRef.current = currentY;
  }

  function handleStreamWheel(e: React.WheelEvent<HTMLDivElement>) {
    if (e.deltaY < -3) {
      setFloatingBackVisible(true);
    } else if (e.deltaY > 8 && (scrollRef.current?.scrollTop ?? 0) > 24) {
      setFloatingBackVisible(false);
    }
  }

  return (
    <div
      ref={workspaceRef}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`fixed inset-x-0 top-[calc(3.5rem+env(safe-area-inset-top,0px))] md:static md:mt-[calc(4rem+env(safe-area-inset-top,0px))] flex flex-col h-[calc(100dvh-3.5rem-env(safe-area-inset-top,0px))] md:h-[calc(100dvh-4rem-env(safe-area-inset-top,0px))] bg-transparent overflow-hidden transition-colors ${
        isDragging ? 'bg-brand-50/40 dark:bg-brand-950/20' : ''
      }`}
    >
      <FloatingWorkspaceBar
        visible={floatingBackVisible && !keyboardOpen}
        onBack={() => {
          const histIdx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
          if (histIdx > 0) {
            navigate(-1);
          } else {
            navigate('/');
          }
        }}
        backLabel={isKm ? 'ត្រឡប់' : 'Back'}
        backAriaLabel={isKm ? 'ត្រឡប់ក្រោយ' : 'Go back'}
        rightActions={
          <>
            {effectivePlan.is_pro &&
              session?.user &&
              !hasAssistantBypass &&
              assistantTrialInfo.trialLimit > 0 &&
              (walletCredit === null || walletCredit < effectivePlan.creditCost) && (
                <span
                  data-testid="assistant-trial-badge"
                  className={`inline-flex items-center gap-1 rounded-full px-2 h-6 text-[11px] font-semibold border tabular-nums ${
                    assistantTrialInfo.hasFreeTrialAvailable
                      ? 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800'
                      : 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
                  }`}
                >
                  {assistantTrialInfo.hasFreeTrialAvailable
                    ? isKm
                      ? `សាកល្បង ${assistantTrialInfo.remainingTrials}/${assistantTrialInfo.trialLimit}`
                      : `Trial ${assistantTrialInfo.remainingTrials}/${assistantTrialInfo.trialLimit}`
                    : isKm
                      ? 'អស់សិទ្ធិសាកល្បង'
                      : 'Trial used'}
                </span>
              )}
            <button
              type="button"
              data-testid="assistant-history-btn"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center gap-1 rounded-full px-2 h-6 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              aria-label={t('chat.history')}
            >
              <History className="w-3 h-3" />
              <span>{t('chat.history')}</span>
              {historySessions.length > 0 && (
                <span className="rounded-full bg-brand-100 dark:bg-brand-900/60 text-brand-700 dark:text-brand-300 px-1.5 py-0 text-[10px] font-bold tabular-nums">
                  {historySessions.length}
                </span>
              )}
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={startNewChat}
                className="inline-flex items-center gap-1 rounded-full px-2.5 h-6 text-[11px] font-medium bg-brand-600 text-white hover:bg-brand-700 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>{t('chat.newChat')}</span>
              </button>
            )}
          </>
        }
      />

      {/* Centered Gemini-Style Conversation Stream */}
      <div
        ref={scrollRef}
        onScroll={handleStreamScroll}
        onTouchStart={handleStreamTouchStart}
        onTouchMove={handleStreamTouchMove}
        onTouchEnd={() => {
          touchStartYRef.current = null;
        }}
        onWheel={handleStreamWheel}
        className="flex-1 min-h-0 min-w-0 w-full overflow-y-auto overflow-x-hidden overscroll-y-contain"
      >
        <div className="w-full min-w-0 max-w-3xl mx-auto px-3.5 sm:px-4 pt-14 sm:pt-14 pb-5 sm:pb-10 space-y-5 sm:space-y-7">
          {messages.length === 0 && (
            <div className="py-2 sm:py-8">
              <div className="flex flex-col items-center text-center mb-5 sm:mb-8">
                <div className="grid place-items-center w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-brand-500 to-accent-500 text-white shadow-soft mb-3 sm:mb-4">
                  <Sparkles className="w-6 h-6 sm:w-7 sm:h-7" />
                </div>
                <h2 className="text-xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                  {isKm ? 'តើខ្ញុំអាចជួយអ្វីអ្នកបានថ្ងៃនេះ?' : 'How can I help you today?'}
                </h2>
                <p className="text-sm sm:text-base text-slate-500 dark:text-slate-400 mt-1.5 sm:mt-2 max-w-xl leading-relaxed">
                  {isKm
                    ? 'សួរជាភាសាខ្មែរ ឬអង់គ្លេស សរសេរកូដមានពណ៌ និងដំណើរការផ្ទាល់ ឬ Paste / ភ្ជាប់រូបភាព និងឯកសារ PDF។'
                    : 'Ask in Khmer or English, generate live-previewable code, or paste / attach images and PDFs.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send(s)}
                    className="group text-left rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white/80 dark:bg-slate-900/50 p-4 text-sm text-slate-700 dark:text-slate-200 hover:border-brand-500/50 hover:bg-brand-50/40 dark:hover:bg-brand-950/25 transition-all"
                  >
                    <div className="flex items-start gap-2.5">
                      <Sparkles className="w-4 h-4 text-brand-500 shrink-0 mt-0.5 opacity-80 group-hover:opacity-100" />
                      <span className="leading-relaxed">{s}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => {
            const isEmptyStreamingBubble =
              loading && i === messages.length - 1 && m.role === 'assistant' && !m.content;

            if (m.role === 'user') {
              const isEditingThis = editingMsgIdx === i;
              const isMobileRevealed = revealedEditIdx === i;
              return (
                <div key={i} className="group scroll-mt-24 flex flex-col items-end min-w-0 w-full gap-1.5">
                  {isEditingThis ? (
                    <div className="w-full max-w-[92%] sm:max-w-[78%] rounded-2xl border border-brand-400 dark:border-brand-600 bg-white dark:bg-slate-900 p-3 shadow-lg space-y-2.5">
                      <textarea
                        rows={3}
                        autoFocus
                        value={editingMsgText}
                        onChange={(e) => setEditingMsgText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            saveEditedMessage(i);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEditMessage();
                          }
                        }}
                        aria-label={isKm ? 'កែប្រែសាររបស់អ្នក' : 'Edit your message'}
                        className="w-full resize-none rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500/40 leading-relaxed"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={cancelEditMessage}
                          className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                        >
                          {isKm ? 'បោះបង់' : 'Cancel'}
                        </button>
                        <button
                          type="button"
                          disabled={!canSaveEditedMessage(editingMsgText, (m.attachments?.length ?? 0) > 0)}
                          onClick={() => saveEditedMessage(i)}
                          className="rounded-lg px-3.5 py-1.5 text-xs font-semibold bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50 transition"
                        >
                          {isKm ? 'រក្សាទុក និងផ្ញើឡើងវិញ' : 'Save & Resend'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div
                        onTouchStart={() => startBubbleLongPress(i)}
                        onTouchMove={cancelBubbleLongPress}
                        onTouchEnd={cancelBubbleLongPress}
                        onTouchCancel={cancelBubbleLongPress}
                        className="max-w-[90%] sm:max-w-[76%] min-w-0 rounded-2xl rounded-tr-sm px-3.5 sm:px-4 py-3 text-sm bg-brand-600 text-white shadow-soft space-y-2.5 [overflow-wrap:anywhere] select-text"
                      >
                        {m.attachments && m.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {m.attachments.map((att) => (
                              <div
                                key={att.id}
                                className="flex items-center gap-2 rounded-xl bg-white/15 px-2.5 py-1.5 text-xs text-white"
                              >
                                {att.kind === 'image' && att.previewUrl ? (
                                  <img
                                    src={att.previewUrl}
                                    alt={att.name}
                                    className="w-11 h-11 rounded-lg object-cover shrink-0"
                                  />
                                ) : att.kind === 'image' ? (
                                  <ImageIcon className="w-4 h-4 shrink-0" />
                                ) : (
                                  <FileText className="w-4 h-4 shrink-0" />
                                )}
                                <div className="min-w-0 max-w-[160px]">
                                  <div className="truncate font-medium">{att.name}</div>
                                  <div className="text-[11px] text-white/80 tabular-nums">
                                    {formatFileSize(att.size)}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        {m.content && (
                          <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                        )}
                      </div>

                      {!loading && (
                        <div
                          className={`items-center gap-1 transition-all duration-150 ${
                            isMobileRevealed
                              ? 'flex opacity-100 pointer-events-auto translate-y-0'
                              : 'hidden md:flex md:opacity-0 md:pointer-events-none md:group-hover:opacity-100 md:group-hover:pointer-events-auto md:focus-within:opacity-100 md:focus-within:pointer-events-auto'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => startEditMessage(i)}
                            aria-label={isKm ? 'កែប្រែសារ' : 'Edit message'}
                            className="inline-flex items-center gap-1 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-brand-600 dark:hover:text-brand-400 shadow-sm transition"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>{isKm ? 'កែសារ' : 'Edit'}</span>
                          </button>
                          {isMobileRevealed && (
                            <button
                              type="button"
                              onClick={() => setRevealedEditIdx(null)}
                              aria-label={isKm ? 'បិទ' : 'Dismiss'}
                              className="inline-flex items-center justify-center w-6 h-6 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 text-xs shadow-sm"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            }

            return (
              <div key={i} className="scroll-mt-24 flex flex-col sm:flex-row items-stretch sm:items-start gap-1.5 sm:gap-3.5 min-w-0 w-full">
                <div className="sm:hidden flex items-center gap-1.5 text-[11px] font-bold text-brand-600 dark:text-brand-400">
                  <span className="grid place-items-center w-5 h-5 rounded-full bg-gradient-to-br from-brand-500/15 to-accent-500/15 shrink-0">
                    <Sparkles className="w-3 h-3" />
                  </span>
                  <span>AI</span>
                </div>
                <div className="hidden sm:grid place-items-center w-8 h-8 rounded-full bg-gradient-to-br from-brand-500/15 to-accent-500/15 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5">
                  <Sparkles className="w-4 h-4" />
                </div>

                <div className="flex-1 min-w-0 w-full max-w-full overflow-hidden">
                  {isEmptyStreamingBubble ? (
                    <div className="flex gap-1.5 py-2.5" aria-label="AI is typing">
                      <span className="w-2 h-2 rounded-full bg-brand-400 animate-bounce" style={{ animationDelay: '0ms' }} />
                      <span className="w-2 h-2 rounded-full bg-brand-400 animate-bounce" style={{ animationDelay: '150ms' }} />
                      <span className="w-2 h-2 rounded-full bg-brand-400 animate-bounce" style={{ animationDelay: '300ms' }} />
                    </div>
                  ) : (
                    <>
                      <FormattedMessage content={m.content} />
                      {!(loading && i === messages.length - 1) && (
                        <div className="flex items-center gap-2 mt-2.5">
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(i, m.content)}
                            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
                            aria-label={isKm ? 'ចម្លងចម្លើយ' : 'Copy reply'}
                          >
                            {copiedMsgIdx === i ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  {isKm ? 'បានចម្លង' : 'Copied'}
                                </span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>{isKm ? 'ចម្លងចម្លើយ' : 'Copy'}</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}

          {error && (
            <div
              role="alert"
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-rose-300/70 dark:border-rose-500/30 bg-rose-50/90 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-700 dark:text-rose-200"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <div className="space-y-0.5 leading-relaxed">
                  {errorKind === 'dailyLimit' ? (
                    <>
                      <p className="font-bold text-rose-800 dark:text-rose-100">
                        {t('toolStatus.dailyLimit.title')}
                      </p>
                      <p>
                        {t('toolStatus.dailyLimit.message', {
                          used: usageToday,
                          limit: quotaState.limit ?? 0,
                        })}
                      </p>
                    </>
                  ) : errorKind === 'outOfCredits' ? (
                    <>
                      <p className="font-bold text-rose-800 dark:text-rose-100">
                        {t('toolStatus.outOfCredits.title')}
                      </p>
                      <p>{t('toolStatus.outOfCredits.message')}</p>
                    </>
                  ) : errorKind === 'aiError' ? (
                    <>
                      <p className="font-bold text-rose-800 dark:text-rose-100">
                        {t('toolStatus.aiError.title')}
                      </p>
                      <p>{t('toolStatus.aiError.message')}</p>
                    </>
                  ) : (
                    <span>{error}</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                {errorKind === 'dailyLimit' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setErrorKind('none');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-200 hover:bg-rose-100/70 dark:hover:bg-rose-900/40 shrink-0 whitespace-nowrap"
                    >
                      {t('toolStatus.dailyLimit.ok')}
                    </button>
                    <Link
                      to="/dashboard"
                      className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 shrink-0 whitespace-nowrap"
                    >
                      {t('toolStatus.dailyLimit.viewLimits')}
                    </Link>
                  </>
                ) : errorKind === 'outOfCredits' ? (
                  <>
                    <Link
                      to="/dashboard?tab=topup"
                      className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-amber-500 text-white hover:bg-amber-600 shrink-0 whitespace-nowrap"
                    >
                      {t('toolStatus.outOfCredits.topUp')}
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setErrorKind('none');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-200 hover:bg-rose-100/70 dark:hover:bg-rose-900/40 shrink-0 whitespace-nowrap"
                    >
                      {t('toolStatus.outOfCredits.close')}
                    </button>
                  </>
                ) : (
                  <>
                    {lastFailedTurn && !loading && (
                      <button
                        type="button"
                        onClick={retryLast}
                        className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 shrink-0 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {t('toolStatus.aiError.retry')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setErrorKind('none');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-200 hover:bg-rose-100/70 dark:hover:bg-rose-900/40 shrink-0 whitespace-nowrap"
                    >
                      {t('toolStatus.aiError.close')}
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Floating EDU Bottom Composer */}
      <div className="shrink-0 bg-white/95 dark:bg-slate-950/95 border-t border-slate-200/70 dark:border-slate-800/70 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom,0px))] sm:pb-3.5 px-3.5 sm:px-4">
        <div className="max-w-3xl mx-auto">
          {quotaState.hasConfiguredLimit && quotaState.reachedLimit && !isAssistantBlockedByAdmin && (quotaState.limit ?? 0) > 0 && !limitBannerDismissed && (
            <div className="mb-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/40 px-4 py-2.5 text-xs sm:text-sm">
              <div className="space-y-0.5">
                <p className="font-bold text-rose-800 dark:text-rose-100">
                  {t('toolStatus.dailyLimit.title')}
                </p>
                <p className="text-rose-700 dark:text-rose-200 font-medium">
                  {t('toolStatus.dailyLimit.message', {
                    used: usageToday,
                    limit: quotaState.limit ?? 0,
                  })}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                <button
                  type="button"
                  onClick={() => setLimitBannerDismissed(true)}
                  className="btn-outline !py-1.5 !px-3 text-xs whitespace-nowrap shrink-0"
                >
                  {t('toolStatus.dailyLimit.ok')}
                </button>
                <Link
                  to="/dashboard"
                  className="btn-primary !py-1.5 !px-3.5 text-xs whitespace-nowrap shrink-0"
                >
                  {t('toolStatus.dailyLimit.viewLimits')}
                </Link>
              </div>
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
            className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-glass px-3.5 pt-3 pb-2.5 transition-shadow focus-within:ring-2 focus-within:ring-brand-500/40"
          >
            <AttachmentPreviewList
              attachments={attachments}
              onRemove={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
              isKm={isKm}
            />

            <label htmlFor="assistant-chat-input" className="sr-only">
              {isKm ? 'សាររបស់អ្នក' : 'Your message'}
            </label>
            <textarea
              ref={textareaRef}
              id="assistant-chat-input"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onFocus={() => {
                if (typeof window !== 'undefined' && window.scrollY > 0) {
                  window.scrollTo(0, 0);
                }
                window.setTimeout(() => {
                  const el = scrollRef.current;
                  if (!el) return;
                  if (el.scrollHeight - el.scrollTop - el.clientHeight < 180) {
                    el.scrollTop = el.scrollHeight;
                  }
                }, 140);
              }}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
              placeholder={
                isKm
                  ? 'សួរ Paste រូបភាព (Ctrl+V) ឬភ្ជាប់ឯកសារនៅទីនេះ...'
                  : session
                    ? 'Ask anything, paste an image (Ctrl+V), or drop a PDF...'
                    : 'Ask a question, paste an image, or attach a PDF...'
              }
              className="w-full resize-none bg-transparent px-1.5 py-1 text-sm sm:text-[15px] text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none min-h-[2.25rem] max-h-40 leading-relaxed"
            />

            <div className="flex items-center justify-between gap-2 pt-1.5 mt-1 border-t border-slate-100 dark:border-slate-800/80">
              <div className="flex items-center gap-1.5">
                <AttachmentTriggerButton
                  variant="composer"
                  disabled={loading}
                  count={attachments.length}
                  onFilesAdded={(items) => {
                    setError(null);
                    setAttachments((prev) => [...prev, ...items]);
                  }}
                  onError={(msg) => setError(msg)}
                  isKm={isKm}
                />
                <CameraCaptureButton
                  variant="composer"
                  disabled={loading}
                  count={attachments.length}
                  onCapture={(items) => {
                    setError(null);
                    setAttachments((prev) => [...prev, ...items]);
                  }}
                  onError={(msg) => setError(msg)}
                  isKm={isKm}
                />
                <VoiceInputButton
                  disabled={loading}
                  isKm={isKm}
                  onAppendTranscript={(spoken) =>
                    setInput((prev) => (prev.trim() ? `${prev.trimEnd()} ${spoken}` : spoken))
                  }
                  onError={(msg) => setError(msg)}
                />
                <span className="text-xs text-slate-400 hidden sm:inline">
                  {isKm ? 'Enter ផ្ញើ · Shift+Enter ចុះបន្ទាត់' : 'Enter to send · Shift+Enter for new line'}
                </span>
              </div>

              {loading ? (
                <button
                  type="button"
                  onClick={stopStreaming}
                  aria-label={isKm ? 'បញ្ឈប់ការឆ្លើយ' : 'Stop generating'}
                  className="grid place-items-center w-9 h-9 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-300 dark:hover:bg-slate-700 transition-colors shrink-0"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim() && attachments.length === 0}
                  aria-label={isKm ? 'ផ្ញើសារ' : 'Send message'}
                  className="grid place-items-center w-9 h-9 rounded-full bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-40 disabled:pointer-events-none transition-colors shadow-sm shrink-0"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              )}
            </div>
          </form>
        </div>
      </div>

      {/* Conversation History Drawer / Modal */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex justify-end"
          onClick={() => setHistoryOpen(false)}
        >
          <div
            role="dialog"
            aria-label={t('chat.history')}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t('chat.history')}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {historySessions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDeleteConfirmTarget({ kind: 'all' })}
                    className="rounded-lg px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    {t('chat.clearHistory')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  aria-label={isKm ? 'បិទ' : 'Close'}
                  className="grid place-items-center w-8 h-8 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              <button
                type="button"
                onClick={startNewChat}
                className="w-full flex items-center justify-center gap-2 rounded-xl border border-dashed border-brand-400/70 bg-brand-50/40 dark:bg-brand-950/25 px-4 py-2.5 text-xs font-semibold text-brand-700 dark:text-brand-300 hover:bg-brand-50 dark:hover:bg-brand-950/40 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>{t('chat.newChat')}</span>
              </button>

              {historySessions.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t('chat.noHistory')}
                </div>
              ) : (
                historySessions.map((item) => {
                  const isActive = item.id === activeSessionId && messages.length > 0;
                  return (
                    <div
                      key={item.id}
                      className={`group flex items-start justify-between gap-2 rounded-2xl border p-3 transition-colors ${
                        isActive
                          ? 'border-brand-500 bg-brand-50/50 dark:bg-brand-950/30'
                          : 'border-slate-200/80 dark:border-slate-800 hover:border-brand-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openSavedSession(item)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                          {item.messages.length}{' '}
                          {isKm ? 'សារ' : item.messages.length === 1 ? 'message' : 'messages'} ·{' '}
                          {new Date(item.updatedAt).toLocaleDateString()}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDeleteConfirmTarget({ kind: 'single', item })}
                        aria-label={`${t('chat.deleteHistory')} ${item.title}`}
                        className="grid place-items-center w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {deleteConfirmTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="assistant-delete-confirm-title"
          data-testid="assistant-delete-confirm-modal"
          onClick={() => setDeleteConfirmTarget(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 grid place-items-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="assistant-delete-confirm-title"
                  className="text-base font-extrabold text-slate-900 dark:text-slate-100"
                >
                  {deleteConfirmTarget.kind === 'all'
                    ? isKm
                      ? 'បញ្ជាក់ការលុបប្រវត្តិទាំងអស់?'
                      : 'Clear All Chat History?'
                    : isKm
                      ? 'ប្រយ័ត្នការច្រឡំលុប! បញ្ជាក់ការលុប?'
                      : 'Confirm Delete Conversation?'}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  {deleteConfirmTarget.kind === 'all'
                    ? isKm
                      ? 'ការសន្ទនាដែលបានរក្សាទុកទាំងអស់នឹងត្រូវលុបចេញពីឧបករណ៍ និងគណនីរបស់អ្នកជាអចិន្ត្រៃយ៍។'
                      : 'All saved conversations in your history and synced account memory will be permanently removed.'
                    : isKm
                      ? `តើអ្នកពិតជាចង់លុប "${deleteConfirmTarget.item.title}" មែនទេ? សកម្មភាពនេះមិនអាចត្រឡប់វិញបានទេ។`
                      : `Are you sure you want to delete "${deleteConfirmTarget.item.title}"? This action cannot be undone.`}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteConfirmTarget(null)}
                className="btn-outline !py-2 !px-4 text-xs"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="button"
                data-testid="assistant-confirm-delete-btn"
                onClick={confirmDeleteHistory}
                className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold !py-2 !px-4 text-xs inline-flex items-center gap-1.5 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {isKm ? 'បញ្ជាក់ការលុប' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      <ToolSystemStatusModal
        open={systemStatusOpen}
        toolName={t('nav.aiTutor')}
        isKm={isKm}
        onClose={() => setSystemStatusOpen(false)}
      />

      <InsufficientCreditModal
        open={insufficientCreditOpen}
        toolName={t('nav.aiTutor')}
        requiredCredits={effectivePlan.creditCost}
        currentCredits={walletCredit ?? 0}
        creditPerUsd={walletCreditPerUsd}
        isKm={isKm}
        onClose={() => setInsufficientCreditOpen(false)}
        onTopUp={() => {
          setInsufficientCreditOpen(false);
          navigate('/dashboard?tab=topup');
        }}
      />
    </div>
  );
}
