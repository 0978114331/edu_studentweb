import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  Crown,
  Download,
  Eraser,
  Eye,
  Frame,
  Glasses,
  Grid,
  Hand,
  ImagePlus,
  Layers,
  Move,
  Paintbrush,
  Palette,
  Printer,
  RotateCcw,
  Shirt,
  Sliders,
  Sparkles,
  SunMedium,
  Undo2,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { supabase, type AITool } from '@/lib/supabase';
import { findFallbackCatalogToolBySlug, isCatalogFallbackId } from '@/lib/toolCatalogSync';
import { downloadImageFile } from '@/lib/downloadImage';
import ImageSaveModal from '@/components/ImageSaveModal';
import {
  BACKGROUND_PRESETS,
  EYEGLASSES_PRESETS,
  FRAME_PRESETS,
  PHOTO_OUTFIT_TEMPLATES,
  PHOTO_SIZE_PRESETS,
  STUDIO_AUTO_ENHANCE_TONE,
  buildOutfitGarmentCanvas,
  clampDragOffset,
  computeCoverDrawRect,
  computeOutfitOverlayRect,
  computePrintSheetGrid,
  createDemoPortraitDataUrl,
  drawAttireOverlay,
  drawBackgroundWithSpotlight,
  drawEyeglassesOverlay,
  drawFrameOverlay,
  drawPortraitMaskedForSuit,
  shouldChargeStudioAction,
  type AttirePresetId,
  type EyeglassesPresetId,
  type FramePresetId,
  type OutfitTemplate,
  type PhotoSizeId,
} from '@/lib/photoStudio';
import {
  applyBrushStrokeToMask,
  buildCutoutCanvas,
  segmentPortraitForeground,
} from '@/lib/bgRemoval';
import { runVirtualTryOn } from '@/lib/aiClient';
import { formatFriendlyAiError } from '@/lib/toolPrompts';
import { getEffectiveDailyQuota } from '@/lib/subscriptionEngine';

type ToolMode = 'move' | 'erase' | 'restore';
type DragTarget = 'portrait' | 'outfit' | 'glasses';
type StudioTabId = 'outfits' | 'glasses' | 'frame';

