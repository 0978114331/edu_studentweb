import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowUp,
  Check,
  Copy,
  Download,
  FileText,
  Heart,
  History,
  Image as ImageIcon,
  Info,
  Pencil,
  Presentation,
  RotateCcw,
  ShoppingCart,
  Sparkles,
  Square,
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { AITool, Purchase } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import { getToolIcon } from '@/data/catalog';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import {
  AiClientError,
  generateAiImage,
  streamAssistantChat,
  transcribeVoiceAudio,
  type AiChatMessage,
  type WalletUpdateDetail,
} from '@/lib/aiClient';
import { fetchWalletMe } from '@/lib/walletApi';
import {
  blobToBase64,
  chunkAudioBlobForTranscription,
  MAX_VOICE_FILE_BYTES,
} from '@/lib/audioChunker';
import { appendLiveTranscriptSegment } from '@/lib/audioFocusDsp';
import { createUnlockedAudioContext, startLivePcmChunkCapture } from '@/lib/liveAudioPcmStreamer';
import {
  formatFileSize,
  MAX_ATTACHMENTS,
  readFileAsAttachment,
  type ChatAttachment,
} from '@/lib/fileAttachments';
import {
  exportMarkdownAsPdf,
  exportPresentationPdf,
  parsePresentationSlides,
} from '@/lib/pdfExport';
import { downloadDocxDocument } from '@/lib/wordExport';
import { getEffectiveDailyQuota, isProActive } from '@/lib/subscriptionEngine';
import { useToolPermissions } from '@/lib/useToolPermissions';
import { formatFriendlyAiError, getToolStarterPrompts } from '@/lib/toolPrompts';
import { translateTool } from '@/lib/i18nCatalog';
import {
  formatSpeechErrorMessage,
  isMobileSpeechDevice,
  normalizeAudioMimeType,
  startLiveSpeechStream,
} from '@/lib/speechRecognition';
import { mergeAudioBlobsToWav } from '@/lib/audioStitcher';
import {
  createVoiceSessionId,
  deleteVoiceRecordingFromHistory,
  listVoiceRecordingHistory,
  loadVoiceRecordingById,
  saveVoiceRecordingToHistory,
  type VoiceRecordingMeta,
} from '@/lib/voiceHistoryStore';
import {
  buildVoiceDocumentMarkdown,
  clearVoiceDraft,
  createDefaultVoiceDraft,
  loadVoiceDraft,
  saveVoiceDraft,
  type VoiceDraftState,
  type VoiceLanguageMode,
} from '@/lib/voiceReportParser';
import { findFallbackCatalogToolBySlug, isCatalogFallbackId } from '@/lib/toolCatalogSync';
import {
  resolveFloatingVisibilityFromScroll,
  resolveFloatingVisibilityFromTouch,
} from '@/lib/floatingHeader';
import {
  LONG_PRESS_DURATION_MS,
  canSaveEditedMessage,
  sliceConversationForEdit,
} from '@/lib/chatMessageEdit';
import { downloadImageFile } from '@/lib/downloadImage';
import {
  cleanBilingualTranscript,
  detectTranscriptLanguage,
  formatReportTimestamp,
} from '@/lib/transcriptClean';
import {
  clearToolMemory,
  compressImageForMemory,
  listAccountToolMemories,
  loadToolMemory,
  saveToolMemory,
  type AccountToolMemorySummary,
  type StoredMemoryMessage,
} from '@/lib/userMemory';
import { useVisualViewportHeight } from '@/lib/useVisualViewportHeight';
import FormattedMessage from '@/components/FormattedMessage';
import { AttachmentPreviewList, AttachmentTriggerButton } from '@/components/AttachmentBar';
import CameraCaptureButton from '@/components/CameraCaptureButton';
import FloatingWorkspaceBar from '@/components/FloatingWorkspaceBar';
import ImageSaveModal from '@/components/ImageSaveModal';
import VoiceInputButton from '@/components/VoiceInputButton';
import VoiceReportWorkspace, { VoiceDeleteConfirmModal } from '@/components/VoiceReportWorkspace';
import PaymentModal from '@/components/PaymentModal';
import ToolSystemStatusModal from '@/components/ToolSystemStatusModal';
import InsufficientCreditModal from '@/components/InsufficientCreditModal';

interface ToolChatMessage {
  role: 'user' | 'assistant';
  content: string;
  attachments?: ChatAttachment[];
  imageUrl?: string;
  engine?: string;
  model?: string;
  enginesUsed?: string[];
}

const IMAGE_ASPECT_OPTIONS: Array<{
  id: '1024x1024' | '1536x1024' | '1024x1536';
  labelEn: string;
  labelKm: string;
}> = [
  { id: '1024x1024', labelEn: '1:1 Square', labelKm: '1:1 ការ៉េ' },
  { id: '1536x1024', labelEn: '16:9 Wide', labelKm: '16:9 ទូលាយ' },
  { id: '1024x1536', labelEn: '3:4 Portrait', labelKm: '3:4 បញ្ឈរ' },
];

const IMAGE_STYLE_OPTIONS = [
  { id: 'photorealistic', labelEn: 'Photorealistic', labelKm: 'រូបភាពប្រាកដនិយម', hint: 'cinematic lighting, high detail photography' },
  { id: 'digital-art', labelEn: 'Digital Art', labelKm: 'សិល្បៈឌីជីថល', hint: 'polished modern digital illustration' },
  { id: 'minimal-logo', labelEn: 'Minimal Logo', labelKm: 'ឡូហ្គោទំនើប', hint: 'clean flat vector brand mark on neutral background' },
  { id: 'diagram', labelEn: 'Study Diagram', labelKm: 'ដ្យាក្រាមមេរៀន', hint: 'clear educational textbook diagram, crisp labels' },
];

const MATH_QUICK_SYMBOLS = ['²', '√(', '∫', 'π', '÷', '×', '±', '≥', '→'];

