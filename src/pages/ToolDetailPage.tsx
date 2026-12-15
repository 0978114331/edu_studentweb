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
  Loader2,
  Lock,
  Mic,
  Pencil,
  Presentation,
  RotateCcw,
  ShoppingCart,
  Sparkles,
  Square,
  Star,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type { AITool, Purchase } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import { getToolIcon } from '@/data/catalog';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import {
  generateAiImage,
  runAiToolDetailed,
  streamAssistantChat,
  transcribeVoiceAudio,
  type AiChatMessage,
} from '@/lib/aiClient';
import {
  chunkAudioBlobForTranscription,
  MAX_VOICE_FILE_BYTES,
} from '@/lib/audioChunker';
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
import { downloadWordDocument } from '@/lib/wordExport';
import { getEffectiveDailyQuota } from '@/lib/subscriptionEngine';
import { formatFriendlyAiError, getToolStarterPrompts } from '@/lib/toolPrompts';
import { translateTool } from '@/lib/i18nCatalog';
import { normalizeAudioMimeType } from '@/lib/speechRecognition';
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
import FormattedMessage from '@/components/FormattedMessage';
import { AttachmentPreviewList, AttachmentTriggerButton } from '@/components/AttachmentBar';
import CameraCaptureButton from '@/components/CameraCaptureButton';
import FloatingWorkspaceBar from '@/components/FloatingWorkspaceBar';
import ImageSaveModal from '@/components/ImageSaveModal';
import VoiceInputButton from '@/components/VoiceInputButton';
import PaymentModal from '@/components/PaymentModal';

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

  const [tool, setTool] = useState<AITool | null>(null);
  const [loading, setLoading] = useState(true);
  const [isFavorite, setIsFavorite] = useState(false);
  const [usageToday, setUsageToday] = useState(0);
  const [hasPurchased, setHasPurchased] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [showInfo, setShowInfo] = useState(false);

  const [messages, setMessages] = useState<ToolChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
  const [floatingBarVisible, setFloatingBarVisible] = useState(true);
  const [editingMsgIdx, setEditingMsgIdx] = useState<number | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [revealedEditIdx, setRevealedEditIdx] = useState<number | null>(null);
  const [memoryHydratedKey, setMemoryHydratedKey] = useState<string | null>(null);
  const [savePreviewModal, setSavePreviewModal] = useState<{ url: string; filename: string } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [accountMemories, setAccountMemories] = useState<AccountToolMemorySummary[]>([]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const programmaticScrollUntilRef = useRef(0);

  useEffect(() => {
    if (!slug) return;
    if (slug === 'photo-studio') {
      navigate('/photo-studio', { replace: true });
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
  }, [slug, navigate]);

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
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (voiceTimerRef.current) window.clearInterval(voiceTimerRef.current);
      if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
      if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
        voiceRecorderRef.current.stop();
      }
      voiceStreamRef.current?.getTracks().forEach((tr) => tr.stop());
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

  async function sendPrompt(
    promptText: string,
    overrideAttachments?: ChatAttachment[],
    baseMessages?: ToolChatMessage[]
  ) {
    if (!tool || running) return;
    const content = promptText.trim();
    const attached = overrideAttachments ?? attachments;
    if (!content && attached.length === 0) return;

    if (!session?.user) {
      navigate('/login');
      return;
    }

    const quota = getEffectiveDailyQuota({
      profile,
      toolLimitFree: tool.usage_limit_free,
      usedToday: usageToday,
    });
    if (quota.reachedLimit) {
      setError(
        quota.isAdminCappedPro
          ? isKm
            ? `គណនី Pro របស់អ្នកបានដល់កម្រិតប្រើប្រាស់ប្រចាំថ្ងៃ (${quota.limit} ដង) ដែល Admin បានកំណត់។`
            : `Your Pro account reached its daily admin cap (${quota.limit} runs).`
          : isKm
            ? 'អ្នកបានប្រើប្រាស់អស់ដែនកំណត់ប្រចាំថ្ងៃហើយ។ សូមអាប់គ្រេតទៅ Pro ដើម្បីប្រើមិនកំណត់។'
            : 'You have reached your daily free limit for this tool. Upgrade to Pro for unlimited usage.'
      );
      return;
    }

    const prior = baseMessages ?? messages;
    const userMessage: ToolChatMessage = {
      role: 'user',
      content,
      attachments: attached.length > 0 ? attached : undefined,
    };
    const nextHistory: ToolChatMessage[] = [...prior, userMessage];

    setError(null);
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
          styleHint:
            tool.slug === 'ai-logo-generator' && imageStyle === 'photorealistic'
              ? 'clean flat vector brand mark on neutral background'
              : chosenStyle?.hint,
          signal: controller.signal,
        });

        receivedAnyText = true;
        setMessages((prev) => {
          const updated = [...prev];
          const lastIdx = updated.length - 1;
          if (lastIdx >= 0 && updated[lastIdx].role === 'assistant') {
            updated[lastIdx] = {
              ...updated[lastIdx],
              content: generated.revisedPrompt || content,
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
      } else if (tool.slug === 'ai-voice-report') {
        const detailed = await runAiToolDetailed({
          slug: tool.slug,
          name: tool.name,
          description: tool.description,
          input: content,
          attachments: attached.map(({ name, mimeType, kind, data }) => ({
            name,
            mimeType,
            kind,
            data,
          })),
          lang,
          signal: controller.signal,
        });

        receivedAnyText = true;
        setMessages((prev) => {
          const updated = [...prev];
          const lastIdx = updated.length - 1;
          if (lastIdx >= 0 && updated[lastIdx].role === 'assistant') {
            updated[lastIdx] = {
              ...updated[lastIdx],
              content: detailed.output,
              engine: detailed.engine,
              model: detailed.model,
              enginesUsed: detailed.enginesUsed,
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
                };
              }
              return updated;
            });
          },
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
          setError(
            isKm
              ? 'មិនមានចម្លើយពី AI ទេ។ សូមព្យាយាមម្តងទៀត។'
              : 'The AI returned an empty response. Please try again.'
          );
          setLastFailedTurn({ prompt: content, attachments: attached });
        } else {
          if (!isCatalogFallbackId(tool.id)) {
            await supabase
              .from('usage_logs')
              .insert({ tool_id: tool.id, user_id: session.user.id });
          }
          setUsageToday((u) => u + 1);
        }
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
        const raw = err instanceof Error ? err.message : 'Unable to reach AI service.';
        setError(formatFriendlyAiError(raw, isKm));
        setLastFailedTurn({ prompt: content, attachments: attached });
      }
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
        title: tool?.name || 'EDU AI Image',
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

  async function transcribeAndSummarizeBlob(blob: Blob, mimeType: string) {
    setVoiceProcessing(true);
    setVoiceProgressText(
      isKm ? 'កំពុងរៀបចំ និងបំបែកឯកសារសំឡេង...' : 'Preparing audio stream...'
    );
    setError(null);
    try {
      const chunks = await chunkAudioBlobForTranscription(blob, mimeType || 'audio/webm');
      const partsText: string[] = [];

      for (const chunk of chunks) {
        setVoiceProgressText(
          chunks.length > 1
            ? isKm
              ? `កំពុងបំប្លែងសំឡេង ផ្នែកទី ${chunk.part}/${chunk.total}...`
              : `Transcribing part ${chunk.part}/${chunk.total}...`
            : isKm
              ? 'កំពុងបំប្លែងសំឡេងទៅជាអក្សរ...'
              : 'Transcribing speech to text...'
        );
        const res = await transcribeVoiceAudio({
          audioBase64: chunk.base64,
          mimeType: chunk.mimeType,
          lang: isKm ? 'km-KH' : 'en-US',
        });
        const clean = res.text.trim();
        if (clean) {
          partsText.push(clean);
        }
      }

      const transcript = cleanBilingualTranscript(partsText.join('\n\n'));
      if (!transcript) {
        throw new Error(
          isKm
            ? 'មិនអាចចាប់យកសំឡេងបានទេ។ សូមព្យាយាមថតឱ្យច្បាស់ជាងមុន។'
            : 'No speech detected in the audio. Please try recording clearly.'
        );
      }

      const detectedLang = detectTranscriptLanguage(transcript);
      const reportTime = formatReportTimestamp(new Date(), isKm ? 'km' : 'en');

      setVoiceProgressText(
        isKm ? 'កំពុងសំយោគរបាយការណ៍ប្រជុំ...' : 'Synthesizing structured meeting report...'
      );

      const prompt =
        detectedLang === 'en'
          ? `Timestamp: ${reportTime}\nSpoken language detected: English. Produce a formal structured report with Title, Date & Time (${reportTime}), Executive Summary, Key Discussion Points, Decisions Made, and Action Items — presenting clear English first followed directly by a fluent, natural Khmer explanation/translation (ភាសាខ្មែររលូន មិនដាច់ពាក្យ) in every section.\n\nTranscript:\n"${transcript}"`
          : detectedLang === 'km'
            ? `កាលបរិច្ឆេទ និងម៉ោង: ${reportTime}\nភាសាសំឡេង៖ ភាសាខ្មែរ។ សូមសរសេររបាយការណ៍ផ្លូវការជាភាសាខ្មែររលូន និងតភ្ជាប់ពាក្យត្រឹមត្រូវ (ហាមលោតពាក្យដាច់ៗ) ដែលមាន ចំណងជើង, កាលបរិច្ឆេទ និងម៉ោង (${reportTime}), សេចក្តីសង្ខេបប្រតិបត្តិ, ចំណុចសំខាន់ៗ, សេចក្តីសម្រេច និងកិច្ចការបន្ត៖\n\n"${transcript}"`
            : `Timestamp: ${reportTime}\nSpoken audio contains bilingual Khmer & English. Clean up any broken syllables and synthesize a clear structured report with Title, Date & Time (${reportTime}), Executive Summary, Key Points, Decisions Made, and Action Items (include both English & fluent Khmer explanations where helpful).\n\nTranscript:\n"${transcript}"`;
      await sendPrompt(prompt);
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Unable to transcribe voice report.';
      setError(formatFriendlyAiError(raw, isKm));
    } finally {
      setVoiceProcessing(false);
      setVoiceProgressText(null);
    }
  }

  async function toggleVoiceReportRecording() {
    if (!session?.user) {
      navigate('/login');
      return;
    }
    if (voiceRecording) {
      if (voiceTimerRef.current) {
        window.clearInterval(voiceTimerRef.current);
        voiceTimerRef.current = null;
      }
      voiceRecorderRef.current?.stop();
      setVoiceRecording(false);
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError(
        isKm
          ? 'ឧបករណ៍របស់អ្នកមិនគាំទ្រការថតសំឡេងទេ។ សូមសាកល្បង Upload ឯកសារសំឡេងជំនួស។'
          : 'Microphone recording is unavailable in this browser. Try uploading an audio file instead.'
      );
      return;
    }

    try {
      setError(null);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      const mimeType =
        ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) =>
          MediaRecorder.isTypeSupported(m)
        ) ?? '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        voiceStreamRef.current = null;
        if (voiceTimerRef.current) {
          window.clearInterval(voiceTimerRef.current);
          voiceTimerRef.current = null;
        }
        const finalType = normalizeAudioMimeType(recorder.mimeType || mimeType || 'audio/webm');
        const blob = new Blob(chunks, { type: finalType });
        if (blob.size < 400) {
          setError(
            isKm
              ? 'ការថតសំឡេងខ្លីពេក ឬមិនឮសំឡេងទេ។ សូមនិយាយឱ្យបានច្បាស់យ៉ាងតិច ១-២ វិនាទី រួចចុចបញ្ឈប់។'
              : 'Recording was too short or silent. Please speak for at least 1–2 seconds before stopping.'
          );
          return;
        }
        void transcribeAndSummarizeBlob(blob, finalType);
      };
      voiceRecorderRef.current = recorder;
      setVoiceSeconds(0);
      setVoiceRecording(true);
      recorder.start(250);
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setError(
        isKm
          ? 'មិនអាចបើកមីក្រូហ្វូនបានទេ។ សូមពិនិត្យសិទ្ធិមីក្រូហ្វូន ឬ Upload ឯកសារសំឡេង។'
          : 'Could not access microphone. Allow mic permissions or upload an audio file.'
      );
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

  async function handleAudioFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!session?.user) {
      navigate('/login');
      return;
    }
    if (file.size > MAX_VOICE_FILE_BYTES) {
      setError(
        isKm
          ? 'ឯកសារសំឡេងត្រូវតែមានទំហំតូចជាង 60 MB។'
          : 'Audio file must be under 60 MB.'
      );
      return;
    }
    const inferredMime = inferAudioMimeType(file);
    await transcribeAndSummarizeBlob(file, inferredMime);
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
  const quotaState = getEffectiveDailyQuota({
    profile,
    toolLimitFree: tool.usage_limit_free,
    usedToday: usageToday,
  });
  const isPro = quotaState.effectivePlan === 'pro';
  const effectiveLimit = quotaState.limit ?? tool.usage_limit_free;
  const remaining = quotaState.remaining ?? 0;
  const starterPrompts = getToolStarterPrompts(tool.slug, isKm);
  const limitReached = Boolean(session && quotaState.reachedLimit);
  const isImageTool = tool.slug === 'ai-image-generator' || tool.slug === 'ai-logo-generator';
  const isPresentationTool = tool.slug === 'ai-presentation';
  const isMathTool = tool.slug === 'ai-math-solver';
  const isVoiceReportTool = tool.slug === 'ai-voice-report';
  const isOpenAiPrimary = isImageTool || isPresentationTool || isMathTool;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`relative mt-16 flex flex-col h-[calc(100dvh-4rem)] overflow-hidden transition-colors ${
        isDragging ? 'bg-brand-50/40 dark:bg-brand-950/20' : ''
      }`}
    >
      <FloatingWorkspaceBar
        visible={floatingBarVisible}
        onBack={() => navigate('/tools')}
        backLabel={isKm ? 'ត្រឡប់' : 'Back'}
        backAriaLabel={t('tool.backToTools')}
        rightActions={
          <>
            {session && (
              <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 px-2.5 py-1 rounded-full tabular-nums">
                <Zap className="w-3.5 h-3.5 text-brand-500" />
                {quotaState.isUnlimited
                  ? isKm
                    ? 'មិនកំណត់'
                    : 'Unlimited'
                  : isPro
                    ? isKm
                      ? `Pro ${remaining}/${effectiveLimit}`
                      : `Pro ${remaining}/${effectiveLimit}`
                    : isKm
                      ? `នៅសល់ ${remaining}/${effectiveLimit}`
                      : `${remaining}/${effectiveLimit} left`}
              </span>
            )}

            <button
              type="button"
              data-testid="tool-history-btn"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 min-h-[44px] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              aria-label={t('chat.history')}
            >
              <History className="w-3.5 h-3.5" />
              <span>{t('chat.history')}</span>
              {messages.length > 0 && (
                <span className="rounded-full bg-brand-100 dark:bg-brand-900/60 text-brand-700 dark:text-brand-300 px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                  {messages.length}
                </span>
              )}
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={clearConversation}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 min-h-[38px] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                aria-label={isKm ? 'ចាប់ផ្តើមថ្មី' : 'New Chat'}
                title={isKm ? 'ចាប់ផ្តើមថ្មី' : 'New Chat'}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{isKm ? 'ចាប់ផ្តើមថ្មី' : 'New Chat'}</span>
              </button>
            )}

            {session && (
              <button
                type="button"
                onClick={toggleFavorite}
                className="grid place-items-center w-8 h-8 rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label={isKm ? 'ចូលចិត្ត' : 'Favorite'}
              >
                <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-rose-500 text-rose-500' : ''}`} />
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowInfo(true)}
              className="grid place-items-center w-8 h-8 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label={isKm ? 'ព័ត៌មានឧបករណ៍ និងមតិ' : 'Tool details and reviews'}
              title={isKm ? 'ព័ត៌មានឧបករណ៍ និងមតិ' : 'Tool details & reviews'}
            >
              <Info className="w-3.5 h-3.5" />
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
        onWheel={handleStreamWheel}
        className="flex-1 min-w-0 w-full overflow-y-auto overflow-x-hidden"
      >
        <div className="w-full min-w-0 max-w-3xl mx-auto px-3.5 sm:px-4 pt-14 sm:pt-14 pb-6 sm:pb-8 space-y-5 sm:space-y-6">
          {messages.length === 0 && (
            <div className="py-1 sm:py-4">
              <div className="flex flex-col items-center text-center mb-4 sm:mb-5">
                <div className="grid place-items-center w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br from-brand-500 to-accent-500 text-white shadow-soft mb-2.5 sm:mb-3">
                  <Icon className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <h2 className="text-xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                  {tr.name}
                </h2>
                <p className="text-sm sm:text-base text-slate-500 dark:text-slate-400 mt-1 sm:mt-1.5 max-w-xl leading-relaxed">
                  {tr.description}
                </p>
              </div>

              {isVoiceReportTool && (
                <div className="space-y-3 mb-4">
                  {/* Dark Curved-Spline Meeting Pipeline Graph */}
                  <div
                    data-testid="voice-pipeline-card"
                    className="rounded-2xl border border-slate-800/90 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-slate-100 p-4 shadow-soft overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                        {isKm
                          ? 'ប្រព័ន្ធបម្លែងសំឡេងប្រជុំ → របាយការណ៍ Word & PDF'
                          : 'Meeting Voice-to-Document Pipeline'}
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            voiceRecording
                              ? 'bg-rose-400 animate-ping'
                              : voiceProcessing || running
                                ? 'bg-sky-400 animate-pulse'
                                : 'bg-emerald-400'
                          }`}
                        />
                        {voiceProgressText
                          ? voiceProgressText
                          : voiceRecording
                            ? isKm
                              ? 'កំពុងថតសំឡេងប្រជុំ...'
                              : 'Recording meeting audio...'
                            : voiceProcessing || running
                              ? isKm
                                ? 'កំពុងដំណើរការបង្កើតឯកសារ...'
                                : 'Generating meeting document...'
                              : isKm
                                ? 'ត្រៀមរួចរាល់ · គាំទ្ររហូតដល់ 60 MB'
                                : 'Ready · Supports long audio up to 60 MB'}
                      </span>
                    </div>

                    <div className="rounded-xl bg-slate-950/85 border border-slate-800/80 p-2 sm:p-2.5">
                      <svg
                        viewBox="0 0 720 124"
                        className="w-full h-auto select-none"
                        role="img"
                        aria-label={isKm ? 'លំហូរបម្លែងសំឡេងប្រជុំ' : 'Meeting Voice Pipeline'}
                      >
                        <defs>
                          <linearGradient id="voiceSplineGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.9" />
                            <stop offset="50%" stopColor="#6366f1" stopOpacity="0.95" />
                            <stop offset="100%" stopColor="#a855f7" stopOpacity="0.9" />
                          </linearGradient>
                          <filter id="voiceNodeGlow" x="-30%" y="-30%" width="160%" height="160%">
                            <feGaussianBlur stdDeviation="3.5" result="blur" />
                            <feComposite in="SourceGraphic" in2="blur" operator="over" />
                          </filter>
                        </defs>

                        {/* Subtle technical grid */}
                        <g stroke="rgba(148,163,184,0.08)" strokeWidth="1">
                          <line x1="12" y1="34" x2="708" y2="34" />
                          <line x1="12" y1="90" x2="708" y2="90" />
                          <line x1="176" y1="10" x2="176" y2="114" />
                          <line x1="360" y1="10" x2="360" y2="114" />
                          <line x1="544" y1="10" x2="544" y2="114" />
                        </g>

                        {/* Curved glowing splines + animated particles */}
                        {[
                          {
                            id: 'sp-1',
                            d: 'M 155 62 C 172 26, 180 98, 197 62',
                            active: voiceRecording || voiceProcessing || running,
                            dur: '2.1s',
                          },
                          {
                            id: 'sp-2',
                            d: 'M 339 62 C 356 98, 364 26, 381 62',
                            active: voiceProcessing || running,
                            dur: '2.4s',
                          },
                          {
                            id: 'sp-3',
                            d: 'M 523 62 C 540 26, 548 98, 565 62',
                            active: running,
                            dur: '2.7s',
                          },
                        ].map((sp) => (
                          <g key={sp.id}>
                            <path
                              d={sp.d}
                              fill="none"
                              stroke="url(#voiceSplineGrad)"
                              strokeWidth={sp.active ? 3.2 : 2}
                              strokeOpacity={sp.active ? 0.95 : 0.45}
                              strokeLinecap="round"
                            />
                            <circle
                              r={sp.active ? 4 : 2.8}
                              fill="#38bdf8"
                              opacity={sp.active ? 1 : 0.55}
                              filter="url(#voiceNodeGlow)"
                            >
                              <animateMotion dur={sp.dur} repeatCount="indefinite" path={sp.d} />
                            </circle>
                          </g>
                        ))}

                        {/* 4 Pipeline Nodes (Zero raw AI brand names, centered neatly inside wider cards) */}
                        {[
                          {
                            x: 84,
                            title: isKm ? 'សំឡេងប្រជុំ' : 'Meeting Audio',
                            sub: isKm ? 'ថត ឬ Upload 60MB' : 'Record / 60MB File',
                            active: voiceRecording,
                            accent: '#38bdf8',
                          },
                          {
                            x: 268,
                            title: isKm ? 'បំប្លែងអក្សរច្បាស់' : 'Smart Transcript',
                            sub: isKm ? 'កាត់ផ្នែកស្វ័យប្រវត្តិ' : 'Auto Multi-Chunk',
                            active: voiceProcessing,
                            accent: '#818cf8',
                          },
                          {
                            x: 452,
                            title: isKm ? 'សំយោគរបាយការណ៍' : 'Report Summary',
                            sub: isKm ? 'ចំណុចសំខាន់ & កិច្ចការ' : 'Decisions & Actions',
                            active: running,
                            accent: '#c084fc',
                          },
                          {
                            x: 636,
                            title: 'Word & PDF',
                            sub: isKm ? 'ទាញយកភ្លាមៗ' : 'Instant Export',
                            active: false,
                            accent: '#34d399',
                          },
                        ].map((node) => (
                          <g key={node.title} transform={`translate(${node.x}, 62)`}>
                            <rect
                              x={-71}
                              y={-28}
                              width={142}
                              height={56}
                              rx={13}
                              fill={node.active ? '#1e293b' : '#0f172a'}
                              stroke={node.active ? node.accent : '#334155'}
                              strokeWidth={node.active ? 2 : 1.2}
                              filter={node.active ? 'url(#voiceNodeGlow)' : undefined}
                            />
                            <circle cx={0} cy={-16} r={3} fill={node.accent} />
                            <text
                              x={0}
                              y={-1}
                              textAnchor="middle"
                              fill="#f8fafc"
                              fontSize="11.2"
                              fontWeight="700"
                            >
                              {node.title}
                            </text>
                            <text
                              x={0}
                              y={16}
                              textAnchor="middle"
                              fill="#94a3b8"
                              fontSize="9.8"
                              fontWeight="600"
                            >
                              {node.sub}
                            </text>
                          </g>
                        ))}
                      </svg>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={running || voiceProcessing}
                      onClick={toggleVoiceReportRecording}
                      data-testid="voice-record-btn"
                      className={`flex items-center gap-3 rounded-2xl border p-4 text-left transition-all ${
                        voiceRecording
                          ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 animate-pulse'
                          : 'border-brand-500/40 bg-brand-50/60 dark:bg-brand-950/30 text-slate-900 dark:text-white hover:border-brand-500'
                      } disabled:opacity-50`}
                    >
                      <div
                        className={`grid place-items-center w-10 h-10 rounded-xl shrink-0 ${
                          voiceRecording ? 'bg-rose-600 text-white' : 'bg-brand-600 text-white'
                        }`}
                      >
                        {voiceRecording ? <Square className="w-4 h-4 fill-current" /> : <Mic className="w-5 h-5" />}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold">
                          {voiceRecording
                            ? isKm
                              ? `បញ្ឈប់ និងសង្ខេប (${Math.floor(voiceSeconds / 60)}:${String(voiceSeconds % 60).padStart(2, '0')})`
                              : `Stop & Summarize (${Math.floor(voiceSeconds / 60)}:${String(voiceSeconds % 60).padStart(2, '0')})`
                            : isKm
                              ? 'ថតសំឡេងរបាយការណ៍ឥឡូវនេះ'
                              : 'Record Meeting Audio Now'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {isKm ? 'និយាយខ្មែរ ឬអង់គ្លេស រួចបំប្លែងជារបាយការណ៍ស្វ័យប្រវត្តិ' : 'Speak Khmer or English to generate structured minutes'}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={running || voiceRecording || voiceProcessing}
                      onClick={() => audioInputRef.current?.click()}
                      data-testid="voice-upload-btn"
                      className="flex items-center gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 text-left hover:border-brand-500/60 transition-all disabled:opacity-50"
                    >
                      <div className="grid place-items-center w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-brand-600 dark:text-brand-400 shrink-0">
                        {voiceProcessing ? <Loader2 className="w-5 h-5 animate-spin" /> : <Upload className="w-5 h-5" />}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          {voiceProcessing
                            ? voiceProgressText || (isKm ? 'កំពុងបំប្លែងសំឡេង...' : 'Transcribing audio...')
                            : isKm
                              ? 'ផ្ទុកឯកសារសំឡេង (MP3 / WAV / M4A)'
                              : 'Upload Meeting Audio (MP3 / WAV / M4A)'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {isKm
                            ? 'គាំទ្រសំឡេងប្រជុំវែងរហូតដល់ 60 MB + ទាញយក Word & PDF'
                            : 'Supports long recordings up to 60 MB · Export Word & PDF'}
                        </div>
                      </div>
                    </button>
                  </div>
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
                              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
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
                                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-950/50 hover:bg-brand-100 dark:hover:bg-brand-900/60 transition-colors disabled:opacity-50"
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
                                  downloadWordDocument(
                                    {
                                      title: tr.name,
                                      subtitle: tr.category,
                                      contentMarkdown: m.content,
                                      generatedAt: formatReportTimestamp(new Date(), isKm ? 'km' : 'en'),
                                    },
                                    tool.slug
                                  )
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>{isKm ? 'ទាញយក Word (.doc)' : 'Download Word (.doc)'}</span>
                              </button>
                            </>
                          )}

                          {!isVoiceReportTool && (m.enginesUsed?.length || m.engine) && (
                            <span className="text-[11px] font-medium text-slate-400 px-2 py-0.5">
                              {m.enginesUsed && m.enginesUsed.length > 0
                                ? m.enginesUsed.map((e) => e.toUpperCase()).join(' → ')
                                : m.engine === 'openai'
                                  ? `OpenAI${m.model ? ` · ${m.model}` : ''}`
                                  : m.engine === 'claude'
                                    ? `Claude${m.model ? ` · ${m.model}` : ''}`
                                    : `Gemini${m.model ? ` · ${m.model}` : ''}`}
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
                <span className="leading-relaxed">{error}</span>
              </div>
              {lastFailedTurn && !running && (
                <button
                  type="button"
                  onClick={retryLast}
                  className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 shrink-0 whitespace-nowrap self-end sm:self-center"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {isKm ? 'ព្យាយាមម្តងទៀត' : 'Retry'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Floating Gemini-Style Bottom Composer */}
      <div className="shrink-0 bg-slate-50/95 dark:bg-slate-950/95 pt-2 pb-3 sm:pb-4 px-3.5 sm:px-4">
        <div className="max-w-3xl mx-auto">
          {!session && (
            <div className="mb-2.5 flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 px-4 py-2.5 text-xs sm:text-sm">
              <span className="text-slate-600 dark:text-slate-300">
                {isKm
                  ? 'សូមចូលគណនីដើម្បីប្រើប្រាស់ និងរក្សាទុកចំនួនដងប្រចាំថ្ងៃរបស់អ្នក។'
                  : 'Sign in to run this AI tool and track your daily usage.'}
              </span>
              <Link to="/login" className="btn-primary !py-1.5 !px-3.5 text-xs whitespace-nowrap shrink-0">
                {t('nav.signin')}
              </Link>
            </div>
          )}

          {limitReached && (
            <div className="mb-2.5 flex items-center justify-between gap-3 rounded-2xl border border-brand-200 dark:border-brand-800/60 bg-brand-50/90 dark:bg-brand-950/40 px-4 py-2.5 text-xs sm:text-sm">
              <span className="text-brand-800 dark:text-brand-200">
                {isKm
                  ? 'អ្នកបានប្រើអស់ដែនកំណត់ថ្ងៃនេះហើយ។ អាប់គ្រេតទៅ Pro ដើម្បីប្រើមិនកំណត់!'
                  : 'Daily free limit reached. Upgrade to Pro for unlimited runs.'}
              </span>
              {tool.is_pro && Number(tool.price) > 0 && !hasPurchased ? (
                <button
                  type="button"
                  onClick={() => setShowPayment(true)}
                  className="btn-accent !py-1.5 !px-3.5 text-xs whitespace-nowrap shrink-0"
                >
                  <ShoppingCart className="w-3.5 h-3.5" /> ${Number(tool.price).toFixed(2)}
                </button>
              ) : (
                <Link to="/pricing" className="btn-primary !py-1.5 !px-3.5 text-xs whitespace-nowrap shrink-0">
                  <Lock className="w-3.5 h-3.5" /> {t('tool.upgradeToPro')}
                </Link>
              )}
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

          {isVoiceReportTool && (
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.webm,.ogg"
              className="hidden"
              onChange={handleAudioFileUpload}
            />
          )}

          {isVoiceReportTool && (messages.length > 0 || voiceProcessing || voiceRecording) && (
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-brand-200/80 dark:border-brand-800/60 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={running || voiceProcessing}
                  onClick={toggleVoiceReportRecording}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                    voiceRecording
                      ? 'bg-rose-600 text-white animate-pulse'
                      : 'bg-brand-600 text-white hover:bg-brand-700'
                  } disabled:opacity-50`}
                >
                  {voiceRecording ? (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>
                        {isKm
                          ? `បញ្ឈប់ និងសង្ខេប (${Math.floor(voiceSeconds / 60)}:${String(voiceSeconds % 60).padStart(2, '0')})`
                          : `Stop & Summarize (${Math.floor(voiceSeconds / 60)}:${String(voiceSeconds % 60).padStart(2, '0')})`}
                      </span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5" />
                      <span>{isKm ? 'ថតសំឡេងរបាយការណ៍' : 'Record Voice Report'}</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={running || voiceRecording || voiceProcessing}
                  onClick={() => audioInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-brand-400 disabled:opacity-50 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{isKm ? 'ផ្ទុកឯកសារសំឡេង (រហូតដល់ 60MB)' : 'Upload Audio (Up to 60MB)'}</span>
                </button>
              </div>

              {voiceProcessing && (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-600 dark:text-brand-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{voiceProgressText || (isKm ? 'កំពុងបំប្លែងសំឡេង...' : 'Transcribing audio...')}</span>
                </span>
              )}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendPrompt(input);
            }}
            className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-glass px-3.5 pt-3 pb-2.5 transition-shadow focus-within:ring-2 focus-within:ring-brand-500/40"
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
                    ? 'ពិពណ៌នារូបភាព ឬឡូហ្គោដែលអ្នកចង់បង្កើត (OpenAI Image)...'
                    : 'Describe the image or logo you want OpenAI to generate...'
                  : isKm
                    ? 'សួរ និយាយជាសំឡេង ឬភ្ជាប់រូបភាព/ឯកសារនៅទីនេះ...'
                    : 'Ask anything, use voice input, or drop an image / PDF...'
              }
              className="w-full resize-none bg-transparent px-1.5 py-1 text-sm sm:text-[15px] text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none min-h-[2.25rem] max-h-40 leading-relaxed"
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
                    : isOpenAiPrimary
                      ? isKm
                        ? 'OpenAI Engine · Enter ផ្ញើ'
                        : 'OpenAI Engine · Enter to send'
                      : isKm
                        ? 'Gemini Engine · Enter ផ្ញើ'
                        : 'Gemini Engine · Enter to send'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {session && !quotaState.isUnlimited && (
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
                    <span>{tool.is_pro ? t('common.pro') : t('common.free')}</span>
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
                  {isPro
                    ? t('tool.unlimited')
                    : isKm
                      ? `${tool.usage_limit_free}/ថ្ងៃ`
                      : `${tool.usage_limit_free}/day`}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">{t('tool.remainingToday')}</div>
                <div className="font-semibold mt-0.5 tabular-nums">
                  {isPro ? t('tool.unlimited') : remaining}
                </div>
              </div>
            </div>

            {session && !isPro && tool.is_pro && !hasPurchased && Number(tool.price) > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowInfo(false);
                  setShowPayment(true);
                }}
                className="btn-accent w-full mt-4"
              >
                <ShoppingCart className="w-4 h-4" /> {t('tool.buyNow')} ${Number(tool.price).toFixed(2)}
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
          amount={Number(tool.price)}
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
                    onClick={() => {
                      clearConversation();
                      setHistoryOpen(false);
                    }}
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
                          onClick={async () => {
                            await clearToolMemory(session.user.id, item.toolSlug);
                            setAccountMemories((prev) =>
                              prev.filter((m) => m.toolSlug !== item.toolSlug)
                            );
                            if (item.toolSlug === slug) {
                              setMessages([]);
                            }
                          }}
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
    </div>
  );
}
