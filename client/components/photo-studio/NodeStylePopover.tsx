import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Eraser,
  Frame,
  Glasses,
  Hand,
  ImagePlus,
  Layers,
  Lock,
  Paintbrush,
  Palette,
  RotateCcw,
  Scissors,
  Shirt,
  Sliders,
  SunMedium,
  Undo2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  BACKGROUND_PRESETS,
  BODY_SHAPE_PRESETS,
  FRAME_PRESETS,
  PHOTO_SIZE_PRESETS,
  type BodyShapeId,
  type EyeglassesPreset,
  type EyeglassesPresetId,
  type FramePresetId,
  type HairstylePreset,
  type HairstylePresetId,
  type OutfitTemplate,
  type PhotoSizeId,
  type StudioGender,
} from '@/lib/photoStudio';

export type NodePopoverKind = 'outfits' | 'hairstyle' | 'glasses' | 'manual' | null;

function SafePopoverImg({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed || !src) {
    return (
      <div
        aria-label={alt}
        className="w-full h-full grid place-items-center text-slate-400 dark:text-slate-500"
      >
        <Shirt className="w-5 h-5 opacity-60" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

interface NodeStylePopoverProps {
  activePopover: NodePopoverKind;
  isKm: boolean;
  onClose: () => void;
  // Outfits
  outfitGenderFilter: 'all' | StudioGender;
  setOutfitGenderFilter: (g: 'all' | StudioGender) => void;
  visibleOutfits: OutfitTemplate[];
  selectedTemplateId: string | null;
  onSelectOriginalOutfit: () => void;
  onSelectOutfit: (id: string) => void;
  customOutfitUrl: string | null;
  onTriggerCustomOutfitUpload: () => void;
  // Outfit positioning
  collarOffset: number;
  setCollarOffset: (v: number) => void;
  outfitPanX: number;
  setOutfitPanX: (v: number) => void;
  outfitScale: number;
  setOutfitScale: (v: number) => void;
  // Hairstyles
  hairstyles: HairstylePreset[];
  hairstyleId: HairstylePresetId;
  onSelectHairstyle: (id: HairstylePresetId) => void;
  onTriggerCustomHairUpload: () => void;
  // Glasses
  glassesList: EyeglassesPreset[];
  glassesId: EyeglassesPresetId;
  onSelectGlasses: (id: EyeglassesPresetId) => void;
  glassesOffsetX: number;
  setGlassesOffsetX: (v: number) => void;
  glassesOffsetY: number;
  setGlassesOffsetY: (v: number) => void;
  glassesScale: number;
  setGlassesScale: (v: number) => void;
  // Manual Node 3 controls
  sizeId: PhotoSizeId;
  setSizeId: (s: PhotoSizeId) => void;
  bodyShapeId: BodyShapeId;
  setBodyShapeId: (b: BodyShapeId) => void;
  frameId: FramePresetId;
  setFrameId: (f: FramePresetId) => void;
  bgColor: string;
  setBgColor: (c: string) => void;
  spotlight: boolean;
  setSpotlight: (fn: (v: boolean) => boolean) => void;
  toolMode: 'locked' | 'erase' | 'restore';
  setToolMode: (m: 'locked' | 'erase' | 'restore') => void;
  edgeSoftness: number;
  setEdgeSoftness: (v: number) => void;
  brushRadius: number;
  setBrushRadius: (v: number) => void;
  hasCutoutMask: boolean;
  isRemovingBg: boolean;
  onReCutBgFree: () => void;
  onRestoreOriginal: () => void;
  onResetPosition: () => void;
  zoom: number;
  setZoom: (v: number) => void;
  brightness: number;
  setBrightness: (v: number) => void;
  contrast: number;
  setContrast: (v: number) => void;
  saturation: number;
  setSaturation: (v: number) => void;
}

export default function NodeStylePopover({
  activePopover,
  isKm,
  onClose,
  outfitGenderFilter,
  setOutfitGenderFilter,
  visibleOutfits,
  selectedTemplateId,
  onSelectOriginalOutfit,
  onSelectOutfit,
  customOutfitUrl,
  onTriggerCustomOutfitUpload,
  collarOffset,
  setCollarOffset,
  outfitPanX,
  setOutfitPanX,
  outfitScale,
  setOutfitScale,
  hairstyles,
  hairstyleId,
  onSelectHairstyle,
  onTriggerCustomHairUpload,
  glassesList,
  glassesId,
  onSelectGlasses,
  glassesOffsetX,
  setGlassesOffsetX,
  glassesOffsetY,
  setGlassesOffsetY,
  glassesScale,
  setGlassesScale,
  sizeId,
  setSizeId,
  bodyShapeId,
  setBodyShapeId,
  frameId,
  setFrameId,
  bgColor,
  setBgColor,
  spotlight,
  setSpotlight,
  toolMode,
  setToolMode,
  edgeSoftness,
  setEdgeSoftness,
  brushRadius,
  setBrushRadius,
  hasCutoutMask,
  isRemovingBg,
  onReCutBgFree,
  onRestoreOriginal,
  onResetPosition,
  zoom,
  setZoom,
  brightness,
  setBrightness,
  contrast,
  setContrast,
  saturation,
  setSaturation,
}: NodeStylePopoverProps) {
  if (!activePopover) return null;

  const titleMap = {
    outfits: {
      km: 'ជ្រើសឈុតអាវពិត (ប្រុស / ស្រី)',
      en: 'Select Outfit Style (Male / Female)',
      icon: Shirt,
      accent: 'text-sky-600 dark:text-sky-400',
    },
    hairstyle: {
      km: 'ជ្រើសម៉ូតសក់ផ្លូវការ',
      en: 'Select Formal Hairstyle',
      icon: Scissors,
      accent: 'text-rose-600 dark:text-rose-400',
    },
    glasses: {
      km: 'ជ្រើសវែនតា & ទីតាំង',
      en: 'Select Eyeglasses & Fit',
      icon: Glasses,
      accent: 'text-amber-600 dark:text-amber-400',
    },
    manual: {
      km: 'កែសម្រួលរូបភាព ផ្តាច់ BG & ទម្រង់ដោយដៃ',
      en: 'Manual Fine-Tune, Backdrop & Cutout',
      icon: Sliders,
      accent: 'text-indigo-600 dark:text-indigo-400',
    },
  } as const;

  const meta = titleMap[activePopover];
  const HeaderIcon = meta.icon;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isKm ? meta.km : meta.en}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/65"
    >
      <div
        data-testid={`node-popover-${activePopover}`}
        className="animate-edu-popover w-full max-w-2xl max-h-[86vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl p-4 sm:p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <HeaderIcon className={`w-4 h-4 shrink-0 ${meta.accent}`} />
            <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
              {isKm ? meta.km : meta.en}
            </h3>
          </div>
          <button
            type="button"
            data-testid="node-popover-close"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold shadow-xs transition"
          >
            <X className="w-3.5 h-3.5" />
            {isKm ? 'រួចរាល់' : 'Done'}
          </button>
        </div>

      {activePopover === 'outfits' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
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

            <button
              type="button"
              onClick={onTriggerCustomOutfitUpload}
              className="btn-outline text-xs !py-1.5 !px-3"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              {isKm ? 'ផ្ទុកឈុតអាវផ្ទាល់' : 'Custom Outfit'}
            </button>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-7 gap-2 max-h-[260px] overflow-y-auto pr-0.5">
            <button
              type="button"
              onClick={onSelectOriginalOutfit}
              className={`flex flex-col items-center justify-center rounded-xl border p-2 text-center min-h-[96px] transition ${
                selectedTemplateId === null
                  ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/50 text-brand-700 dark:text-brand-300 ring-2 ring-brand-500/20'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Undo2 className="w-4 h-4 mb-1" />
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
                  data-testid={`popover-outfit-${tpl.id}`}
                  onClick={() => onSelectOutfit(tpl.id)}
                  className={`overflow-hidden rounded-xl border text-left transition ${
                    selected
                      ? 'border-brand-500 ring-2 ring-brand-500/25 bg-brand-50/40 dark:bg-brand-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:border-brand-300'
                  }`}
                >
                  <div className="aspect-[3/3.4] w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                    <SafePopoverImg
                      src={tpl.imageUrl}
                      alt={isKm ? tpl.labelKm : tpl.labelEn}
                      className="w-full h-full object-cover object-top"
                    />
                  </div>
                  <div className="px-1.5 py-1 text-[10px] font-semibold truncate text-slate-700 dark:text-slate-200">
                    {isKm ? tpl.labelKm : tpl.labelEn}
                  </div>
                </button>
              );
            })}

            {customOutfitUrl && (
              <button
                type="button"
                onClick={() => onSelectOutfit('custom')}
                className={`overflow-hidden rounded-xl border text-left transition ${
                  selectedTemplateId === 'custom'
                    ? 'border-brand-500 ring-2 ring-brand-500/25'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="aspect-[3/3.4] w-full overflow-hidden bg-slate-100">
                  <SafePopoverImg src={customOutfitUrl} alt="Custom suit" className="w-full h-full object-cover" />
                </div>
                <div className="px-1.5 py-1 text-[10px] font-semibold truncate">
                  {isKm ? 'ឈុតផ្ទាល់ខ្លួន' : 'Custom'}
                </div>
              </button>
            )}
          </div>

          {selectedTemplateId !== null && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block text-[11px]">
                <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                  <span>{isKm ? 'កម្ពស់កអាវ' : 'Collar Height'}</span>
                  <span className="tabular-nums">{collarOffset}%</span>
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
              <label className="block text-[11px]">
                <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                  <span>{isKm ? 'ឆ្វេង / ស្តាំ' : 'Left / Right'}</span>
                  <span className="tabular-nums">{outfitPanX}%</span>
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
              <label className="block text-[11px]">
                <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                  <span>{isKm ? 'ទំហំអាវ' : 'Suit Scale'}</span>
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

      {activePopover === 'hairstyle' && (
        <div className="space-y-3">
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={onTriggerCustomHairUpload}
              className="btn-outline text-xs !py-1.5 !px-3"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              {isKm ? 'ផ្ទុកម៉ូតសក់ផ្ទាល់' : 'Custom Hair'}
            </button>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2 max-h-[240px] overflow-y-auto">
            {hairstyles.map((hair) => {
              const selected = hairstyleId === hair.id;
              return hair.imageUrl ? (
                <button
                  key={hair.id}
                  type="button"
                  data-testid={`popover-hair-${hair.id}`}
                  onClick={() => onSelectHairstyle(hair.id)}
                  className={`overflow-hidden rounded-xl border text-left transition ${
                    selected
                      ? 'border-rose-500 ring-2 ring-rose-500/25 bg-rose-50/40 dark:bg-rose-950/30'
                      : 'border-slate-200 dark:border-slate-800 hover:border-rose-300'
                  }`}
                >
                  <div className="aspect-square w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                    <SafePopoverImg
                      src={hair.imageUrl}
                      alt={isKm ? hair.labelKm : hair.labelEn}
                      className="w-full h-full object-cover object-top"
                    />
                  </div>
                  <div className="px-1.5 py-1 text-[10px] font-semibold truncate text-slate-700 dark:text-slate-200">
                    {isKm ? hair.labelKm : hair.labelEn}
                  </div>
                </button>
              ) : (
                <button
                  key={hair.id}
                  type="button"
                  onClick={() => onSelectHairstyle('none')}
                  className={`flex flex-col items-center justify-center rounded-xl border p-2 text-center min-h-[92px] ${
                    selected
                      ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Undo2 className="w-4 h-4 mb-1" />
                  <span className="text-[11px] font-semibold leading-tight">
                    {isKm ? hair.labelKm : hair.labelEn}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {activePopover === 'glasses' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 max-h-[240px] overflow-y-auto">
            {glassesList.map((gl) => {
              const selected = glassesId === gl.id;
              return gl.imageUrl ? (
                <button
                  key={gl.id}
                  type="button"
                  data-testid={`popover-glasses-${gl.id}`}
                  onClick={() => onSelectGlasses(gl.id)}
                  className={`flex flex-col overflow-hidden rounded-xl border text-left transition ${
                    selected
                      ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-500 ring-2 ring-brand-500/20'
                      : 'border-slate-200 dark:border-slate-800 hover:border-brand-300'
                  }`}
                >
                  <div className="h-12 w-full bg-amber-50/70 dark:bg-slate-800 flex items-center justify-center p-1.5">
                    <SafePopoverImg
                      src={gl.imageUrl}
                      alt={isKm ? gl.labelKm : gl.labelEn}
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                  <span className="px-2 py-1 text-[10px] font-semibold truncate text-slate-700 dark:text-slate-200">
                    {isKm ? gl.labelKm : gl.labelEn}
                  </span>
                </button>
              ) : (
                <button
                  key={gl.id}
                  type="button"
                  onClick={() => onSelectGlasses(gl.id)}
                  className={`flex flex-col items-center justify-center gap-1 px-2 py-2.5 min-h-[68px] rounded-xl border text-xs font-semibold ${
                    selected
                      ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-500 text-brand-700 dark:text-brand-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span className="text-[11px] truncate">{isKm ? gl.labelKm : gl.labelEn}</span>
                </button>
              );
            })}
          </div>

          {glassesId !== 'none' && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block text-[11px]">
                <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                  <span>{isKm ? 'កម្ពស់វែនតា' : 'Glasses Height'}</span>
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
              <label className="block text-[11px]">
                <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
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
              <label className="block text-[11px]">
                <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                  <span>{isKm ? 'ទំហំវែនតា' : 'Glasses Scale'}</span>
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

      {activePopover === 'manual' && (
        <div className="space-y-3.5">
          {/* Row A: Cutout Actions + Photo Size + Scrollable Body Shape */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Scissors className="w-3.5 h-3.5 text-brand-500" />
                {isKm ? 'ផ្តាច់ផ្ទៃក្រោយ (ឥតគិត)' : 'Cutout Action (Free)'}
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onReCutBgFree}
                  disabled={isRemovingBg}
                  className="btn-outline !py-2 !px-2 text-[11px] font-bold"
                >
                  <Scissors className="w-3.5 h-3.5 text-brand-500" />
                  {isRemovingBg
                    ? isKm
                      ? 'កំពុងកាត់...'
                      : 'Cutting...'
                    : isKm
                    ? 'កាត់ BG ម្តងទៀត'
                    : 'Re-cut BG'}
                </button>
                <button
                  type="button"
                  onClick={onRestoreOriginal}
                  className="btn-outline !py-2 !px-2 text-[11px] font-bold"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  {isKm ? 'យកដើមវិញ' : 'Restore'}
                </button>
              </div>
            </div>

            <label className="block">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-1.5">
                <Layers className="w-3.5 h-3.5 text-brand-500" />
                {isKm ? 'ខ្នាតរូបថត' : 'Photo Size'}
              </span>
              <select
                value={sizeId}
                onChange={(e) => setSizeId(e.target.value as PhotoSizeId)}
                className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
              >
                {PHOTO_SIZE_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {isKm ? preset.labelKm : preset.labelEn}
                  </option>
                ))}
              </select>
            </label>

            <div>
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-1.5">
                <UserCheck className="w-3.5 h-3.5 text-brand-500" />
                {isKm ? 'ទម្រង់រាងកាយ' : 'Body Shape Fit'}
              </span>
              <div className="relative">
                <select
                  data-testid="popover-body-shape-select"
                  value={bodyShapeId}
                  onChange={(e) => setBodyShapeId(e.target.value as BodyShapeId)}
                  className="w-full appearance-none min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 pr-7 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  {BODY_SHAPE_PRESETS.map((shape) => (
                    <option key={shape.id} value={shape.id}>
                      {isKm ? shape.labelKm : shape.labelEn}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>
          </div>

          {/* Row B: Background Colors + Studio Spotlight */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Palette className="w-3.5 h-3.5 text-brand-500" />
                {isKm ? 'ពណ៌ផ្ទៃខាងក្រោយ' : 'Backdrop Color'}
              </span>
              <button
                type="button"
                onClick={() => setSpotlight((v) => !v)}
                className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border ${
                  spotlight
                    ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-300 dark:border-brand-700 text-brand-700 dark:text-brand-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500'
                }`}
              >
                <SunMedium className="w-3 h-3" />
                {isKm ? 'ពន្លឺស្ទូឌីយោ' : 'Spotlight'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {BACKGROUND_PRESETS.map((preset) => {
                const active = bgColor.toLowerCase() === preset.hex.toLowerCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setBgColor(preset.hex)}
                    title={isKm ? preset.nameKm : preset.nameEn}
                    aria-label={isKm ? preset.nameKm : preset.nameEn}
                    className={`w-7 h-7 rounded-lg border-2 transition ${
                      active ? 'border-brand-500 scale-110 ring-2 ring-brand-500/30' : 'border-slate-300 dark:border-slate-700'
                    }`}
                    style={{ backgroundColor: preset.hex }}
                  >
                    {active && <Check className="w-3.5 h-3.5 mx-auto text-white drop-shadow" />}
                  </button>
                );
              })}
              <label className="inline-flex items-center gap-1 px-2 h-7 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold cursor-pointer">
                <input
                  type="color"
                  value={bgColor}
                  onChange={(e) => setBgColor(e.target.value)}
                  className="w-4 h-4 border-0 bg-transparent p-0"
                />
                <span>{isKm ? 'ពណ៌' : 'Custom'}</span>
              </label>
            </div>
          </div>

          {/* Row B2: Frame Style */}
          <div>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-1.5">
              <Frame className="w-3.5 h-3.5 text-brand-500" />
              {isKm ? 'ស៊ុមរូបថត' : 'Frame Style'}
            </span>
            <div className="grid grid-cols-3 gap-2">
              {FRAME_PRESETS.map((preset) => {
                const active = frameId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setFrameId(preset.id)}
                    className={`px-2.5 py-2 rounded-xl border text-[11px] font-semibold transition ${
                      active
                        ? 'bg-brand-50 dark:bg-brand-950/60 border-brand-500 text-brand-700 dark:text-brand-300 ring-1 ring-brand-500/30'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-brand-300'
                    }`}
                  >
                    {isKm ? preset.labelKm : preset.labelEn}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row C: Manual Brush + Zoom & Tone Sliders */}
          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            {hasCutoutMask && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                  <Paintbrush className="w-3.5 h-3.5 text-brand-500" />
                  {isKm ? 'ជក់កែគែមផ្ទៃលើប្រអប់កែរូប' : 'Edge Brush (on Stage Canvas)'}
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setToolMode('locked')}
                    className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border ${
                      toolMode === 'locked'
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Lock className="w-3 h-3" />
                    {isKm ? 'ចាក់សោ / អូស' : 'Move'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setToolMode('erase')}
                    className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border ${
                      toolMode === 'erase'
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Eraser className="w-3 h-3" />
                    {isKm ? 'លុបគែម' : 'Erase'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setToolMode('restore')}
                    className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border ${
                      toolMode === 'restore'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Hand className="w-3 h-3" />
                    {isKm ? 'យកវិញ' : 'Restore'}
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <label className="block text-[11px]">
                <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                  <span>{isKm ? 'ពង្រីក' : 'Zoom'}</span>
                  <span className="tabular-nums">{Math.round(zoom * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={2}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="w-full accent-brand-500"
                />
              </label>

              <label className="block text-[11px]">
                <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                  <span>{isKm ? 'ភាពទន់គែម' : 'Softness'}</span>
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

              <label className="block text-[11px]">
                <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                  <span>{isKm ? 'ពន្លឺ' : 'Brightness'}</span>
                  <span className="tabular-nums">{brightness}%</span>
                </div>
                <input
                  type="range"
                  min={80}
                  max={125}
                  step={1}
                  value={brightness}
                  onChange={(e) => setBrightness(Number(e.target.value))}
                  className="w-full accent-brand-500"
                />
              </label>

              {toolMode !== 'locked' ? (
                <label className="block text-[11px]">
                  <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                    <span>{isKm ? 'ទំហំជក់' : 'Brush'}</span>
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
              ) : (
                <label className="block text-[11px]">
                  <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                    <span>{isKm ? 'កម្រិតពណ៌' : 'Contrast'}</span>
                    <span className="tabular-nums">{contrast}%</span>
                  </div>
                  <input
                    type="range"
                    min={80}
                    max={125}
                    step={1}
                    value={contrast}
                    onChange={(e) => setContrast(Number(e.target.value))}
                    className="w-full accent-brand-500"
                  />
                </label>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end pt-1">
              <label className="block text-[11px]">
                <div className="flex justify-between font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                  <span>{isKm ? 'ពណ៌ស្រស់ស្បែក' : 'Saturation'}</span>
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
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onResetPosition}
                  className="btn-outline !py-1.5 !px-3 text-[11px] font-bold"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {isKm ? 'កំណត់ទីតាំងដើម' : 'Reset Position & Tone'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