export default function ToolDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { session, profile } = useAuth();
  const { t, lang } = useLang();
  const isKm = lang === 'km';
  const { canAccessTool, getQuotaParamsForTool, getProTrialInfoForTool, resolveToolPlan } =
    useToolPermissions();

  const [tool, setTool] = useState<AITool | null>(null);
  const [loading, setLoading] = useState(true);
  const [isFavorite, setIsFavorite] = useState(false);
  const [usageToday, setUsageToday] = useState(0);
  const [hasPurchased, setHasPurchased] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [systemStatusOpen, setSystemStatusOpen] = useState(false);
  const [insufficientCreditOpen, setInsufficientCreditOpen] = useState(false);

  const [messages, setMessages] = useState<ToolChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<
    'none' | 'dailyLimit' | 'outOfCredits' | 'aiError' | 'custom'
  >('none');
  const [limitBannerDismissed, setLimitBannerDismissed] = useState(false);
  const [walletCredit, setWalletCredit] = useState<number | null>(null);
  const [walletCreditPerUsd, setWalletCreditPerUsd] = useState<number>(20);
  const [walletUnlockedTools, setWalletUnlockedTools] = useState<string[]>([]);
  const [walletTrialUsage, setWalletTrialUsage] = useState<Record<string, number>>({});
  const [lastFailedTurn, setLastFailedTurn] = useState<{
    prompt: string;
    attachments: ChatAttachment[];
  } | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [imageSize, setImageSize] = useState<'1024x1024' | '1536x1024' | '1024x1536'>('1024x1024');
  const [imageStyle, setImageStyle] = useState<string>('photorealistic');
  const [exportingPdfIdx, setExportingPdfIdx] = useState<number | null>(null);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voiceProcessing, setVoiceProcessing] = useState(false);
  const [voiceProgressText, setVoiceProgressText] = useState<string | null>(null);
  const [voiceDraft, setVoiceDraft] = useState<VoiceDraftState>(() => createDefaultVoiceDraft(isKm));
  const [interimTranscript, setInterimTranscript] = useState('');
  const [autoSaveState, setAutoSaveState] = useState<'saved' | 'saving'>('saved');
  const [voiceDraftHydrated, setVoiceDraftHydrated] = useState(false);
  const [savedAudioUrl, setSavedAudioUrl] = useState<string | null>(null);
  const [savedAudioName, setSavedAudioName] = useState<string | null>(null);
  const [voiceExportingPdf, setVoiceExportingPdf] = useState(false);
  const [activeMicStream, setActiveMicStream] = useState<MediaStream | null>(null);
  const [activeMicAnalyser, setActiveMicAnalyser] = useState<AnalyserNode | null>(null);
  const [liveChunkStreaming, setLiveChunkStreaming] = useState(false);
  const [voiceHistory, setVoiceHistory] = useState<VoiceRecordingMeta[]>([]);
  const [voiceDeleteTarget, setVoiceDeleteTarget] = useState<
    null | { kind: 'active' } | { kind: 'history'; item: VoiceRecordingMeta }
  >(null);
  const [voiceStatusBanner, setVoiceStatusBanner] = useState<{
    type: 'success' | 'info';
    message: string;
  } | null>(null);
  const [floatingBarVisible, setFloatingBarVisible] = useState(true);
  const [editingMsgIdx, setEditingMsgIdx] = useState<number | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [revealedEditIdx, setRevealedEditIdx] = useState<number | null>(null);
  const [memoryHydratedKey, setMemoryHydratedKey] = useState<string | null>(null);
  const [savePreviewModal, setSavePreviewModal] = useState<{ url: string; filename: string } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [accountMemories, setAccountMemories] = useState<AccountToolMemorySummary[]>([]);
  const [clearConfirmTarget, setClearConfirmTarget] = useState<
    null | { kind: 'current' } | { kind: 'memory'; toolSlug: string; title: string }
  >(null);

  const workspaceRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wasNearBottomRef = useRef(true);
  const { topPx, heightPx, keyboardOpen } = useVisualViewportHeight(64, 56);
  const abortRef = useRef<AbortController | null>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const liveStreamStopRef = useRef<(() => void) | null>(null);
  const livePcmStopRef = useRef<(() => Promise<Blob | null>) | null>(null);
  const livePcmQueueRef = useRef<Blob[]>([]);
  const livePcmDrainingRef = useRef(false);
  const livePcmErrorCountRef = useRef(0);
  const liveTranscribeAbortRef = useRef<AbortController | null>(null);
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveWsReadyRef = useRef(false);
  const liveWsPingRef = useRef<number | null>(null);
  const liveWsCloseTimerRef = useRef<number | null>(null);
  const liveWsHandshakeTimerRef = useRef<number | null>(null);
  const interimTranscriptRef = useRef('');
  const webSpeechBrokenRef = useRef(false);
  const lastWebSpeechResultAtRef = useRef(0);
  const voiceDraftRef = useRef<VoiceDraftState>(voiceDraft);
  const voiceHistoryRef = useRef<VoiceRecordingMeta[]>(voiceHistory);
  const savedAudioUrlRef = useRef<string | null>(null);
  const savedAudioBlobRef = useRef<Blob | null>(null);
  const discardingRecordingRef = useRef(false);
  const statusBannerTimerRef = useRef<number | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const programmaticScrollUntilRef = useRef(0);
  const skipNextVoiceSaveRef = useRef(false);

  voiceDraftRef.current = voiceDraft;
  voiceHistoryRef.current = voiceHistory;
  interimTranscriptRef.current = interimTranscript;

  useEffect(() => {
    if (!slug) return;
    if (slug === 'photo-studio') {
      navigate('/photo-studio', { replace: true });
      return;
    }
    if (slug === 'ai-resume-builder') {
      navigate('/cv-builder', { replace: true });
      return;
    }
    abortRef.current?.abort();
    setLoading(true);
    setMessages([]);
    setMemoryHydratedKey(null);
    setInput('');
    setAttachments([]);
    setError(null);
    setLastFailedTurn(null);
    setShowInfo(false);
    setEditingMsgIdx(null);
    setRevealedEditIdx(null);

    const fetchToolRecord = () => {
      supabase
        .from('ai_tools')
        .select('*')
        .eq('slug', slug)
        .maybeSingle()
        .then(({ data }) => {
          const resolved = (data as AITool | null) ?? findFallbackCatalogToolBySlug(slug);
          setTool(resolved);
          setLoading(false);
        });
    };

    fetchToolRecord();
    window.addEventListener('edu-tool-settings-updated', fetchToolRecord);
    window.addEventListener('edu-site-content-updated', fetchToolRecord);
    return () => {
      window.removeEventListener('edu-tool-settings-updated', fetchToolRecord);
      window.removeEventListener('edu-site-content-updated', fetchToolRecord);
    };
  }, [slug, navigate]);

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
          // Leave existing balance readout intact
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

  // Restore persistent per-account, per-tool memory across devices & logins
  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !slug || slug === 'photo-studio') {
      setMemoryHydratedKey(null);
      return;
    }
    const key = `${userId}:${slug}`;
    let cancelled = false;
    loadToolMemory(userId, slug).then((stored) => {
      if (cancelled) return;
      if (stored.length > 0) {
        setMessages((prev) =>
          prev.length > 0
            ? prev
            : stored.map((m) => ({
                role: m.role,
                content: m.content,
                imageUrl: m.imageUrl,
                engine: m.engine,
                model: m.model,
              }))
        );
      }
      setMemoryHydratedKey(key);
    });
    return () => {
      cancelled = true;
    };
  }, [session?.user?.id, slug]);

  // Hydrate Auto-Saved AI Voice Assistant draft + persistent Recording History
  useEffect(() => {
    if (slug !== 'ai-voice-report') {
      setVoiceDraftHydrated(false);
      return;
    }
    let cancelled = false;
    const userScope = session?.user?.id || 'guest';
    const stored =
      loadVoiceDraft(session?.user?.id) ??
      (session?.user?.id ? loadVoiceDraft('guest') : null);
    skipNextVoiceSaveRef.current = true;
    const initialDraft = stored ?? createDefaultVoiceDraft(isKm);
    setVoiceDraft(initialDraft);
    setVoiceSeconds(initialDraft.audioDurationSeconds || 0);
    setAutoSaveState('saved');
    setVoiceDraftHydrated(true);

    void listVoiceRecordingHistory(userScope).then((items) => {
      if (!cancelled) setVoiceHistory(items);
    });

    if (initialDraft.sessionId) {
      void loadVoiceRecordingById(initialDraft.sessionId).then((rec) => {
        if (cancelled || !rec) return;
        if (rec.audioBlob && rec.audioBlob.size > 0) {
          savedAudioBlobRef.current = rec.audioBlob;
          if (savedAudioUrlRef.current) {
            URL.revokeObjectURL(savedAudioUrlRef.current);
          }
          const url = URL.createObjectURL(rec.audioBlob);
          savedAudioUrlRef.current = url;
          setSavedAudioUrl(url);
          setSavedAudioName(rec.audioFileName || 'meeting-recording.wav');
          setVoiceSeconds(rec.audioDurationSeconds || initialDraft.audioDurationSeconds || 0);
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [slug, session?.user?.id, isKm]);

  // Auto-save Voice Assistant workspace changes continuously (and sync active history record)
  useEffect(() => {
    if (slug !== 'ai-voice-report' || !voiceDraftHydrated) return;
    if (skipNextVoiceSaveRef.current) {
      skipNextVoiceSaveRef.current = false;
      return;
    }
    setAutoSaveState('saving');
    const timer = window.setTimeout(() => {
      saveVoiceDraft(voiceDraft, session?.user?.id);
      const userScope = session?.user?.id || 'guest';
      const hasContent =
        Boolean(voiceDraft.transcript.trim()) ||
        Boolean(voiceDraft.reportMarkdown.trim()) ||
        Boolean(savedAudioBlobRef.current);
      if (hasContent && !voiceRecording) {
        const sid = voiceDraft.sessionId || createVoiceSessionId();
        const existing = voiceHistoryRef.current.find((h) => h.id === sid);
        if (!voiceDraft.sessionId) {
          skipNextVoiceSaveRef.current = true;
          setVoiceDraft((prev) => (prev.sessionId ? prev : { ...prev, sessionId: sid }));
        }
        saveVoiceDraft({ ...voiceDraft, sessionId: sid }, session?.user?.id);
        void saveVoiceRecordingToHistory({
          id: sid,
          userId: userScope,
          docTitle: voiceDraft.docTitle,
          participants: voiceDraft.participants,
          timestampLabel: voiceDraft.timestampLabel,
          voiceLang: voiceDraft.voiceLang,
          transcript: voiceDraft.transcript,
          reportMarkdown: voiceDraft.reportMarkdown,
          audioDurationSeconds: voiceDraft.audioDurationSeconds,
          audioMimeType: voiceDraft.audioMimeType,
          audioFileName: savedAudioName || existing?.audioFileName || 'meeting-recording.wav',
          audioSizeBytes: savedAudioBlobRef.current?.size ?? voiceDraft.audioSizeBytes,
          hasAudio: Boolean(savedAudioBlobRef.current) || Boolean(existing?.hasAudio),
          audioBlob: savedAudioBlobRef.current,
          createdAt: existing?.createdAt || voiceDraft.updatedAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }).then((updated) => setVoiceHistory(updated));
      }
      setAutoSaveState('saved');
    }, 280);
    return () => window.clearTimeout(timer);
  }, [slug, voiceDraft, voiceDraftHydrated, session?.user?.id, voiceRecording, savedAudioName]);

  // Auto-save finished messages & generated visuals to user's persistent account memory
  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !slug || slug === 'photo-studio' || running) return;
    if (memoryHydratedKey !== `${userId}:${slug}`) return;
    if (messages.length === 0) return;

    let cancelled = false;
    (async () => {
      const payload: StoredMemoryMessage[] = [];
      for (let i = 0; i < messages.length; i += 1) {
        const m = messages[i];
        if (!m.content.trim() && !m.imageUrl && !(m.attachments && m.attachments.length > 0)) {
          continue;
        }
        const compactImage = m.imageUrl ? await compressImageForMemory(m.imageUrl) : undefined;
        payload.push({
          id: `${slug}-${i}-${m.role}`,
          role: m.role,
          content: m.content,
          attachmentNames: m.attachments?.map((a) => a.name),
          imageUrl: compactImage,
          engine: m.engine,
          model: m.model,
          createdAt: new Date().toISOString(),
        });
      }
      if (!cancelled && payload.length > 0) {
        await saveToolMemory(userId, slug, payload);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [messages, running, session?.user?.id, slug, memoryHydratedKey]);

  useEffect(() => {
    if (!historyOpen || !session?.user?.id) return;
    let active = true;
    listAccountToolMemories(session.user.id).then((items) => {
      if (active) setAccountMemories(items);
    });
    return () => {
      active = false;
    };
  }, [historyOpen, session?.user?.id, messages.length]);

  useEffect(() => {
    if (!session?.user || !tool) return;
    if (isCatalogFallbackId(tool.id)) {
      setIsFavorite(false);
      setHasPurchased(false);
      return;
    }

    supabase
      .from('favorites')
      .select('id')
      .eq('user_id', session.user.id)
      .eq('tool_id', tool.id)
      .maybeSingle()
      .then(({ data }) => setIsFavorite(!!data));

    const start = new Date();
    start.setHours(0, 0, 0, 0);
    supabase
      .from('usage_logs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', session.user.id)
      .eq('tool_id', tool.id)
      .gte('created_at', start.toISOString())
      .then(({ count }) => setUsageToday(count ?? 0));

    supabase
      .from('purchases')
      .select('id')
      .eq('user_id', session.user.id)
      .eq('item_type', 'tool')
      .eq('item_id', tool.id)
      .eq('status', 'completed')
      .maybeSingle()
      .then(({ data }) => setHasPurchased(!!(data as Purchase | null)));
  }, [session, tool]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    programmaticScrollUntilRef.current = Date.now() + 450;
    if (messages.length === 0 && !error) {
      setFloatingBarVisible(true);
      el.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    if (el.scrollHeight > el.clientHeight + 56) {
      setFloatingBarVisible(false);
    }
  }, [messages, running, error]);

  function handleStreamScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const currentTop = el.scrollTop;
    const prevTop = lastScrollTopRef.current;
    lastScrollTopRef.current = currentTop;
    wasNearBottomRef.current = el.scrollHeight - currentTop - el.clientHeight < 140;

    if (Date.now() < programmaticScrollUntilRef.current) return;
    setFloatingBarVisible((vis) =>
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
    setFloatingBarVisible((vis) => resolveFloatingVisibilityFromTouch(deltaY, scrollTop, vis));
    touchStartYRef.current = currentY;
  }

  function handleStreamWheel(e: React.WheelEvent<HTMLDivElement>) {
    const scrollTop = scrollRef.current?.scrollTop ?? 0;
    if (e.deltaY < -3) {
      setFloatingBarVisible(true);
    } else if (e.deltaY > 8 && scrollTop > 24) {
      setFloatingBarVisible(false);
    }
  }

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

    if (wasNearBottomRef.current && !isVoiceReportTool) {
      window.requestAnimationFrame(() => {
        const scroller = scrollRef.current;
        if (scroller) {
          scroller.scrollTop = scroller.scrollHeight;
        }
      });
    }
  }, [topPx, heightPx, keyboardOpen, slug]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      liveStreamStopRef.current?.();
      void livePcmStopRef.current?.();
      liveTranscribeAbortRef.current?.abort();
      closeLiveTranscribeWsImmediate();
      if (voiceTimerRef.current) window.clearInterval(voiceTimerRef.current);
      if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
      if (statusBannerTimerRef.current) window.clearTimeout(statusBannerTimerRef.current);
      if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
        voiceRecorderRef.current.stop();
      }
      voiceStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      if (savedAudioUrlRef.current) {
        URL.revokeObjectURL(savedAudioUrlRef.current);
        savedAudioUrlRef.current = null;
      }
    };
  }, []);

  async function toggleFavorite() {
    if (!session?.user || !tool) return;
    if (isFavorite) {
      setIsFavorite(false);
      if (!isCatalogFallbackId(tool.id)) {
        await supabase.from('favorites').delete().eq('tool_id', tool.id).eq('user_id', session.user.id);
      }
    } else {
      setIsFavorite(true);
      if (!isCatalogFallbackId(tool.id)) {
        await supabase.from('favorites').insert({ tool_id: tool.id, user_id: session.user.id });
      }
    }
  }

  function isAdminBlockedOrZeroCapped(targetSlug: string): boolean {
    if (!canAccessTool(targetSlug)) return true;
    const quota = getEffectiveDailyQuota({
      profile,
      ...getQuotaParamsForTool(targetSlug),
      toolLimitFree: null,
      usedToday: usageToday,
    });
    return Boolean(quota.hasConfiguredLimit && quota.limit === 0);
  }

  async function sendPrompt(
    promptText: string,
    overrideAttachments?: ChatAttachment[],
    baseMessages?: ToolChatMessage[]
  ): Promise<string | null> {
    if (!tool || running) return null;
    const content = promptText.trim();
    const attached = overrideAttachments ?? attachments;
    if (!content && attached.length === 0) return null;

    if (isAdminBlockedOrZeroCapped(tool.slug)) {
      setError(null);
      setErrorCode(null);
      setSystemStatusOpen(true);
      return null;
    }

    if (!session?.user) {
      navigate('/login', { state: { from: `/tools/${tool.slug}` } });
      return null;
    }

    const activePlan = resolveToolPlan(tool, walletCreditPerUsd);
    const hasBypass =
      profile?.role === 'admin' ||
      profile?.role === 'teacher' ||
      isProActive(profile) ||
      hasPurchased ||
      walletUnlockedTools.includes(tool.slug);
    const proTrial = getProTrialInfoForTool(tool.slug, activePlan.is_pro, walletTrialUsage);
    if (
      !hasBypass &&
      activePlan.is_pro &&
      activePlan.creditCost > 0 &&
      walletCredit !== null &&
      walletCredit < activePlan.creditCost &&
      !proTrial.hasFreeTrialAvailable
    ) {
      setError(null);
      setErrorCode('INSUFFICIENT_CREDIT');
      setErrorKind('outOfCredits');
      setInsufficientCreditOpen(true);
      return null;
    }

    const toolPermParams = getQuotaParamsForTool(tool.slug);
    const quota = getEffectiveDailyQuota({
      profile,
      ...toolPermParams,
      toolLimitFree: null,
      usedToday: usageToday,
    });
    if (quota.reachedLimit) {
      setErrorCode('DAILY_LIMIT_REACHED');
      setErrorKind('dailyLimit');
      setError(
        t('toolStatus.dailyLimit.message', {
          used: usageToday,
          limit: quota.limit ?? effectiveLimit,
        })
      );
      return null;
    }

    const prior = baseMessages ?? messages;
    const userMessage: ToolChatMessage = {
      role: 'user',
      content,
      attachments: attached.length > 0 ? attached : undefined,
    };
    const nextHistory: ToolChatMessage[] = [...prior, userMessage];

    setError(null);
    setErrorCode(null);
    setErrorKind('none');
    setLastFailedTurn(null);
    setMessages([...nextHistory, { role: 'assistant', content: '' }]);
    if (!baseMessages) {
      setInput('');
      setAttachments([]);
    }
    setRunning(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let receivedAnyText = false;
    let accumulatedReply = '';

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
      if (tool.slug === 'ai-image-generator' || tool.slug === 'ai-logo-generator') {
        const chosenStyle = IMAGE_STYLE_OPTIONS.find((s) => s.id === imageStyle);
        const generated = await generateAiImage({
          prompt: content || 'Educational creative artwork',
          size: imageSize,
          slug: tool.slug,
          styleHint:
            tool.slug === 'ai-logo-generator' && imageStyle === 'photorealistic'
              ? 'clean flat vector brand mark on neutral background'
              : chosenStyle?.hint,
          signal: controller.signal,
        });

        receivedAnyText = true;
        accumulatedReply = generated.revisedPrompt || content;
        setMessages((prev) => {
          const updated = [...prev];
          const lastIdx = updated.length - 1;
          if (lastIdx >= 0 && updated[lastIdx].role === 'assistant') {
            updated[lastIdx] = {
              ...updated[lastIdx],
              content: accumulatedReply,
              imageUrl: generated.imageDataUrl,
              engine: generated.engine,
              model: generated.model,
            };
          }
          return updated;
        });

        if (!isCatalogFallbackId(tool.id)) {
          await supabase
            .from('usage_logs')
            .insert({ tool_id: tool.id, user_id: session.user.id });
        }
        setUsageToday((u) => u + 1);
      } else {
        if (tool.slug === 'ai-voice-report') {
          setVoiceDraft((prev) => ({ ...prev, reportMarkdown: '' }));
        }
        await streamAssistantChat({
          messages: apiPayload,
          lang,
          toolContext: {
            slug: tool.slug,
            name: tool.name,
            description: tool.description,
          },
          signal: controller.signal,
          onMeta: (meta) => {
            setMessages((prev) => {
              const updated = [...prev];
              const lastIdx = updated.length - 1;
              if (lastIdx >= 0 && updated[lastIdx].role === 'assistant') {
                updated[lastIdx] = {
                  ...updated[lastIdx],
                  engine: meta.engine,
                  model: meta.model,
                  enginesUsed: meta.enginesUsed,
                };
              }
              return updated;
            });
          },
          onChunk: (chunk) => {
            receivedAnyText = true;
            accumulatedReply += chunk;
            if (tool.slug === 'ai-voice-report') {
              setVoiceDraft((prev) => ({
                ...prev,
                reportMarkdown: accumulatedReply,
              }));
            }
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
          setErrorCode('EMPTY_RESPONSE');
          setErrorKind('aiError');
          setError(t('toolStatus.aiError.message'));
          setLastFailedTurn({ prompt: content, attachments: attached });
          return null;
        } else {
          if (!isCatalogFallbackId(tool.id)) {
            await supabase
              .from('usage_logs')
              .insert({ tool_id: tool.id, user_id: session.user.id });
          }
          setUsageToday((u) => u + 1);
          return accumulatedReply;
        }
      }
      return accumulatedReply || null;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        if (!receivedAnyText) {
          setMessages(nextHistory);
        }
        setErrorCode(null);
      } else {
        if (!receivedAnyText) {
          setMessages(nextHistory);
        }
        const errCode = err instanceof AiClientError ? err.code ?? null : null;
        if (err instanceof AiClientError && typeof err.credit === 'number') {
          setWalletCredit(err.credit);
        }
        if (errCode === 'TOOL_DISABLED') {
          setErrorCode(null);
          setErrorKind('none');
          setError(null);
          setLastFailedTurn(null);
          setSystemStatusOpen(true);
        } else if (errCode === 'INSUFFICIENT_CREDIT') {
          setErrorCode('INSUFFICIENT_CREDIT');
          setErrorKind('outOfCredits');
          setError(null);
          setLastFailedTurn(null);
          setInsufficientCreditOpen(true);
        } else if (errCode === 'DAILY_LIMIT_REACHED') {
          setErrorCode('DAILY_LIMIT_REACHED');
          setErrorKind('dailyLimit');
          setError(
            t('toolStatus.dailyLimit.message', {
              used: usageToday,
              limit: effectiveLimit,
            })
          );
          setLastFailedTurn(null);
        } else if (errCode === 'AUTH_REQUIRED') {
          setErrorCode('AUTH_REQUIRED');
          setErrorKind('custom');
          const raw = err instanceof Error ? err.message : 'Unable to reach AI service.';
          setError(formatFriendlyAiError(raw, isKm, err));
          setLastFailedTurn({ prompt: content, attachments: attached });
        } else {
          setErrorCode(errCode);
          setErrorKind('aiError');
          setError(t('toolStatus.aiError.message'));
          setLastFailedTurn({ prompt: content, attachments: attached });
        }
      }
      return null;
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  }

  function stopStreaming() {
    abortRef.current?.abort();
  }

  function retryLast() {
    if (!lastFailedTurn || running) return;
    const lastMsg = messages[messages.length - 1];
    const base =
      lastMsg && lastMsg.role === 'user' && lastMsg.content === lastFailedTurn.prompt
        ? messages.slice(0, -1)
        : messages;
    sendPrompt(lastFailedTurn.prompt, lastFailedTurn.attachments, base);
  }

  function clearConversation() {
    abortRef.current?.abort();
    setMessages([]);
    setAttachments([]);
    setError(null);
    setLastFailedTurn(null);
    setEditingMsgIdx(null);
    setRevealedEditIdx(null);
    if (session?.user?.id && slug) {
      void clearToolMemory(session.user.id, slug);
    }
  }

  async function handleConfirmClearHistory() {
    if (!clearConfirmTarget) return;
    if (clearConfirmTarget.kind === 'current') {
      clearConversation();
      setHistoryOpen(false);
    } else if (session?.user?.id) {
      await clearToolMemory(session.user.id, clearConfirmTarget.toolSlug);
      setAccountMemories((prev) =>
        prev.filter((m) => m.toolSlug !== clearConfirmTarget.toolSlug)
      );
      if (clearConfirmTarget.toolSlug === slug) {
        setMessages([]);
      }
    }
    setClearConfirmTarget(null);
  }

  function startEditMessage(idx: number) {
    if (running) return;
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
    if (running) return;
    const target = messages[idx];
    if (!target || target.role !== 'user') return;
    const origAttachments = target.attachments ?? [];
    if (!canSaveEditedMessage(editingMsgText, origAttachments.length > 0)) return;
    const trimmed = editingMsgText.trim();
    const base = sliceConversationForEdit(messages, idx);
    setEditingMsgIdx(null);
    setEditingMsgText('');
    setRevealedEditIdx(null);
    void sendPrompt(trimmed, origAttachments, base);
  }

  function startBubbleLongPress(idx: number) {
    if (running || editingMsgIdx !== null) return;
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

  async function copyMessage(idx: number, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleExportPdf(idx: number, content: string, isPresentation: boolean) {
    if (!tool || exportingPdfIdx !== null) return;
    setExportingPdfIdx(idx);
    try {
      const trName = translateTool(tool, lang).name;
      const trCat = translateTool(tool, lang).category;
      if (isPresentation) {
        await exportPresentationPdf(trName, content);
      } else {
        await exportMarkdownAsPdf(`${trName} — Result`, content, {
          generatedAt: formatReportTimestamp(new Date(), isKm ? 'km' : 'en'),
          subtitle: trCat,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export PDF.');
    } finally {
      setExportingPdfIdx(null);
    }
  }

  async function downloadGeneratedImage(imageUrl: string, idx: number) {
    const filename = `edu-ai-image-${idx + 1}.png`;
    try {
      const result = await downloadImageFile({
        url: imageUrl,
        filename,
        title: tool?.name || 'AI Image',
      });
      if (!result.ok || result.method === 'preview-modal') {
        setSavePreviewModal({ url: result.previewDataUrl, filename: result.filename });
      }
    } catch {
      setSavePreviewModal({ url: imageUrl, filename });
    }
  }

  async function appendFiles(files: File[]) {
    if (files.length === 0) return;
    const remainingSlots = MAX_ATTACHMENTS - attachments.length;
    if (remainingSlots <= 0) {
      setError(
        isKm
          ? `អាចភ្ជាប់ឯកសារបានច្រើនបំផុត ${MAX_ATTACHMENTS} ឯកសារប៉ុណ្ណោះ។`
          : `You can attach up to ${MAX_ATTACHMENTS} files at once.`
      );
      return;
    }

    const loaded: ChatAttachment[] = [];
    for (const file of files.slice(0, remainingSlots)) {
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
    if (tool?.slug === 'ai-image-generator' || tool?.slug === 'ai-logo-generator') return;
    const items = Array.from(e.clipboardData?.items ?? []);
    const pastedImages: File[] = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedImages.push(file);
      }
    }
    if (pastedImages.length > 0) {
      e.preventDefault();
      await appendFiles(pastedImages);
    }
  }

  function showVoiceStatus(message: string, type: 'success' | 'info' = 'success') {
    if (statusBannerTimerRef.current) {
      window.clearTimeout(statusBannerTimerRef.current);
      statusBannerTimerRef.current = null;
    }
    setVoiceStatusBanner({ type, message });
    statusBannerTimerRef.current = window.setTimeout(() => {
      setVoiceStatusBanner(null);
      statusBannerTimerRef.current = null;
    }, 4500);
  }

  function saveRecordedAudioLocally(blob: Blob, mimeType: string, filename: string, durationSec?: number) {
    if (savedAudioUrlRef.current) {
      URL.revokeObjectURL(savedAudioUrlRef.current);
      savedAudioUrlRef.current = null;
    }
    savedAudioBlobRef.current = blob;
    const url = URL.createObjectURL(blob);
    savedAudioUrlRef.current = url;
    setSavedAudioUrl(url);
    setSavedAudioName(filename);
    setVoiceDraft((prev) => ({
      ...prev,
      audioMimeType: mimeType,
      audioSizeBytes: blob.size,
      audioDurationSeconds: typeof durationSec === 'number' ? durationSec : prev.audioDurationSeconds,
    }));
  }

  async function persistCurrentSessionToHistory(overrides?: {
    draft?: VoiceDraftState;
    audioBlob?: Blob | null;
    fileName?: string;
  }) {
    const active = overrides?.draft ?? voiceDraftRef.current;
    const blob = overrides?.audioBlob !== undefined ? overrides.audioBlob : savedAudioBlobRef.current;
    const sid = active.sessionId || createVoiceSessionId();
    const userScope = session?.user?.id || 'guest';
    const existing = voiceHistoryRef.current.find((h) => h.id === sid);
    const nowIso = new Date().toISOString();

    const nextDraft: VoiceDraftState = {
      ...active,
      sessionId: sid,
      audioDurationSeconds: active.audioDurationSeconds,
      audioMimeType: blob?.type || active.audioMimeType,
      audioSizeBytes: blob?.size ?? active.audioSizeBytes,
      updatedAt: nowIso,
    };
    setVoiceDraft(nextDraft);
    saveVoiceDraft(nextDraft, session?.user?.id);

    const updatedList = await saveVoiceRecordingToHistory({
      id: sid,
      userId: userScope,
      docTitle: nextDraft.docTitle,
      participants: nextDraft.participants,
      timestampLabel: nextDraft.timestampLabel,
      voiceLang: nextDraft.voiceLang,
      transcript: nextDraft.transcript,
      reportMarkdown: nextDraft.reportMarkdown,
      audioDurationSeconds: nextDraft.audioDurationSeconds,
      audioMimeType: nextDraft.audioMimeType,
      audioFileName: overrides?.fileName || savedAudioName || existing?.audioFileName || 'meeting-recording.wav',
      audioSizeBytes: nextDraft.audioSizeBytes,
      hasAudio: Boolean(blob && blob.size > 0) || Boolean(existing?.hasAudio),
      audioBlob: blob,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    });
    setVoiceHistory(updatedList);
  }

  async function summarizeTranscriptToReport(transcriptText: string, reportTime?: string) {
    const clean = cleanBilingualTranscript(transcriptText);
    if (!clean) return;
    const activeDraft = voiceDraftRef.current;
    const stamp = reportTime || activeDraft.timestampLabel || formatReportTimestamp(new Date(), isKm ? 'km' : 'en');
    const detectedLang = detectTranscriptLanguage(clean);

    setVoiceDraft((prev) => ({ ...prev, timestampLabel: stamp }));
    setVoiceProgressText(
      isKm
        ? 'កំពុងបង្កើតសេចក្តីសង្ខេប និងរបាយការណ៍ប្រជុំ AI...'
        : 'Generating structured AI meeting summary & report...'
    );

    const prompt =
      detectedLang === 'en'
        ? `Timestamp: ${stamp}\nDocument Title: ${activeDraft.docTitle}\n${
            activeDraft.participants ? `Participants: ${activeDraft.participants}\n` : ''
          }Produce a formal A4 meeting report with these exact sections: ### Executive Summary, ### Key Discussion Points, ### Important Decisions, ### Meeting Results, and ### Action Items and Tasks. Present clear professional English first followed by fluent natural Khmer explanations.\n\nTranscript:\n"${clean}"`
        : detectedLang === 'km'
          ? `កាលបរិច្ឆេទ និងម៉ោង: ${stamp}\nចំណងជើង: ${activeDraft.docTitle}\n${
              activeDraft.participants ? `អ្នកចូលរួម: ${activeDraft.participants}\n` : ''
            }ភាសាសំឡេង៖ ភាសាខ្មែរ។ សូមសរសេររបាយការណ៍ផ្លូវការជាភាសាខ្មែររលូន តភ្ជាប់ពាក្យត្រឹមត្រូវ ដោយបែងចែកផ្នែក៖ ### សេចក្តីសង្ខេបប្រតិបត្តិ, ### ចំណុចពិភាក្សាសំខាន់ៗ, ### សេចក្តីសម្រេចសំខាន់ៗ, ### លទ្ធផលនៃកិច្ចប្រជុំ, និង ### កិច្ចការបន្ត និងភារកិច្ច៖\n\n"${clean}"`
          : `Timestamp: ${stamp}\nDocument Title: ${activeDraft.docTitle}\nBilingual Khmer & English transcript. Synthesize a complete formal meeting report with exact sections: ### Executive Summary, ### Key Discussion Points, ### Important Decisions, ### Meeting Results, and ### Action Items and Tasks.\n\nTranscript:\n"${clean}"`;

    const generated = await sendPrompt(prompt);
    if (generated) {
      await persistCurrentSessionToHistory({
        draft: {
          ...voiceDraftRef.current,
          reportMarkdown: generated,
          timestampLabel: stamp,
        },
      });
    }
  }

  async function transcribeBlobOnly(blob: Blob, mimeType: string): Promise<string> {
    setVoiceProcessing(true);
    setVoiceProgressText(
      isKm
        ? 'កំពុងបង្កើនភាពច្បាស់សំឡេង និងបំប្លែងជាអក្សរ...'
        : 'Enhancing audio & transcribing speech...'
    );
    setError(null);
    const activeLang = voiceDraftRef.current.voiceLang;
    const transcribeLang =
      activeLang === 'bilingual' ? (isKm ? 'km-KH' : 'en-US') : activeLang;

    try {
      const chunks = await chunkAudioBlobForTranscription(blob, mimeType || 'audio/webm', {
        enhanceQuietAudio: true,
      });
      const partsText: string[] = [];
      for (const chunk of chunks) {
        setVoiceProgressText(
          chunks.length > 1
            ? isKm
              ? `កំពុងបំប្លែងសំឡេង ផ្នែកទី ${chunk.part}/${chunk.total}...`
              : `Transcribing part ${chunk.part}/${chunk.total}...`
            : isKm
              ? 'កំពុងបំប្លែងសំឡេងប្រជុំ...'
              : 'Transcribing meeting audio...'
        );
        const res = await transcribeVoiceAudio({
          audioBase64: chunk.base64,
          mimeType: chunk.mimeType,
          lang: transcribeLang,
          collaborative: true,
          mode: 'meeting',
        });
        const clean = res.text.trim();
        if (clean) partsText.push(clean);
      }

      const cleanTranscript = cleanBilingualTranscript(partsText.join('\n\n'));
      if (!cleanTranscript) {
        throw new Error(
          isKm
            ? 'មិនអាចចាប់យកពាក្យសំឡេងបានទេ។ អ្នកអាចវាយបញ្ចូលអត្ថបទដោយផ្ទាល់បាន។'
            : 'No speech detected in the audio. You can type or edit the transcript manually.'
        );
      }

      const updatedDraft: VoiceDraftState = {
        ...voiceDraftRef.current,
        transcript: cleanTranscript,
      };
      setVoiceDraft(updatedDraft);
      await persistCurrentSessionToHistory({ draft: updatedDraft });
      return cleanTranscript;
    } catch (err) {
      const errCode = err instanceof AiClientError ? err.code ?? null : null;
      if (err instanceof AiClientError && typeof err.credit === 'number') {
        setWalletCredit(err.credit);
      }
      if (errCode === 'TOOL_DISABLED') {
        setErrorCode(null);
        setErrorKind('none');
        setError(null);
        setSystemStatusOpen(true);
      } else if (errCode === 'INSUFFICIENT_CREDIT') {
        setErrorCode('INSUFFICIENT_CREDIT');
        setErrorKind('outOfCredits');
        setError(null);
        setInsufficientCreditOpen(true);
      } else if (errCode === 'DAILY_LIMIT_REACHED') {
        setErrorCode('DAILY_LIMIT_REACHED');
        setErrorKind('dailyLimit');
        setError(
          t('toolStatus.dailyLimit.message', {
            used: usageToday,
            limit: effectiveLimit,
          })
        );
      } else if (errCode === 'AUTH_REQUIRED') {
        setErrorCode('AUTH_REQUIRED');
        setErrorKind('custom');
        const raw = err instanceof Error ? err.message : 'Unable to transcribe audio.';
        setError(formatFriendlyAiError(raw, isKm, err));
      } else {
        setErrorCode(errCode);
        setErrorKind('aiError');
        setError(t('toolStatus.aiError.message'));
      }
      return '';
    } finally {
      setVoiceProcessing(false);
      setVoiceProgressText(null);
    }
  }

  function ensureVoiceToolQuotaAllowed(options?: { checkCredit?: boolean }): boolean {
    if (!tool) return false;
    if (isAdminBlockedOrZeroCapped(tool.slug)) {
      setError(null);
      setErrorCode(null);
      setSystemStatusOpen(true);
      return false;
    }
    if (options?.checkCredit !== false) {
      const activePlan = resolveToolPlan(tool, walletCreditPerUsd);
      const hasBypass =
        profile?.role === 'admin' ||
        profile?.role === 'teacher' ||
        isProActive(profile) ||
        hasPurchased ||
        walletUnlockedTools.includes(tool.slug);
      const proTrial = getProTrialInfoForTool(tool.slug, activePlan.is_pro, walletTrialUsage);
      if (
        !hasBypass &&
        activePlan.is_pro &&
        activePlan.creditCost > 0 &&
        walletCredit !== null &&
        walletCredit < activePlan.creditCost &&
        !proTrial.hasFreeTrialAvailable
      ) {
        setError(null);
        setErrorCode('INSUFFICIENT_CREDIT');
        setErrorKind('outOfCredits');
        setInsufficientCreditOpen(true);
        return false;
      }
    }
    const quota = getEffectiveDailyQuota({
      profile,
      ...getQuotaParamsForTool(tool.slug),
      toolLimitFree: null,
      usedToday: usageToday,
    });
    if (!quota.reachedLimit) return true;
    setErrorCode('DAILY_LIMIT_REACHED');
    setErrorKind('dailyLimit');
    setError(
      t('toolStatus.dailyLimit.message', {
        used: usageToday,
        limit: quota.limit ?? effectiveLimit,
      })
    );
    return false;
  }

  async function handleTranscribeAudioOnlyClick() {
    if (tool && isAdminBlockedOrZeroCapped(tool.slug)) {
      setSystemStatusOpen(true);
      return;
    }
    if (!session?.user) {
      navigate('/login', { state: { from: '/tools/ai-voice-report' } });
      return;
    }
    if (!ensureVoiceToolQuotaAllowed({ checkCredit: true })) return;
    const blob = savedAudioBlobRef.current;
    if (!blob) return;
    await transcribeBlobOnly(blob, voiceDraftRef.current.audioMimeType || blob.type || 'audio/wav');
  }

  async function handleGenerateVoiceSummary() {
    if (tool && isAdminBlockedOrZeroCapped(tool.slug)) {
      setSystemStatusOpen(true);
      return;
    }
    if (!session?.user) {
      navigate('/login', { state: { from: '/tools/ai-voice-report' } });
      return;
    }
    if (!ensureVoiceToolQuotaAllowed({ checkCredit: true })) return;
    let transcriptText = voiceDraftRef.current.transcript.trim();
    if (!transcriptText && savedAudioBlobRef.current) {
      transcriptText = await transcribeBlobOnly(
        savedAudioBlobRef.current,
        voiceDraftRef.current.audioMimeType || savedAudioBlobRef.current.type || 'audio/wav'
      );
    }
    if (!transcriptText) {
      setError(
        isKm
          ? 'សូមថតសំឡេង ឬវាយអត្ថបទចូលក្នុងឯកសារជាមុនសិន។'
          : 'Please record speech or type transcript notes first before generating a summary.'
      );
      return;
    }
    await summarizeTranscriptToReport(transcriptText);
  }

  async function drainLivePcmQueue() {
    if (livePcmDrainingRef.current) return;
    livePcmDrainingRef.current = true;
    setLiveChunkStreaming(true);
    let appendedAny = false;
    try {
      while (livePcmQueueRef.current.length > 0 && !discardingRecordingRef.current) {
        const wavBlob = livePcmQueueRef.current.shift();
        if (!wavBlob) continue;
        const activeLang = voiceDraftRef.current.voiceLang;
        const transcribeLang =
          activeLang === 'bilingual' ? (isKm ? 'km-KH' : 'en-US') : activeLang;
        try {
          const base64 = await blobToBase64(wavBlob);
          const res = await transcribeVoiceAudio({
            audioBase64: base64,
            mimeType: 'audio/wav',
            lang: transcribeLang,
            collaborative: false,
            mode: 'dictation',
            signal: liveTranscribeAbortRef.current?.signal,
          });
          livePcmErrorCountRef.current = 0;
          const cleanChunk = cleanBilingualTranscript(res.text);
          if (cleanChunk && !discardingRecordingRef.current) {
            appendedAny = true;
            const currentText = voiceDraftRef.current.transcript;
            const nextTranscript = currentText.trim()
              ? `${currentText.trimEnd()} ${cleanChunk}`
              : cleanChunk;
            voiceDraftRef.current = {
              ...voiceDraftRef.current,
              transcript: nextTranscript,
            };
            setVoiceDraft((prev) => ({
              ...prev,
              transcript: prev.transcript.trim()
                ? `${prev.transcript.trimEnd()} ${cleanChunk}`
                : cleanChunk,
            }));
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            break;
          }
          livePcmErrorCountRef.current += 1;
          if (livePcmErrorCountRef.current >= 2) {
            setErrorCode(err instanceof AiClientError ? err.code ?? null : null);
            setErrorKind('aiError');
            setError(t('toolStatus.aiError.message'));
          }
        }
      }
      if (appendedAny && !discardingRecordingRef.current && !voiceRecorderRef.current) {
        await persistCurrentSessionToHistory({ draft: voiceDraftRef.current });
      }
    } finally {
      livePcmDrainingRef.current = false;
      setLiveChunkStreaming(false);
    }
  }

  function closeLiveTranscribeWsImmediate() {
    if (liveWsCloseTimerRef.current) {
      window.clearTimeout(liveWsCloseTimerRef.current);
      liveWsCloseTimerRef.current = null;
    }
    if (liveWsHandshakeTimerRef.current) {
      window.clearTimeout(liveWsHandshakeTimerRef.current);
      liveWsHandshakeTimerRef.current = null;
    }
    if (liveWsPingRef.current) {
      window.clearInterval(liveWsPingRef.current);
      liveWsPingRef.current = null;
    }
    liveWsReadyRef.current = false;
    const ws = liveWsRef.current;
    liveWsRef.current = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'stop' }));
        }
        ws.close(1000, 'Session ended');
      } catch {
        // Ignore WS close errors
      }
    }
  }

  function connectLiveTranscribeWs(voiceLang: VoiceLanguageMode, onFallbackActivated: () => void) {
    closeLiveTranscribeWsImmediate();
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      onFallbackActivated();
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/api/ai/live-transcribe?lang=${encodeURIComponent(voiceLang)}`;

    let fallbackTriggered = false;
    const triggerFallback = () => {
      if (fallbackTriggered || discardingRecordingRef.current) return;
      fallbackTriggered = true;
      liveWsReadyRef.current = false;
      onFallbackActivated();
    };

    try {
      const ws = new WebSocket(wsUrl);
      liveWsRef.current = ws;

      liveWsHandshakeTimerRef.current = window.setTimeout(() => {
        if (!liveWsReadyRef.current && liveWsRef.current === ws) {
          try {
            ws.close(1000, 'Handshake timeout fallback');
          } catch {
            // Ignore close errors
          }
          triggerFallback();
        }
      }, 1900);

      ws.onopen = () => {
        liveWsPingRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 15_000);
      };

      ws.onmessage = (event) => {
        if (discardingRecordingRef.current) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            text?: string;
            finished?: boolean;
          };
          if (msg.type === 'ready') {
            if (liveWsHandshakeTimerRef.current) {
              window.clearTimeout(liveWsHandshakeTimerRef.current);
              liveWsHandshakeTimerRef.current = null;
            }
            liveWsReadyRef.current = true;
            // Cancel desktop Web Speech if live WS came online so both never duplicate words
            if (liveStreamStopRef.current) {
              liveStreamStopRef.current();
              liveStreamStopRef.current = null;
            }
            return;
          }
          if (msg.type === 'interim' && typeof msg.text === 'string') {
            setInterimTranscript(msg.text);
            return;
          }
          if (msg.type === 'final' && typeof msg.text === 'string') {
            const committedText = msg.text;
            const nextTranscript = appendLiveTranscriptSegment(
              voiceDraftRef.current.transcript,
              committedText,
              { isDelta: true }
            );
            voiceDraftRef.current = {
              ...voiceDraftRef.current,
              transcript: nextTranscript,
            };
            setVoiceDraft((prev) => ({
              ...prev,
              transcript: appendLiveTranscriptSegment(prev.transcript, committedText, { isDelta: true }),
            }));
            setInterimTranscript('');
            return;
          }
          if (msg.type === 'error') {
            triggerFallback();
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onerror = () => {
        triggerFallback();
      };

      ws.onclose = () => {
        if (liveWsRef.current === ws) {
          liveWsRef.current = null;
        }
        if (liveWsPingRef.current) {
          window.clearInterval(liveWsPingRef.current);
          liveWsPingRef.current = null;
        }
        liveWsReadyRef.current = false;
        if (voiceRecorderRef.current && !discardingRecordingRef.current) {
          triggerFallback();
        }
      };
    } catch {
      triggerFallback();
    }
  }

  function stopVoiceRecording() {
    if (!voiceRecording) return;
    discardingRecordingRef.current = false;
    liveStreamStopRef.current?.();
    liveStreamStopRef.current = null;
    const trailingInterim = interimTranscriptRef.current.trim();
    setInterimTranscript('');
    setActiveMicAnalyser(null);
    const stopPcm = livePcmStopRef.current;
    livePcmStopRef.current = null;
    const wsWasActive = liveWsReadyRef.current;

    if (stopPcm) {
      void stopPcm().then((tailBlob) => {
        if (!wsWasActive && tailBlob) {
          const shouldUsePcmFallback =
            webSpeechBrokenRef.current || Date.now() - lastWebSpeechResultAtRef.current > 3500;
          if (shouldUsePcmFallback) {
            livePcmQueueRef.current.push(tailBlob);
            void drainLivePcmQueue();
          }
        }
      });
    }

    // Give Gemini Live WS a brief 450ms grace window for the last spoken phrase to commit cleanly
    if (liveWsRef.current) {
      if (liveWsCloseTimerRef.current) {
        window.clearTimeout(liveWsCloseTimerRef.current);
      }
      liveWsCloseTimerRef.current = window.setTimeout(() => {
        if (
          trailingInterim &&
          !discardingRecordingRef.current &&
          !voiceDraftRef.current.transcript.trimEnd().endsWith(trailingInterim)
        ) {
          const merged = appendLiveTranscriptSegment(voiceDraftRef.current.transcript, trailingInterim, {
            isDelta: false,
          });
          voiceDraftRef.current = { ...voiceDraftRef.current, transcript: merged };
          setVoiceDraft((prev) => ({
            ...prev,
            transcript: appendLiveTranscriptSegment(prev.transcript, trailingInterim, { isDelta: false }),
          }));
        }
        closeLiveTranscribeWsImmediate();
      }, 450);
    }

    if (voiceTimerRef.current) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    voiceRecorderRef.current?.stop();
    setVoiceRecording(false);
  }

  async function startVoiceCapture(options: { continueExisting: boolean }) {
    if (tool && isAdminBlockedOrZeroCapped(tool.slug)) {
      setSystemStatusOpen(true);
      return;
    }
    if (!session?.user) {
      navigate('/login', { state: { from: '/tools/ai-voice-report' } });
      return;
    }
    if (!ensureVoiceToolQuotaAllowed({ checkCredit: false })) return;
    if (voiceRecording || voiceProcessing || running) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError(
        isKm
          ? 'ឧបករណ៍របស់អ្នកមិនគាំទ្រការថតសំឡេងទេ។ សូមសាកល្បងបង្ហោះឯកសារសំឡេងជំនួស។'
          : 'Microphone recording is unavailable in this browser. Try uploading an audio file instead.'
      );
      return;
    }

    const continueExisting = options.continueExisting;
    const prevBlob = continueExisting ? savedAudioBlobRef.current : null;
    const baseSeconds = continueExisting
      ? Math.max(voiceSeconds, voiceDraftRef.current.audioDurationSeconds || 0)
      : 0;

    if (!continueExisting) {
      if (savedAudioUrlRef.current) {
        URL.revokeObjectURL(savedAudioUrlRef.current);
        savedAudioUrlRef.current = null;
      }
      savedAudioBlobRef.current = null;
      setSavedAudioUrl(null);
      setSavedAudioName(null);
      setInterimTranscript('');
      setVoiceSeconds(0);
      const freshDraft: VoiceDraftState = {
        ...createDefaultVoiceDraft(isKm),
        sessionId: createVoiceSessionId(),
        voiceLang: voiceDraftRef.current.voiceLang,
      };
      setVoiceDraft(freshDraft);
      saveVoiceDraft(freshDraft, session?.user?.id);
    } else if (!voiceDraftRef.current.sessionId) {
      const assignedId = createVoiceSessionId();
      setVoiceDraft((prev) => ({ ...prev, sessionId: assignedId }));
    }

    // Unlock ONE shared AudioContext synchronously on user tap BEFORE awaiting getUserMedia (required on iOS Safari)
    const unlockedAudioCtx = createUnlockedAudioContext();

    try {
      setError(null);
      const isMobileDevice = isMobileSpeechDevice();
      discardingRecordingRef.current = false;
      webSpeechBrokenRef.current = isMobileDevice;
      lastWebSpeechResultAtRef.current = 0;
      livePcmErrorCountRef.current = 0;
      livePcmQueueRef.current = [];
      liveTranscribeAbortRef.current?.abort();
      liveTranscribeAbortRef.current = new AbortController();

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: { ideal: 1 },
          },
        });
      } catch (constraintErr) {
        const errName = constraintErr instanceof DOMException ? constraintErr.name : '';
        if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw constraintErr;
        }
      }
      voiceStreamRef.current = stream;
      setActiveMicStream(stream);
      const mimeType =
        ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) =>
          MediaRecorder.isTypeSupported(m)
        ) ?? '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      let totalSeconds = baseSeconds;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = async () => {
        liveStreamStopRef.current?.();
        liveStreamStopRef.current = null;
        setInterimTranscript('');
        setActiveMicAnalyser(null);
        if (livePcmStopRef.current) {
          const stopPcm = livePcmStopRef.current;
          livePcmStopRef.current = null;
          void stopPcm();
        }

        stream.getTracks().forEach((tr) => tr.stop());
        voiceStreamRef.current = null;
        voiceRecorderRef.current = null;
        setActiveMicStream(null);
        if (voiceTimerRef.current) {
          window.clearInterval(voiceTimerRef.current);
          voiceTimerRef.current = null;
        }

        if (discardingRecordingRef.current) {
          discardingRecordingRef.current = false;
          return;
        }

        const rawType = normalizeAudioMimeType(recorder.mimeType || mimeType || 'audio/webm');
        const ext = rawType.includes('mp4') ? 'm4a' : rawType.includes('ogg') ? 'ogg' : 'webm';
        const segmentBlob = new Blob(chunks, { type: rawType });
        const liveCaptured = voiceDraftRef.current.transcript;

        if (segmentBlob.size < 400 && !prevBlob && !liveCaptured.trim()) {
          setError(
            isKm
              ? 'ការថតសំឡេងខ្លីពេក ឬមិនឮសំឡេងទេ។ សូមនិយាយឱ្យបានច្បាស់យ៉ាងតិច ១-២ វិនាទី រួចចុចបញ្ឈប់។'
              : 'Recording was too short or silent. Please speak for at least 1–2 seconds before stopping.'
          );
          return;
        }

        // Preserve & stitch original audio cleanly without auto-modifying transcript or calling AI
        let finalBlob: Blob | null = segmentBlob.size >= 400 ? segmentBlob : prevBlob;
        let finalMime = finalBlob?.type || rawType;
        let finalFileName = `meeting-recording.${ext}`;

        if (prevBlob && prevBlob.size > 0 && segmentBlob.size >= 400) {
          try {
            const stitched = await mergeAudioBlobsToWav([prevBlob, segmentBlob]);
            finalBlob = stitched.blob;
            finalMime = stitched.mimeType;
            finalFileName = 'meeting-recording.wav';
            if (stitched.durationSeconds > totalSeconds) {
              totalSeconds = stitched.durationSeconds;
            }
          } catch {
            finalBlob = segmentBlob;
            finalMime = rawType;
          }
        }

        if (finalBlob && finalBlob.size > 0) {
          saveRecordedAudioLocally(finalBlob, finalMime, finalFileName, totalSeconds);
        }

        const stamp =
          voiceDraftRef.current.timestampLabel ||
          formatReportTimestamp(new Date(), isKm ? 'km' : 'en');
        const stoppedDraft: VoiceDraftState = {
          ...voiceDraftRef.current,
          sessionId: voiceDraftRef.current.sessionId || createVoiceSessionId(),
          timestampLabel: stamp,
          audioDurationSeconds: totalSeconds,
          audioMimeType: finalMime,
          audioSizeBytes: finalBlob?.size ?? voiceDraftRef.current.audioSizeBytes,
          updatedAt: new Date().toISOString(),
        };
        setVoiceDraft(stoppedDraft);
        await persistCurrentSessionToHistory({
          draft: stoppedDraft,
          audioBlob: finalBlob,
          fileName: finalFileName,
        });
      };

      voiceRecorderRef.current = recorder;
      setVoiceSeconds(baseSeconds);
      setInterimTranscript('');
      setVoiceRecording(true);
      recorder.start(250);

      // 1) Primary Real-Time Engine across ALL phones & ALL computers: Gemini 3.5 Transcribe Live WebSocket
      const activateFallbackLive = () => {
        if (discardingRecordingRef.current || !voiceRecorderRef.current) return;
        if (!isMobileDevice && !liveStreamStopRef.current && !webSpeechBrokenRef.current) {
          liveStreamStopRef.current = startLiveSpeechStream({
            lang: voiceDraftRef.current.voiceLang,
            isKm,
            onInterim: (text) => {
              if (text.trim()) {
                lastWebSpeechResultAtRef.current = Date.now();
              }
              setInterimTranscript(text);
            },
            onFinalChunk: (chunk) => {
              lastWebSpeechResultAtRef.current = Date.now();
              const cleanChunk = cleanBilingualTranscript(chunk);
              if (!cleanChunk) return;
              setVoiceDraft((prev) => ({
                ...prev,
                transcript: prev.transcript.trim()
                  ? `${prev.transcript.trimEnd()} ${cleanChunk}`
                  : cleanChunk,
              }));
            },
            onUnsupportedOrError: (code) => {
              if (
                code === 'unsupported' ||
                code === 'service-not-allowed' ||
                code === 'language-not-supported' ||
                code === 'not-allowed' ||
                code === 'start-failed' ||
                code === 'network'
              ) {
                webSpeechBrokenRef.current = true;
              }
            },
          });
        }
      };

      connectLiveTranscribeWs(voiceDraftRef.current.voiceLang, activateFallbackLive);

      // 2) Single-AudioContext DSP PCM Streamer: feeds primary-speaker audio into Live WebSocket
      //    and automatically provides fast HTTP VAD WAV chunking whenever WS is unavailable.
      const pcmHandle = startLivePcmChunkCapture({
        stream,
        audioContext: unlockedAudioCtx,
        onPcm16kFrame: (b64Pcm16k) => {
          const ws = liveWsRef.current;
          if (ws && ws.readyState === WebSocket.OPEN && !discardingRecordingRef.current) {
            ws.send(JSON.stringify({ audio: b64Pcm16k }));
          }
        },
        shouldSkipWavChunks: () => liveWsReadyRef.current,
        onChunkReady: (wavBlob) => {
          if (liveWsReadyRef.current) return;
          const webSpeechRecent =
            !isMobileDevice &&
            !webSpeechBrokenRef.current &&
            lastWebSpeechResultAtRef.current > 0 &&
            Date.now() - lastWebSpeechResultAtRef.current < 3500;
          if (webSpeechRecent) return;
          livePcmQueueRef.current.push(wavBlob);
          void drainLivePcmQueue();
        },
      });
      livePcmStopRef.current = pcmHandle.stop;
      setActiveMicAnalyser(pcmHandle.analyser);

      voiceTimerRef.current = window.setInterval(() => {
        totalSeconds += 1;
        setVoiceSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      if (unlockedAudioCtx) {
        void unlockedAudioCtx.close().catch(() => {});
      }
      setActiveMicStream(null);
      setActiveMicAnalyser(null);
      const errName = err instanceof DOMException ? err.name : 'not-allowed';
      setError(formatSpeechErrorMessage(errName, isKm));
    }
  }

  function inferAudioMimeType(file: File): string {
    const rawType = (file.type || '').toLowerCase().trim();
    if (rawType.startsWith('audio/')) {
      if (rawType === 'audio/x-m4a' || rawType === 'audio/m4a') return 'audio/mp4';
      if (rawType === 'audio/mp3') return 'audio/mpeg';
      return rawType;
    }
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    switch (ext) {
      case 'm4a':
      case 'mp4':
        return 'audio/mp4';
      case 'wav':
        return 'audio/wav';
      case 'ogg':
      case 'oga':
        return 'audio/ogg';
      case 'webm':
        return 'audio/webm';
      case 'aac':
        return 'audio/aac';
      case 'flac':
        return 'audio/flac';
      default:
        return 'audio/mpeg';
    }
  }

  async function processUploadedAudioFile(file: File) {
    if (!session?.user) {
      navigate('/login', { state: { from: '/tools/ai-voice-report' } });
      return;
    }
    if (!ensureVoiceToolQuotaAllowed()) return;
    if (file.size > MAX_VOICE_FILE_BYTES) {
      setError(
        isKm
          ? 'ឯកសារសំឡេងត្រូវតែមានទំហំតូចជាង 60 MB។'
          : 'Audio file must be under 60 MB.'
      );
      return;
    }
    const inferredMime = inferAudioMimeType(file);
    const sid = createVoiceSessionId();
    const stamp = formatReportTimestamp(new Date(), isKm ? 'km' : 'en');
    const titleFromFile = file.name.replace(/\.[^.]+$/, '') || (isKm ? 'ឯកសារសំឡេង' : 'Uploaded Audio');
    const nextDraft: VoiceDraftState = {
      ...createDefaultVoiceDraft(isKm),
      sessionId: sid,
      docTitle: titleFromFile,
      timestampLabel: stamp,
      voiceLang: voiceDraftRef.current.voiceLang,
      audioMimeType: inferredMime,
      audioSizeBytes: file.size,
      audioDurationSeconds: 0,
      updatedAt: new Date().toISOString(),
    };
    setVoiceSeconds(0);
    setVoiceDraft(nextDraft);
    saveRecordedAudioLocally(file, inferredMime, file.name, 0);
    await persistCurrentSessionToHistory({
      draft: nextDraft,
      audioBlob: file,
      fileName: file.name,
    });
    showVoiceStatus(
      isKm
        ? 'បានរក្សាទុកឯកសារសំឡេង! ចុច "បំប្លែងសំឡេងជាអក្សរ" ឬ "កែឯកសារ / បង្កើតសង្ខេប AI" នៅពេលរួចរាល់។'
        : 'Audio saved to History! Click "Transcribe Audio" or "Edit Document / Generate Summary" whenever ready.'
    );
  }

  async function handleAudioFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processUploadedAudioFile(file);
  }

  async function handleAudioFilesDropped(files: File[]) {
    const audioFile =
      files.find((f) => {
        const lower = f.name.toLowerCase();
        return (
          f.type.startsWith('audio/') ||
          /\.(mp3|wav|m4a|mp4|webm|ogg|oga|aac|flac)$/i.test(lower)
        );
      }) ?? files[0];
    if (!audioFile) return;
    await processUploadedAudioFile(audioFile);
  }

  async function handleSelectHistoryRecording(id: string) {
    if (voiceRecording || voiceProcessing || running) return;
    const rec = await loadVoiceRecordingById(id);
    if (!rec) return;

    if (savedAudioUrlRef.current) {
      URL.revokeObjectURL(savedAudioUrlRef.current);
      savedAudioUrlRef.current = null;
    }
    savedAudioBlobRef.current = rec.audioBlob;
    if (rec.audioBlob && rec.audioBlob.size > 0) {
      const url = URL.createObjectURL(rec.audioBlob);
      savedAudioUrlRef.current = url;
      setSavedAudioUrl(url);
      setSavedAudioName(rec.audioFileName || 'meeting-recording.wav');
    } else {
      setSavedAudioUrl(null);
      setSavedAudioName(null);
    }

    skipNextVoiceSaveRef.current = true;
    const restoredDraft: VoiceDraftState = {
      sessionId: rec.id,
      docTitle: rec.docTitle,
      participants: rec.participants,
      timestampLabel: rec.timestampLabel,
      voiceLang: rec.voiceLang,
      outputMode: 'report',
      transcript: rec.transcript,
      reportMarkdown: rec.reportMarkdown,
      audioDurationSeconds: rec.audioDurationSeconds,
      audioMimeType: rec.audioMimeType,
      audioSizeBytes: rec.audioSizeBytes,
      updatedAt: rec.updatedAt,
    };
    setVoiceDraft(restoredDraft);
    setVoiceSeconds(rec.audioDurationSeconds || 0);
    setInterimTranscript('');
    saveVoiceDraft(restoredDraft, session?.user?.id);
    setAutoSaveState('saved');
    setError(null);
  }

  function resetActiveVoiceWorkspace() {
    if (savedAudioUrlRef.current) {
      URL.revokeObjectURL(savedAudioUrlRef.current);
      savedAudioUrlRef.current = null;
    }
    savedAudioBlobRef.current = null;
    setSavedAudioUrl(null);
    setSavedAudioName(null);
    setInterimTranscript('');
    setVoiceSeconds(0);
    skipNextVoiceSaveRef.current = true;
    const fresh = createDefaultVoiceDraft(isKm);
    setVoiceDraft(fresh);
    clearVoiceDraft(session?.user?.id);
    setAutoSaveState('saved');
    clearConversation();
  }

  async function handleConfirmDeleteVoice() {
    const target = voiceDeleteTarget;
    if (!target) return;
    setVoiceDeleteTarget(null);
    const userScope = session?.user?.id || 'guest';

    if (target.kind === 'active') {
      livePcmQueueRef.current = [];
      liveTranscribeAbortRef.current?.abort();
      closeLiveTranscribeWsImmediate();
      if (voiceRecording) {
        discardingRecordingRef.current = true;
        liveStreamStopRef.current?.();
        liveStreamStopRef.current = null;
        void livePcmStopRef.current?.();
        livePcmStopRef.current = null;
        if (voiceTimerRef.current) {
          window.clearInterval(voiceTimerRef.current);
          voiceTimerRef.current = null;
        }
        voiceRecorderRef.current?.stop();
        setVoiceRecording(false);
      }
      const sid = voiceDraftRef.current.sessionId;
      if (sid) {
        const updated = await deleteVoiceRecordingFromHistory(sid, userScope);
        setVoiceHistory(updated);
      }
      resetActiveVoiceWorkspace();
      showVoiceStatus(
        isKm
          ? 'បានលុបការថតសំឡេង និងឯកសារដោយជោគជ័យ។'
          : 'Recording and document deleted successfully.'
      );
      return;
    }

    const updated = await deleteVoiceRecordingFromHistory(target.item.id, userScope);
    setVoiceHistory(updated);
    if (voiceDraftRef.current.sessionId === target.item.id) {
      resetActiveVoiceWorkspace();
    }
    showVoiceStatus(
      isKm
        ? 'បានលុបការថតសំឡេងចេញពីប្រវត្តិដោយជោគជ័យ។'
        : 'Recording deleted from history successfully.'
    );
  }

  function handleVoiceExportDocx() {
    const md = buildVoiceDocumentMarkdown({
      title: voiceDraft.docTitle,
      timestampLabel: voiceDraft.timestampLabel,
      participants: voiceDraft.participants,
      transcript: voiceDraft.transcript,
      reportMarkdown: voiceDraft.reportMarkdown,
      isKm,
    });
    downloadDocxDocument(
      {
        title: voiceDraft.docTitle || tr.name,
        subtitle: tr.category,
        contentMarkdown: md,
        generatedAt: voiceDraft.timestampLabel || formatReportTimestamp(new Date(), isKm ? 'km' : 'en'),
      },
      voiceDraft.docTitle || tool?.slug
    );
  }

  async function handleVoiceExportPdf() {
    if (voiceExportingPdf) return;
    setVoiceExportingPdf(true);
    try {
      const md = buildVoiceDocumentMarkdown({
        title: voiceDraft.docTitle,
        timestampLabel: voiceDraft.timestampLabel,
        participants: voiceDraft.participants,
        transcript: voiceDraft.transcript,
        reportMarkdown: voiceDraft.reportMarkdown,
        isKm,
      });
      await exportMarkdownAsPdf(voiceDraft.docTitle || tr.name, md, {
        generatedAt: voiceDraft.timestampLabel || formatReportTimestamp(new Date(), isKm ? 'km' : 'en'),
        subtitle: tr.category,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export PDF.');
    } finally {
      setVoiceExportingPdf(false);
    }
  }

  if (loading) {
    return (
      <div className="pt-20 max-w-3xl mx-auto px-4 w-full">
        <div className="h-10 w-48 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse mb-8" />
        <div className="h-64 rounded-3xl bg-slate-100 dark:bg-slate-900 animate-pulse" />
      </div>
    );
  }

  if (!tool) {
    return (
      <div className="pt-24 max-w-xl mx-auto px-4 text-center">
        <p className="text-slate-500">{isKm ? 'រកមិនឃើញឧបករណ៍នេះទេ។' : 'Tool not found.'}</p>
        <Link to="/tools" className="btn-primary mt-4">
          {t('tool.backToTools')}
        </Link>
      </div>
    );
  }

  const Icon = getToolIcon(tool.icon);
  const tr = translateTool(tool, lang);
  const effectivePlan = resolveToolPlan(tool, walletCreditPerUsd);
  const toolPermParams = getQuotaParamsForTool(tool.slug);
  const quotaState = getEffectiveDailyQuota({
    profile,
    ...toolPermParams,
    toolLimitFree: null,
    usedToday: usageToday,
  });
  const isPro = quotaState.effectivePlan === 'pro';
  const effectiveLimit = quotaState.limit ?? 0;
  const remaining = quotaState.remaining ?? 0;
  const hasToolBypass =
    profile?.role === 'admin' ||
    profile?.role === 'teacher' ||
    isProActive(profile) ||
    hasPurchased ||
    walletUnlockedTools.includes(tool.slug);
  const proTrialInfo = getProTrialInfoForTool(tool.slug, effectivePlan.is_pro, walletTrialUsage);
  const isToolBlockedByAdmin =
    !canAccessTool(tool.slug) ||
    (quotaState.hasConfiguredLimit && effectiveLimit === 0);
  const showQuotaBadge = Boolean(
    session &&
      !isToolBlockedByAdmin &&
      (quotaState.isUnlimited || (quotaState.hasConfiguredLimit && effectiveLimit > 0))
  );
  const starterPrompts = getToolStarterPrompts(tool.slug, isKm);
  const limitReached = Boolean(
    session && !isToolBlockedByAdmin && quotaState.reachedLimit && effectiveLimit > 0
  );
  const isImageTool = tool.slug === 'ai-image-generator' || tool.slug === 'ai-logo-generator';
  const isPresentationTool = tool.slug === 'ai-presentation';
  const isMathTool = tool.slug === 'ai-math-solver';
  const isVoiceReportTool = tool.slug === 'ai-voice-report';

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
        visible={floatingBarVisible && !keyboardOpen}
        onBack={() => navigate('/tools')}
        backLabel={isKm ? 'ត្រឡប់' : 'Back'}
        backAriaLabel={t('tool.backToTools')}
        rightActions={
          <>
            {effectivePlan.is_pro ? (
              <>
                <Link
                  to="/dashboard?tab=topup"
                  data-testid="tool-pro-credit-badge"
                  className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 px-2.5 py-0.5 rounded-full tabular-nums hover:bg-amber-100/80 dark:hover:bg-amber-900/50 transition-colors"
                  title={
                    isKm
                      ? 'កាត់ Credit តែពេលបង្កើតចេញលទ្ធផល (1 Credit = $0.05)'
                      : 'Deducted only when output completes ($0.05/Credit)'
                  }
                >
                  <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                  <span>
                    {effectivePlan.creditCost} Credit ($
                    {(effectivePlan.creditCost / Math.max(1, walletCreditPerUsd)).toFixed(2)})
                  </span>
                </Link>
                {session &&
                  !hasToolBypass &&
                  proTrialInfo.trialLimit > 0 &&
                  (walletCredit === null || walletCredit < effectivePlan.creditCost) && (
                    <span
                      data-testid="tool-trial-badge"
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border tabular-nums ${
                        proTrialInfo.hasFreeTrialAvailable
                          ? 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border-sky-200/80 dark:border-sky-800/60'
                          : 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border-rose-200/80 dark:border-rose-800/60'
                      }`}
                    >
                      {proTrialInfo.hasFreeTrialAvailable
                        ? isKm
                          ? `សាកល្បង ${proTrialInfo.remainingTrials}/${proTrialInfo.trialLimit} ដង`
                          : `Free trial ${proTrialInfo.remainingTrials}/${proTrialInfo.trialLimit}`
                        : isKm
                          ? 'អស់សិទ្ធិសាកល្បង'
                          : 'Trial used'}
                    </span>
                  )}
              </>
            ) : (
              <span
                data-testid="tool-free-badge"
                className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 px-2.5 py-0.5 rounded-full"
              >
                {isKm ? 'ឥតគិតថ្លៃ' : 'Free'}
              </span>
            )}

            {showQuotaBadge && (
              <span
                data-testid="tool-quota-badge"
                className="hidden sm:inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded-full tabular-nums"
              >
                <Zap className="w-3 h-3 text-brand-500" />
                {quotaState.isUnlimited
                  ? isKm
                    ? 'មិនកំណត់'
                    : 'Unlimited'
                  : effectivePlan.is_pro && isPro
                    ? `Pro ${remaining}/${effectiveLimit}`
                    : isKm
                      ? `នៅសល់ ${remaining}/${effectiveLimit} ថ្ងៃនេះ`
                      : `${remaining}/${effectiveLimit} left`}
              </span>
            )}

            <button
              type="button"
              data-testid="tool-history-btn"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center gap-1 rounded-full px-2 h-6 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              aria-label={t('chat.history')}
            >
              <History className="w-3 h-3" />
              <span>{t('chat.history')}</span>
              {messages.length > 0 && (
                <span className="rounded-full bg-brand-100 dark:bg-brand-900/60 text-brand-700 dark:text-brand-300 px-1.5 py-0 text-[10px] font-bold tabular-nums">
                  {messages.length}
                </span>
              )}
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => setClearConfirmTarget({ kind: 'current' })}
                className="inline-flex items-center gap-1 rounded-full px-2 h-6 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                aria-label={isKm ? 'ចាប់ផ្តើមថ្មី' : 'New Chat'}
                title={isKm ? 'ចាប់ផ្តើមថ្មី' : 'New Chat'}
              >
                <Trash2 className="w-3 h-3" />
                <span className="hidden sm:inline">{isKm ? 'ចាប់ផ្តើមថ្មី' : 'New Chat'}</span>
              </button>
            )}

            {session && (
              <button
                type="button"
                onClick={toggleFavorite}
                className="grid place-items-center w-6 h-6 rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label={isKm ? 'ចូលចិត្ត' : 'Favorite'}
              >
                <Heart className={`w-3 h-3 ${isFavorite ? 'fill-rose-500 text-rose-500' : ''}`} />
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowInfo(true)}
              className="grid place-items-center w-6 h-6 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label={isKm ? 'ព័ត៌មានឧបករណ៍ និងមតិ' : 'Tool details and reviews'}
              title={isKm ? 'ព័ត៌មានឧបករណ៍ និងមតិ' : 'Tool details & reviews'}
            >
              <Info className="w-3 h-3" />
            </button>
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
        <div
          className={`w-full min-w-0 ${
            isVoiceReportTool
              ? 'max-w-7xl pt-14 sm:pt-14 pb-6 sm:pb-8 px-2 sm:px-5'
              : 'max-w-3xl pt-14 sm:pt-14 pb-6 sm:pb-8 px-3.5 sm:px-5'
          } mx-auto space-y-3 sm:space-y-4`}
        >

          {(messages.length === 0 || isVoiceReportTool) && (
            <div className={isVoiceReportTool ? 'py-0' : 'py-1 sm:py-4'}>
              <div
                className={
                  isVoiceReportTool
                    ? 'flex flex-col sm:flex-row items-center justify-center text-center sm:text-left gap-2.5 sm:gap-3 mb-2.5 sm:mb-3'
                    : 'flex flex-col items-center text-center mb-4 sm:mb-5'
                }
              >
                <div
                  className={`grid place-items-center rounded-2xl bg-gradient-to-br from-brand-500 to-accent-500 text-white shadow-soft shrink-0 ${
                    isVoiceReportTool
                      ? 'w-9 h-9'
                      : 'w-11 h-11 sm:w-12 sm:h-12 mb-2.5 sm:mb-3'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <h2
                    className={`font-extrabold tracking-tight text-slate-900 dark:text-white ${
                      isVoiceReportTool ? 'text-lg sm:text-xl leading-tight' : 'text-xl sm:text-3xl'
                    }`}
                  >
                    {tr.name}
                  </h2>
                  <p
                    className={`text-slate-500 dark:text-slate-400 leading-relaxed ${
                      isVoiceReportTool
                        ? 'text-xs mt-0.5 max-w-xl'
                        : 'text-sm sm:text-base mt-1 sm:mt-1.5 max-w-2xl'
                    }`}
                  >
                    {tr.description}
                  </p>
                </div>
              </div>

              {isVoiceReportTool && (
                <div className="mb-2">
                  {!session && (
                    <div
                      data-testid="voice-report-signin-banner"
                      className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 px-4 py-2.5 text-xs sm:text-sm"
                    >
                      <span className="text-slate-600 dark:text-slate-300">
                        {isKm
                          ? 'សូមចូលគណនីដើម្បីប្រើប្រាស់ និងរក្សាទុកចំនួនដងប្រចាំថ្ងៃរបស់អ្នក។'
                          : 'Sign in to run this AI tool and track your daily usage.'}
                      </span>
                      <Link
                        to="/login"
                        state={{ from: '/tools/ai-voice-report' }}
                        data-testid="voice-report-signin-link"
                        className="btn-primary !py-1.5 !px-3.5 text-xs whitespace-nowrap shrink-0"
                      >
                        {t('nav.signin')}
                      </Link>
                    </div>
                  )}
                  {limitReached && !limitBannerDismissed && (
                    <div
                      data-testid="voice-report-limit-banner"
                      className="mb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/40 px-4 py-2.5 text-xs sm:text-sm"
                    >
                      <div className="space-y-0.5">
                        <p className="font-bold text-rose-800 dark:text-rose-100">
                          {t('toolStatus.dailyLimit.title')}
                        </p>
                        <p className="text-rose-700 dark:text-rose-200 font-medium">
                          {t('toolStatus.dailyLimit.message', {
                            used: usageToday,
                            limit: effectiveLimit,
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
                  <VoiceReportWorkspace
                    isKm={isKm}
                    draft={voiceDraft}
                    onUpdateDraft={(patch) => setVoiceDraft((prev) => ({ ...prev, ...patch }))}
                    interimTranscript={interimTranscript}
                    autoSaveState={autoSaveState}
                    voiceRecording={voiceRecording}
                    voiceSeconds={voiceSeconds}
                    voiceProcessing={voiceProcessing}
                    voiceProgressText={voiceProgressText}
                    running={running}
                    micStream={activeMicStream}
                    micAnalyser={activeMicAnalyser}
                    liveProcessingChunk={liveChunkStreaming}
                    savedAudioUrl={savedAudioUrl}
                    savedAudioName={savedAudioName}
                    exportingPdf={voiceExportingPdf}
                    historyItems={voiceHistory}
                    activeSessionId={voiceDraft.sessionId}
                    hasRecordedAudio={Boolean(savedAudioBlobRef.current)}
                    statusBanner={voiceStatusBanner}
                    onDismissStatusBanner={() => setVoiceStatusBanner(null)}
                    onStartNewRecording={() => void startVoiceCapture({ continueExisting: false })}
                    onContinueRecording={() => void startVoiceCapture({ continueExisting: true })}
                    onStopRecording={stopVoiceRecording}
                    onRequestDiscardCurrent={() => setVoiceDeleteTarget({ kind: 'active' })}
                    onSelectAudioClick={() => {
                      if (!session?.user) {
                        navigate('/login', { state: { from: '/tools/ai-voice-report' } });
                        return;
                      }
                      audioInputRef.current?.click();
                    }}
                    onAudioFilesDropped={handleAudioFilesDropped}
                    onGenerateSummary={() => void handleGenerateVoiceSummary()}
                    onTranscribeAudioOnly={() => void handleTranscribeAudioOnlyClick()}
                    onSelectHistoryItem={(id) => void handleSelectHistoryRecording(id)}
                    onRequestDeleteHistoryItem={(item) => setVoiceDeleteTarget({ kind: 'history', item })}
                    onExportDocx={handleVoiceExportDocx}
                    onExportPdf={() => void handleVoiceExportPdf()}
                  />
                </div>
              )}

              {!isVoiceReportTool && starterPrompts.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => sendPrompt(prompt)}
                      className="group text-left rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white/80 dark:bg-slate-900/50 p-4 text-sm text-slate-700 dark:text-slate-200 hover:border-brand-500/50 hover:bg-brand-50/40 dark:hover:bg-brand-950/25 transition-all"
                    >
                      <div className="flex items-start gap-2.5">
                        <Sparkles className="w-4 h-4 text-brand-500 shrink-0 mt-0.5 opacity-80 group-hover:opacity-100" />
                        <span className="leading-relaxed">{prompt}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {isVoiceReportTool && messages.length > 0 && (
            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {isKm ? 'ប្រវត្តិសន្ទនា និងការកែលម្អបន្ថែម' : 'Follow-up & Revision Thread'}
              </p>
            </div>
          )}

          {messages.map((m, i) => {
            const isEmptyStreaming =
              running && i === messages.length - 1 && m.role === 'assistant' && !m.content && !m.imageUrl;
            const isFinishedAssistant = m.role === 'assistant' && !(running && i === messages.length - 1);
            const slides =
              isFinishedAssistant && isPresentationTool && m.content
                ? parsePresentationSlides(m.content)
                : [];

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

                      {!running && (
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
                  <span className="truncate">{tr.name}</span>
                </div>
                <div className="hidden sm:grid place-items-center w-8 h-8 rounded-full bg-gradient-to-br from-brand-500/15 to-accent-500/15 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5">
                  <Sparkles className="w-4 h-4" />
                </div>

                <div className="flex-1 min-w-0 w-full max-w-full overflow-hidden">
                  {isEmptyStreaming ? (
                    <div className="flex gap-1.5 py-2.5" aria-label="AI is generating">
                      <span className="w-2 h-2 rounded-full bg-brand-400 animate-bounce" style={{ animationDelay: '0ms' }} />
                      <span className="w-2 h-2 rounded-full bg-brand-400 animate-bounce" style={{ animationDelay: '150ms' }} />
                      <span className="w-2 h-2 rounded-full bg-brand-400 animate-bounce" style={{ animationDelay: '300ms' }} />
                    </div>
                  ) : (
                    <>
                      {m.imageUrl ? (
                        <div className="space-y-3">
                          <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 max-w-lg">
                            <img
                              src={m.imageUrl}
                              alt={m.content || (isKm ? 'រូបភាពដែលបានបង្កើត' : 'Generated visual')}
                              className="w-full h-auto block"
                            />
                          </div>
                          {m.content && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                              {m.content}
                            </p>
                          )}
                        </div>
                      ) : (
                        <FormattedMessage content={m.content} />
                      )}

                      {slides.length > 0 && (
                        <div className="mt-4 space-y-3">
                          <div className="flex items-center gap-2 text-xs font-semibold text-brand-600 dark:text-brand-400 uppercase tracking-wider">
                            <Presentation className="w-3.5 h-3.5" />
                            <span>
                              {isKm
                                ? `មើលស្លាយបទបង្ហាញ (${slides.length} ស្លាយ)`
                                : `Slide Deck Preview (${slides.length} slides)`}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {slides.map((s) => (
                              <div
                                key={s.slideNumber}
                                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-bold text-brand-600 dark:text-brand-400 uppercase">
                                    {isKm ? `ស្លាយទី ${s.slideNumber}` : `Slide ${s.slideNumber}`}
                                  </span>
                                </div>
                                <h4 className="font-bold text-sm text-slate-900 dark:text-white leading-snug">
                                  {s.title}
                                </h4>
                                {s.bullets.length > 0 && (
                                  <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
                                    {s.bullets.slice(0, 4).map((b, bIdx) => (
                                      <li key={bIdx}>{b}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {isFinishedAssistant && (
                        <div className="flex flex-wrap items-center gap-2 mt-3">
                          {m.imageUrl ? (
                            <div className="inline-flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void downloadGeneratedImage(m.imageUrl!, i)}
                                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold bg-brand-600 text-white hover:bg-brand-700 transition-colors"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>{isKm ? 'ទាញយករូបភាព PNG' : 'Download PNG'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSavePreviewModal({
                                    url: m.imageUrl!,
                                    filename: `edu-ai-image-${i + 1}.png`,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                                <span>{t('photo.saveMobileHint')}</span>
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => copyMessage(i, m.content)}
                              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 min-h-[40px] text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
                            >
                              {copiedIdx === i ? (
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
                          )}

                          {!m.imageUrl && m.content.trim().length > 0 && (
                            <>
                              <button
                                type="button"
                                disabled={exportingPdfIdx === i}
                                onClick={() => handleExportPdf(i, m.content, isPresentationTool)}
                                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 min-h-[40px] text-xs font-semibold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-950/50 hover:bg-brand-100 dark:hover:bg-brand-900/60 transition-colors disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>
                                  {exportingPdfIdx === i
                                    ? isKm
                                      ? 'កំពុងបង្កើត PDF...'
                                      : 'Exporting PDF...'
                                    : isPresentationTool
                                      ? isKm
                                        ? 'ទាញយកស្លាយ PDF'
                                        : 'Download Slides PDF'
                                      : isKm
                                        ? 'ទាញយកជា PDF'
                                        : 'Download PDF'}
                                </span>
                              </button>
                              <button
                                type="button"
                                data-testid="download-word-btn"
                                onClick={() =>
                                  downloadDocxDocument(
                                    {
                                      title: tr.name,
                                      subtitle: tr.category,
                                      contentMarkdown: m.content,
                                      generatedAt: formatReportTimestamp(new Date(), isKm ? 'km' : 'en'),
                                    },
                                    tool.slug
                                  )
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 min-h-[40px] text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>{isKm ? 'ទាញយក Word (.docx)' : 'Download Word (.docx)'}</span>
                              </button>
                            </>
                          )}

                          {!isVoiceReportTool && (m.enginesUsed?.length || m.engine) && (
                            <span className="text-[11px] font-medium text-slate-400 px-2 py-0.5">
                              AI Smart
                            </span>
                          )}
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
                  {(errorKind === 'dailyLimit' || errorCode === 'DAILY_LIMIT_REACHED') ? (
                    <>
                      <p className="font-bold text-rose-800 dark:text-rose-100">
                        {t('toolStatus.dailyLimit.title')}
                      </p>
                      <p>
                        {t('toolStatus.dailyLimit.message', {
                          used: usageToday,
                          limit: effectiveLimit,
                        })}
                      </p>
                    </>
                  ) : (errorKind === 'outOfCredits' || errorCode === 'INSUFFICIENT_CREDIT') ? (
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
                {(errorKind === 'dailyLimit' || errorCode === 'DAILY_LIMIT_REACHED') ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setErrorCode(null);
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
                ) : (errorKind === 'outOfCredits' || errorCode === 'INSUFFICIENT_CREDIT') ? (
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
                        setErrorCode(null);
                        setErrorKind('none');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-200 hover:bg-rose-100/70 dark:hover:bg-rose-900/40 shrink-0 whitespace-nowrap"
                    >
                      {t('toolStatus.outOfCredits.close')}
                    </button>
                  </>
                ) : (
                  <>
                    {lastFailedTurn && !running && (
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
                        setErrorCode(null);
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

      {isVoiceReportTool && (
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.m4a,.webm,.ogg"
          className="hidden"
          onChange={handleAudioFileUpload}
        />
      )}

      {/* Floating Gemini-Style Bottom Composer (hidden on clean Voice Studio unless follow-up messages exist) */}
      {(!isVoiceReportTool || messages.length > 0) && (
        <div className="shrink-0 bg-white/95 dark:bg-slate-950/95 border-t border-slate-200/70 dark:border-slate-800/70 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom,0px))] sm:pb-3.5 px-3.5 sm:px-4">
          <div className="max-w-3xl mx-auto">
            {!session && (
              <div className="mb-2.5 flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 px-4 py-2.5 text-xs sm:text-sm">
                <span className="text-slate-600 dark:text-slate-300">
                  {isKm
                    ? 'សូមចូលគណនីដើម្បីប្រើប្រាស់ និងរក្សាទុកចំនួនដងប្រចាំថ្ងៃរបស់អ្នក។'
                    : 'Sign in to run this AI tool and track your daily usage.'}
                </span>
                <Link
                  to="/login"
                  state={{ from: `/tools/${tool.slug}` }}
                  className="btn-primary !py-1.5 !px-3.5 text-xs whitespace-nowrap shrink-0"
                >
                  {t('nav.signin')}
                </Link>
              </div>
            )}

            {limitReached && !limitBannerDismissed && (
              <div className="mb-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-brand-200 dark:border-brand-800/60 bg-brand-50/90 dark:bg-brand-950/40 px-4 py-2.5 text-xs sm:text-sm">
                <div className="space-y-0.5">
                  <p className="font-bold text-brand-900 dark:text-brand-100">
                    {t('toolStatus.dailyLimit.title')}
                  </p>
                  <p className="text-brand-800 dark:text-brand-200">
                    {t('toolStatus.dailyLimit.message', {
                      used: usageToday,
                      limit: effectiveLimit,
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

            {isImageTool && (
              <div className="mb-2 flex flex-wrap items-center gap-2 px-1">
                <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
                  {IMAGE_ASPECT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setImageSize(opt.id)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                        imageSize === opt.id
                          ? 'bg-brand-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {isKm ? opt.labelKm : opt.labelEn}
                    </button>
                  ))}
                </div>
                <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1 overflow-x-auto max-w-full">
                  {IMAGE_STYLE_OPTIONS.map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => setImageStyle(style.id)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                        imageStyle === style.id
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {isKm ? style.labelKm : style.labelEn}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {isMathTool && (
              <div className="mb-2 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5">
                <span className="text-[11px] font-medium text-slate-400 shrink-0">
                  {isKm ? 'និមិត្តសញ្ញា:' : 'Math:'}
                </span>
                {MATH_QUICK_SYMBOLS.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => setInput((prev) => `${prev}${sym}`)}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-brand-500/60 shrink-0"
                  >
                    {sym}
                  </button>
                ))}
              </div>
            )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendPrompt(input);
            }}
            className={`border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-glass transition-shadow focus-within:ring-2 focus-within:ring-brand-500/40 ${
              isVoiceReportTool
                ? 'rounded-2xl px-3 pt-2 pb-1.5'
                : 'rounded-3xl px-3.5 pt-3 pb-2.5'
            }`}
          >
            <AttachmentPreviewList
              attachments={attachments}
              onRemove={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
              isKm={isKm}
            />

            <label htmlFor="tool-prompt-input" className="sr-only">
              {tr.name}
            </label>
            <textarea
              ref={textareaRef}
              id="tool-prompt-input"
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
                  sendPrompt(input);
                }
              }}
              placeholder={
                isImageTool
                  ? isKm
                    ? 'ពិពណ៌នារូបភាព ឬឡូហ្គោដែលអ្នកចង់បង្កើត (AI Image)...'
                    : 'Describe the image or logo you want AI to generate...'
                  : isVoiceReportTool
                    ? isKm
                      ? 'សួរ AI បន្ថែម ឬសុំកែសម្រួលរបាយការណ៍នៅទីនេះ...'
                      : 'Ask AI to refine, translate, or expand this meeting report...'
                    : isKm
                      ? 'សួរ និយាយជាសំឡេង ឬភ្ជាប់រូបភាព/ឯកសារនៅទីនេះ...'
                      : 'Ask anything, use voice input, or drop an image / PDF...'
              }
              className={`w-full resize-none bg-transparent px-1.5 text-sm sm:text-[15px] text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none max-h-40 leading-relaxed ${
                isVoiceReportTool ? 'py-0.5 min-h-[1.75rem]' : 'py-1 min-h-[2.25rem]'
              }`}
            />

            <div className="flex items-center justify-between gap-2 pt-1.5 mt-1 border-t border-slate-100 dark:border-slate-800/80">
              <div className="flex items-center gap-1.5">
                {!isImageTool && (
                  <AttachmentTriggerButton
                    variant="composer"
                    disabled={running}
                    count={attachments.length}
                    onFilesAdded={(items) => {
                      setError(null);
                      setAttachments((prev) => [...prev, ...items]);
                    }}
                    onError={(msg) => setError(msg)}
                    isKm={isKm}
                  />
                )}
                <CameraCaptureButton
                  variant="composer"
                  disabled={running}
                  count={attachments.length}
                  onCapture={(items) => {
                    setError(null);
                    setAttachments((prev) => [...prev, ...items]);
                  }}
                  onError={(msg) => setError(msg)}
                  isKm={isKm}
                />
                <VoiceInputButton
                  disabled={running}
                  isKm={isKm}
                  onAppendTranscript={(spoken) =>
                    setInput((prev) => (prev.trim() ? `${prev.trimEnd()} ${spoken}` : spoken))
                  }
                  onError={(msg) => setError(msg)}
                />
                <span className="text-xs text-slate-400 hidden sm:inline">
                  {isVoiceReportTool
                    ? isKm
                      ? 'របាយការណ៍ប្រជុំស្វ័យប្រវត្តិ · Enter ផ្ញើ'
                      : 'Meeting Voice Report · Enter to send'
                    : isKm
                      ? 'AI Smart · Enter ផ្ញើ'
                      : 'AI Smart · Enter to send'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {showQuotaBadge && !quotaState.isUnlimited && (
                  <span className="text-xs text-slate-400 sm:hidden tabular-nums">
                    {remaining}/{effectiveLimit}
                  </span>
                )}
                {running ? (
                  <button
                    type="button"
                    onClick={stopStreaming}
                    aria-label={isKm ? 'បញ្ឈប់' : 'Stop generating'}
                    className="grid place-items-center w-9 h-9 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-300 dark:hover:bg-slate-700 transition-colors"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!input.trim() && attachments.length === 0}
                    aria-label={isKm ? 'ផ្ញើ' : 'Send prompt'}
                    className="grid place-items-center w-9 h-9 rounded-full bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-40 disabled:pointer-events-none transition-colors shadow-sm"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>
      )}

      {/* Clean Slide-Over Modal for Tool Details, Usage & Reviews */}
      {showInfo && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowInfo(false)}
        >
          <div
            className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid place-items-center w-12 h-12 rounded-2xl bg-gradient-to-br from-brand-500/15 to-accent-500/15 text-brand-600 dark:text-brand-400">
                  <Icon className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">{tr.name}</h3>
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    <span className="inline-flex items-center gap-1">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                      {Number(tool.rating).toFixed(1)} ({tool.reviews_count})
                    </span>
                    <span>·</span>
                    <span>{tr.category}</span>
                    <span>·</span>
                    <span>{effectivePlan.is_pro ? t('common.pro') : t('common.free')}</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowInfo(false)}
                className="grid place-items-center w-8 h-8 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label={isKm ? 'បិទ' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-slate-600 dark:text-slate-300 mt-4 leading-relaxed">
              {tr.description}
            </p>

            <div className="mt-5 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">{t('tool.dailyLimit')}</div>
                <div className="font-semibold mt-0.5 tabular-nums">
                  {quotaState.isUnlimited
                    ? t('tool.unlimited')
                    : quotaState.hasConfiguredLimit && !isToolBlockedByAdmin
                      ? isKm
                        ? `${effectiveLimit}/ថ្ងៃ`
                        : `${effectiveLimit}/day`
                      : isKm
                        ? 'មិនទាន់កំណត់'
                        : 'Not configured'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">{t('tool.remainingToday')}</div>
                <div className="font-semibold mt-0.5 tabular-nums">
                  {quotaState.isUnlimited
                    ? t('tool.unlimited')
                    : quotaState.hasConfiguredLimit && !isToolBlockedByAdmin
                      ? remaining
                      : isKm
                        ? 'គ្មានកម្រិត'
                        : 'No cap'}
                </div>
              </div>
            </div>

            {session && !isPro && effectivePlan.is_pro && !hasPurchased && effectivePlan.price > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowInfo(false);
                  setShowPayment(true);
                }}
                className="btn-accent w-full mt-4"
              >
                <ShoppingCart className="w-4 h-4" /> {t('tool.buyNow')} ${effectivePlan.price.toFixed(2)}
              </button>
            )}

            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800">
              <h4 className="text-sm font-semibold mb-3">{t('tool.reviews')}</h4>
              <div className="space-y-2.5">
                {[
                  {
                    name: isKm ? 'សុភាព L.' : 'Sopheap L.',
                    rating: 5,
                    text: isKm
                      ? 'ឧបករណ៍នេះជួយសន្សំសំចៃពេលវេលាសិក្សារបស់ខ្ញុំបានច្រើនណាស់!'
                      : 'This tool saved me hours of work!',
                  },
                  {
                    name: isKm ? 'ដារ៉ា K.' : 'Dara K.',
                    rating: 4,
                    text: isKm
                      ? 'មានប្រយោជន៍ខ្លាំងណាស់ សូមណែនាំដល់សិស្សនិស្សិតផ្សេងទៀត។'
                      : 'Very helpful, would recommend to other students.',
                  },
                ].map((r, i) => (
                  <div key={i} className="p-3 rounded-xl border border-slate-200/70 dark:border-slate-800 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{r.name}</span>
                      <div className="flex">
                        {Array.from({ length: 5 }).map((_, j) => (
                          <Star
                            key={j}
                            className={`w-3 h-3 ${j < r.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`}
                          />
                        ))}
                      </div>
                    </div>
                    <p className="text-slate-500 dark:text-slate-400 mt-1 text-xs">{r.text}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {showPayment && tool && (
        <PaymentModal
          open={showPayment}
          onClose={() => setShowPayment(false)}
          itemType="tool"
          itemId={tool.id}
          itemName={tr.name}
          amount={effectivePlan.price}
          onSuccess={() => setHasPurchased(true)}
        />
      )}

      <ImageSaveModal
        open={Boolean(savePreviewModal)}
        imageUrl={savePreviewModal?.url ?? null}
        filename={savePreviewModal?.filename ?? 'edu-ai-image.png'}
        isKm={isKm}
        onClose={() => setSavePreviewModal(null)}
      />

      {/* Account & Tool Memory History Drawer */}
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
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setClearConfirmTarget({ kind: 'current' })}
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

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <div className="rounded-2xl border border-brand-200/80 dark:border-brand-800/60 bg-brand-50/40 dark:bg-brand-950/25 p-3.5">
                <div className="text-xs font-bold text-brand-700 dark:text-brand-300">
                  {tr.name}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300 mt-1 tabular-nums">
                  {messages.length}{' '}
                  {isKm ? 'សារបានរក្សាទុកក្នុងគណនី' : 'saved messages for this tool'}
                </div>
              </div>

              {!session?.user ? (
                <div className="py-8 text-center space-y-3">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {isKm
                      ? 'ចូលគណនីដើម្បីរក្សាទុកប្រវត្តិ និង Memory ឆ្លងឧបករណ៍ដោយស្វ័យប្រវត្តិ។'
                      : 'Sign in to sync your tool conversation memory across devices.'}
                  </p>
                  <Link
                    to="/login"
                    onClick={() => setHistoryOpen(false)}
                    className="btn-primary text-xs"
                  >
                    {t('nav.signin')}
                  </Link>
                </div>
              ) : accountMemories.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t('chat.noHistory')}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                    {isKm ? 'Memory ឧបករណ៍ផ្សេងៗក្នុងគណនី' : 'Saved Account Tool Memories'}
                  </div>
                  {accountMemories.map((item) => {
                    const matched = findFallbackCatalogToolBySlug(item.toolSlug);
                    const itemTitle = matched
                      ? translateTool(matched, lang).name
                      : item.toolSlug === 'ai-tutor'
                        ? isKm
                          ? 'គ្រូជំនួយ AI ទូទៅ'
                          : 'AI Tutor Chat'
                        : item.toolSlug;
                    const lastMsg = item.messages[item.messages.length - 1]?.content ?? '';
                    const isCurrent = item.toolSlug === slug;
                    return (
                      <div
                        key={item.toolSlug}
                        className={`flex items-start justify-between gap-2 rounded-2xl border p-3 transition-colors ${
                          isCurrent
                            ? 'border-brand-500 bg-brand-50/50 dark:bg-brand-950/30'
                            : 'border-slate-200/80 dark:border-slate-800 hover:border-brand-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setHistoryOpen(false);
                            if (item.toolSlug === 'ai-tutor') {
                              navigate('/assistant');
                            } else if (item.toolSlug !== slug) {
                              navigate(`/tools/${item.toolSlug}`);
                            }
                          }}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {itemTitle}
                          </div>
                          {lastMsg && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {lastMsg}
                            </p>
                          )}
                          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
                            {item.messages.length}{' '}
                            {isKm ? 'សារ' : item.messages.length === 1 ? 'msg' : 'msgs'} ·{' '}
                            {new Date(item.updatedAt).toLocaleDateString()}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setClearConfirmTarget({
                              kind: 'memory',
                              toolSlug: item.toolSlug,
                              title: itemTitle,
                            })
                          }
                          aria-label={`${t('chat.deleteHistory')} ${itemTitle}`}
                          className="grid place-items-center w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      <VoiceDeleteConfirmModal
        open={Boolean(voiceDeleteTarget)}
        isKm={isKm}
        targetTitle={
          voiceDeleteTarget?.kind === 'history'
            ? voiceDeleteTarget.item.docTitle || (isKm ? 'ការថតសំឡេងនេះ' : 'this recording')
            : voiceDraft.docTitle || (isKm ? 'ការថតសំឡេងបច្ចុប្បន្ន' : 'this recording')
        }
        onCancel={() => setVoiceDeleteTarget(null)}
        onConfirm={() => void handleConfirmDeleteVoice()}
      />

      {clearConfirmTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tool-delete-confirm-title"
          data-testid="tool-delete-confirm-modal"
          onClick={() => setClearConfirmTarget(null)}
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
                  id="tool-delete-confirm-title"
                  className="text-base font-extrabold text-slate-900 dark:text-slate-100"
                >
                  {isKm ? 'ប្រយ័ត្នការច្រឡំលុប! បញ្ជាក់ការលុប?' : 'Confirm Delete History?'}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  {clearConfirmTarget.kind === 'current'
                    ? isKm
                      ? `តើអ្នកពិតជាចង់លុបប្រវត្តិការសន្ទនាសម្រាប់ "${tr.name}" មែនទេ? ទិន្នន័យនឹងត្រូវលុបចេញពីគណនីរបស់អ្នក។`
                      : `Are you sure you want to clear your conversation history for "${tr.name}"? This removes it from your synced account.`
                    : isKm
                      ? `តើអ្នកពិតជាចង់លុបប្រវត្តិ "${clearConfirmTarget.title}" ចេញពីគណនីរបស់អ្នកមែនទេ?`
                      : `Are you sure you want to delete saved account memory for "${clearConfirmTarget.title}"?`}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setClearConfirmTarget(null)}
                className="btn-outline !py-2 !px-4 text-xs"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="button"
                data-testid="tool-confirm-delete-btn"
                onClick={() => void handleConfirmClearHistory()}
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
        toolName={tr.name}
        isKm={isKm}
        onClose={() => setSystemStatusOpen(false)}
      />

      <InsufficientCreditModal
        open={insufficientCreditOpen}
        toolName={tr.name}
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
