import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Crown,
  Download,
  Eraser,
  Eye,
  Frame,
  Glasses,
  Grid,
  Hand,
  History,
  ImagePlus,
  Layers,
  Lock,
  Paintbrush,
  Palette,
  Printer,
  RotateCcw,
  Scissors,
  Shirt,
  Sliders,
  Sparkles,
  SunMedium,
  Trash2,
  Undo2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import { supabase, type AITool } from '@/lib/supabase';
import { findFallbackCatalogToolBySlug, isCatalogFallbackId } from '@/lib/toolCatalogSync';
import { downloadImageFile } from '@/lib/downloadImage';
import { computeDpiForPhysicalSize, embedDpiInDataUrl } from '@/lib/imageDpi';
import ImageSaveModal from '@/components/ImageSaveModal';
import GenerateConfirmModal from '@/components/photo-studio/GenerateConfirmModal';
import NodeStylePopover, { type NodePopoverKind } from '@/components/photo-studio/NodeStylePopover';
import {
  BACKGROUND_PRESETS,
  BODY_SHAPE_PRESETS,
  DEFAULT_SAMPLE_PORTRAIT_URL,
  FRAME_PRESETS,
  PHOTO_SIZE_PRESETS,
  STUDIO_AUTO_ENHANCE_TONE,
  buildOutfitGarmentCanvas,
  computeCoverDrawRect,
  computeOutfitOverlayRect,
  computePrintSheet8Grid,
  computePrintSheetGrid,
  drawAttireOverlay,
  drawBackgroundWithSpotlight,
  drawEyeglassesOverlay,
  drawFrameOverlay,
  drawPortraitMaskedForSuit,
  loadLocalCustomStudioTemplates,
  loadUserStudioHistory,
  mergeStudioTemplates,
  parseCustomStudioTemplates,
  prependUserStudioHistoryItem,
  removeUserStudioHistoryItem,
  resolveBodyShapePreset,
  resolveGenderSamplePortraits,
  shouldChargeStudioAction,
  type AttirePresetId,
  type BodyShapeId,
  type EyeglassesPresetId,
  type FramePresetId,
  type HairstylePresetId,
  type PhotoSizeId,
  type StudioCustomTemplateItem,
  type StudioGender,
  type StudioHistoryItem,
} from '@/lib/photoStudio';
import {
  applyBrushStrokeToMask,
  buildCutoutCanvas,
  segmentPortraitForeground,
} from '@/lib/bgRemoval';
import { runVirtualTryOn } from '@/lib/aiClient';
import { formatFriendlyAiError } from '@/lib/toolPrompts';
import { getEffectiveDailyQuota } from '@/lib/subscriptionEngine';

type ToolMode = 'locked' | 'erase' | 'restore';
type StudioTabId = 'outfits' | 'hairstyle' | 'glasses' | 'frame';

async function assetUrlToJpegDataUrl(url: string): Promise<string | undefined> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Could not load image asset'));
      im.src = url;
    });
    const maxDim = 1024;
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(256, Math.round(srcW * scale));
    canvas.height = Math.max(256, Math.round(srcH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    return undefined;
  }
}