export default function PhotoStudioPage() {
  const { session, profile } = useAuth();
  const { lang, t } = useLang();
  const isKm = lang === 'km';

  const fileInputRef = useRef<HTMLInputElement>(null);
  const outfitInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageBoxRef = useRef<HTMLDivElement>(null);
  const hasChargedCurrentPhotoRef = useRef<boolean>(false);

  const [activeTab, setActiveTab] = useState<StudioTabId>('outfits');
  const [compareMode, setCompareMode] = useState<boolean>(false);
  const [compareSplit, setCompareSplit] = useState<number>(50);

  // Admin-managed Photo Studio quota state
  const [studioTool, setStudioTool] = useState<AITool | null>(() =>
    findFallbackCatalogToolBySlug('photo-studio')
  );
  const [usageToday, setUsageToday] = useState<number>(0);
  const [quotaError, setQuotaError] = useState<string | null>(null);

  const [sourceImg, setSourceImg] = useState<HTMLImageElement | null>(null);
  const [sourceName, setSourceName] = useState<string>('portrait');
  const [cutoutMask, setCutoutMask] = useState<{
    mask: Float32Array;
    width: number;
    height: number;
    method: 'mediapipe-ai' | 'edge-fallback';
  } | null>(null);
  const [cutoutCanvas, setCutoutCanvas] = useState<HTMLCanvasElement | null>(null);
  const [maskVersion, setMaskVersion] = useState(0);

  const [isRemovingBg, setIsRemovingBg] = useState(false);
  const [bgError, setBgError] = useState<string | null>(null);

  // Studio controls (4x6 cm ID Standard by default)
  const [sizeId, setSizeId] = useState<PhotoSizeId>('4x6');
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
  const [glassesId, setGlassesId] = useState<EyeglassesPresetId>('none');
  const [glassesImage, setGlassesImage] = useState<HTMLImageElement | null>(null);
  const [glassesOffsetX, setGlassesOffsetX] = useState<number>(0);
  const [glassesOffsetY, setGlassesOffsetY] = useState<number>(0);
  const [glassesScale, setGlassesScale] = useState<number>(100);
  const [isAiBlendingOutfit, setIsAiBlendingOutfit] = useState(false);
  const [isAiRetouching, setIsAiRetouching] = useState(false);
  const [tryOnError, setTryOnError] = useState<string | null>(null);
  const [preTryOnImg, setPreTryOnImg] = useState<HTMLImageElement | null>(null);
  const [savePreviewModal, setSavePreviewModal] = useState<{ url: string; filename: string } | null>(
    null
  );

  // Image transform & color adjustments
  const [zoom, setZoom] = useState<number>(1);
  const [panX, setPanX] = useState<number>(0);
  const [panY, setPanY] = useState<number>(0);
  const [brightness, setBrightness] = useState<number>(104);
  const [contrast, setContrast] = useState<number>(102);
  const [saturation, setSaturation] = useState<number>(104);
  const [edgeSoftness, setEdgeSoftness] = useState<number>(0.24);
  const [showGuides, setShowGuides] = useState<boolean>(false);

  // Interactive canvas pointer tool
  const [toolMode, setToolMode] = useState<ToolMode>('move');
  const [dragTarget, setDragTarget] = useState<DragTarget>('portrait');
  const [brushRadius, setBrushRadius] = useState<number>(22);
  const dragStateRef = useRef<{
    active: boolean;
    target: DragTarget;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    origValX: number;
    origValY: number;
  }>({
    active: false,
    target: 'portrait',
    startX: 0,
    startY: 0,
    origPanX: 0,
    origPanY: 0,
    origValX: 0,
    origValY: 0,
  });

  const activePreset = useMemo(
    () => PHOTO_SIZE_PRESETS.find((p) => p.id === sizeId) ?? PHOTO_SIZE_PRESETS[0],
    [sizeId]
  );

  const hasOutfitActive = selectedTemplateId !== null || attireId !== 'none';
  const hasGlassesActive = glassesId !== 'none';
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

  useEffect(() => {
    if (dragTarget === 'outfit' && !hasOutfitActive) {
      setDragTarget('portrait');
    } else if (dragTarget === 'glasses' && !hasGlassesActive) {
      setDragTarget('portrait');
    }
  }, [dragTarget, hasOutfitActive, hasGlassesActive]);

  const checkAndRecordStudioUsage = useCallback(async (): Promise<boolean> => {
    setQuotaError(null);
    if (!session?.user) {
      if (studioTool?.is_pro && freeQuotaLimit === 0) {
        setQuotaError(
          isKm
            ? 'មុខងារ 4x6 Photo Studio ត្រូវបានកំណត់ជាគម្រោង Pro។ សូមចូលគណនី ឬអាប់ដេតទៅ Pro។'
            : '4x6 Photo Studio is currently set to Pro access. Please sign in or upgrade to Pro.'
        );
        return false;
      }
      return true;
    }

    // Charge at most once per uploaded portrait session so tuning/retouch/export never double-charges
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
          ? `អ្នកបានប្រើប្រាស់កូតា 4x6 Photo Studio ប្រចាំថ្ងៃ (${effectiveLimit} ដង) អស់ហើយ។ សូមអាប់ដេតទៅ Pro ដើម្បីប្រើឥតដែនកំណត់។`
          : `You reached your daily 4x6 Photo Studio free limit (${effectiveLimit} runs). Upgrade to Pro for unlimited exports and AI edits.`
      );
      return false;
    }

    if (studioTool && !isCatalogFallbackId(studioTool.id)) {
      await supabase.from('usage_logs').insert({
        tool_id: studioTool.id,
        user_id: session.user.id,
      });
    }
    hasChargedCurrentPhotoRef.current = true;
    setUsageToday((prev) => prev + 1);
    return true;
  }, [effectiveLimit, freeQuotaLimit, isKm, quotaState.isAdminCappedPro, quotaState.isUnlimited, quotaState.reachedLimit, session?.user, studioTool]);

  // Rebuild alpha cutout canvas whenever mask, edgeSoftness, or brush strokes update
  useEffect(() => {
    if (!sourceImg || !cutoutMask) {
      setCutoutCanvas(null);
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
  }, [sourceImg, cutoutMask, edgeSoftness, maskVersion]);

  const loadImageUrl = useCallback(
    (url: string, label = 'portrait', options?: { resetCharge?: boolean }) => {
      const img = new Image();
      img.onload = () => {
        if (options?.resetCharge) {
          hasChargedCurrentPhotoRef.current = false;
        }
        setSourceImg(img);
        setSourceName(label);
        setCutoutMask(null);
        setCutoutCanvas(null);
        setBgError(null);
        setToolMode('move');
        setZoom(1);
        setPanX(0);
        setPanY(0);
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
    [isKm]
  );

  // Load crisp demo portrait automatically if none loaded so studio is immediately interactive
  useEffect(() => {
    if (!sourceImg) {
      const demoUrl = createDemoPortraitDataUrl();
      if (demoUrl) loadImageUrl(demoUrl, 'sample-student', { resetCharge: true });
    }
  }, [sourceImg, loadImageUrl]);

  const selectedTemplate: OutfitTemplate | undefined = useMemo(
    () => PHOTO_OUTFIT_TEMPLATES.find((o) => o.id === selectedTemplateId),
    [selectedTemplateId]
  );

  const selectedGlassesPreset = useMemo(
    () => EYEGLASSES_PRESETS.find((g) => g.id === glassesId),
    [glassesId]
  );

  // Load transparent studio eyeglasses PNG when a photographic glasses preset is chosen
  useEffect(() => {
    const targetUrl = selectedGlassesPreset?.imageUrl;
    if (!targetUrl) {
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
  }, [selectedGlassesPreset]);

  // Build transparent extracted suit torso whenever a real outfit template or custom suit is selected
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
      const topFrac = selectedTemplate?.collarTopFrac ?? 0.52;
      const dropFrac = selectedTemplate?.throatDropFrac ?? 0.20;
      const garment = buildOutfitGarmentCanvas(img, topFrac, dropFrac, selectedTemplate?.isPreCutout);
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
        loadImageUrl(reader.result, cleanName, { resetCharge: true });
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

  const handleAiVirtualTryOn = async () => {
    if (!sourceImg || isAiBlendingOutfit) return;
    const templateUrl =
      selectedTemplateId === 'custom' ? customOutfitUrl : selectedTemplate?.imageUrl ?? null;
    if (!templateUrl && attireId === 'none') return;
    if (!(await checkAndRecordStudioUsage())) return;

    setIsAiBlendingOutfit(true);
    setTryOnError(null);

    try {
      const personCanvas = document.createElement('canvas');
      const maxDim = 1024;
      const srcW = sourceImg.naturalWidth || sourceImg.width;
      const srcH = sourceImg.naturalHeight || sourceImg.height;
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      personCanvas.width = Math.max(256, Math.round(srcW * scale));
      personCanvas.height = Math.max(256, Math.round(srcH * scale));
      const pCtx = personCanvas.getContext('2d');
      if (!pCtx) throw new Error('Canvas unavailable');
      pCtx.drawImage(sourceImg, 0, 0, personCanvas.width, personCanvas.height);
      const personDataUrl = personCanvas.toDataURL('image/jpeg', 0.9);

      let outfitDataUrl: string | undefined;
      if (templateUrl) {
        const outfitImg = await new Promise<HTMLImageElement>((resolve, reject) => {
          const im = new Image();
          im.crossOrigin = 'anonymous';
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error('Could not load selected outfit photo.'));
          im.src = templateUrl;
        });
        const oCanvas = document.createElement('canvas');
        const oScale = Math.min(1, 1024 / Math.max(outfitImg.naturalWidth, outfitImg.naturalHeight));
        oCanvas.width = Math.max(256, Math.round(outfitImg.naturalWidth * oScale));
        oCanvas.height = Math.max(256, Math.round(outfitImg.naturalHeight * oScale));
        const oCtx = oCanvas.getContext('2d');
        if (oCtx) {
          oCtx.fillStyle = '#ffffff';
          oCtx.fillRect(0, 0, oCanvas.width, oCanvas.height);
          oCtx.drawImage(outfitImg, 0, 0, oCanvas.width, oCanvas.height);
          outfitDataUrl = oCanvas.toDataURL('image/jpeg', 0.88);
        }
      }

      const description =
        selectedTemplate?.description ||
        'Formal dark blazer suit with crisp white collared dress shirt';

      const res = await runVirtualTryOn({
        personDataUrl,
        outfitDataUrl,
        outfitDescription: description,
        bgHex: bgColor,
        sizeLabel: activePreset.dimensionsCm,
      });

      if (!preTryOnImg) {
        setPreTryOnImg(sourceImg);
      }
      setSelectedTemplateId(null);
      setAttireId('none');
      setBrightness(STUDIO_AUTO_ENHANCE_TONE.brightness);
      setContrast(STUDIO_AUTO_ENHANCE_TONE.contrast);
      setSaturation(STUDIO_AUTO_ENHANCE_TONE.saturation);
      loadImageUrl(res.imageDataUrl, `${sourceName}-ai-suit`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI Virtual Try-On failed.';
      setTryOnError(formatFriendlyAiError(msg, isKm));
    } finally {
      setIsAiBlendingOutfit(false);
    }
  };

  const handleAiRetouchPortrait = async () => {
    if (!sourceImg || isAiRetouching) return;
    if (!(await checkAndRecordStudioUsage())) return;
    setIsAiRetouching(true);
    setTryOnError(null);
    setBgError(null);

    try {
      const personCanvas = document.createElement('canvas');
      const maxDim = 1024;
      const srcW = sourceImg.naturalWidth || sourceImg.width;
      const srcH = sourceImg.naturalHeight || sourceImg.height;
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      personCanvas.width = Math.max(256, Math.round(srcW * scale));
      personCanvas.height = Math.max(256, Math.round(srcH * scale));
      const pCtx = personCanvas.getContext('2d');
      if (!pCtx) throw new Error('Canvas unavailable');
      pCtx.drawImage(sourceImg, 0, 0, personCanvas.width, personCanvas.height);
      const personDataUrl = personCanvas.toDataURL('image/jpeg', 0.92);

      const res = await runVirtualTryOn({
        mode: 'retouch',
        personDataUrl,
        outfitDescription: 'Preserve neatly pressed original outfit or clean dark blazer studio look',
        bgHex: bgColor,
        sizeLabel: activePreset.dimensionsCm,
      });

      if (!preTryOnImg) {
        setPreTryOnImg(sourceImg);
      }
      loadImageUrl(res.imageDataUrl, `${sourceName}-ai-retouch`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI photo retouch failed.';
      setBgError(formatFriendlyAiError(msg, isKm));
    } finally {
      setIsAiRetouching(false);
    }
  };

  const handleRemoveBackground = async () => {
    if (!sourceImg || isRemovingBg) return;
    if (!(await checkAndRecordStudioUsage())) return;
    setIsRemovingBg(true);
    setBgError(null);
    try {
      const result = await segmentPortraitForeground(sourceImg);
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
    } catch (err) {
      setBgError(
        err instanceof Error
          ? err.message
          : isKm
          ? 'ការផ្តាច់ Background មានបញ្ហា។'
          : 'Background removal failed.'
      );
    } finally {
      setIsRemovingBg(false);
    }
  };

  // Unified 1-Click Studio AI action: cuts out background + balances lighting + optionally blends selected outfit in 1 pass
  const handleOneClickStudioEnhance = async () => {
    if (!sourceImg || isRemovingBg || isAiBlendingOutfit || isAiRetouching) return;
    if (selectedTemplateId !== null) {
      await handleAiVirtualTryOn();
      return;
    }
    await handleRemoveBackground();
  };

  const handleRestoreOriginal = () => {
    setCutoutMask(null);
    setCutoutCanvas(null);
    setToolMode('move');
    if (preTryOnImg) {
      setSourceImg(preTryOnImg);
      setPreTryOnImg(null);
    }
  };

  const renderComposition = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number, drawGuides: boolean) => {
      ctx.clearRect(0, 0, width, height);

      // 1. Studio background
      drawBackgroundWithSpotlight(ctx, width, height, bgColor, spotlight);

      // 2. Foreground portrait (cutout if available, otherwise original image)
      const drawable = cutoutCanvas ?? sourceImg;
      const suitRect = outfitGarmentCanvas
        ? computeOutfitOverlayRect(
            width,
            height,
            outfitGarmentCanvas.width,
            outfitGarmentCanvas.height,
            collarOffset,
            outfitScale,
            outfitPanX
          )
        : null;
      const vectorShoulderY = attireId !== 'none' ? height * 0.725 + (collarOffset / 100) * height : null;

      if (drawable) {
        const srcW = cutoutCanvas ? cutoutCanvas.width : sourceImg!.naturalWidth;
        const srcH = cutoutCanvas ? cutoutCanvas.height : sourceImg!.naturalHeight;
        const drawRect = computeCoverDrawRect(
          srcW,
          srcH,
          width,
          height,
          zoom,
          panX,
          panY
        );
        const filterCss = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)`;

        if (cutoutCanvas && suitRect) {
          drawPortraitMaskedForSuit(
            ctx,
            drawable,
            drawRect,
            width,
            height,
            suitRect.dy + Math.min(height * 0.045, suitRect.dh * 0.07),
            outfitScale,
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

      // 3. Optional real photographic suit overlay or vector formal attire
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
          (collarOffset / 100) * height,
          (outfitPanX / 100) * width
        );
      }

      // 3B. Optional eyeglasses overlay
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

      // 4. Frame / border overlay
      if (frameId !== 'none') {
        drawFrameOverlay(ctx, width, height, frameId);
      }

      // 5. Optional biometric face/shoulder alignment guides (preview only)
      if (drawGuides) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.setLineDash([8, 6]);
        ctx.lineWidth = Math.max(1.5, width * 0.003);

        // Head oval guide
        ctx.beginPath();
        ctx.ellipse(width * 0.5, height * 0.4, width * 0.24, height * 0.24, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Eye level + chin + top margin guides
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
      collarOffset,
      contrast,
      cutoutCanvas,
      frameId,
      glassesId,
      glassesImage,
      glassesOffsetX,
      glassesOffsetY,
      glassesScale,
      outfitGarmentCanvas,
      outfitPanX,
      outfitScale,
      panX,
      panY,
      saturation,
      sourceImg,
      spotlight,
      zoom,
    ]
  );

  // Paint interactive preview canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = activePreset.widthPx;
    canvas.height = activePreset.heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderComposition(ctx, canvas.width, canvas.height, showGuides);
  }, [activePreset, renderComposition, showGuides]);

  // Paint synced Before reference canvas when Before/After comparison is toggled on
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

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    if (toolMode === 'erase' || toolMode === 'restore') {
      dragStateRef.current = {
        active: true,
        target: 'portrait',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: panX,
        origPanY: panY,
        origValX: 0,
        origValY: 0,
      };
      applyBrushAtClientPoint(e.clientX, e.clientY);
      return;
    }

    const activeTarget: DragTarget =
      dragTarget === 'outfit' && !hasOutfitActive
        ? 'portrait'
        : dragTarget === 'glasses' && !hasGlassesActive
        ? 'portrait'
        : dragTarget;

    dragStateRef.current = {
      active: true,
      target: activeTarget,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: panX,
      origPanY: panY,
      origValX: activeTarget === 'outfit' ? outfitPanX : glassesOffsetX,
      origValY: activeTarget === 'outfit' ? collarOffset : glassesOffsetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragStateRef.current.active) return;
    if (toolMode === 'erase' || toolMode === 'restore') {
      applyBrushAtClientPoint(e.clientX, e.clientY);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const deltaX = (e.clientX - dragStateRef.current.startX) / rect.width;
    const deltaY = (e.clientY - dragStateRef.current.startY) / rect.height;

    if (dragStateRef.current.target === 'outfit') {
      setOutfitPanX(
        Math.round(clampDragOffset(dragStateRef.current.origValX + deltaX * 100, -35, 35))
      );
      setCollarOffset(
        Math.round(clampDragOffset(dragStateRef.current.origValY + deltaY * 100, -25, 22))
      );
      return;
    }

    if (dragStateRef.current.target === 'glasses') {
      setGlassesOffsetX(clampDragOffset(dragStateRef.current.origValX + deltaX, -0.35, 0.35));
      setGlassesOffsetY(clampDragOffset(dragStateRef.current.origValY + deltaY, -0.35, 0.35));
      return;
    }

    setPanX(clampDragOffset(dragStateRef.current.origPanX + deltaX, -0.6, 0.6));
    setPanY(clampDragOffset(dragStateRef.current.origPanY + deltaY, -0.6, 0.6));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current.active = false;
  };

  const buildSingleExportDataUrl = (format: 'png' | 'jpeg'): string | null => {
    const out = document.createElement('canvas');
    out.width = activePreset.widthPx;
    out.height = activePreset.heightPx;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    renderComposition(ctx, out.width, out.height, false);
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    return out.toDataURL(mime, 0.96);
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

    const layout = computePrintSheetGrid(activePreset.widthPx, activePreset.heightPx);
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
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(cell.x, cell.y, cell.w, cell.h);
    }

    const dataUrl = sheet.toDataURL('image/jpeg', 0.96);
    const filename = `${sourceName}-${activePreset.id}-4R-sheet.jpg`;
    const res = await downloadImageFile({
      url: dataUrl,
      filename,
      title: '4R Print Sheet',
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
    () => computePrintSheetGrid(activePreset.widthPx, activePreset.heightPx).positions.length,
    [activePreset]
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-24 md:pb-14">
      <div className="section pt-20 sm:pt-24 pb-8">
        {/* Clean Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-brand-600 dark:text-brand-400 mb-2">
              <Camera className="w-4 h-4" />
              {isKm ? 'ស្ទូឌីយោរូបថត AI' : 'AI ID Photo Studio'}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
              {t('photo.title')}
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 mt-1.5">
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
              className="btn-primary text-sm"
            >
              <ImagePlus className="w-4 h-4" />
              {t('photo.upload')}
            </button>
            <button
              type="button"
              onClick={() => {
                const demo = createDemoPortraitDataUrl();
                if (demo) loadImageUrl(demo, 'sample-student', { resetCharge: true });
              }}
              className="btn-outline text-sm"
            >
              <UserCheck className="w-4 h-4" />
              {isKm ? 'ប្រើរូបគំរូ' : 'Try Sample'}
            </button>
          </div>
        </div>

        {quotaError && (
          <div className="mb-6 rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50/90 dark:bg-rose-950/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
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

        {/* Two-zone Responsive Studio Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Stage: Interactive Canvas Preview & Export Bar */}
          <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">
            <div className="glass rounded-2xl shadow-soft p-4 sm:p-5">
              {/* Top Stage Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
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

              {/* Checkerboard Studio Stage */}
              <div
                className="rounded-2xl p-4 sm:p-6 flex items-center justify-center bg-slate-100 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800"
                style={{
                  backgroundImage:
                    'radial-gradient(rgba(148,163,184,0.22) 1px, transparent 1px)',
                  backgroundSize: '14px 14px',
                }}
              >
                <div
                  ref={stageBoxRef}
                  className="relative shadow-2xl rounded-lg overflow-hidden bg-white max-w-full"
                  style={{
                    width:
                      activePreset.aspectRatio >= 1
                        ? 'min(100%, 330px)'
                        : `min(100%, ${Math.round(330 * Math.min(1, activePreset.aspectRatio / 0.8))}px)`,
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
                      toolMode === 'move' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
                    }`}
                  />

                  {/* Before / After Interactive Comparison Overlay */}
                  {compareMode && (preTryOnImg || sourceImg) && (
                    <div
                      data-testid="compare-overlay"
                      className="absolute inset-0 pointer-events-none select-none"
                    >
                      <canvas
                        ref={beforeCanvasRef}
                        data-testid="photo-studio-before-canvas"
                        className="w-full h-full block"
                        style={{
                          clipPath: `inset(0 ${100 - compareSplit}% 0 0)`,
                        }}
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

                  {/* Dark Curved-Spline AI Network Pipeline Overlay (matches Admin AI Network style) */}
                  {(isRemovingBg || isAiBlendingOutfit || isAiRetouching) && (
                    <div
                      data-testid="studio-network-overlay"
                      className="absolute inset-0 z-20 bg-slate-950/92 backdrop-blur-md flex flex-col items-center justify-center p-4 text-white"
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
                          <filter id="studioGlow" x="-30%" y="-30%" width="160%" height="160%">
                            <feGaussianBlur stdDeviation="3.5" result="blur" />
                            <feComposite in="SourceGraphic" in2="blur" operator="over" />
                          </filter>
                        </defs>

                        {/* Subtle technical grid */}
                        <g stroke="rgba(148,163,184,0.12)" strokeWidth="1">
                          <line x1="8" y1="34" x2="292" y2="34" />
                          <line x1="8" y1="98" x2="292" y2="98" />
                          <line x1="95" y1="10" x2="95" y2="122" />
                          <line x1="205" y1="10" x2="205" y2="122" />
                        </g>

                        {/* Curved cubic spline edges with traveling glowing data pulses */}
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
                              strokeOpacity="0.78"
                              strokeLinecap="round"
                            />
                            <circle r="3.4" fill="#38bdf8" filter="url(#studioGlow)">
                              <animateMotion
                                dur={`${1.6 + (idx % 2) * 0.45}s`}
                                repeatCount="indefinite"
                                path={d}
                              />
                            </circle>
                          </g>
                        ))}

                        {/* Left Source Nodes */}
                        <rect x="8" y="24" width="56" height="28" rx="8" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.2" />
                        <text x="36" y="42" textAnchor="middle" fill="#e0f2fe" fontSize="9.5" fontWeight="700">
                          {isKm ? 'រូបដើម' : 'Portrait'}
                        </text>
                        <rect x="8" y="80" width="56" height="28" rx="8" fill="#0f172a" stroke="#818cf8" strokeWidth="1.2" />
                        <text x="36" y="98" textAnchor="middle" fill="#e0e7ff" fontSize="9.5" fontWeight="700">
                          {selectedTemplateId ? (isKm ? 'ឈុតអាវ' : 'Outfit') : isKm ? 'ពន្លឺ HD' : 'Studio'}
                        </text>

                        {/* Center Glowing Hub */}
                        <rect
                          x="116"
                          y="45"
                          width="68"
                          height="42"
                          rx="12"
                          fill="url(#studioCoreGrad)"
                          stroke="#38bdf8"
                          strokeWidth="1.8"
                          filter="url(#studioGlow)"
                        />
                        <text x="150" y="64" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="800">
                          EDU Studio
                        </text>
                        <text x="150" y="78" textAnchor="middle" fill="#e0e7ff" fontSize="8.5" fontWeight="600">
                          {isRemovingBg ? (isKm ? 'ផ្តាច់ផ្ទៃ' : 'Cutout') : isAiBlendingOutfit ? (isKm ? 'បំពាក់ឈុត' : 'Fit Suit') : 'HD Boost'}
                        </text>

                        {/* Right Output Nodes */}
                        <rect x="236" y="24" width="56" height="28" rx="8" fill="#0f172a" stroke="#34d399" strokeWidth="1.2" />
                        <text x="264" y="42" textAnchor="middle" fill="#d1fae5" fontSize="9.5" fontWeight="700">
                          {activePreset.dimensionsCm.replace(/\s*cm/, '')}
                        </text>
                        <rect x="236" y="80" width="56" height="28" rx="8" fill="#0f172a" stroke="#a855f7" strokeWidth="1.2" />
                        <text x="264" y="98" textAnchor="middle" fill="#f3e8ff" fontSize="9.5" fontWeight="700">
                          {isKm ? 'ស្អាត HD' : 'Print HD'}
                        </text>
                      </svg>
                      <p className="text-xs font-semibold text-sky-100 text-center">
                        {isRemovingBg
                          ? isKm
                            ? 'កំពុងបញ្ជូនទិន្នន័យកាត់ផ្ទៃ និងកែពន្លឺស្ទូឌីយោ...'
                            : 'Routing portrait cutout and studio lighting...'
                          : isAiBlendingOutfit
                          ? isKm
                            ? 'កំពុងបញ្ជូនទិន្នន័យផ្គុំឈុត និងកែពន្លឺក្នុង ១ ចុច...'
                            : 'Blending formal suit and studio background in one pass...'
                          : isKm
                          ? 'កំពុងកែពន្លឺ និងផ្ទៃស្ទូឌីយោ HD...'
                          : 'Enhancing studio portrait lighting...'}
                      </p>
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
                  {toolMode === 'move' ? (
                    <>
                      <Move className="w-3.5 h-3.5 text-brand-500" />
                      {dragTarget === 'outfit' && hasOutfitActive
                        ? isKm
                          ? 'អូសលើរូប 4x6 ដើម្បីរំកិលឈុតអាវ'
                          : 'Drag inside 4x6 box to move outfit'
                        : dragTarget === 'glasses' && hasGlassesActive
                        ? isKm
                          ? 'អូសលើរូប 4x6 ដើម្បីរំកិលវែនតា'
                          : 'Drag inside 4x6 box to move eyeglasses'
                        : isKm
                        ? 'អូសលើរូប 4x6 ដើម្បីតម្រឹមទីតាំង'
                        : 'Drag inside 4x6 frame to move'}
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

              {(hasOutfitActive || hasGlassesActive) && toolMode === 'move' && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100/80 dark:bg-slate-900/70 p-2 border border-slate-200/70 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 px-1">
                    {t('photo.dragTarget')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDragTarget('portrait')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                      dragTarget === 'portrait'
                        ? 'bg-brand-600 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {t('photo.dragPortrait')}
                  </button>
                  {hasOutfitActive && (
                    <button
                      type="button"
                      onClick={() => setDragTarget('outfit')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                        dragTarget === 'outfit'
                          ? 'bg-brand-600 text-white'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {t('photo.dragOutfit')}
                    </button>
                  )}
                  {hasGlassesActive && (
                    <button
                      type="button"
                      onClick={() => setDragTarget('glasses')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                        dragTarget === 'glasses'
                          ? 'bg-brand-600 text-white'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {t('photo.dragGlasses')}
                    </button>
                  )}
                </div>
              )}

              {/* Export Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => exportSingle('png')}
                  className="btn-primary text-xs sm:text-sm !py-2.5"
                >
                  <Download className="w-4 h-4" />
                  {t('photo.downloadPng')}
                </button>
                <button
                  type="button"
                  onClick={() => exportSingle('jpeg')}
                  className="btn-outline text-xs sm:text-sm !py-2.5"
                >
                  <Download className="w-4 h-4" />
                  {t('photo.downloadJpg')}
                </button>
                <button
                  type="button"
                  onClick={exportPrintSheet}
                  className="btn-outline text-xs sm:text-sm !py-2.5"
                  title={`4R Sheet (${sheetPreviewCount} photos)`}
                >
                  <Printer className="w-4 h-4 text-brand-500" />
                  {t('photo.downloadSheet')} ({sheetPreviewCount})
                </button>
              </div>

              <div className="mt-2.5 flex items-center justify-end">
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
          </div>

          {/* Right Controls Deck: 1-Click AI Bar + Quick Size & BG Dropdown/Bar + Clean 3-Tab Workspace */}
          <div className="lg:col-span-7 space-y-4">
            {/* Compact 1-Click Studio AI Quick Actions */}
            <section className="glass rounded-2xl shadow-soft p-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-brand-500" />
                    {isKm ? 'កែរូបស្ទូឌីយោ AI (១ ចុចស្អាត)' : '1-Click Studio AI'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {isKm
                      ? 'ផ្តាច់ Background និងកែពន្លឺស្ទូឌីយោក្នុង ១ លើក (កាត់កូតាតែ ១ ដងសម្រាប់រូបនេះ)។'
                      : 'Cut out background, fit selected outfit, and tune studio lighting in one pass.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="one-click-studio-ai"
                    onClick={handleOneClickStudioEnhance}
                    disabled={!sourceImg || isRemovingBg || isAiBlendingOutfit || isAiRetouching}
                    className="btn-primary text-xs !py-2 !px-3.5 min-h-[42px] shrink-0 disabled:opacity-60"
                  >
                    <Sparkles
                      className={`w-4 h-4 ${
                        isRemovingBg || isAiBlendingOutfit ? 'animate-spin' : ''
                      }`}
                    />
                    {isRemovingBg || isAiBlendingOutfit
                      ? isKm
                        ? 'កំពុងដំណើរការ...'
                        : 'Processing...'
                      : selectedTemplateId
                      ? isKm
                        ? 'កែរូប + បំពាក់ឈុត AI'
                        : '1-Click Suit & BG AI'
                      : isKm
                      ? 'ផ្តាច់ផ្ទៃ & កែស្ទូឌីយោ'
                      : '1-Click Cutout & Studio'}
                  </button>

                  <button
                    type="button"
                    onClick={handleAiRetouchPortrait}
                    disabled={!sourceImg || isAiRetouching || isRemovingBg || isAiBlendingOutfit}
                    className="btn-outline text-xs !py-2 !px-3 min-h-[42px] shrink-0 disabled:opacity-60"
                  >
                    <Sparkles className={`w-3.5 h-3.5 text-brand-500 ${isAiRetouching ? 'animate-spin' : ''}`} />
                    {isAiRetouching ? t('photo.aiRetouchRunning') : t('photo.aiRetouch')}
                  </button>

                  {(cutoutMask || preTryOnImg) && (
                    <button
                      type="button"
                      onClick={handleRestoreOriginal}
                      className="btn-outline text-xs !py-2 !px-3 min-h-[42px] shrink-0"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      {t('photo.restoreBg')}
                    </button>
                  )}
                </div>
              </div>

              {bgError && (
                <div className="mt-3 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/90 dark:bg-rose-950/35 px-3.5 py-2.5 flex items-start justify-between gap-3">
                  <p className="text-xs text-rose-700 dark:text-rose-300 leading-relaxed">{bgError}</p>
                  <button
                    type="button"
                    onClick={() => setBgError(null)}
                    className="text-xs font-semibold text-rose-500 hover:text-rose-700 shrink-0"
                  >
                    ×
                  </button>
                </div>
              )}

              {cutoutMask && (
                <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setToolMode('move')}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition ${
                        toolMode === 'move'
                          ? 'bg-brand-500 text-white border-brand-500'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Hand className="w-3.5 h-3.5" />
                      {t('photo.brushOff')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setToolMode('erase')}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition ${
                        toolMode === 'erase'
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Eraser className="w-3.5 h-3.5" />
                      {t('photo.brushErase')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setToolMode('restore')}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition ${
                        toolMode === 'restore'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Paintbrush className="w-3.5 h-3.5" />
                      {t('photo.brushRestore')}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block text-xs">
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
                    {toolMode !== 'move' && (
                      <label className="block text-xs">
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
            </section>

            {/* Quick Size Selector + Background Swatches Strip (No Scrolling Needed) */}
            <section className="glass rounded-2xl shadow-soft p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <label className="sm:col-span-5 block">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mb-1">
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

                <div className="sm:col-span-7">
                  <div className="flex items-center justify-between gap-2 mb-1">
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
            </section>

            {/* Clean 3-Tab Studio Workspace Card */}
            <section className="glass rounded-2xl shadow-soft overflow-hidden">
              <div
                role="tablist"
                aria-label={isKm ? 'ការកំណត់រូបថត 4x6' : 'Photo studio controls'}
                className="grid grid-cols-3 gap-1.5 border-b border-slate-100 dark:border-slate-800 p-2 bg-slate-50/70 dark:bg-slate-900/60"
              >
                {(
                  [
                    { id: 'outfits', label: isKm ? 'ឈុតអាវ' : 'Outfits', icon: Shirt },
                    { id: 'glasses', label: isKm ? 'វែនតា' : 'Glasses', icon: Glasses },
                    { id: 'frame', label: isKm ? 'ស៊ុម & ពន្លឺ' : 'Frame & Light', icon: Sliders },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      data-testid={`studio-tab-${tab.id}`}
                      aria-selected={selected}
                      onClick={() => setActiveTab(tab.id)}
                      className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition ${
                        selected
                          ? 'bg-brand-600 text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 border border-transparent hover:border-slate-200 dark:hover:border-slate-700'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {tab.label}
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
                            ? 'ជ្រើសឈុតអាវផ្លូវការពិត ឬបញ្ចូលឈុតផ្ទាល់ខ្លួន។'
                            : 'Choose a crisp studio suit cutout or upload your own formal outfit.'}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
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
                          className="btn-outline text-xs !py-1.5 !px-3 min-h-[38px]"
                        >
                          <ImagePlus className="w-3.5 h-3.5" />
                          {t('photo.customOutfit')}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTemplateId(null);
                          setAttireId('none');
                          setTryOnError(null);
                        }}
                        className={`flex flex-col items-center justify-center rounded-xl border p-2 text-center transition min-h-[104px] ${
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

                      {PHOTO_OUTFIT_TEMPLATES.map((tpl) => {
                        const selected = selectedTemplateId === tpl.id;
                        return (
                          <button
                            key={tpl.id}
                            type="button"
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
                            <div className="aspect-[4/4.5] w-full overflow-hidden p-1.5 flex items-end justify-center bg-gradient-to-b from-sky-50 via-slate-100 to-slate-200/80 dark:from-slate-800 dark:via-slate-800/80 dark:to-slate-900">
                              <img
                                src={tpl.imageUrl}
                                alt={isKm ? tpl.labelKm : tpl.labelEn}
                                loading="lazy"
                                className="w-full h-full object-contain object-bottom transition-transform duration-300 group-hover:scale-105"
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
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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

                        {tryOnError && (
                          <p className="text-xs text-rose-600 dark:text-rose-400 leading-relaxed">
                            {tryOnError}
                          </p>
                        )}
                      </div>
                    )}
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

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {EYEGLASSES_PRESETS.map((gl) => {
                        const selected = glassesId === gl.id;
                        if (gl.imageUrl) {
                          return (
                            <button
                              key={gl.id}
                              type="button"
                              onClick={() => {
                                setGlassesId(gl.id);
                                setDragTarget('glasses');
                              }}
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
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
          </div>
        </div>
      </div>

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