export default function PhotoStudioPage() {
  const { session, profile } = useAuth();
  const { lang, t } = useLang();
  const { content, refresh: refreshSiteContent } = useSiteContent();
  const isKm = lang === 'km';

  const fileInputRef = useRef<HTMLInputElement>(null);
  const outfitInputRef = useRef<HTMLInputElement>(null);
  const hairstyleInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nodeCutoutCanvasRef = useRef<HTMLCanvasElement>(null);
  const nodeOutputCanvasRef = useRef<HTMLCanvasElement>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageBoxRef = useRef<HTMLDivElement>(null);
  const studioWorkspaceRef = useRef<HTMLDivElement>(null);
  const resultSectionRef = useRef<HTMLDivElement>(null);
  const bodyShapeBoxRef = useRef<HTMLDivElement>(null);
  const hasChargedCurrentPhotoRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [activeTab, setActiveTab] = useState<StudioTabId>('outfits');
  const [activeNodePopover, setActiveNodePopover] = useState<NodePopoverKind>(null);
  const [confirmGenerateOpen, setConfirmGenerateOpen] = useState<boolean>(false);
  const [cancelledNotice, setCancelledNotice] = useState<string | null>(null);
  const [outfitGenderFilter, setOutfitGenderFilter] = useState<'all' | StudioGender>('all');
  const [compareMode, setCompareMode] = useState<boolean>(false);
  const [compareSplit, setCompareSplit] = useState<number>(50);

  const [remoteTableTemplates, setRemoteTableTemplates] = useState<StudioCustomTemplateItem[]>([]);
  const [localTemplatesTick, setLocalTemplatesTick] = useState<number>(0);

  const fetchRemoteTemplates = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('edu_studio_templates')
        .select('id, category, gender, label_en, label_km, image_url, description, created_at')
        .order('created_at', { ascending: false });
      if (error || !Array.isArray(data)) return;
      const mapped: StudioCustomTemplateItem[] = data
        .filter((row) => typeof row.image_url === 'string' && row.image_url.trim().length > 0)
        .map((row) => ({
          id: String(row.id),
          category:
            row.category === 'portrait' ||
            row.category === 'outfit' ||
            row.category === 'hairstyle' ||
            row.category === 'glasses'
              ? row.category
              : 'outfit',
          gender:
            row.gender === 'male' || row.gender === 'female' || row.gender === 'unisex'
              ? row.gender
              : 'unisex',
          labelEn: String(row.label_en || 'Custom Style'),
          labelKm: String(row.label_km || row.label_en || 'ម៉ូតផ្ទាល់ខ្លួន'),
          imageUrl: String(row.image_url),
          description: typeof row.description === 'string' ? row.description : '',
          createdAt: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
        }));
      setRemoteTableTemplates(mapped);
    } catch {
      // Optional before SQL migration runs
    }
  }, []);

  useEffect(() => {
    void fetchRemoteTemplates();
    const handleSync = () => {
      setLocalTemplatesTick((v) => v + 1);
      refreshSiteContent();
      void fetchRemoteTemplates();
    };
    window.addEventListener('edu-studio-templates-updated', handleSync);
    window.addEventListener('storage', handleSync);
    window.addEventListener('focus', handleSync);
    return () => {
      window.removeEventListener('edu-studio-templates-updated', handleSync);
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('focus', handleSync);
    };
  }, [fetchRemoteTemplates, refreshSiteContent]);

  // Admin custom templates synced via Supabase site_content + edu_studio_templates + local fallback mirror
  const customStudioItems = useMemo(() => {
    const cmsItems = parseCustomStudioTemplates(content['photo_studio.customTemplates']?.value_en);
    const localItems = loadLocalCustomStudioTemplates();
    const merged = new Map<string, StudioCustomTemplateItem>();
    for (const item of [...remoteTableTemplates, ...cmsItems, ...localItems]) {
      merged.set(item.id, item);
    }
    return Array.from(merged.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [content, remoteTableTemplates, localTemplatesTick]);

  const studioCatalog = useMemo(
    () => mergeStudioTemplates(customStudioItems),
    [customStudioItems]
  );

  // Strictly 2 header buttons (Male / Female); Admin uploads replace thumbnail inside matching button
  const genderSampleSlots = useMemo(
    () => resolveGenderSamplePortraits(studioCatalog.portraits),
    [studioCatalog.portraits]
  );

  const userHistoryKey = session?.user?.id || session?.user?.email || 'guest';
  const [studioHistory, setStudioHistory] = useState<StudioHistoryItem[]>(() =>
    loadUserStudioHistory(userHistoryKey)
  );
  useEffect(() => {
    setStudioHistory(loadUserStudioHistory(userHistoryKey));
  }, [userHistoryKey]);

  // Admin-managed Photo Studio quota state (BG removal stays 100% free)
  const [studioTool, setStudioTool] = useState<AITool | null>(() =>
    findFallbackCatalogToolBySlug('photo-studio')
  );
  const [usageToday, setUsageToday] = useState<number>(0);
  const [quotaError, setQuotaError] = useState<string | null>(null);

  const [sourceImg, setSourceImg] = useState<HTMLImageElement | null>(null);
  const [sourceName, setSourceName] = useState<string>('sample-man');
  const [sourcePreviewUrl, setSourcePreviewUrl] = useState<string>(DEFAULT_SAMPLE_PORTRAIT_URL);
  const [cutoutMask, setCutoutMask] = useState<{
    mask: Float32Array;
    width: number;
    height: number;
    method: 'mediapipe-ai' | 'edge-fallback';
  } | null>(null);
  const [cutoutCanvas, setCutoutCanvas] = useState<HTMLCanvasElement | null>(null);
  const [cutoutPreviewUrl, setCutoutPreviewUrl] = useState<string | null>(null);
  const [maskVersion, setMaskVersion] = useState(0);

  const [isRemovingBg, setIsRemovingBg] = useState(false);
  const [bgError, setBgError] = useState<string | null>(null);

  // Studio controls (4x6 cm ID Standard + Body Shape Combo Box)
  const [sizeId, setSizeId] = useState<PhotoSizeId>('4x6');
  const [bodyShapeId, setBodyShapeId] = useState<BodyShapeId>('standard');
  const [bodyShapeOpen, setBodyShapeOpen] = useState<boolean>(false);
  const [bgColor, setBgColor] = useState<string>('#1d4ed8');
  const [spotlight, setSpotlight] = useState<boolean>(true);
  const [frameId, setFrameId] = useState<FramePresetId>('none');
  const [attireId, setAttireId] = useState<AttirePresetId>('none');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [customOutfitUrl, setCustomOutfitUrl] = useState<string | null>(null);
  const [outfitGarmentCanvas, setOutfitGarmentCanvas] = useState<HTMLCanvasElement | null>(null);
  const [collarOffset, setCollarOffset] = useState<number>(0);
  const [outfitPanX, setOutfitPanX] = useState<number>(0);
  const [outfitScale, setOutfitScale] = useState<number>(100);

  // Hairstyle controls
  const [hairstyleId, setHairstyleId] = useState<HairstylePresetId>('none');
  const [customHairstyleUrl, setCustomHairstyleUrl] = useState<string | null>(null);

  // Eyeglasses controls
  const [glassesId, setGlassesId] = useState<EyeglassesPresetId>('none');
  const [glassesImage, setGlassesImage] = useState<HTMLImageElement | null>(null);
  const [glassesOffsetX, setGlassesOffsetX] = useState<number>(0);
  const [glassesOffsetY, setGlassesOffsetY] = useState<number>(0);
  const [glassesScale, setGlassesScale] = useState<number>(100);

  const [isAiBlendingOutfit, setIsAiBlendingOutfit] = useState(false);
  const [isAiRetouching, setIsAiRetouching] = useState(false);
  const [tryOnError, setTryOnError] = useState<string | null>(null);
  const [preTryOnImg, setPreTryOnImg] = useState<HTMLImageElement | null>(null);
  const [aiPipelineProgress, setAiPipelineProgress] = useState<number>(0);
  const [aiResultReady, setAiResultReady] = useState<boolean>(false);
  const [savePreviewModal, setSavePreviewModal] = useState<{ url: string; filename: string } | null>(
    null
  );

  // Image transform & color adjustments (locked against accidental canvas click distortion)
  const [zoom, setZoom] = useState<number>(1);
  const [panX, setPanX] = useState<number>(0);
  const [panY, setPanY] = useState<number>(0);
  const [brightness, setBrightness] = useState<number>(104);
  const [contrast, setContrast] = useState<number>(102);
  const [saturation, setSaturation] = useState<number>(104);
  const [edgeSoftness, setEdgeSoftness] = useState<number>(0.24);
  const [showGuides, setShowGuides] = useState<boolean>(false);

  // Interactive canvas pointer tool — 'locked' by default so clicking/pressing result never distorts
  const [toolMode, setToolMode] = useState<ToolMode>('locked');
  const [brushRadius, setBrushRadius] = useState<number>(22);
  const brushActiveRef = useRef<boolean>(false);

  const isProcessingAi = isAiBlendingOutfit || isAiRetouching;

  const activeBodyShape = useMemo(
    () => resolveBodyShapePreset(bodyShapeId),
    [bodyShapeId]
  );

  // Close body shape combobox or active node popover on Escape
  useEffect(() => {
    if (!bodyShapeOpen && !activeNodePopover && !confirmGenerateOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (bodyShapeOpen && bodyShapeBoxRef.current && !bodyShapeBoxRef.current.contains(e.target as Node)) {
        setBodyShapeOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setBodyShapeOpen(false);
        setActiveNodePopover(null);
        setConfirmGenerateOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [bodyShapeOpen, activeNodePopover, confirmGenerateOpen]);

  // Real progress indicator tracking active studio AI jobs
  useEffect(() => {
    if (!isProcessingAi) {
      setAiPipelineProgress(aiResultReady || cutoutMask ? 100 : 0);
      return;
    }
    setAiPipelineProgress(16);
    const timer = window.setInterval(() => {
      setAiPipelineProgress((prev) => {
        if (prev >= 92) return 92;
        return Math.min(92, prev + (prev < 55 ? 12 : 6));
      });
    }, 340);
    return () => window.clearInterval(timer);
  }, [isProcessingAi, aiResultReady, cutoutMask]);

  const activePreset = useMemo(
    () => PHOTO_SIZE_PRESETS.find((p) => p.id === sizeId) ?? PHOTO_SIZE_PRESETS[0],
    [sizeId]
  );

  const activeBgPreset = useMemo(
    () => BACKGROUND_PRESETS.find((b) => b.hex.toLowerCase() === bgColor.toLowerCase()),
    [bgColor]
  );

  const hasGlassesActive = glassesId !== 'none';
  const hasHairstyleActive = hairstyleId !== 'none';

  const freeQuotaLimit = Math.max(0, Number(studioTool?.usage_limit_free ?? 5));
  const quotaState = useMemo(
    () =>
      getEffectiveDailyQuota({
        profile,
        toolLimitFree: freeQuotaLimit || 5,
        usedToday: usageToday,
      }),
    [freeQuotaLimit, profile, usageToday]
  );
  const isProUser = quotaState.effectivePlan === 'pro';
  const remainingQuota = quotaState.remaining ?? 0;
  const effectiveLimit = quotaState.limit ?? freeQuotaLimit;

  useEffect(() => {
    let active = true;
    supabase
      .from('ai_tools')
      .select('*')
      .eq('slug', 'photo-studio')
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return;
        if (data) {
          setStudioTool(data as AITool);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!session?.user || !studioTool?.id) {
      setUsageToday(0);
      return;
    }
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    supabase
      .from('usage_logs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', session.user.id)
      .eq('tool_id', studioTool.id)
      .gte('created_at', start.toISOString())
      .then(({ count }) => {
        setUsageToday(count ?? 0);
      });
  }, [session?.user, studioTool?.id]);

  const canStartStudioAction = useCallback((): boolean => {
    setQuotaError(null);
    if (!session?.user) {
      if (studioTool?.is_pro && freeQuotaLimit === 0) {
        setQuotaError(
          isKm
            ? 'មុខងារ 4×6 Photo Studio ត្រូវបានកំណត់ជាគម្រោង Pro។ សូមចូលគណនី ឬអាប់ដេតទៅ Pro។'
            : '4×6 Photo Studio requires Pro access. Please sign in or upgrade.'
        );
        return false;
      }
      return true;
    }

    if (!shouldChargeStudioAction(hasChargedCurrentPhotoRef.current, quotaState.isUnlimited)) {
      return true;
    }

    if (quotaState.reachedLimit) {
      setQuotaError(
        quotaState.isAdminCappedPro
          ? isKm
            ? `គណនី Pro របស់អ្នកបានដល់កម្រិតប្រើប្រាស់ប្រចាំថ្ងៃ (${effectiveLimit} ដង) ដែល Admin បានកំណត់។`
            : `Your Pro account reached its daily admin limit (${effectiveLimit} runs).`
          : isKm
          ? `អ្នកបានប្រើប្រាស់កូតា 4×6 Photo Studio ប្រចាំថ្ងៃ (${effectiveLimit} ដង) អស់ហើយ។`
          : `You reached your daily 4×6 Photo Studio free limit (${effectiveLimit} runs).`
      );
      return false;
    }
    return true;
  }, [
    effectiveLimit,
    freeQuotaLimit,
    isKm,
    quotaState.isAdminCappedPro,
    quotaState.isUnlimited,
    quotaState.reachedLimit,
    session?.user,
    studioTool?.is_pro,
  ]);

  const recordStudioUsageSuccess = useCallback(async (): Promise<void> => {
    if (!session?.user) return;
    if (!shouldChargeStudioAction(hasChargedCurrentPhotoRef.current, quotaState.isUnlimited)) {
      return;
    }
    if (studioTool && !isCatalogFallbackId(studioTool.id)) {
      await supabase.from('usage_logs').insert({
        tool_id: studioTool.id,
        user_id: session.user.id,
      });
    }
    hasChargedCurrentPhotoRef.current = true;
    setUsageToday((prev) => prev + 1);
  }, [quotaState.isUnlimited, session?.user, studioTool]);

  const checkAndRecordStudioUsage = useCallback(async (): Promise<boolean> => {
    if (!canStartStudioAction()) return false;
    await recordStudioUsageSuccess();
    return true;
  }, [canStartStudioAction, recordStudioUsageSuccess]);

  // Free automatic segmentation helper (NEVER charges usage or blocks behind login)
  const runFreeBgCutout = useCallback(
    async (targetImg: HTMLImageElement) => {
      setIsRemovingBg(true);
      setBgError(null);
      try {
        const result = await segmentPortraitForeground(targetImg);
        setCutoutMask({
          mask: result.confidenceMask,
          width: result.width,
          height: result.height,
          method: result.method,
        });
        setEdgeSoftness(STUDIO_AUTO_ENHANCE_TONE.edgeSoftness);
        setBrightness(STUDIO_AUTO_ENHANCE_TONE.brightness);
        setContrast(STUDIO_AUTO_ENHANCE_TONE.contrast);
        setSaturation(STUDIO_AUTO_ENHANCE_TONE.saturation);
        setMaskVersion((v) => v + 1);
        return result;
      } catch (err) {
        setBgError(
          err instanceof Error
            ? err.message
            : isKm
            ? 'ការផ្តាច់ Background មានបញ្ហា។'
            : 'Background removal failed.'
        );
        return null;
      } finally {
        setIsRemovingBg(false);
      }
    },
    [isKm]
  );

  // Build transparent cutout canvas + Node 3 preview URL whenever mask updates
  useEffect(() => {
    if (!sourceImg || !cutoutMask) {
      setCutoutCanvas(null);
      setCutoutPreviewUrl(null);
      return;
    }
    const built = buildCutoutCanvas(
      sourceImg,
      cutoutMask.mask,
      cutoutMask.width,
      cutoutMask.height,
      edgeSoftness
    );
    setCutoutCanvas(built);
    try {
      setCutoutPreviewUrl(built.toDataURL('image/png'));
    } catch {
      setCutoutPreviewUrl(null);
    }
  }, [sourceImg, cutoutMask, edgeSoftness, maskVersion]);

  const loadImageUrl = useCallback(
    (
      url: string,
      label = 'portrait',
      options?: { resetCharge?: boolean; updateNodePreview?: boolean; autoRemoveBg?: boolean }
    ) => {
      const img = new Image();
      if (!url.startsWith('data:')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        if (options?.resetCharge) {
          hasChargedCurrentPhotoRef.current = false;
          setAiResultReady(false);
        }
        if (options?.updateNodePreview !== false) {
          setSourcePreviewUrl(url);
        }
        setSourceImg(img);
        setSourceName(label);
        setCutoutMask(null);
        setCutoutCanvas(null);
        setCutoutPreviewUrl(null);
        setBgError(null);
        setToolMode('locked');
        setZoom(1);
        setPanX(0);
        setPanY(0);

        if (options?.autoRemoveBg !== false) {
          void runFreeBgCutout(img);
        }
      };
      img.onerror = () => {
        setBgError(
          isKm
            ? 'មិនអាចបើកឯកសាររូបភាពនេះបានទេ។ សូមសាកល្បង PNG ឬ JPG។'
            : 'Could not read that image file. Please try a PNG or JPG.'
        );
      };
      img.src = url;
    },
    [isKm, runFreeBgCutout]
  );

  // Load default student sample portrait automatically (and auto-cut background for free)
  useEffect(() => {
    if (!sourceImg) {
      loadImageUrl(DEFAULT_SAMPLE_PORTRAIT_URL, 'sample-man', {
        resetCharge: true,
        autoRemoveBg: true,
      });
    }
  }, [sourceImg, loadImageUrl]);

  const selectedTemplate = useMemo(
    () => studioCatalog.outfits.find((o) => o.id === selectedTemplateId),
    [selectedTemplateId, studioCatalog.outfits]
  );

  const selectedHairstyle = useMemo(
    () => studioCatalog.hairstyles.find((h) => h.id === hairstyleId) ?? studioCatalog.hairstyles[0],
    [hairstyleId, studioCatalog.hairstyles]
  );

  const selectedGlassesPreset = useMemo(
    () => studioCatalog.glasses.find((g) => g.id === glassesId) ?? studioCatalog.glasses[0],
    [glassesId, studioCatalog.glasses]
  );

  const visibleOutfits = useMemo(() => {
    if (outfitGenderFilter === 'all') return studioCatalog.outfits;
    return studioCatalog.outfits.filter(
      (o) => o.gender === outfitGenderFilter || o.gender === 'unisex'
    );
  }, [outfitGenderFilter, studioCatalog.outfits]);

  useEffect(() => {
    const targetUrl = selectedGlassesPreset?.imageUrl;
    if (!targetUrl || glassesId === 'none') {
      setGlassesImage(null);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!cancelled) setGlassesImage(img);
    };
    img.onerror = () => {
      if (!cancelled) setGlassesImage(null);
    };
    img.src = targetUrl;

    return () => {
      cancelled = true;
    };
  }, [selectedGlassesPreset, glassesId]);

  useEffect(() => {
    const targetUrl =
      selectedTemplateId === 'custom' ? customOutfitUrl : selectedTemplate?.imageUrl ?? null;

    if (!targetUrl) {
      setOutfitGarmentCanvas(null);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      const topFrac = selectedTemplate?.collarTopFrac ?? 0.06;
      const dropFrac = selectedTemplate?.throatDropFrac ?? 0.17;
      const garment = buildOutfitGarmentCanvas(
        img,
        topFrac,
        dropFrac,
        selectedTemplate?.isPreCutout ?? false
      );
      setOutfitGarmentCanvas(garment);
    };
    img.onerror = () => {
      if (!cancelled) setOutfitGarmentCanvas(null);
    };
    img.src = targetUrl;

    return () => {
      cancelled = true;
    };
  }, [selectedTemplateId, selectedTemplate, customOutfitUrl]);

  const handleFileChange = (file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const cleanName = file.name.replace(/\.[^.]+$/, '') || 'photo';
        setPreTryOnImg(null);
        setTryOnError(null);
        loadImageUrl(reader.result, cleanName, {
          resetCharge: true,
          updateNodePreview: true,
          autoRemoveBg: true,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCustomOutfitChange = (file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomOutfitUrl(reader.result);
        setSelectedTemplateId('custom');
        setAttireId('none');
        setTryOnError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCustomHairstyleChange = (file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomHairstyleUrl(reader.result);
        setHairstyleId('custom');
        setTryOnError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  // Prepares background-removed person image composited onto chosen studio backdrop before sending to AI
  const buildCleanCutoutPersonDataUrl = useCallback(async (): Promise<string> => {
    if (!sourceImg) throw new Error('Portrait unavailable');

    let activeCutout = cutoutCanvas;
    if (!activeCutout) {
      const res = await runFreeBgCutout(sourceImg);
      if (res) {
        activeCutout = buildCutoutCanvas(
          sourceImg,
          res.confidenceMask,
          res.width,
          res.height,
          edgeSoftness
        );
      }
    }

    const personCanvas = document.createElement('canvas');
    const maxDim = 1024;
    const srcW = activeCutout ? activeCutout.width : sourceImg.naturalWidth || sourceImg.width;
    const srcH = activeCutout ? activeCutout.height : sourceImg.naturalHeight || sourceImg.height;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    personCanvas.width = Math.max(256, Math.round(srcW * scale));
    personCanvas.height = Math.max(256, Math.round(srcH * scale));

    const pCtx = personCanvas.getContext('2d');
    if (!pCtx) throw new Error('Canvas unavailable');

    // Fill clean studio color background underneath cutout so AI never hallucinates from old backgrounds
    drawBackgroundWithSpotlight(pCtx, personCanvas.width, personCanvas.height, bgColor, spotlight);
    pCtx.drawImage(activeCutout ?? sourceImg, 0, 0, personCanvas.width, personCanvas.height);
    return personCanvas.toDataURL('image/jpeg', 0.92);
  }, [bgColor, cutoutCanvas, edgeSoftness, runFreeBgCutout, sourceImg, spotlight]);

  const saveResultToUserHistory = useCallback(
    async (imageUrl: string, label: string) => {
      try {
        // Compress slightly for fast localStorage & account history reload without losing crisp 4x6 preview
        const compactUrl = await assetUrlToJpegDataUrl(imageUrl);
        const entry: StudioHistoryItem = {
          id: `studio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          imageDataUrl: compactUrl || imageUrl,
          sizeId,
          bgColor,
          label,
          createdAt: new Date().toISOString(),
        };
        setStudioHistory(prependUserStudioHistoryItem(userHistoryKey, entry));
      } catch {
        // Ignore history storage failures silently
      }
    },
    [bgColor, sizeId, userHistoryKey]
  );

  const handleAiVirtualTryOn = async () => {
    if (!sourceImg || isAiBlendingOutfit) return;
    const templateUrl =
      selectedTemplateId === 'custom' ? customOutfitUrl : selectedTemplate?.imageUrl ?? null;
    const hairstyleUrl =
      hairstyleId === 'custom'
        ? customHairstyleUrl
        : hairstyleId !== 'none'
        ? selectedHairstyle?.imageUrl ?? null
        : null;

    if (!templateUrl && !hairstyleUrl && glassesId === 'none' && attireId === 'none') return;
    if (!canStartStudioAction()) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsAiBlendingOutfit(true);
    setTryOnError(null);
    setCancelledNotice(null);

    try {
      const personDataUrl = await buildCleanCutoutPersonDataUrl();
      if (controller.signal.aborted) return;

      const outfitDataUrl = templateUrl ? await assetUrlToJpegDataUrl(templateUrl) : undefined;
      const hairstyleDataUrl = hairstyleUrl ? await assetUrlToJpegDataUrl(hairstyleUrl) : undefined;
      if (controller.signal.aborted) return;

      const outfitDescription =
        selectedTemplate?.description ||
        (selectedTemplateId === 'custom'
          ? 'Formal tailored blazer suit matching the uploaded garment reference'
          : 'Preserve the subject clean formal clothing naturally aligned to shoulders');

      const hairstyleDescription =
        hairstyleId !== 'none'
          ? hairstyleId === 'custom'
            ? 'Match the clean formal hairstyle from the hairstyle reference image'
            : selectedHairstyle?.description
          : undefined;

      const glassesDescription =
        glassesId !== 'none'
          ? `${selectedGlassesPreset?.labelEn ?? 'Classic slim eyeglasses'} fitted naturally on the bridge of the nose with subtle realistic lens reflection`
          : undefined;

      const res = await runVirtualTryOn({
        personDataUrl,
        outfitDataUrl,
        outfitDescription,
        hairstyleDataUrl,
        hairstyleDescription,
        glassesDescription,
        bodyShapeDescription: activeBodyShape.promptHint,
        bgHex: bgColor,
        sizeLabel: activePreset.dimensionsCm,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      // Only charge quota AFTER AI completes successfully
      await recordStudioUsageSuccess();

      const historyLabel =
        (selectedTemplate ? (isKm ? selectedTemplate.labelKm : selectedTemplate.labelEn) : null) ||
        activePreset.dimensionsCm;

      if (!preTryOnImg) {
        setPreTryOnImg(sourceImg);
      }
      setAiResultReady(true);
      setActiveNodePopover(null);
      setSelectedTemplateId(null);
      setHairstyleId('none');
      setGlassesId('none');
      setAttireId('none');
      setBrightness(STUDIO_AUTO_ENHANCE_TONE.brightness);
      setContrast(STUDIO_AUTO_ENHANCE_TONE.contrast);
      setSaturation(STUDIO_AUTO_ENHANCE_TONE.saturation);
      loadImageUrl(res.imageDataUrl, `${sourceName}-studio`, {
        updateNodePreview: false,
        autoRemoveBg: false,
      });
      void saveResultToUserHistory(res.imageDataUrl, historyLabel);
      resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof Error && (err.name === 'AbortError' || err.message.toLowerCase().includes('abort')))
      ) {
        setCancelledNotice(
          isKm
            ? 'បានបោះបង់ការបង្កើតរូបភាព — មិនបានកាត់កូតា ឬលុយឡើយ។'
            : 'Generation cancelled — zero credits charged.'
        );
        return;
      }
      const msg = err instanceof Error ? err.message : 'Studio synthesis failed.';
      setTryOnError(formatFriendlyAiError(msg, isKm));
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsAiBlendingOutfit(false);
    }
  };

  const handleAiRetouchPortrait = async () => {
    if (!sourceImg || isAiRetouching) return;
    if (!canStartStudioAction()) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsAiRetouching(true);
    setTryOnError(null);
    setBgError(null);
    setCancelledNotice(null);

    try {
      const personDataUrl = await buildCleanCutoutPersonDataUrl();
      if (controller.signal.aborted) return;

      const res = await runVirtualTryOn({
        mode: 'retouch',
        personDataUrl,
        outfitDescription: 'Preserve neatly pressed original outfit or clean dark blazer studio look',
        bodyShapeDescription: activeBodyShape.promptHint,
        bgHex: bgColor,
        sizeLabel: activePreset.dimensionsCm,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      // Only charge quota AFTER AI completes successfully
      await recordStudioUsageSuccess();

      if (!preTryOnImg) {
        setPreTryOnImg(sourceImg);
      }
      setAiResultReady(true);
      setActiveNodePopover(null);
      loadImageUrl(res.imageDataUrl, `${sourceName}-retouch`, {
        updateNodePreview: false,
        autoRemoveBg: false,
      });
      void saveResultToUserHistory(res.imageDataUrl, activePreset.dimensionsCm);
      resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof Error && (err.name === 'AbortError' || err.message.toLowerCase().includes('abort')))
      ) {
        setCancelledNotice(
          isKm
            ? 'បានបោះបង់ការបង្កើតរូបភាព — មិនបានកាត់កូតា ឬលុយឡើយ។'
            : 'Generation cancelled — zero credits charged.'
        );
        return;
      }
      const msg = err instanceof Error ? err.message : 'Studio photo retouch failed.';
      setBgError(formatFriendlyAiError(msg, isKm));
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsAiRetouching(false);
    }
  };

  // Free 1-Click Background Re-Cut (no usage quota charge!)
  const handleRemoveBackground = async () => {
    if (!sourceImg || isRemovingBg) return;
    const res = await runFreeBgCutout(sourceImg);
    if (res) {
      setAiResultReady(true);
    }
  };

  // Opens confirmation prompt first so accidental clicks never start AI or charge quota
  const handleOneClickStudioEnhance = () => {
    if (!sourceImg || isProcessingAi) return;
    setCancelledNotice(null);
    setActiveNodePopover(null);
    setConfirmGenerateOpen(true);
  };

  const executeConfirmedStudioGenerate = async () => {
    setConfirmGenerateOpen(false);
    if (!sourceImg || isProcessingAi) return;
    if (selectedTemplateId !== null || hairstyleId !== 'none' || glassesId !== 'none') {
      await handleAiVirtualTryOn();
      return;
    }
    await handleAiRetouchPortrait();
  };

  const handleCancelAiGeneration = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsAiBlendingOutfit(false);
    setIsAiRetouching(false);
    setCancelledNotice(
      isKm
        ? 'បានបោះបង់ការបង្កើតរូបភាព — មិនបានកាត់កូតា ឬលុយឡើយ។'
        : 'Generation cancelled — zero credits charged.'
    );
  };

  const handleRestoreOriginal = () => {
    setToolMode('locked');
    setAiResultReady(false);
    if (preTryOnImg) {
      setSourceImg(preTryOnImg);
      setPreTryOnImg(null);
      void runFreeBgCutout(preTryOnImg);
    } else if (sourceImg) {
      void runFreeBgCutout(sourceImg);
    }
  };

  const effectiveOutfitScale = outfitScale * activeBodyShape.shoulderScale;
  const effectiveCollarOffset = collarOffset + activeBodyShape.collarAdjustPct;

  const renderComposition = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number, drawGuides: boolean) => {
      ctx.clearRect(0, 0, width, height);

      drawBackgroundWithSpotlight(ctx, width, height, bgColor, spotlight);

      const drawable = cutoutCanvas ?? sourceImg;
      const suitRect = outfitGarmentCanvas
        ? computeOutfitOverlayRect(
            width,
            height,
            outfitGarmentCanvas.width,
            outfitGarmentCanvas.height,
            effectiveCollarOffset,
            effectiveOutfitScale,
            outfitPanX
          )
        : null;
      const vectorShoulderY =
        attireId !== 'none' ? height * 0.725 + (effectiveCollarOffset / 100) * height : null;

      if (drawable) {
        const srcW = cutoutCanvas ? cutoutCanvas.width : sourceImg!.naturalWidth;
        const srcH = cutoutCanvas ? cutoutCanvas.height : sourceImg!.naturalHeight;
        const drawRect = computeCoverDrawRect(srcW, srcH, width, height, zoom, panX, panY);
        const filterCss = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)`;

        if (cutoutCanvas && suitRect) {
          drawPortraitMaskedForSuit(
            ctx,
            drawable,
            drawRect,
            width,
            height,
            suitRect.dy + Math.min(height * 0.045, suitRect.dh * 0.07),
            effectiveOutfitScale,
            filterCss
          );
        } else if (cutoutCanvas && vectorShoulderY !== null) {
          drawPortraitMaskedForSuit(
            ctx,
            drawable,
            drawRect,
            width,
            height,
            vectorShoulderY,
            100,
            filterCss
          );
        } else {
          ctx.save();
          ctx.filter = filterCss;
          ctx.drawImage(drawable, drawRect.dx, drawRect.dy, drawRect.dw, drawRect.dh);
          ctx.restore();
        }
      }

      if (outfitGarmentCanvas && suitRect) {
        ctx.save();
        ctx.filter = `brightness(${Math.round((brightness + 100) / 2)}%) contrast(${Math.round((contrast + 100) / 2)}%)`;
        ctx.drawImage(outfitGarmentCanvas, suitRect.dx, suitRect.dy, suitRect.dw, suitRect.dh);
        const overlayBottom = suitRect.dy + suitRect.dh;
        if (overlayBottom < height + 2 && outfitGarmentCanvas.height > 16) {
          const stripSrcY = outfitGarmentCanvas.height - 10;
          const extraH = height + 4 - (overlayBottom - 2);
          ctx.drawImage(
            outfitGarmentCanvas,
            0,
            stripSrcY,
            outfitGarmentCanvas.width,
            10,
            suitRect.dx,
            overlayBottom - 2,
            suitRect.dw,
            extraH
          );
        }
        ctx.restore();
      } else if (attireId !== 'none') {
        drawAttireOverlay(
          ctx,
          width,
          height,
          attireId,
          (effectiveCollarOffset / 100) * height,
          (outfitPanX / 100) * width
        );
      }

      if (glassesId !== 'none') {
        drawEyeglassesOverlay(
          ctx,
          width,
          height,
          glassesId,
          glassesOffsetX,
          glassesOffsetY,
          glassesScale,
          glassesImage
        );
      }

      if (frameId !== 'none') {
        drawFrameOverlay(ctx, width, height, frameId);
      }

      if (drawGuides) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.setLineDash([8, 6]);
        ctx.lineWidth = Math.max(1.5, width * 0.003);

        ctx.beginPath();
        ctx.ellipse(width * 0.5, height * 0.4, width * 0.24, height * 0.24, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(width * 0.14, height * 0.38);
        ctx.lineTo(width * 0.86, height * 0.38);
        ctx.moveTo(width * 0.5, height * 0.08);
        ctx.lineTo(width * 0.5, height * 0.92);
        ctx.stroke();

        ctx.restore();
      }
    },
    [
      attireId,
      bgColor,
      brightness,
      contrast,
      cutoutCanvas,
      effectiveCollarOffset,
      effectiveOutfitScale,
      frameId,
      glassesId,
      glassesImage,
      glassesOffsetX,
      glassesOffsetY,
      glassesScale,
      outfitGarmentCanvas,
      outfitPanX,
      panX,
      panY,
      saturation,
      sourceImg,
      spotlight,
      zoom,
    ]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = activePreset.widthPx;
    canvas.height = activePreset.heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderComposition(ctx, canvas.width, canvas.height, showGuides);

    const previewScale = Math.min(1, 360 / Math.max(activePreset.widthPx, activePreset.heightPx));
    const pw = Math.max(120, Math.round(activePreset.widthPx * previewScale));
    const ph = Math.max(120, Math.round(activePreset.heightPx * previewScale));

    // Mirror staged composite cleanly into Node 3 (without guide lines) & Node 5
    for (const previewCanvas of [nodeCutoutCanvasRef.current, nodeOutputCanvasRef.current]) {
      if (!previewCanvas) continue;
      previewCanvas.width = pw;
      previewCanvas.height = ph;
      const pCtx = previewCanvas.getContext('2d');
      if (pCtx) {
        pCtx.clearRect(0, 0, pw, ph);
        if (previewCanvas === nodeCutoutCanvasRef.current && showGuides) {
          renderComposition(pCtx, pw, ph, false);
        } else {
          pCtx.drawImage(canvas, 0, 0, pw, ph);
        }
      }
    }
  }, [activePreset, renderComposition, showGuides]);

  useEffect(() => {
    if (!compareMode) return;
    const canvas = beforeCanvasRef.current;
    const beforeImg = preTryOnImg ?? sourceImg;
    if (!canvas || !beforeImg) return;
    canvas.width = activePreset.widthPx;
    canvas.height = activePreset.heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const rect = computeCoverDrawRect(
      beforeImg.naturalWidth || beforeImg.width,
      beforeImg.naturalHeight || beforeImg.height,
      canvas.width,
      canvas.height,
      zoom,
      panX,
      panY
    );
    ctx.drawImage(beforeImg, rect.dx, rect.dy, rect.dw, rect.dh);
  }, [activePreset, compareMode, panX, panY, preTryOnImg, sourceImg, zoom]);

  const applyBrushAtClientPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !cutoutMask || !sourceImg || (toolMode !== 'erase' && toolMode !== 'restore')) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const canvasX = ((clientX - rect.left) / rect.width) * canvas.width;
    const canvasY = ((clientY - rect.top) / rect.height) * canvas.height;

    const drawRect = computeCoverDrawRect(
      cutoutMask.width,
      cutoutMask.height,
      canvas.width,
      canvas.height,
      zoom,
      panX,
      panY
    );

    const maskX = ((canvasX - drawRect.dx) / drawRect.dw) * cutoutMask.width;
    const maskY = ((canvasY - drawRect.dy) / drawRect.dh) * cutoutMask.height;
    const scaledRadius = (brushRadius / rect.width) * canvas.width * (cutoutMask.width / drawRect.dw);

    applyBrushStrokeToMask(
      cutoutMask.mask,
      cutoutMask.width,
      cutoutMask.height,
      maskX,
      maskY,
      scaledRadius,
      toolMode
    );
    setMaskVersion((v) => v + 1);
  };

  // Locked Result Image: clicks/taps/drags directly on result canvas are inert unless brush erase/restore is explicitly enabled
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (toolMode !== 'erase' && toolMode !== 'restore') {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    brushActiveRef.current = true;
    applyBrushAtClientPoint(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!brushActiveRef.current) return;
    if (toolMode === 'erase' || toolMode === 'restore') {
      applyBrushAtClientPoint(e.clientX, e.clientY);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    brushActiveRef.current = false;
  };

  const buildSingleExportDataUrl = (format: 'png' | 'jpeg'): string | null => {
    const out = document.createElement('canvas');
    out.width = activePreset.widthPx;
    out.height = activePreset.heightPx;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    renderComposition(ctx, out.width, out.height, false);
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const rawDataUrl = out.toDataURL(mime, 0.96);
    const exactDpi = computeDpiForPhysicalSize(activePreset.widthPx, activePreset.physicalWidthCm);
    return embedDpiInDataUrl(rawDataUrl, exactDpi);
  };

  const exportSingle = async (format: 'png' | 'jpeg') => {
    if (!(await checkAndRecordStudioUsage())) return;
    const dataUrl = buildSingleExportDataUrl(format);
    if (!dataUrl) return;
    const filename = `${sourceName}-${activePreset.id}.${format === 'png' ? 'png' : 'jpg'}`;
    const res = await downloadImageFile({
      url: dataUrl,
      filename,
      title: activePreset.dimensionsCm,
    });
    if (!res.ok || res.method === 'preview-modal') {
      setSavePreviewModal({ url: res.previewDataUrl, filename: res.filename });
    }
  };

  const exportPrintSheet = async () => {
    if (!(await checkAndRecordStudioUsage())) return;
    const single = document.createElement('canvas');
    single.width = activePreset.widthPx;
    single.height = activePreset.heightPx;
    const sCtx = single.getContext('2d');
    if (!sCtx) return;
    renderComposition(sCtx, single.width, single.height, false);

    const layout = computePrintSheetGrid(
      activePreset.widthPx,
      activePreset.heightPx,
      1800,
      1200,
      36,
      48,
      activePreset.physicalWidthCm,
      activePreset.physicalHeightCm
    );
    const sheet = document.createElement('canvas');
    sheet.width = layout.sheetW;
    sheet.height = layout.sheetH;
    const ctx = sheet.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sheet.width, sheet.height);

    for (const cell of layout.positions) {
      if (layout.rotated) {
        ctx.save();
        ctx.translate(cell.x + cell.w / 2, cell.y + cell.h / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(single, -cell.h / 2, -cell.w / 2, cell.h, cell.w);
        ctx.restore();
      } else {
        ctx.drawImage(single, cell.x, cell.y, cell.w, cell.h);
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
      ctx.lineWidth = 2;
      ctx.strokeRect(cell.x, cell.y, cell.w, cell.h);
    }

    const dataUrl = embedDpiInDataUrl(sheet.toDataURL('image/jpeg', 0.96), 300);
    const filename = `${sourceName}-${activePreset.id}-4R-sheet.jpg`;
    const res = await downloadImageFile({
      url: dataUrl,
      filename,
      title: `4R Print Sheet (${activePreset.dimensionsCm})`,
    });
    if (!res.ok || res.method === 'preview-modal') {
      setSavePreviewModal({ url: res.previewDataUrl, filename: res.filename });
    }
  };

  const exportPrintSheet8 = async () => {
    if (!(await checkAndRecordStudioUsage())) return;
    const single = document.createElement('canvas');
    single.width = activePreset.widthPx;
    single.height = activePreset.heightPx;
    const sCtx = single.getContext('2d');
    if (!sCtx) return;
    renderComposition(sCtx, single.width, single.height, false);

    const layout = computePrintSheet8Grid(
      activePreset.physicalWidthCm,
      activePreset.physicalHeightCm
    );
    const sheet = document.createElement('canvas');
    sheet.width = layout.sheetW;
    sheet.height = layout.sheetH;
    const ctx = sheet.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sheet.width, sheet.height);

    for (const cell of layout.positions) {
      if (layout.rotated) {
        ctx.save();
        ctx.translate(cell.x + cell.w / 2, cell.y + cell.h / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(single, -cell.h / 2, -cell.w / 2, cell.h, cell.w);
        ctx.restore();
      } else {
        ctx.drawImage(single, cell.x, cell.y, cell.w, cell.h);
      }
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(cell.x, cell.y, cell.w, cell.h);
    }

    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      `EDU Photo Studio · 8 × ${activePreset.dimensionsCm} @ 300 DPI (A4 Exact Print Size)`,
      sheet.width / 2,
      sheet.height - 34
    );

    const dataUrl = embedDpiInDataUrl(sheet.toDataURL('image/jpeg', 0.96), 300);
    const filename = `${sourceName}-${activePreset.id}-8up-A4-sheet.jpg`;
    const res = await downloadImageFile({
      url: dataUrl,
      filename,
      title: `8-Up A4 Sheet (${activePreset.dimensionsCm})`,
    });
    if (!res.ok || res.method === 'preview-modal') {
      setSavePreviewModal({ url: res.previewDataUrl, filename: res.filename });
    }
  };

  const openSavePreview = () => {
    const dataUrl = buildSingleExportDataUrl('png');
    if (!dataUrl) return;
    setSavePreviewModal({
      url: dataUrl,
      filename: `${sourceName}-${activePreset.id}.png`,
    });
  };

  const resetPosition = () => {
    setZoom(1);
    setPanX(0);
    setPanY(0);
    setBodyShapeId('standard');
    setBrightness(104);
    setContrast(102);
    setSaturation(104);
    setCollarOffset(0);
    setOutfitPanX(0);
    setOutfitScale(100);
    setGlassesOffsetX(0);
    setGlassesOffsetY(0);
    setGlassesScale(100);
  };

  const sheetPreviewCount = useMemo(
    () =>
      computePrintSheetGrid(
        activePreset.widthPx,
        activePreset.heightPx,
        1800,
        1200,
        36,
        48,
        activePreset.physicalWidthCm,
        activePreset.physicalHeightCm
      ).positions.length,
    [activePreset]
  );

  const jumpToStudioTab = (tabId: 'outfits' | 'hairstyle' | 'glasses') => {
    setActiveTab(tabId);
    setActiveNodePopover((prev) => (prev === tabId ? null : tabId));
  };

  const ringRadius = 28;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - aiPipelineProgress / 100);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-24 md:pb-14">
      <div className="section pt-20 sm:pt-24 pb-8">
        {/* Clean Header + Upload & Male/Female Sample Portrait Switcher (Zero AI Provider Branding) */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-5">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-brand-600 dark:text-brand-400 mb-1">
              <Camera className="w-4 h-4" />
              {isKm ? 'ស្ទូឌីយោរូបថត AI · 4×6 cm' : 'ID Photo Studio · 4×6 cm'}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
              {t('photo.title')}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              {t('photo.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {session?.user && (
              <div
                data-testid="photo-studio-quota"
                className={`px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums ${
                  quotaState.isUnlimited
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                    : remainingQuota > 0
                    ? 'bg-brand-50 dark:bg-brand-950/40 border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-300'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                }`}
              >
                <Crown className="w-3.5 h-3.5" />
                {quotaState.isUnlimited
                  ? isKm
                    ? 'Pro ឥតដែនកំណត់'
                    : 'Pro Unlimited'
                  : isProUser
                  ? isKm
                    ? `Pro ${remainingQuota}/${effectiveLimit} ថ្ងៃនេះ`
                    : `Pro ${remainingQuota}/${effectiveLimit} today`
                  : isKm
                  ? `នៅសល់ ${remainingQuota}/${effectiveLimit} ថ្ងៃនេះ`
                  : `${remainingQuota}/${effectiveLimit} left today`}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                handleFileChange(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-primary text-sm min-h-[42px]"
            >
              <ImagePlus className="w-4 h-4" />
              {t('photo.upload')}
            </button>

            <div
              data-testid="gender-sample-switcher"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1"
            >
              {genderSampleSlots.map((slot) => {
                const sample = slot.preset;
                const active =
                  sourcePreviewUrl === sample.imageUrl || sourceName === sample.id;
                const shortLabel =
                  slot.gender === 'male'
                    ? isKm
                      ? 'ប្រុស'
                      : 'Male'
                    : isKm
                    ? 'ស្រី'
                    : 'Female';
                return (
                  <button
                    key={slot.gender}
                    type="button"
                    data-testid={`sample-portrait-${slot.gender}`}
                    onClick={() => {
                      setPreTryOnImg(null);
                      setTryOnError(null);
                      setCancelledNotice(null);
                      loadImageUrl(sample.imageUrl, sample.id, {
                        resetCharge: true,
                        updateNodePreview: true,
                        autoRemoveBg: true,
                      });
                    }}
                    title={isKm ? sample.labelKm : sample.labelEn}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition shrink-0 ${
                      active
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <img
                      src={sample.imageUrl}
                      alt={shortLabel}
                      className="w-6 h-6 rounded-md object-cover object-top border border-white/50"
                    />
                    <span>{shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {quotaError && (
          <div className="mb-5 rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50/90 dark:bg-rose-950/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs sm:text-sm font-medium text-rose-700 dark:text-rose-300">
              {quotaError}
            </p>
            <div className="flex items-center gap-2">
              <Link to="/pricing" className="btn-primary text-xs !py-1.5 !px-3">
                <Crown className="w-3.5 h-3.5" />
                {isKm ? 'អាប់ដេត Pro' : 'Upgrade Pro'}
              </Link>
              <button
                type="button"
                onClick={() => setQuotaError(null)}
                className="text-xs font-semibold text-rose-500 hover:text-rose-700 px-2"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {/* Animated Network Node-Flow Pipeline (Transparent Pre-Cutout in Node 3 + Hidden Multi-Engine AI) */}
        <section
          data-testid="studio-node-flow"
          className="mb-6 rounded-3xl border border-slate-200/90 dark:border-slate-800 bg-white/95 dark:bg-slate-900/90 shadow-soft overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 text-white px-2.5 py-1 text-[11px] font-bold">
                <Camera className="w-3.5 h-3.5" />
                EDU Photo Studio
              </span>
              <span className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 text-white px-2.5 py-1 text-[11px] font-semibold">
                {isKm ? 'Node Flow · 4×6 ពេញខ្នាត' : 'Node Flow · Full-Fit'}
              </span>
            </div>

            <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
              <span>
                {isKm
                  ? 'ប្រព័ន្ធ AI ស្ទូឌីយោស្វ័យប្រវត្តិ · កាត់ Background ឥតគិតថ្លៃ'
                  : 'Automated Studio Synthesis · Free Auto Cutout'}
              </span>
            </div>
          </div>

          <div
            className="relative p-3.5 sm:p-5 overflow-hidden"
            style={{
              backgroundImage:
                'radial-gradient(rgba(148, 163, 184, 0.32) 1.2px, transparent 1.2px)',
              backgroundSize: '18px 18px',
            }}
          >
            <div className="grid grid-cols-2 lg:grid-cols-12 gap-3 lg:gap-1.5 items-center">
              {/* Node 1: ORIGINAL PHOTO (Clear short Upload CTA cue) */}
              <div className="col-span-1 lg:col-span-2">
                <button
                  type="button"
                  data-testid="node-original-upload-btn"
                  onClick={() => fileInputRef.current?.click()}
                  title={sourceName}
                  className="w-full text-left rounded-2xl border-2 border-sky-400/90 bg-white dark:bg-slate-900 p-2.5 shadow-sm hover:shadow-md transition group"
                >
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                      {isKm ? 'រូបភាពដើម' : 'ORIGINAL'}
                    </span>
                    <ImagePlus className="w-3.5 h-3.5 text-sky-500 opacity-80 group-hover:opacity-100" />
                  </div>
                  <div className="aspect-[3/4] w-full rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 relative">
                    <img
                      src={sourcePreviewUrl}
                      alt={sourceName}
                      className="w-full h-full object-cover object-top"
                    />
                  </div>
                  <div
                    data-testid="node-original-upload-cue"
                    className="mt-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200/80 dark:border-sky-800/70 px-2 py-1 text-[10px] sm:text-[11px] font-bold text-sky-700 dark:text-sky-300 truncate text-center flex items-center justify-center gap-1"
                  >
                    <ImagePlus className="w-3 h-3 shrink-0" />
                    <span>{isKm ? 'ចុច Upload រូប' : 'Click to Upload'}</span>
                  </div>
                </button>
              </div>

              {/* Animated Network Connector 1 (Desktop) */}
              <div className="hidden lg:flex lg:col-span-1 items-center justify-center" aria-hidden="true">
                <svg viewBox="0 0 64 180" className="w-full h-40 overflow-visible">
                  {[
                    { d: 'M 2 90 C 26 90, 26 24, 62 24', stroke: '#38bdf8', dur: '1.8s' },
                    { d: 'M 2 90 L 62 90', stroke: '#f43f5e', dur: '2.1s' },
                    { d: 'M 2 90 C 26 90, 26 156, 62 156', stroke: '#f59e0b', dur: '2.4s' },
                  ].map((edge) => (
                    <g key={edge.d}>
                      <path
                        d={edge.d}
                        fill="none"
                        stroke={edge.stroke}
                        strokeOpacity={0.28}
                        strokeWidth="2.4"
                        strokeLinecap="round"
                      />
                      <path
                        d={edge.d}
                        fill="none"
                        stroke={edge.stroke}
                        strokeWidth="2.2"
                        strokeDasharray="6 6"
                        strokeLinecap="round"
                        className={isProcessingAi ? 'animate-edu-net-flow-fast' : 'animate-edu-net-flow'}
                      />
                      <circle r={isProcessingAi ? 3.8 : 2.8} fill={edge.stroke}>
                        <animateMotion
                          dur={isProcessingAi ? '0.85s' : edge.dur}
                          repeatCount="indefinite"
                          path={edge.d}
                        />
                      </circle>
                    </g>
                  ))}
                </svg>
              </div>

              {/* Node 2: CLOTHES / HAIRSTYLE / GLASSES */}
              <div className="col-span-1 lg:col-span-2 space-y-2">
                <button
                  type="button"
                  onClick={() => jumpToStudioTab('outfits')}
                  className={`w-full rounded-xl border bg-white dark:bg-slate-900 p-2 text-left shadow-sm transition flex items-center gap-2.5 ${
                    activeTab === 'outfits' || selectedTemplateId
                      ? 'border-sky-400 ring-2 ring-sky-400/20'
                      : 'border-slate-200 dark:border-slate-800 hover:border-sky-300'
                  }`}
                >
                  <div className="w-11 h-11 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center overflow-hidden shrink-0">
                    {selectedTemplateId === 'custom' && customOutfitUrl ? (
                      <img src={customOutfitUrl} alt="Outfit" className="w-full h-full object-cover" />
                    ) : selectedTemplate?.imageUrl ? (
                      <img
                        src={selectedTemplate.imageUrl}
                        alt={isKm ? selectedTemplate.labelKm : selectedTemplate.labelEn}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Shirt className="w-5 h-5 text-slate-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
                      {isKm ? 'ឈុតអាវ' : 'CLOTHES'}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {selectedTemplateId === 'custom'
                        ? t('photo.customOutfit')
                        : selectedTemplate
                        ? isKm
                          ? selectedTemplate.labelKm
                          : selectedTemplate.labelEn
                        : isKm
                        ? 'អាវដើម'
                        : 'Original'}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => jumpToStudioTab('hairstyle')}
                  className={`w-full rounded-xl border bg-white dark:bg-slate-900 p-2 text-left shadow-sm transition flex items-center gap-2.5 ${
                    activeTab === 'hairstyle' || hasHairstyleActive
                      ? 'border-rose-400 ring-2 ring-rose-400/20'
                      : 'border-slate-200 dark:border-slate-800 hover:border-rose-300'
                  }`}
                >
                  <div className="w-11 h-11 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center overflow-hidden shrink-0">
                    {hairstyleId === 'custom' && customHairstyleUrl ? (
                      <img src={customHairstyleUrl} alt="Hairstyle" className="w-full h-full object-cover" />
                    ) : selectedHairstyle?.imageUrl && hairstyleId !== 'none' ? (
                      <img
                        src={selectedHairstyle.imageUrl}
                        alt={isKm ? selectedHairstyle.labelKm : selectedHairstyle.labelEn}
                        className="w-full h-full object-cover object-top"
                      />
                    ) : (
                      <Scissors className="w-5 h-5 text-slate-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                      {isKm ? 'ម៉ូតសក់' : 'HAIRSTYLE'}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {hairstyleId === 'custom'
                        ? isKm
                          ? 'ម៉ូតសក់ផ្ទាល់ខ្លួន'
                          : 'Custom Hair'
                        : selectedHairstyle
                        ? isKm
                          ? selectedHairstyle.labelKm
                          : selectedHairstyle.labelEn
                        : isKm
                        ? 'ម៉ូតសក់ដើម'
                        : 'Original Hair'}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => jumpToStudioTab('glasses')}
                  className={`w-full rounded-xl border bg-white dark:bg-slate-900 p-2 text-left shadow-sm transition flex items-center gap-2.5 ${
                    activeTab === 'glasses' || hasGlassesActive
                      ? 'border-amber-400 ring-2 ring-amber-400/20'
                      : 'border-slate-200 dark:border-slate-800 hover:border-amber-300'
                  }`}
                >
                  <div className="w-11 h-11 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center overflow-hidden shrink-0">
                    {selectedGlassesPreset?.imageUrl && glassesId !== 'none' ? (
                      <img
                        src={selectedGlassesPreset.imageUrl}
                        alt={isKm ? selectedGlassesPreset.labelKm : selectedGlassesPreset.labelEn}
                        className="w-full h-full object-contain p-1"
                      />
                    ) : (
                      <Glasses className="w-5 h-5 text-slate-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                      {isKm ? 'វែនតា' : 'GLASSES'}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {selectedGlassesPreset
                        ? isKm
                          ? selectedGlassesPreset.labelKm
                          : selectedGlassesPreset.labelEn
                        : isKm
                        ? 'គ្មានវែនតា'
                        : 'No Glasses'}
                    </div>
                  </div>
                </button>
              </div>

              {/* Animated Network Connector 2 (Desktop) */}
              <div className="hidden lg:flex lg:col-span-1 items-center justify-center" aria-hidden="true">
                <svg viewBox="0 0 64 180" className="w-full h-40 overflow-visible">
                  {[
                    { d: 'M 2 24 C 36 24, 36 90, 62 90', stroke: '#38bdf8', dur: '1.9s' },
                    { d: 'M 2 90 L 62 90', stroke: '#f43f5e', dur: '2.2s' },
                    { d: 'M 2 156 C 36 156, 36 90, 62 90', stroke: '#f59e0b', dur: '2.5s' },
                  ].map((edge) => (
                    <g key={edge.d}>
                      <path
                        d={edge.d}
                        fill="none"
                        stroke={edge.stroke}
                        strokeOpacity={0.28}
                        strokeWidth="2.4"
                        strokeLinecap="round"
                      />
                      <path
                        d={edge.d}
                        fill="none"
                        stroke={edge.stroke}
                        strokeWidth="2.2"
                        strokeDasharray="6 6"
                        strokeLinecap="round"
                        className={isProcessingAi ? 'animate-edu-net-flow-fast' : 'animate-edu-net-flow'}
                      />
                      <circle r={isProcessingAi ? 3.8 : 2.8} fill={edge.stroke}>
                        <animateMotion
                          dur={isProcessingAi ? '0.85s' : edge.dur}
                          repeatCount="indefinite"
                          path={edge.d}
                        />
                      </circle>
                    </g>
                  ))}
                </svg>
              </div>

              {/* Mobile Converging Network Connector */}
              <div className="col-span-2 lg:hidden flex items-center justify-center -my-1" aria-hidden="true">
                <svg viewBox="0 0 280 34" className="w-full max-w-[260px] h-8 overflow-visible">
                  {[
                    { d: 'M 55 2 C 55 18, 140 12, 140 32', stroke: '#38bdf8', dur: '1.6s' },
                    { d: 'M 225 2 C 225 18, 140 12, 140 32', stroke: '#6366f1', dur: '1.8s' },
                  ].map((edge) => (
                    <g key={edge.d}>
                      <path
                        d={edge.d}
                        fill="none"
                        stroke={edge.stroke}
                        strokeOpacity={0.3}
                        strokeWidth="2.2"
                        strokeLinecap="round"
                      />
                      <path
                        d={edge.d}
                        fill="none"
                        stroke={edge.stroke}
                        strokeWidth="2"
                        strokeDasharray="5 5"
                        strokeLinecap="round"
                        className={isProcessingAi ? 'animate-edu-net-flow-fast' : 'animate-edu-net-flow'}
                      />
                      <circle r="3" fill={edge.stroke}>
                        <animateMotion
                          dur={isProcessingAi ? '0.8s' : edge.dur}
                          repeatCount="indefinite"
                          path={edge.d}
                        />
                      </circle>
                    </g>
                  ))}
                </svg>
              </div>

              {/* Node 3: INTERACTIVE STAGING & MANUAL FINE-TUNE (Live composite canvas + Re-cut & Manual Edit triggers) */}
              <div className="col-span-2 sm:col-span-1 lg:col-span-2">
                <div
                  data-testid="node-bg-cutout-card"
                  className={`rounded-2xl border-2 bg-white dark:bg-slate-900 p-2.5 shadow-sm transition ${
                    activeNodePopover === 'manual'
                      ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                      : 'border-indigo-400/90'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                      {isKm ? 'ផ្តាច់ BACKGROUND' : 'BG CUTOUT'}
                    </span>
                    <span className="text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-400 uppercase">
                      {cutoutPreviewUrl ? (isKm ? 'ឥតគិតថ្លៃ · រួច' : 'FREE') : bgColor}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="node-bg-manual-trigger"
                    onClick={() =>
                      setActiveNodePopover((prev) => (prev === 'manual' ? null : 'manual'))
                    }
                    className="w-full aspect-[4/3.6] lg:aspect-[4/4.2] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 flex items-center justify-center relative bg-slate-100 dark:bg-slate-800 group"
                  >
                    <canvas
                      ref={nodeCutoutCanvasRef}
                      data-testid="node-bg-cutout-canvas"
                      className="w-full h-full object-cover block"
                    />
                    <img
                      data-testid="node-bg-cutout-img"
                      src={cutoutPreviewUrl || sourcePreviewUrl}
                      alt=""
                      className="hidden"
                    />
                    {isRemovingBg && (
                      <div className="absolute inset-0 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center text-[10px] font-bold text-white">
                        {isKm ? 'កំពុងកាត់ផ្ទៃ...' : 'Cutting BG...'}
                      </div>
                    )}
                  </button>
                  <div className="mt-1.5 grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      data-testid="node-recut-bg-btn"
                      onClick={() => void handleRemoveBackground()}
                      disabled={isRemovingBg}
                      className="px-1.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400 truncate"
                    >
                      {isKm ? 'កាត់ BG ស្វ័យប្រវត្តិ' : 'Re-cut BG'}
                    </button>
                    <button
                      type="button"
                      data-testid="node-manual-adjust-btn"
                      onClick={() =>
                        setActiveNodePopover((prev) => (prev === 'manual' ? null : 'manual'))
                      }
                      className={`px-1.5 py-1 rounded-lg border text-[10px] font-bold truncate ${
                        activeNodePopover === 'manual'
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300'
                      }`}
                    >
                      {isKm ? 'កែដោយដៃ' : 'Manual Edit'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Node 4: STUDIO AI PROCESSOR (Zero provider names) */}
              <div className="col-span-2 sm:col-span-1 lg:col-span-2 flex items-center gap-1.5">
                <div className="hidden lg:block w-6 shrink-0" aria-hidden="true">
                  <svg viewBox="0 0 28 24" className="w-full h-6 overflow-visible">
                    <line x1="0" y1="12" x2="28" y2="12" stroke="#6366f1" strokeOpacity="0.3" strokeWidth="2.4" />
                    <line
                      x1="0"
                      y1="12"
                      x2="28"
                      y2="12"
                      stroke="#6366f1"
                      strokeWidth="2.4"
                      strokeDasharray="5 5"
                      className={isProcessingAi ? 'animate-edu-net-flow-fast' : 'animate-edu-net-flow'}
                    />
                    <circle r="3" fill="#6366f1">
                      <animateMotion dur={isProcessingAi ? '0.6s' : '1.4s'} repeatCount="indefinite" path="M 0 12 L 28 12" />
                    </circle>
                  </svg>
                </div>

                <div className="flex-1 rounded-2xl border-2 border-violet-400/90 bg-white dark:bg-slate-900 p-3 shadow-sm text-center">
                  <div className="flex items-center justify-center gap-1 text-[11px] font-extrabold text-slate-800 dark:text-slate-100">
                    <Cpu className="w-3.5 h-3.5 text-violet-500" />
                    <span>{isKm ? 'ម៉ាស៊ីន AI ស្ទូឌីយោ' : 'Studio AI'}</span>
                  </div>
                  <div
                    data-testid="studio-stage-label"
                    className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5 truncate"
                  >
                    {isProcessingAi
                      ? aiPipelineProgress < 35
                        ? isKm
                          ? '១/៤ · កំពុងផ្តាច់ Background'
                          : 'Step 1/4 · BG Cutout'
                        : aiPipelineProgress < 65
                        ? isKm
                          ? '២/៤ · កំពុងបំពាក់ឈុត & រាង'
                          : 'Step 2/4 · Outfit & Fit'
                        : isKm
                        ? '៣/៤ · កំពុងកែពន្លឺស្ទូឌីយោ'
                        : 'Step 3/4 · Studio Light'
                      : aiResultReady || cutoutMask
                      ? isKm
                        ? '៤/៤ · រួចរាល់ (300 DPI)'
                        : 'Step 4/4 · Print Ready'
                      : isKm
                      ? 'ស្វ័យប្រវត្តិ · រូបថតស្តង់ដារ 4×6'
                      : 'Auto Studio · High-Def 4×6'}
                  </div>

                  <div className="relative w-14 h-14 mx-auto my-2 flex items-center justify-center">
                    <svg className="w-14 h-14 -rotate-90" viewBox="0 0 68 68">
                      <circle
                        cx="34"
                        cy="34"
                        r={ringRadius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="6"
                        className="text-slate-100 dark:text-slate-800"
                      />
                      <circle
                        cx="34"
                        cy="34"
                        r={ringRadius}
                        fill="none"
                        stroke="#6366f1"
                        strokeWidth="6"
                        strokeLinecap="round"
                        strokeDasharray={ringCircumference}
                        strokeDashoffset={ringOffset}
                        className="transition-all duration-300"
                      />
                    </svg>
                    <span
                      data-testid="studio-progress-value"
                      className="absolute text-xs font-extrabold tabular-nums text-slate-800 dark:text-slate-100"
                    >
                      {aiPipelineProgress}%
                    </span>
                  </div>

                  <button
                    type="button"
                    data-testid="one-click-studio-ai"
                    onClick={handleOneClickStudioEnhance}
                    disabled={!sourceImg || isProcessingAi}
                    className="w-full rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-700 hover:to-indigo-700 text-white text-xs font-bold py-2.5 px-3 min-h-[42px] shadow-sm transition disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${isProcessingAi ? 'animate-spin' : ''}`} />
                    {isProcessingAi
                      ? isKm
                        ? 'កំពុងដំណើរការ...'
                        : 'Generating...'
                      : selectedTemplateId || hasHairstyleActive || hasGlassesActive
                      ? isKm
                        ? 'បង្កើតស្អាត + ប្តូរស្តាយ (១ ចុច)'
                        : 'Generate Studio & Style'
                      : isKm
                      ? 'បង្កើតស្អាត (១ ចុច)'
                      : 'Generate Studio'}
                  </button>

                  {isProcessingAi && (
                    <button
                      type="button"
                      data-testid="cancel-studio-ai"
                      onClick={handleCancelAiGeneration}
                      className="mt-2 w-full rounded-xl border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-xs font-bold py-2 px-3 inline-flex items-center justify-center gap-1.5 transition"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {isKm ? 'បោះបង់ (មិនកាត់លុយ)' : 'Cancel (0 Cost)'}
                    </button>
                  )}
                </div>
              </div>

              {/* Node 5: GENERATED OUTPUT */}
              <div className="col-span-2 lg:col-span-2 flex items-center gap-1.5">
                <div className="hidden lg:block w-6 shrink-0" aria-hidden="true">
                  <svg viewBox="0 0 28 24" className="w-full h-6 overflow-visible">
                    <line x1="0" y1="12" x2="28" y2="12" stroke="#10b981" strokeOpacity="0.3" strokeWidth="2.4" />
                    <line
                      x1="0"
                      y1="12"
                      x2="28"
                      y2="12"
                      stroke="#10b981"
                      strokeWidth="2.4"
                      strokeDasharray="5 5"
                      className={isProcessingAi ? 'animate-edu-net-flow-fast' : 'animate-edu-net-flow'}
                    />
                    <circle r="3" fill="#10b981">
                      <animateMotion dur={isProcessingAi ? '0.6s' : '1.4s'} repeatCount="indefinite" path="M 0 12 L 28 12" />
                    </circle>
                  </svg>
                </div>

                <div
                  className={`flex-1 rounded-2xl border-2 p-2.5 shadow-sm transition ${
                    aiResultReady || cutoutMask
                      ? 'border-emerald-400 bg-white dark:bg-slate-900'
                      : 'border-emerald-300/70 dark:border-emerald-800/70 bg-white/95 dark:bg-slate-900/90'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                      {(aiResultReady || cutoutMask) && <CheckCircle2 className="w-3 h-3" />}
                      {isKm ? 'លទ្ធផល 4×6' : 'OUTPUT'}
                    </span>
                    <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                      {activePreset.dimensionsCm}
                    </span>
                  </div>
                  <div className="relative aspect-[3/4] max-h-[168px] lg:max-h-none mx-auto w-full max-w-[140px] lg:max-w-none rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center">
                    <canvas
                      ref={nodeOutputCanvasRef}
                      data-testid="node-output-preview-canvas"
                      className="w-full h-full object-contain block"
                    />
                    {isProcessingAi && (
                      <div className="absolute inset-0 bg-slate-950/65 backdrop-blur-xs flex flex-col items-center justify-center p-2 text-center text-white">
                        <Sparkles className="w-5 h-5 text-sky-400 animate-spin mb-1" />
                        <span className="text-[10px] font-bold">
                          {isKm ? 'កំពុងសំយោគ HD...' : 'Synthesizing...'}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="mt-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 text-center truncate">
                    {isKm ? 'ខ្នាតពិត · 300 DPI (1 ឬ 8 រូប)' : 'Exact cm · 300 DPI (1 or 8-Up)'}
                  </div>
                </div>
              </div>
            </div>

            {/* Inline Popover for Node 2 (Clothes/Hairstyle/Glasses) & Node 3 Manual Fine-Tune */}
            <NodeStylePopover
              activePopover={activeNodePopover}
              isKm={isKm}
              onClose={() => setActiveNodePopover(null)}
              outfitGenderFilter={outfitGenderFilter}
              setOutfitGenderFilter={setOutfitGenderFilter}
              visibleOutfits={visibleOutfits}
              selectedTemplateId={selectedTemplateId}
              onSelectOriginalOutfit={() => {
                setSelectedTemplateId(null);
                setAttireId('none');
                setTryOnError(null);
              }}
              onSelectOutfit={(id) => {
                setSelectedTemplateId(id);
                setAttireId('none');
                setCollarOffset(0);
                setOutfitScale(100);
                setTryOnError(null);
              }}
              customOutfitUrl={customOutfitUrl}
              onTriggerCustomOutfitUpload={() => outfitInputRef.current?.click()}
              collarOffset={collarOffset}
              setCollarOffset={setCollarOffset}
              outfitPanX={outfitPanX}
              setOutfitPanX={setOutfitPanX}
              outfitScale={outfitScale}
              setOutfitScale={setOutfitScale}
              hairstyles={studioCatalog.hairstyles}
              hairstyleId={hairstyleId}
              onSelectHairstyle={(id) => setHairstyleId(id)}
              onTriggerCustomHairUpload={() => hairstyleInputRef.current?.click()}
              glassesList={studioCatalog.glasses}
              glassesId={glassesId}
              onSelectGlasses={(id) => setGlassesId(id)}
              glassesOffsetX={glassesOffsetX}
              setGlassesOffsetX={setGlassesOffsetX}
              glassesOffsetY={glassesOffsetY}
              setGlassesOffsetY={setGlassesOffsetY}
              glassesScale={glassesScale}
              setGlassesScale={setGlassesScale}
              sizeId={sizeId}
              setSizeId={setSizeId}
              bodyShapeId={bodyShapeId}
              setBodyShapeId={setBodyShapeId}
              bgColor={bgColor}
              setBgColor={setBgColor}
              spotlight={spotlight}
              setSpotlight={setSpotlight}
              toolMode={toolMode}
              setToolMode={setToolMode}
              edgeSoftness={edgeSoftness}
              setEdgeSoftness={setEdgeSoftness}
              brushRadius={brushRadius}
              setBrushRadius={setBrushRadius}
              hasCutoutMask={Boolean(cutoutMask)}
              isRemovingBg={isRemovingBg}
              onReCutBgFree={() => void handleRemoveBackground()}
              onRestoreOriginal={handleRestoreOriginal}
              zoom={zoom}
              setZoom={setZoom}
              brightness={brightness}
              setBrightness={setBrightness}
              contrast={contrast}
              setContrast={setContrast}
            />

            {cancelledNotice && (
              <div
                data-testid="studio-cancelled-notice"
                className="mt-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/95 dark:bg-amber-950/40 px-3.5 py-2 flex items-center justify-between gap-3"
              >
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                  {cancelledNotice}
                </p>
                <button
                  type="button"
                  onClick={() => setCancelledNotice(null)}
                  className="text-xs font-bold text-amber-600 hover:text-amber-800"
                >
                  ×
                </button>
              </div>
            )}

            {(bgError || tryOnError) && (
              <div className="mt-3 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/95 dark:bg-rose-950/50 px-3.5 py-2.5 flex items-start justify-between gap-3">
                <p className="text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                  {bgError || tryOnError}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setBgError(null);
                    setTryOnError(null);
                  }}
                  className="text-xs font-semibold text-rose-500 hover:text-rose-700 shrink-0"
                >
                  ×
                </button>
              </div>
            )}
          </div>
        </section>

        {/* ANIMATED VERTICAL NETWORK FLOW LINE -> RESULT WORKSPACE BELOW */}
        <div
          data-testid="vertical-network-connector"
          className="flex flex-col items-center justify-center -mt-3 mb-3 pointer-events-none select-none"
          aria-hidden="true"
        >
          <svg viewBox="0 0 120 44" className="w-28 h-11 overflow-visible">
            <path
              d="M 60 0 L 60 44"
              fill="none"
              stroke={isProcessingAi ? '#6366f1' : '#10b981'}
              strokeOpacity={0.28}
              strokeWidth="3"
              strokeLinecap="round"
            />
            <path
              d="M 60 0 L 60 44"
              fill="none"
              stroke={isProcessingAi ? '#38bdf8' : '#10b981'}
              strokeWidth="2.5"
              strokeDasharray="5 5"
              strokeLinecap="round"
              className={isProcessingAi ? 'animate-edu-net-flow-fast' : 'animate-edu-net-flow'}
            />
            <circle r={isProcessingAi ? 4.2 : 3.2} fill={isProcessingAi ? '#38bdf8' : '#10b981'}>
              <animateMotion
                dur={isProcessingAi ? '0.7s' : '1.6s'}
                repeatCount="indefinite"
                path="M 60 0 L 60 44"
              />
            </circle>
          </svg>
          <span className="px-2.5 py-0.5 -mt-1 rounded-full bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 shadow-xs">
            {isProcessingAi
              ? isKm
                ? 'កំពុងបញ្ជូនទិន្នន័យចូលលទ្ធផល...'
                : 'Streaming Output...'
              : isKm
              ? 'លទ្ធផល 4×6 & ប្រវត្តិរូបថត'
              : '4×6 Output & History'}
          </span>
        </div>

        {/* DESKTOP ONLY CUSTOMIZATION DECK (Hidden on Mobile per request — handled inside Node 2/3 Popovers) */}
        <section
          ref={studioWorkspaceRef}
          data-testid="desktop-customization-deck"
          aria-label={isKm ? 'ការកំណត់រូបថត 4×6' : 'Studio Customization Controls'}
          className="hidden lg:block mb-6 glass rounded-3xl shadow-soft border border-slate-200/80 dark:border-slate-800 overflow-visible"
        >
          {/* Row 1: Size, Scrollable Body Shape Combo Box, Background Colors */}
          <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            {/* Photo Size */}
            <div className="md:col-span-3">
              <label className="block">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mb-1.5">
                  <Layers className="w-3.5 h-3.5 text-brand-500" />
                  {t('photo.sizePreset')}
                </span>
                <select
                  data-testid="photo-size-select"
                  value={sizeId}
                  onChange={(e) => setSizeId(e.target.value as PhotoSizeId)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                >
                  {PHOTO_SIZE_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {isKm ? preset.labelKm : preset.labelEn}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Scrollable Body Shape Combo Box */}
            <div className="md:col-span-4 relative" ref={bodyShapeBoxRef}>
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mb-1.5">
                <UserCheck className="w-3.5 h-3.5 text-brand-500" />
                {isKm ? 'ទម្រង់រាងកាយ & ស្មា (Combo Box)' : 'Body Shape Fit (Combo Box)'}
              </span>
              <button
                type="button"
                role="combobox"
                aria-expanded={bodyShapeOpen}
                aria-controls="body-shape-listbox"
                data-testid="body-shape-combobox"
                onClick={() => setBodyShapeOpen((v) => !v)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-left text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-between gap-2 focus:outline-none focus:ring-2 focus:ring-brand-500/30 hover:border-brand-400 transition"
              >
                <span className="truncate">
                  {isKm ? activeBodyShape.labelKm : activeBodyShape.labelEn}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                    bodyShapeOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {bodyShapeOpen && (
                <div
                  id="body-shape-listbox"
                  role="listbox"
                  data-testid="body-shape-listbox"
                  aria-label={isKm ? 'ជ្រើសទម្រង់រាងកាយ' : 'Select body shape'}
                  className="absolute left-0 right-0 z-40 mt-1.5 max-h-48 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1.5 space-y-1"
                >
                  {BODY_SHAPE_PRESETS.map((shape) => {
                    const selected = shape.id === bodyShapeId;
                    return (
                      <button
                        key={shape.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        data-testid={`body-shape-option-${shape.id}`}
                        onClick={() => {
                          setBodyShapeId(shape.id);
                          setBodyShapeOpen(false);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-xl flex items-start justify-between gap-2 transition ${
                          selected
                            ? 'bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate">
                            {isKm ? shape.labelKm : shape.labelEn}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {isKm ? shape.fitDescKm : shape.fitDescEn}
                          </div>
                        </div>
                        {selected && <Check className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Background Colors + Lighting Toggle */}
            <div className="md:col-span-5">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-brand-500" />
                  {t('photo.bgColor')}
                </span>
                <button
                  type="button"
                  onClick={() => setSpotlight((v) => !v)}
                  aria-pressed={spotlight}
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border transition ${
                    spotlight
                      ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-300 dark:border-brand-700 text-brand-700 dark:text-brand-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <SunMedium className="w-3 h-3" />
                  {t('photo.studioLight')}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 min-h-[42px]">
                {BACKGROUND_PRESETS.map((preset) => {
                  const active = bgColor.toLowerCase() === preset.hex.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setBgColor(preset.hex)}
                      aria-label={isKm ? preset.nameKm : preset.nameEn}
                      title={isKm ? preset.nameKm : preset.nameEn}
                      className={`w-8 h-8 rounded-lg border-2 transition shrink-0 ${
                        active
                          ? 'border-brand-500 scale-110 ring-2 ring-brand-500/30'
                          : 'border-slate-300/80 dark:border-slate-700 hover:scale-105'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                    />
                  );
                })}
                <label
                  title={isKm ? 'ជ្រើសពណ៌ផ្សេងទៀត' : 'Custom color'}
                  className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer hover:border-brand-400"
                >
                  <input
                    type="color"
                    value={bgColor}
                    onChange={(e) => setBgColor(e.target.value)}
                    aria-label="Custom background color"
                    className="w-4 h-4 rounded cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span>{isKm ? 'ពណ៌' : 'Pick'}</span>
                </label>
              </div>
            </div>
          </div>

          {/* Row 2: 4-Tab Style Selector Deck (Clothing, Hairstyle, Glasses, Frame & Light) */}
          <div
            role="tablist"
            aria-label={isKm ? 'ការកំណត់រូបថត 4x6' : 'Photo studio style tabs'}
            className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 border-b border-slate-100 dark:border-slate-800 p-2 bg-slate-50/70 dark:bg-slate-900/60"
          >
            {(
              [
                { id: 'outfits', label: isKm ? 'ឈុតអាវពិត' : 'Clothing & Fashion', icon: Shirt },
                { id: 'hairstyle', label: isKm ? 'ម៉ូតសក់' : 'Hairstyle', icon: Scissors },
                { id: 'glasses', label: isKm ? 'វែនតា' : 'Glasses', icon: Glasses },
                { id: 'frame', label: isKm ? 'ស៊ុម & ពន្លឺ' : 'Frame & Light', icon: Sliders },
              ] as const
            ).map((tabItem) => {
              const Icon = tabItem.icon;
              const selected = activeTab === tabItem.id;
              return (
                <button
                  key={tabItem.id}
                  type="button"
                  role="tab"
                  data-testid={`studio-tab-${tabItem.id}`}
                  aria-selected={selected}
                  onClick={() => setActiveTab(tabItem.id)}
                  className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition ${
                    selected
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 border border-transparent hover:border-slate-200 dark:hover:border-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tabItem.label}
                </button>
              );
            })}
          </div>

          <div role="tabpanel" className="p-4 sm:p-5">
            {activeTab === 'outfits' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {t('photo.attireStyle')}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {isKm
                        ? 'ជ្រើសឈុតសម្លៀកបំពាក់ពិតៗសម្រាប់បុរស និងនារី ឬផ្ទុកឈុតផ្ទាល់ខ្លួន។'
                        : 'Select photorealistic formal outfits for men & women, or upload your own style.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                      {(['all', 'male', 'female'] as const).map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setOutfitGenderFilter(g)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                            outfitGenderFilter === g
                              ? 'bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-400 shadow-xs'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {g === 'all'
                            ? isKm
                              ? 'ទាំងអស់'
                              : 'All'
                            : g === 'male'
                            ? isKm
                              ? 'ប្រុស'
                              : 'Male'
                            : isKm
                            ? 'ស្រី'
                            : 'Female'}
                        </button>
                      ))}
                    </div>

                    <input
                      ref={outfitInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        handleCustomOutfitChange(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => outfitInputRef.current?.click()}
                      className="btn-outline text-xs !py-1.5 !px-3 min-h-[36px]"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {t('photo.customOutfit')}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-7 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTemplateId(null);
                      setAttireId('none');
                      setTryOnError(null);
                    }}
                    className={`flex flex-col items-center justify-center rounded-xl border p-2 text-center transition min-h-[112px] ${
                      !selectedTemplateId && attireId === 'none'
                        ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/50 text-brand-700 dark:text-brand-300 ring-2 ring-brand-500/20'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300'
                    }`}
                  >
                    <Undo2 className="w-4 h-4 mb-1.5" />
                    <span className="text-[11px] font-semibold leading-tight">
                      {isKm ? 'អាវដើម' : 'Original'}
                    </span>
                  </button>

                  {visibleOutfits.map((tpl) => {
                    const selected = selectedTemplateId === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        data-testid={`outfit-card-${tpl.id}`}
                        onClick={() => {
                          setSelectedTemplateId(tpl.id);
                          setAttireId('none');
                          setCollarOffset(0);
                          setOutfitScale(100);
                          setTryOnError(null);
                        }}
                        title={isKm ? tpl.labelKm : tpl.labelEn}
                        className={`group overflow-hidden rounded-xl border text-left transition ${
                          selected
                            ? 'border-brand-500 ring-2 ring-brand-500/25 bg-brand-50/40 dark:bg-brand-950/40'
                            : 'border-slate-200 dark:border-slate-800 hover:border-brand-300'
                        }`}
                      >
                        <div className="aspect-[3/3.6] w-full overflow-hidden bg-white dark:bg-slate-900">
                          <img
                            src={tpl.imageUrl}
                            alt={isKm ? tpl.labelKm : tpl.labelEn}
                            loading="lazy"
                            className="w-full h-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                          />
                        </div>
                        <div className="px-2 py-1.5 text-[10px] font-semibold truncate text-slate-700 dark:text-slate-200">
                          {isKm ? tpl.labelKm : tpl.labelEn}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {customOutfitUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTemplateId('custom');
                      setAttireId('none');
                    }}
                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                      selectedTemplateId === 'custom'
                        ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/50 text-brand-700 dark:text-brand-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <img
                      src={customOutfitUrl}
                      alt="Custom suit"
                      className="w-6 h-6 rounded object-cover"
                    />
                    {t('photo.customOutfit')}
                  </button>
                )}

                {selectedTemplateId !== null && (
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <label className="block text-xs">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{isKm ? 'ទីតាំងកអាវ' : 'Collar Height'}</span>
                        <span className="tabular-nums">{collarOffset > 0 ? `+${collarOffset}` : collarOffset}%</span>
                      </div>
                      <input
                        type="range"
                        min={-25}
                        max={22}
                        step={1}
                        value={collarOffset}
                        onChange={(e) => setCollarOffset(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>

                    <label className="block text-xs">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{isKm ? 'ឆ្វេង / ស្តាំ' : 'Left / Right'}</span>
                        <span className="tabular-nums">{outfitPanX > 0 ? `+${outfitPanX}` : outfitPanX}%</span>
                      </div>
                      <input
                        type="range"
                        min={-35}
                        max={35}
                        step={1}
                        value={outfitPanX}
                        onChange={(e) => setOutfitPanX(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>

                    <label className="block text-xs">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{isKm ? 'ទំហំឈុតអាវ' : 'Suit Scale'}</span>
                        <span className="tabular-nums">{outfitScale}%</span>
                      </div>
                      <input
                        type="range"
                        min={82}
                        max={128}
                        step={1}
                        value={outfitScale}
                        onChange={(e) => setOutfitScale(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'hairstyle' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {isKm ? 'ម៉ូតសក់ផ្លូវការពិត (AI Hairstyle)' : 'Photorealistic ID Hairstyles'}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {isKm
                        ? 'ជ្រើសម៉ូតសក់ស្អាតផ្លូវការ រួចចុច "បង្កើតស្អាត + ប្តូរស្តាយ" ដើម្បីសំយោគលើមុខ។'
                        : 'Select a neat formal hairstyle, then click Generate Studio & Style.'}
                    </p>
                  </div>

                  <div>
                    <input
                      ref={hairstyleInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        handleCustomHairstyleChange(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => hairstyleInputRef.current?.click()}
                      className="btn-outline text-xs !py-1.5 !px-3 min-h-[36px]"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {isKm ? 'រូបម៉ូតសក់ផ្ទាល់ខ្លួន' : 'Custom Hair'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2.5">
                  {studioCatalog.hairstyles.map((hair) => {
                    const selected = hairstyleId === hair.id;
                    if (hair.imageUrl) {
                      return (
                        <button
                          key={hair.id}
                          type="button"
                          onClick={() => setHairstyleId(hair.id)}
                          className={`group overflow-hidden rounded-xl border text-left transition ${
                            selected
                              ? 'border-rose-500 ring-2 ring-rose-500/25 bg-rose-50/40 dark:bg-rose-950/30'
                              : 'border-slate-200 dark:border-slate-800 hover:border-rose-300'
                          }`}
                        >
                          <div className="aspect-square w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                            <img
                              src={hair.imageUrl}
                              alt={isKm ? hair.labelKm : hair.labelEn}
                              loading="lazy"
                              className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-300"
                            />
                          </div>
                          <div className="px-2 py-1.5 text-[10px] font-semibold truncate text-slate-700 dark:text-slate-200">
                            {isKm ? hair.labelKm : hair.labelEn}
                          </div>
                        </button>
                      );
                    }
                    return (
                      <button
                        key={hair.id}
                        type="button"
                        onClick={() => setHairstyleId('none')}
                        className={`flex flex-col items-center justify-center rounded-xl border p-2 text-center transition min-h-[104px] ${
                          selected
                            ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 ring-2 ring-rose-500/20'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300'
                        }`}
                      >
                        <Undo2 className="w-4 h-4 mb-1.5" />
                        <span className="text-[11px] font-semibold leading-tight">
                          {isKm ? hair.labelKm : hair.labelEn}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activeTab === 'glasses' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {t('photo.eyeglasses')}
                  </h3>
                  {glassesId !== 'none' && (
                    <button
                      type="button"
                      onClick={() => {
                        setGlassesOffsetX(0);
                        setGlassesOffsetY(0);
                        setGlassesScale(100);
                      }}
                      className="text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                    >
                      {t('photo.resetPos')}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
                  {studioCatalog.glasses.map((gl) => {
                    const selected = glassesId === gl.id;
                    if (gl.imageUrl) {
                      return (
                        <button
                          key={gl.id}
                          type="button"
                          onClick={() => setGlassesId(gl.id)}
                          className={`group flex flex-col items-stretch overflow-hidden rounded-xl border text-left transition ${
                            selected
                              ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-500 text-brand-700 dark:text-brand-300 ring-2 ring-brand-500/20'
                              : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-brand-300'
                          }`}
                        >
                          <div className="h-14 w-full bg-gradient-to-b from-amber-50/80 to-slate-100/90 dark:from-slate-800 dark:to-slate-900 flex items-center justify-center p-2">
                            <img
                              src={gl.imageUrl}
                              alt={isKm ? gl.labelKm : gl.labelEn}
                              loading="lazy"
                              className="max-h-full max-w-full object-contain group-hover:scale-105 transition-transform duration-200"
                            />
                          </div>
                          <span className="px-2.5 py-1.5 text-[11px] font-semibold truncate">
                            {isKm ? gl.labelKm : gl.labelEn}
                          </span>
                        </button>
                      );
                    }
                    return (
                      <button
                        key={gl.id}
                        type="button"
                        onClick={() => setGlassesId(gl.id)}
                        className={`flex flex-col items-center justify-center gap-1.5 px-3 py-3 min-h-[76px] rounded-xl border text-center text-xs font-semibold transition ${
                          selected
                            ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-500 text-brand-700 dark:text-brand-300 ring-2 ring-brand-500/20'
                            : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                        }`}
                      >
                        <Undo2 className="w-4 h-4" />
                        <span className="truncate">{isKm ? gl.labelKm : gl.labelEn}</span>
                      </button>
                    );
                  })}
                </div>

                {glassesId !== 'none' && (
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <label className="block text-xs">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{t('photo.glassesHeight')}</span>
                        <span className="tabular-nums">{Math.round(glassesOffsetY * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={-0.3}
                        max={0.3}
                        step={0.01}
                        value={glassesOffsetY}
                        onChange={(e) => setGlassesOffsetY(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>
                    <label className="block text-xs">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{isKm ? 'ឆ្វេង / ស្តាំ' : 'Left / Right'}</span>
                        <span className="tabular-nums">{Math.round(glassesOffsetX * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={-0.3}
                        max={0.3}
                        step={0.01}
                        value={glassesOffsetX}
                        onChange={(e) => setGlassesOffsetX(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>
                    <label className="block text-xs">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{t('photo.glassesSize')}</span>
                        <span className="tabular-nums">{glassesScale}%</span>
                      </div>
                      <input
                        type="range"
                        min={70}
                        max={140}
                        step={1}
                        value={glassesScale}
                        onChange={(e) => setGlassesScale(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'frame' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2 mb-3">
                    <Frame className="w-4 h-4 text-brand-500" />
                    {t('photo.frameStyle')}
                  </h3>
                  <div className="grid grid-cols-3 gap-2">
                    {FRAME_PRESETS.map((frame) => (
                      <button
                        key={frame.id}
                        type="button"
                        onClick={() => setFrameId(frame.id)}
                        className={`text-center px-3 py-2.5 min-h-[42px] rounded-xl border text-xs font-semibold transition ${
                          frameId === frame.id
                            ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-500 text-brand-700 dark:text-brand-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                        }`}
                      >
                        {isKm ? frame.labelKm : frame.labelEn}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2 mb-3">
                    <Sliders className="w-4 h-4 text-brand-500" />
                    {t('photo.adjustments')}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <label className="block text-xs">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{t('photo.zoom')}</span>
                        <span className="tabular-nums">{Math.round(zoom * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.6}
                        max={2.2}
                        step={0.05}
                        value={zoom}
                        onChange={(e) => setZoom(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>

                    <label className="block text-xs">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{t('photo.brightness')}</span>
                        <span className="tabular-nums">{brightness}%</span>
                      </div>
                      <input
                        type="range"
                        min={75}
                        max={130}
                        step={1}
                        value={brightness}
                        onChange={(e) => setBrightness(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>

                    <label className="block text-xs">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{t('photo.contrast')}</span>
                        <span className="tabular-nums">{contrast}%</span>
                      </div>
                      <input
                        type="range"
                        min={75}
                        max={130}
                        step={1}
                        value={contrast}
                        onChange={(e) => setContrast(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>

                    <label className="block text-xs">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{t('photo.saturation')}</span>
                        <span className="tabular-nums">{saturation}%</span>
                      </div>
                      <input
                        type="range"
                        min={60}
                        max={140}
                        step={1}
                        value={saturation}
                        onChange={(e) => setSaturation(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* STREAMLINED LOWER WORKSPACE: Desktop shows Left Upload + Right Result; Mobile hides redundant Left Upload box and shows full-width Result + History */}
        <div ref={resultSectionRef} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Hidden on Mobile (< lg), available on Desktop */}
          <div
            data-testid="desktop-left-upload-column"
            className="hidden lg:block lg:col-span-5 space-y-4"
          >
            <div className="glass rounded-2xl shadow-soft p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                    {isKm ? '១. បញ្ចូលរូបថត និងបង្កើតស្ទូឌីយោ' : '1. Upload Portrait & Generate'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {isKm
                      ? 'Background ត្រូវបានកាត់ចេញដោយស្វ័យប្រវត្តិ (ឥតគិតថ្លៃ) មុនពេលបង្កើត។'
                      : 'Background is removed automatically free of charge prior to AI styling.'}
                  </p>
                </div>
              </div>

              {/* Clean Upload Drop Card */}
              <div
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                }}
                className="rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-brand-400 bg-slate-50/70 dark:bg-slate-900/60 p-3.5 flex items-center gap-3.5 cursor-pointer transition"
              >
                <div className="w-16 h-20 rounded-xl overflow-hidden bg-slate-200 dark:bg-slate-800 shrink-0 border border-slate-200 dark:border-slate-700">
                  <img
                    src={sourcePreviewUrl}
                    alt={sourceName}
                    className="w-full h-full object-cover object-top"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                    {isKm ? 'ចុចដើម្បីជ្រើសរូបភាពថ្មី (PNG/JPG)' : 'Click to upload portrait (PNG/JPG)'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {aiResultReady && !cutoutMask
                      ? isKm
                        ? '✓ រូបថត AI 4×6 រួចរាល់'
                        : '✓ AI Studio 4×6 Ready'
                      : cutoutMask
                      ? isKm
                        ? '✓ បានកាត់ Background រួចរាល់ (ឥតគិតថ្លៃ)'
                        : '✓ Background cutout ready (Free)'
                      : isKm
                      ? 'កំពុងត្រៀមកាត់ Background...'
                      : 'Preparing auto background cutout...'}
                  </div>
                </div>
              </div>

              {/* Primary Generate Action + Free BG Re-cut + Retouch */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleOneClickStudioEnhance}
                  disabled={!sourceImg || isProcessingAi}
                  className="btn-primary w-full !py-3 text-sm font-bold shadow-sm disabled:opacity-60"
                >
                  <Sparkles className={`w-4 h-4 ${isProcessingAi ? 'animate-spin' : ''}`} />
                  {isProcessingAi
                    ? isKm
                      ? 'កំពុងដំណើរការតាមបណ្តាញ...'
                      : 'Generating Studio Photo...'
                    : selectedTemplateId || hasHairstyleActive || hasGlassesActive
                    ? isKm
                      ? 'បង្កើតរូប 4×6 ស្អាត + ប្តូរស្តាយ'
                      : 'Generate Studio Photo & Style'
                    : isKm
                    ? 'បង្កើតរូប 4×6 ស្អាត (១ ចុច)'
                    : 'Generate Studio Photo'}
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    data-testid="free-bg-cutout-btn"
                    onClick={handleRemoveBackground}
                    disabled={!sourceImg || isProcessingAi}
                    className="btn-outline !py-2 text-xs font-semibold"
                  >
                    <Scissors className="w-3.5 h-3.5 text-brand-500" />
                    {isRemovingBg
                      ? isKm
                        ? 'កំពុងកាត់...'
                        : 'Cutting...'
                      : isKm
                      ? 'កាត់ BG ម្តងទៀត (ឥតគិត)'
                      : 'Re-cut BG (Free)'}
                  </button>

                  {(cutoutMask || preTryOnImg) ? (
                    <button
                      type="button"
                      onClick={handleRestoreOriginal}
                      className="btn-outline !py-2 text-xs font-semibold"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      {t('photo.restoreBg')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleAiRetouchPortrait}
                      disabled={!sourceImg || isProcessingAi}
                      className="btn-outline !py-2 text-xs font-semibold"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                      {t('photo.aiRetouch')}
                    </button>
                  )}
                </div>
              </div>

              {/* Optional Free Cutout Brush Refine Controls */}
              {cutoutMask && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <Paintbrush className="w-3.5 h-3.5 text-brand-500" />
                      {isKm ? 'កែគែមផ្ទៃក្រោយ (ជម្រើសបន្ថែម)' : 'Refine Cutout Edges'}
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setToolMode('locked')}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border transition ${
                          toolMode === 'locked'
                            ? 'bg-brand-600 text-white border-brand-600'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Lock className="w-3 h-3" />
                        {isKm ? 'ចាក់សោរូប' : 'Lock'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setToolMode('erase')}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border transition ${
                          toolMode === 'erase'
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Eraser className="w-3 h-3" />
                        {t('photo.brushErase')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setToolMode('restore')}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border transition ${
                          toolMode === 'restore'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Hand className="w-3 h-3" />
                        {t('photo.brushRestore')}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block text-[11px]">
                      <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                        <span>{t('photo.edgeSoftness')}</span>
                        <span className="tabular-nums">{Math.round(edgeSoftness * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.05}
                        max={0.6}
                        step={0.02}
                        value={edgeSoftness}
                        onChange={(e) => setEdgeSoftness(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </label>
                    {toolMode !== 'locked' && (
                      <label className="block text-[11px]">
                        <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-1">
                          <span>{isKm ? 'ទំហំជក់' : 'Brush Size'}</span>
                          <span className="tabular-nums">{brushRadius}px</span>
                        </div>
                        <input
                          type="range"
                          min={8}
                          max={60}
                          step={2}
                          value={brushRadius}
                          onChange={(e) => setBrushRadius(Number(e.target.value))}
                          className="w-full accent-brand-500"
                        />
                      </label>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Column (Full width on Mobile): Generated Locked Result Display + Network Progress Overlay + Export Bar */}
          <div className="col-span-1 lg:col-span-7 space-y-4">
            <div className="glass rounded-2xl shadow-soft p-4 sm:p-5">
              {/* Top Stage Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100 dark:border-slate-800">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-emerald-500" />
                  {activePreset.dimensionsCm} · {activePreset.widthPx}×{activePreset.heightPx} px
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="compare-toggle"
                    onClick={() => setCompareMode((v) => !v)}
                    aria-pressed={compareMode}
                    className={`px-2.5 py-1.5 min-h-[36px] rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition whitespace-nowrap shrink-0 ${
                      compareMode
                        ? 'bg-brand-600 border-brand-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {isKm ? 'មុន / ក្រោយ' : 'Before / After'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowGuides((v) => !v)}
                    aria-pressed={showGuides}
                    className={`px-2.5 py-1.5 min-h-[36px] rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition whitespace-nowrap shrink-0 ${
                      showGuides
                        ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-300 dark:border-brand-700 text-brand-700 dark:text-brand-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Grid className="w-3.5 h-3.5" />
                    {t('photo.guides')}
                  </button>
                  <button
                    type="button"
                    onClick={resetPosition}
                    className="px-2.5 py-1.5 min-h-[36px] rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {t('photo.resetPos')}
                  </button>
                </div>
              </div>

              {/* Result Studio Stage (Locked against accidental clicks/drags) */}
              <div
                className="rounded-2xl p-4 sm:p-6 flex items-center justify-center bg-slate-100 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800"
                style={{
                  backgroundImage: 'radial-gradient(rgba(148,163,184,0.22) 1px, transparent 1px)',
                  backgroundSize: '14px 14px',
                }}
              >
                <div
                  ref={stageBoxRef}
                  className="relative shadow-2xl rounded-lg overflow-hidden bg-white max-w-full"
                  style={{
                    width:
                      activePreset.aspectRatio >= 1
                        ? 'min(100%, 340px)'
                        : `min(100%, ${Math.round(340 * Math.min(1, activePreset.aspectRatio / 0.8))}px)`,
                    aspectRatio: `${activePreset.widthPx} / ${activePreset.heightPx}`,
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    data-testid="photo-studio-canvas"
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    className={`w-full h-full block touch-none select-none ${
                      toolMode === 'locked' ? 'cursor-default' : 'cursor-crosshair'
                    }`}
                  />

                  {compareMode && (preTryOnImg || sourceImg) && (
                    <div
                      data-testid="compare-overlay"
                      className="absolute inset-0 pointer-events-none select-none"
                    >
                      <canvas
                        ref={beforeCanvasRef}
                        data-testid="photo-studio-before-canvas"
                        className="w-full h-full block"
                        style={{ clipPath: `inset(0 ${100 - compareSplit}% 0 0)` }}
                      />
                      <div
                        className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(15,23,42,0.75)]"
                        style={{ left: `${compareSplit}%` }}
                      >
                        <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-white text-slate-900 shadow-lg border border-slate-200 flex items-center justify-center text-[10px] font-bold">
                          ↔
                        </div>
                      </div>
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-900/75 text-white text-[10px] font-bold">
                        {isKm ? 'មុន (ដើម)' : 'Before'}
                      </span>
                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-brand-600/90 text-white text-[10px] font-bold">
                        {isKm ? 'ក្រោយ (4x6)' : 'After'}
                      </span>
                    </div>
                  )}

                  {isProcessingAi && (
                    <div
                      data-testid="studio-network-overlay"
                      className="absolute inset-0 z-20 bg-slate-950/90 flex flex-col items-center justify-center p-4 text-white"
                    >
                      <svg
                        viewBox="0 0 300 132"
                        className="w-full max-w-[280px] h-32 mb-2 overflow-visible"
                        aria-hidden="true"
                      >
                        <defs>
                          <linearGradient id="studioFlowGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.9" />
                            <stop offset="50%" stopColor="#6366f1" stopOpacity="0.95" />
                            <stop offset="100%" stopColor="#a855f7" stopOpacity="0.9" />
                          </linearGradient>
                          <linearGradient id="studioCoreGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stopColor="#2563eb" />
                            <stop offset="100%" stopColor="#7c3aed" />
                          </linearGradient>
                        </defs>
                        {[
                          'M 64 38 C 96 38, 102 66, 120 66',
                          'M 64 94 C 96 94, 102 66, 120 66',
                          'M 180 66 C 198 66, 204 38, 236 38',
                          'M 180 66 C 198 66, 204 94, 236 94',
                        ].map((d, idx) => (
                          <g key={d}>
                            <path
                              d={d}
                              fill="none"
                              stroke="url(#studioFlowGrad)"
                              strokeWidth="2.4"
                              strokeOpacity="0.85"
                              strokeLinecap="round"
                            />
                            <circle r="3.4" fill="#38bdf8">
                              <animateMotion
                                dur={`${1.5 + (idx % 2) * 0.4}s`}
                                repeatCount="indefinite"
                                path={d}
                              />
                            </circle>
                          </g>
                        ))}
                        <rect x="8" y="24" width="56" height="28" rx="8" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.2" />
                        <text x="36" y="42" textAnchor="middle" fill="#e0f2fe" fontSize="9.5" fontWeight="700">
                          {isKm ? 'រូបកាត់ BG' : 'Cutout'}
                        </text>
                        <rect x="8" y="80" width="56" height="28" rx="8" fill="#0f172a" stroke="#818cf8" strokeWidth="1.2" />
                        <text x="36" y="98" textAnchor="middle" fill="#e0e7ff" fontSize="9.5" fontWeight="700">
                          {hasHairstyleActive ? (isKm ? 'សក់/ឈុត' : 'Style') : selectedTemplateId ? (isKm ? 'ឈុតអាវ' : 'Outfit') : 'Studio'}
                        </text>
                        <rect x="116" y="45" width="68" height="42" rx="12" fill="url(#studioCoreGrad)" stroke="#38bdf8" strokeWidth="1.8" />
                        <text x="150" y="64" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="800">
                          EDU Studio
                        </text>
                        <text x="150" y="78" textAnchor="middle" fill="#e0e7ff" fontSize="8.5" fontWeight="600">
                          {aiPipelineProgress}%
                        </text>
                        <rect x="236" y="24" width="56" height="28" rx="8" fill="#0f172a" stroke="#34d399" strokeWidth="1.2" />
                        <text x="264" y="42" textAnchor="middle" fill="#d1fae5" fontSize="9.5" fontWeight="700">
                          {activePreset.dimensionsCm.replace(/\s*cm/, '')}
                        </text>
                        <rect x="236" y="80" width="56" height="28" rx="8" fill="#0f172a" stroke="#a855f7" strokeWidth="1.2" />
                        <text x="264" y="98" textAnchor="middle" fill="#f3e8ff" fontSize="9.5" fontWeight="700">
                          300 DPI
                        </text>
                      </svg>
                      <p className="text-xs font-semibold text-sky-100 text-center">
                        {isKm
                          ? 'កំពុងបញ្ជូនទិន្នន័យរូបភាព ឈុត ម៉ូតសក់ និងផ្ទៃ តាមបណ្តាញ AI ស្វ័យប្រវត្តិ...'
                          : 'Transmitting portrait cutout, outfit drape, and 300 DPI print framing...'}
                      </p>
                      <button
                        type="button"
                        data-testid="overlay-cancel-studio-ai"
                        onClick={handleCancelAiGeneration}
                        className="mt-3 px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-lg transition"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        {isKm ? 'បោះបង់ (មិនកាត់លុយ)' : 'Cancel Generation'}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {compareMode && (preTryOnImg || sourceImg) && (
                <div className="mt-3 rounded-xl bg-slate-100/90 dark:bg-slate-900/80 px-3 py-2 border border-slate-200/80 dark:border-slate-800">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    <span>{isKm ? 'អូសប្រៀបធៀប មុន ↔ ក្រោយ' : 'Slide to compare Before ↔ After'}</span>
                    <span className="tabular-nums">{compareSplit}%</span>
                  </div>
                  <input
                    type="range"
                    data-testid="compare-slider"
                    aria-label={isKm ? 'ប្រៀបធៀបរូបមុន និងក្រោយ' : 'Compare before and after slider'}
                    min={0}
                    max={100}
                    value={compareSplit}
                    onChange={(e) => setCompareSplit(Number(e.target.value))}
                    className="w-full accent-brand-600"
                  />
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  {toolMode === 'locked' ? (
                    <>
                      <Lock className="w-3.5 h-3.5 text-emerald-500" />
                      {isKm
                        ? 'រូបលទ្ធផលត្រូវបានចាក់សោរក្សាទ្រង់ទ្រាយ (មិនរំកិលពេលចុច)'
                        : 'Output locked — clicking or tapping keeps framing intact'}
                    </>
                  ) : (
                    <>
                      <Paintbrush className="w-3.5 h-3.5 text-brand-500" />
                      {toolMode === 'erase'
                        ? isKm
                          ? 'អូសដើម្បីលុបគែមផ្ទៃក្រោយ'
                          : 'Paint to erase background'
                        : isKm
                        ? 'អូសដើម្បីយកផ្នែករូបមកវិញ'
                        : 'Paint to restore foreground'}
                    </>
                  )}
                </span>
                {cutoutMask && (
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">
                    {cutoutMask.method === 'mediapipe-ai'
                      ? t('photo.bgRemovedReady')
                      : t('photo.fallbackUsed')}
                  </span>
                )}
              </div>

              {/* Export Buttons: PNG, JPG, 4R Sheet, 8-Up A4 Exact Print Sheet */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => exportSingle('png')}
                  className="btn-primary text-xs !py-2.5"
                >
                  <Download className="w-4 h-4" />
                  {t('photo.downloadPng')}
                </button>
                <button
                  type="button"
                  onClick={() => exportSingle('jpeg')}
                  className="btn-outline text-xs !py-2.5"
                >
                  <Download className="w-4 h-4" />
                  {t('photo.downloadJpg')}
                </button>
                <button
                  type="button"
                  onClick={exportPrintSheet}
                  className="btn-outline text-xs !py-2.5"
                  title={`4R Sheet (${sheetPreviewCount} photos)`}
                >
                  <Printer className="w-4 h-4 text-brand-500" />
                  {t('photo.downloadSheet')} ({sheetPreviewCount})
                </button>
                <button
                  type="button"
                  data-testid="download-sheet-8"
                  onClick={exportPrintSheet8}
                  className="btn-outline !border-brand-300 dark:!border-brand-700 !bg-brand-50/70 dark:!bg-brand-950/30 text-brand-700 dark:text-brand-300 text-xs !py-2.5 font-bold"
                  title={`8-Up A4 Sheet (${activePreset.dimensionsCm} @ 300 DPI)`}
                >
                  <Printer className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                  {isKm ? 'ទាញ A4 (8 រូប)' : '8-Up A4 (8)'}
                </button>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  {isKm
                    ? `ទំហំព្រីនពិត៖ ${activePreset.dimensionsCm} (300 DPI)`
                    : `True print scale: ${activePreset.dimensionsCm} @ 300 DPI`}
                </span>
                <button
                  type="button"
                  onClick={openSavePreview}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {t('photo.saveMobileHint')}
                </button>
              </div>
            </div>

            {/* Per-User Studio Generation History (Free Reload & Print without re-charging AI) */}
            <div
              data-testid="studio-user-history"
              className="glass rounded-2xl shadow-soft p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-brand-500" />
                  <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
                    {isKm ? 'ប្រវត្តិរូបថតដែលបានបង្កើត' : 'Your Generated Photo History'}
                  </h3>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isKm
                    ? 'រក្សាទុកតាមគណនី · ចុចដើម្បីទាញព្រីនឡើងវិញឥតគិតថ្លៃ'
                    : 'Saved per account · Tap any photo to reload & print free'}
                </span>
              </div>

              {studioHistory.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-4 px-3 text-center text-xs text-slate-500 dark:text-slate-400">
                  {isKm
                    ? 'មិនទាន់មានប្រវត្តិរូបថតដែលបានបង្កើតនៅឡើយទេ — ក្រោយបង្កើតរូបរួច វានឹងរក្សាទុកដោយស្វ័យប្រវត្តិនៅទីនេះ។'
                    : 'No generated photos saved yet — completed studio photos automatically save here for free reload & printing.'}
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
                  {studioHistory.map((item) => (
                    <div
                      key={item.id}
                      data-testid={`studio-history-item-${item.id}`}
                      className="group relative rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSizeId(item.sizeId);
                          setBgColor(item.bgColor);
                          hasChargedCurrentPhotoRef.current = true;
                          setAiResultReady(true);
                          loadImageUrl(item.imageDataUrl, `history-${item.id}`, {
                            updateNodePreview: false,
                            autoRemoveBg: false,
                          });
                        }}
                        className="w-full text-left block"
                      >
                        <div className="aspect-[3/4] w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                          <img
                            src={item.imageDataUrl}
                            alt={item.label}
                            className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-200"
                          />
                        </div>
                        <div className="px-2 py-1 text-[10px] font-semibold truncate text-slate-700 dark:text-slate-200">
                          {item.label}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setStudioHistory(removeUserStudioHistoryItem(userHistoryKey, item.id))
                        }
                        aria-label={`Delete history item ${item.label}`}
                        className="absolute top-1 right-1 p-1 rounded-lg bg-slate-900/70 text-white opacity-90 hover:bg-rose-600 transition"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <GenerateConfirmModal
        open={confirmGenerateOpen}
        isKm={isKm}
        portraitUrl={cutoutPreviewUrl || sourcePreviewUrl}
        sizeLabel={activePreset.dimensionsCm}
        bgColor={bgColor}
        bgName={
          activeBgPreset
            ? isKm
              ? activeBgPreset.nameKm
              : activeBgPreset.nameEn
            : bgColor
        }
        outfitLabel={
          selectedTemplateId === 'custom'
            ? t('photo.customOutfit')
            : selectedTemplate
            ? isKm
              ? selectedTemplate.labelKm
              : selectedTemplate.labelEn
            : isKm
            ? 'អាវដើម'
            : 'Original'
        }
        hairstyleLabel={
          hairstyleId === 'custom'
            ? isKm
              ? 'ម៉ូតសក់ផ្ទាល់ខ្លួន'
              : 'Custom Hair'
            : selectedHairstyle
            ? isKm
              ? selectedHairstyle.labelKm
              : selectedHairstyle.labelEn
            : isKm
            ? 'ម៉ូតសក់ដើម'
            : 'Original Hair'
        }
        glassesLabel={
          selectedGlassesPreset
            ? isKm
              ? selectedGlassesPreset.labelKm
              : selectedGlassesPreset.labelEn
            : isKm
            ? 'គ្មានវែនតា'
            : 'No Glasses'
        }
        bodyShapeLabel={isKm ? activeBodyShape.labelKm : activeBodyShape.labelEn}
        onConfirm={() => void executeConfirmedStudioGenerate()}
        onClose={() => setConfirmGenerateOpen(false)}
      />

      <ImageSaveModal
        open={Boolean(savePreviewModal)}
        imageUrl={savePreviewModal?.url ?? null}
        filename={savePreviewModal?.filename ?? 'edu-photo-4x6.png'}
        isKm={isKm}
        onClose={() => setSavePreviewModal(null)}
      />
    </div>
  );
}
