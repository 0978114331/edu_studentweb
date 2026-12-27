export type PhotoSizeId = '4x6' | '4x5' | '3x4' | '2x3' | '3.5x4.5' | '1x1';
export type FramePresetId = 'none' | 'thin-white' | 'classic-double' | 'rounded' | 'studio-card';
export type AttirePresetId =
  | 'none'
  | 'navy-suit'
  | 'black-blazer'
  | 'white-shirt'
  | 'student-uniform'
  | 'sky-shirt'
  | 'emerald-blazer'
  | 'burgundy-vest'
  | 'academic-gown';
export type EyeglassesPresetId =
  | 'none'
  | 'bold-black-frame'
  | 'slim-hex-wire'
  | 'matte-round-tint'
  | 'crystal-clear-round'
  | 'browline-clubmaster'
  | 'classic-black'
  | 'gold-round'
  | 'rimless-modern'
  | 'tortoise-scholar'
  | 'cat-eye-navy';

export interface EyeglassesPreset {
  id: EyeglassesPresetId;
  labelEn: string;
  labelKm: string;
  swatchColor: string;
  imageUrl?: string;
}

export interface PhotoSizePreset {
  id: PhotoSizeId;
  labelEn: string;
  labelKm: string;
  dimensionsCm: string;
  physicalWidthCm: number;
  physicalHeightCm: number;
  widthPx: number;
  heightPx: number;
  aspectRatio: number;
}

export interface BackgroundPreset {
  id: string;
  nameEn: string;
  nameKm: string;
  hex: string;
}

export interface FramePreset {
  id: FramePresetId;
  labelEn: string;
  labelKm: string;
}

export interface AttirePreset {
  id: AttirePresetId;
  labelEn: string;
  labelKm: string;
}

export type StudioGender = 'male' | 'female' | 'unisex';

export type BodyShapeId = 'standard' | 'slim' | 'athletic' | 'petite' | 'relaxed';

export interface BodyShapePreset {
  id: BodyShapeId;
  labelEn: string;
  labelKm: string;
  fitDescEn: string;
  fitDescKm: string;
  shoulderScale: number;
  collarAdjustPct: number;
  promptHint: string;
}

export const BODY_SHAPE_PRESETS: BodyShapePreset[] = [
  {
    id: 'standard',
    labelEn: 'Standard Balanced Fit',
    labelKm: 'រាងស្តង់ដារសមសួន',
    fitDescEn: 'Natural studio shoulder proportion (100%)',
    fitDescKm: 'ទំហំស្មាស្តង់ដារធម្មជាតិ (100%)',
    shoulderScale: 1,
    collarAdjustPct: 0,
    promptHint: 'standard balanced natural shoulder width and tailored formal drape',
  },
  {
    id: 'slim',
    labelEn: 'Slim Tailored Fit',
    labelKm: 'រាងស្ដើងតូចច្រឡឹង',
    fitDescEn: 'Narrower tapered shoulders & slim collar (93%)',
    fitDescKm: 'ស្មារាងតូចស្រឡូន សមនឹងកអាវរាងតូច (93%)',
    shoulderScale: 0.93,
    collarAdjustPct: 1,
    promptHint: 'slim tailored torso silhouette with slightly narrower fitted shoulders',
  },
  {
    id: 'athletic',
    labelEn: 'Athletic / Broad Shoulders',
    labelKm: 'រាងធំស្មាទូលាយ',
    fitDescEn: 'Structured wide shoulders & fuller chest (110%)',
    fitDescKm: 'ស្មាទូលាយរឹងមាំ សមនឹងរាងធំ (110%)',
    shoulderScale: 1.1,
    collarAdjustPct: -1,
    promptHint: 'athletic broad-shouldered build with structured jacket drape',
  },
  {
    id: 'petite',
    labelEn: 'Compact / Petite Frame',
    labelKm: 'រាងតូចល្មម',
    fitDescEn: 'Soft compact shoulder frame & higher collar (89%)',
    fitDescKm: 'រាងតូចល្មម កអាវខ្ពស់បន្តិច (89%)',
    shoulderScale: 0.89,
    collarAdjustPct: 1.5,
    promptHint: 'compact petite shoulder frame with clean proportional neckline',
  },
  {
    id: 'relaxed',
    labelEn: 'Relaxed Full Fit',
    labelKm: 'រាងធំល្មមស្រួលពាក់',
    fitDescEn: 'Comfortable wider cut & easy lapel drape (114%)',
    fitDescKm: 'ឈុតរាងធំបន្តិច ស្រួលពាក់ធម្មជាតិ (114%)',
    shoulderScale: 1.14,
    collarAdjustPct: -1.5,
    promptHint: 'relaxed fuller-cut formal fit with comfortable shoulder width',
  },
];

export function resolveBodyShapePreset(id?: string | null): BodyShapePreset {
  return BODY_SHAPE_PRESETS.find((b) => b.id === id) ?? BODY_SHAPE_PRESETS[0];
}

export function resolveStudioFailoverOrder(): readonly ['openai', 'gemini', 'cloud'] {
  return ['openai', 'gemini', 'cloud'] as const;
}

export interface OutfitTemplate {
  id: string;
  labelEn: string;
  labelKm: string;
  gender: StudioGender;
  imageUrl: string;
  description: string;
  collarTopFrac: number;
  throatDropFrac: number;
  isPreCutout?: boolean;
}

export type HairstylePresetId =
  | 'none'
  | 'neat-side-part'
  | 'textured-crop'
  | 'sleek-bob'
  | 'formal-updo'
  | string;

export interface HairstylePreset {
  id: HairstylePresetId;
  labelEn: string;
  labelKm: string;
  imageUrl?: string;
  description: string;
}

export interface SamplePortraitPreset {
  id: string;
  labelEn: string;
  labelKm: string;
  gender?: StudioGender;
  imageUrl: string;
}

export type StudioCustomTemplateCategory = 'portrait' | 'outfit' | 'hairstyle' | 'glasses';

export interface StudioCustomTemplateItem {
  id: string;
  category: StudioCustomTemplateCategory;
  gender?: StudioGender;
  labelEn: string;
  labelKm: string;
  imageUrl: string;
  description?: string;
  createdAt: string;
}

export const CUSTOM_STUDIO_TEMPLATES_STORAGE_KEY = 'edu_studio_custom_templates_v1';

export function loadLocalCustomStudioTemplates(): StudioCustomTemplateItem[] {
  if (typeof window === 'undefined') return [];
  try {
    return parseCustomStudioTemplates(window.localStorage.getItem(CUSTOM_STUDIO_TEMPLATES_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function saveLocalCustomStudioTemplates(items: StudioCustomTemplateItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_STUDIO_TEMPLATES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore localStorage quota issues gracefully
  }
}

export interface GenderSampleSlot {
  gender: 'male' | 'female';
  preset: SamplePortraitPreset;
  isAdminCustom: boolean;
}

/**
 * Always returns strictly 2 portrait slots (Male & Female) for the header switcher.
 * If Admin uploaded custom Male or Female sample portraits, the newest matching sample
 * replaces that gender's button thumbnail rather than spawning extra duplicate buttons.
 */
export function resolveGenderSamplePortraits(
  portraits: SamplePortraitPreset[]
): [GenderSampleSlot, GenderSampleSlot] {
  const defaultMale: SamplePortraitPreset =
    SAMPLE_PORTRAIT_PRESETS.find((p) => p.id === 'sample-man') ?? SAMPLE_PORTRAIT_PRESETS[0];
  const defaultFemale: SamplePortraitPreset =
    SAMPLE_PORTRAIT_PRESETS.find((p) => p.id === 'sample-woman') ?? SAMPLE_PORTRAIT_PRESETS[1] ?? defaultMale;

  const isBuiltIn = (id: string) => id === 'sample-man' || id === 'sample-woman';
  const customMale = portraits.find((p) => !isBuiltIn(p.id) && p.gender === 'male');
  const customFemale = portraits.find((p) => !isBuiltIn(p.id) && p.gender === 'female');

  return [
    {
      gender: 'male',
      preset: customMale ?? defaultMale,
      isAdminCustom: Boolean(customMale),
    },
    {
      gender: 'female',
      preset: customFemale ?? defaultFemale,
      isAdminCustom: Boolean(customFemale),
    },
  ];
}

export interface NodeDefaultThumbnails {
  outfitUrl: string;
  hairstyleUrl: string;
  glassesUrl: string;
}

/**
 * Resolves real photorealistic thumbnail URLs for the Node 2 selector cards
 * (preferring Admin custom uploads matching the active gender, then real catalog assets)
 * so Node 2 cards never display generic placeholder line icons.
 */
export function resolveNodeCardDefaultThumbnails(
  catalog: {
    outfits: OutfitTemplate[];
    hairstyles: HairstylePreset[];
    glasses: EyeglassesPreset[];
  },
  activeGender: 'male' | 'female' = 'male'
): NodeDefaultThumbnails {
  const matchedOutfit =
    catalog.outfits.find((o) => o.gender === activeGender && o.imageUrl) ??
    catalog.outfits.find((o) => o.imageUrl) ??
    PHOTO_OUTFIT_TEMPLATES[0];

  const preferredHairId = activeGender === 'female' ? 'sleek-bob' : 'neat-side-part';
  const matchedHair =
    catalog.hairstyles.find((h) => Boolean(h.imageUrl) && !HAIRSTYLE_PRESETS.some((b) => b.id === h.id)) ??
    catalog.hairstyles.find((h) => h.id === preferredHairId && Boolean(h.imageUrl)) ??
    catalog.hairstyles.find((h) => Boolean(h.imageUrl)) ??
    HAIRSTYLE_PRESETS[1];

  const matchedGlasses =
    catalog.glasses.find((g) => Boolean(g.imageUrl) && !EYEGLASSES_PRESETS.some((b) => b.id === g.id)) ??
    catalog.glasses.find((g) => Boolean(g.imageUrl)) ??
    EYEGLASSES_PRESETS[1];

  return {
    outfitUrl: matchedOutfit.imageUrl,
    hairstyleUrl: matchedHair.imageUrl || '/assets/photo-studio/hair-neat-side-part.jpg',
    glassesUrl: matchedGlasses.imageUrl || '/assets/photo-studio/glasses-bold-black.png',
  };
}

export type StageDragTarget = 'portrait' | 'outfit' | 'glasses';

export interface StageTransformSnapshot {
  panX: number;
  panY: number;
  collarOffset: number;
  outfitPanX: number;
  glassesOffsetX: number;
  glassesOffsetY: number;
}

/**
 * Applies normalized pointer drag delta (dxNorm, dyNorm relative to stage width/height)
 * cleanly to portrait, suit overlay, or glasses alignment with safe bounds.
 */
export function applyStageDragDelta(
  target: StageDragTarget,
  dxNorm: number,
  dyNorm: number,
  initial: StageTransformSnapshot
): StageTransformSnapshot {
  const safeDx = Number.isFinite(dxNorm) ? dxNorm : 0;
  const safeDy = Number.isFinite(dyNorm) ? dyNorm : 0;

  if (target === 'outfit') {
    return {
      ...initial,
      outfitPanX: clampDragOffset(Math.round((initial.outfitPanX + safeDx * 100) * 10) / 10, -35, 35),
      collarOffset: clampDragOffset(Math.round((initial.collarOffset + safeDy * 100) * 10) / 10, -25, 22),
    };
  }
  if (target === 'glasses') {
    return {
      ...initial,
      glassesOffsetX: clampDragOffset(initial.glassesOffsetX + safeDx, -0.3, 0.3),
      glassesOffsetY: clampDragOffset(initial.glassesOffsetY + safeDy, -0.3, 0.3),
    };
  }
  return {
    ...initial,
    panX: clampDragOffset(initial.panX + safeDx, -0.45, 0.45),
    panY: clampDragOffset(initial.panY + safeDy, -0.45, 0.45),
  };
}

export interface StudioHistoryItem {
  id: string;
  imageDataUrl: string;
  sizeId: PhotoSizeId;
  bgColor: string;
  label: string;
  createdAt: string;
}

export const STUDIO_HISTORY_STORAGE_PREFIX = 'edu_photo_studio_history_v1';
export const MAX_STUDIO_HISTORY_ITEMS = 12;

export function buildStudioHistoryStorageKey(userIdOrEmail?: string | null): string {
  const normalized = (userIdOrEmail || 'guest').trim().toLowerCase() || 'guest';
  return `${STUDIO_HISTORY_STORAGE_PREFIX}:${normalized}`;
}

export function parseStudioHistoryItems(raw?: string | null): StudioHistoryItem[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is StudioHistoryItem => {
        if (!entry || typeof entry !== 'object') return false;
        const obj = entry as Record<string, unknown>;
        return (
          typeof obj.id === 'string' &&
          typeof obj.imageDataUrl === 'string' &&
          obj.imageDataUrl.length > 0 &&
          typeof obj.createdAt === 'string'
        );
      })
      .slice(0, MAX_STUDIO_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

export function loadUserStudioHistory(userIdOrEmail?: string | null): StudioHistoryItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const key = buildStudioHistoryStorageKey(userIdOrEmail);
    return parseStudioHistoryItems(window.localStorage.getItem(key));
  } catch {
    return [];
  }
}

export function saveUserStudioHistory(
  userIdOrEmail: string | null | undefined,
  items: StudioHistoryItem[]
): void {
  if (typeof window === 'undefined') return;
  const key = buildStudioHistoryStorageKey(userIdOrEmail);
  let candidate = items.slice(0, MAX_STUDIO_HISTORY_ITEMS);
  // Gracefully trim oldest items if data URLs exceed localStorage quota
  while (candidate.length >= 0) {
    try {
      if (candidate.length === 0) {
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, JSON.stringify(candidate));
      }
      return;
    } catch {
      if (candidate.length === 0) return;
      candidate = candidate.slice(0, candidate.length - 1);
    }
  }
}

export function prependUserStudioHistoryItem(
  userIdOrEmail: string | null | undefined,
  newItem: StudioHistoryItem,
  maxItems = MAX_STUDIO_HISTORY_ITEMS
): StudioHistoryItem[] {
  const existing = loadUserStudioHistory(userIdOrEmail).filter(
    (item) => item.id !== newItem.id && item.imageDataUrl !== newItem.imageDataUrl
  );
  const next = [newItem, ...existing].slice(0, Math.max(1, maxItems));
  saveUserStudioHistory(userIdOrEmail, next);
  return next;
}

export function removeUserStudioHistoryItem(
  userIdOrEmail: string | null | undefined,
  itemId: string
): StudioHistoryItem[] {
  const next = loadUserStudioHistory(userIdOrEmail).filter((item) => item.id !== itemId);
  saveUserStudioHistory(userIdOrEmail, next);
  return next;
}

export const DEFAULT_SAMPLE_PORTRAIT_URL = '/assets/photo-studio/sample-portrait-man.jpg';

export const SAMPLE_PORTRAIT_PRESETS: SamplePortraitPreset[] = [
  {
    id: 'sample-man',
    labelEn: 'Student Portrait (Male)',
    labelKm: 'រូបគំរូនិស្សិត (ប្រុស)',
    gender: 'male',
    imageUrl: '/assets/photo-studio/sample-portrait-man.jpg',
  },
  {
    id: 'sample-woman',
    labelEn: 'Student Portrait (Female)',
    labelKm: 'រូបគំរូនិស្សិត (ស្រី)',
    gender: 'female',
    imageUrl: '/assets/photo-studio/sample-portrait-woman.jpg',
  },
];

export const HAIRSTYLE_PRESETS: HairstylePreset[] = [
  {
    id: 'none',
    labelEn: 'Original Hair',
    labelKm: 'ម៉ូតសក់ដើម',
    description: 'Keep the subject original natural hairstyle unchanged',
  },
  {
    id: 'neat-side-part',
    labelEn: 'Neat Side Part',
    labelKm: 'សក់វែកចំហៀងស្អាត',
    imageUrl: '/assets/photo-studio/hair-neat-side-part.jpg',
    description: 'Clean formal side-parted dark hair with neat tapered sides suitable for passport and ID photos',
  },
  {
    id: 'textured-crop',
    labelEn: 'Modern Textured Crop',
    labelKm: 'សក់ខ្លីទំនើបស្អាត',
    imageUrl: '/assets/photo-studio/hair-textured-crop.jpg',
    description: 'Short modern textured formal crop with clean natural hairline',
  },
  {
    id: 'sleek-bob',
    labelEn: 'Sleek Straight Bob',
    labelKm: 'សក់ខ្លីត្រង់រលោង',
    imageUrl: '/assets/photo-studio/hair-sleek-bob.jpg',
    description: 'Smooth shoulder-length straight dark hair neatly tucked behind ears for formal ID portraits',
  },
  {
    id: 'formal-updo',
    labelEn: 'Formal Neat Updo',
    labelKm: 'សក់បួងផ្លូវការ',
    imageUrl: '/assets/photo-studio/hair-formal-updo.jpg',
    description: 'Clean low formal bun updo with smooth framing keeping both ears and forehead clearly visible',
  },
];

export function parseCustomStudioTemplates(rawJson?: string | null): StudioCustomTemplateItem[] {
  if (!rawJson || !rawJson.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    const validCategories = new Set<StudioCustomTemplateCategory>([
      'portrait',
      'outfit',
      'hairstyle',
      'glasses',
    ]);
    const validGenders = new Set<StudioGender>(['male', 'female', 'unisex']);
    return parsed
      .filter((item): item is StudioCustomTemplateItem => {
        if (!item || typeof item !== 'object') return false;
        const obj = item as Record<string, unknown>;
        return (
          typeof obj.id === 'string' &&
          validCategories.has(obj.category as StudioCustomTemplateCategory) &&
          typeof obj.labelEn === 'string' &&
          typeof obj.imageUrl === 'string' &&
          obj.imageUrl.length > 0
        );
      })
      .map((item) => ({
        ...item,
        gender: validGenders.has(item.gender as StudioGender) ? item.gender : 'unisex',
      }));
  } catch {
    return [];
  }
}

export function mergeStudioTemplates(customItems: StudioCustomTemplateItem[]): {
  portraits: SamplePortraitPreset[];
  outfits: OutfitTemplate[];
  hairstyles: HairstylePreset[];
  glasses: EyeglassesPreset[];
} {
  const customPortraits: SamplePortraitPreset[] = customItems
    .filter((i) => i.category === 'portrait')
    .map((i) => ({
      id: i.id,
      labelEn: i.labelEn,
      labelKm: i.labelKm || i.labelEn,
      gender: i.gender ?? 'unisex',
      imageUrl: i.imageUrl,
    }));

  const customOutfits: OutfitTemplate[] = customItems
    .filter((i) => i.category === 'outfit')
    .map((i) => ({
      id: i.id,
      labelEn: i.labelEn,
      labelKm: i.labelKm || i.labelEn,
      gender: i.gender ?? 'unisex',
      imageUrl: i.imageUrl,
      description: i.description || i.labelEn,
      collarTopFrac: 0.04,
      throatDropFrac: 0.17,
      isPreCutout: i.imageUrl.toLowerCase().includes('.png') || i.imageUrl.startsWith('data:image/png'),
    }));

  const customHairstyles: HairstylePreset[] = customItems
    .filter((i) => i.category === 'hairstyle')
    .map((i) => ({
      id: i.id,
      labelEn: i.labelEn,
      labelKm: i.labelKm || i.labelEn,
      imageUrl: i.imageUrl,
      description: i.description || i.labelEn,
    }));

  const customGlasses: EyeglassesPreset[] = customItems
    .filter((i) => i.category === 'glasses')
    .map((i) => ({
      id: i.id as EyeglassesPresetId,
      labelEn: i.labelEn,
      labelKm: i.labelKm || i.labelEn,
      swatchColor: '#1e293b',
      imageUrl: i.imageUrl,
    }));

  return {
    portraits: [...customPortraits, ...SAMPLE_PORTRAIT_PRESETS],
    outfits: [...customOutfits, ...PHOTO_OUTFIT_TEMPLATES],
    hairstyles: [...HAIRSTYLE_PRESETS, ...customHairstyles],
    glasses: [...EYEGLASSES_PRESETS, ...customGlasses],
  };
}

export const PHOTO_OUTFIT_TEMPLATES: OutfitTemplate[] = [
  {
    id: 'men-black-classic-suit',
    labelEn: 'Men Black Suit · Black Tie',
    labelKm: 'ឈុតខ្មៅផ្លូវការ + ក្រវ៉ាត់កខ្មៅ (ប្រុស)',
    gender: 'male',
    imageUrl: '/assets/photo-studio/outfit_men_black_suit_1797356497045.jpg',
    description: 'Photorealistic classic black formal suit jacket with crisp white dress shirt and solid black silk tie',
    collarTopFrac: 0.06,
    throatDropFrac: 0.17,
    isPreCutout: false,
  },
  {
    id: 'men-navy-royal-suit',
    labelEn: 'Men Navy Suit · Blue Tie',
    labelKm: 'ឈុតខៀវចាស់ + ក្រវ៉ាត់កខៀវ (ប្រុស)',
    gender: 'male',
    imageUrl: '/assets/photo-studio/outfit_men_navy_suit_1797356495762.jpg',
    description: 'Photorealistic deep navy formal wool blazer with white collared shirt and royal blue satin tie',
    collarTopFrac: 0.06,
    throatDropFrac: 0.17,
    isPreCutout: false,
  },
  {
    id: 'men-sky-shirt-tie',
    labelEn: 'Men Sky Dress Shirt · Tie',
    labelKm: 'អាវសាច់ក្រណាត់ខៀវ + ក្រវ៉ាត់ក (ប្រុស)',
    gender: 'male',
    imageUrl: '/assets/photo-studio/outfit_men_sky_shirt_1797356498486.jpg',
    description: 'Photorealistic sky-blue formal collared dress shirt paired with slim charcoal necktie',
    collarTopFrac: 0.06,
    throatDropFrac: 0.17,
    isPreCutout: false,
  },
  {
    id: 'women-navy-blazer',
    labelEn: 'Women Navy Blazer · White Collar',
    labelKm: 'ឈុតអាវធំខៀវ + កស (នារី)',
    gender: 'female',
    imageUrl: '/assets/photo-studio/outfit_women_navy_blazer_1797356499387.jpg',
    description: 'Photorealistic tailored dark navy formal blazer with crisp white pointed-collar blouse for women',
    collarTopFrac: 0.06,
    throatDropFrac: 0.18,
    isPreCutout: false,
  },
  {
    id: 'women-black-blazer',
    labelEn: 'Women Black Blazer · White Shirt',
    labelKm: 'ឈុតអាវធំខ្មៅ + អាវស (នារី)',
    gender: 'female',
    imageUrl: '/assets/photo-studio/outfit_women_black_blazer_1797356498394.jpg',
    description: 'Photorealistic tailored black formal women blazer with crisp white silk collared shirt',
    collarTopFrac: 0.06,
    throatDropFrac: 0.18,
    isPreCutout: false,
  },
  {
    id: 'women-white-blouse',
    labelEn: 'Women Formal White Blouse',
    labelKm: 'អាវសផ្លូវការស្អាត (នារី)',
    gender: 'female',
    imageUrl: '/assets/photo-studio/outfit_women_white_blouse_1797356497952.jpg',
    description: 'Photorealistic crisp white collared formal blouse with subtle embroidery for women ID portraits',
    collarTopFrac: 0.06,
    throatDropFrac: 0.14,
    isPreCutout: false,
  },
];

export const PHOTO_SIZE_PRESETS: PhotoSizePreset[] = [
  {
    id: '4x6',
    labelEn: '4 × 6 cm (ID Standard)',
    labelKm: '4 × 6 cm (រូបថតស្តង់ដារ 4x6)',
    dimensionsCm: '4 × 6 cm',
    physicalWidthCm: 4,
    physicalHeightCm: 6,
    widthPx: 945,
    heightPx: 1417,
    aspectRatio: 4 / 6,
  },
  {
    id: '4x5',
    labelEn: '4 × 5 cm (Portrait)',
    labelKm: '4 × 5 cm (រូបថត 4×5)',
    dimensionsCm: '4 × 5 cm',
    physicalWidthCm: 4,
    physicalHeightCm: 5,
    widthPx: 945,
    heightPx: 1181,
    aspectRatio: 4 / 5,
  },
  {
    id: '3x4',
    labelEn: '3 × 4 cm (Student / Card)',
    labelKm: '3 × 4 cm (រូបកាតសិស្ស)',
    dimensionsCm: '3 × 4 cm',
    physicalWidthCm: 3,
    physicalHeightCm: 4,
    widthPx: 709,
    heightPx: 945,
    aspectRatio: 3 / 4,
  },
  {
    id: '2x3',
    labelEn: '2 × 3 cm (Compact ID)',
    labelKm: '2 × 3 cm (រូបតូច)',
    dimensionsCm: '2 × 3 cm',
    physicalWidthCm: 2,
    physicalHeightCm: 3,
    widthPx: 472,
    heightPx: 709,
    aspectRatio: 2 / 3,
  },
  {
    id: '3.5x4.5',
    labelEn: '3.5 × 4.5 cm (Passport / Visa)',
    labelKm: '3.5 × 4.5 cm (លិខិតឆ្លងដែន)',
    dimensionsCm: '3.5 × 4.5 cm',
    physicalWidthCm: 3.5,
    physicalHeightCm: 4.5,
    widthPx: 827,
    heightPx: 1063,
    aspectRatio: 3.5 / 4.5,
  },
  {
    id: '1x1',
    labelEn: '5 × 5 cm (1:1 Square)',
    labelKm: '5 × 5 cm (ការ៉េ 1:1)',
    dimensionsCm: '5 × 5 cm',
    physicalWidthCm: 5,
    physicalHeightCm: 5,
    widthPx: 1000,
    heightPx: 1000,
    aspectRatio: 1,
  },
];

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  { id: 'royal-blue', nameEn: 'Studio Blue', nameKm: 'ខៀវស្តង់ដារ', hex: '#1d4ed8' },
  { id: 'deep-navy', nameEn: 'Deep Navy', nameKm: 'ទឹកប៊ិចចាស់', hex: '#0f2b5b' },
  { id: 'sky-blue', nameEn: 'Sky Blue', nameKm: 'ខៀវផ្ទៃមេឃ', hex: '#0ea5e9' },
  { id: 'crimson-red', nameEn: 'Studio Red', nameKm: 'ក្រហម', hex: '#b91c1c' },
  { id: 'pure-white', nameEn: 'Pure White', nameKm: 'សសុទ្ធ', hex: '#ffffff' },
  { id: 'studio-gray', nameEn: 'Soft Gray', nameKm: 'ប្រផេះស្រាល', hex: '#64748b' },
  { id: 'warm-cream', nameEn: 'Cream Studio', nameKm: 'ពណ៌គ្រីម', hex: '#f3efe6' },
  { id: 'emerald', nameEn: 'Emerald', nameKm: 'បៃតងចាស់', hex: '#0f766e' },
];

export const FRAME_PRESETS: FramePreset[] = [
  { id: 'none', labelEn: 'No Frame', labelKm: 'គ្មានស៊ុម' },
  { id: 'thin-white', labelEn: 'Clean Border', labelKm: 'ស៊ុមសស្អាត' },
  { id: 'rounded', labelEn: 'Soft Rounded', labelKm: 'កែងមូល' },
];

export const ATTIRE_PRESETS: AttirePreset[] = [
  { id: 'none', labelEn: 'Original Outfit', labelKm: 'សម្លៀកបំពាក់ដើម' },
];

export const EYEGLASSES_PRESETS: EyeglassesPreset[] = [
  { id: 'none', labelEn: 'No Glasses', labelKm: 'គ្មានវែនតា', swatchColor: 'transparent' },
  {
    id: 'bold-black-frame',
    labelEn: 'Bold Square Black',
    labelKm: 'ស៊ុមខ្មៅជ្រុងក្រាស់',
    swatchColor: '#111827',
    imageUrl: '/assets/photo-studio/glasses-bold-black.png',
  },
  {
    id: 'slim-hex-wire',
    labelEn: 'Slim Geometric Wire',
    labelKm: 'ស៊ុមខ្មៅតូចទំនើប',
    swatchColor: '#334155',
    imageUrl: '/assets/photo-studio/glasses-slim-hex.png',
  },
  {
    id: 'matte-round-tint',
    labelEn: 'Round Tinted Black',
    labelKm: 'វែនតាមូលស្រមោលខ្មៅ',
    swatchColor: '#1e293b',
    imageUrl: '/assets/photo-studio/glasses-matte-tinted.png',
  },
  {
    id: 'crystal-clear-round',
    labelEn: 'Crystal Clear Round',
    labelKm: 'វែនតាមូលកញ្ចក់ថ្លា',
    swatchColor: '#e2e8f0',
    imageUrl: '/assets/photo-studio/glasses-crystal-clear.png',
  },
  {
    id: 'browline-clubmaster',
    labelEn: 'Half-Rim Browline',
    labelKm: 'វែនតាខ្មៅកន្លះស៊ុម',
    swatchColor: '#0f172a',
    imageUrl: '/assets/photo-studio/glasses-browline-tint.png',
  },
];

export const STUDIO_AUTO_ENHANCE_TONE = {
  brightness: 106,
  contrast: 105,
  saturation: 105,
  edgeSoftness: 0.28,
} as const;

export function shouldChargeStudioAction(
  hasChargedCurrentPhoto: boolean,
  isUnlimitedPlan: boolean
): boolean {
  if (isUnlimitedPlan) return false;
  return !hasChargedCurrentPhoto;
}

export type StudioGenerationGuardResult =
  | { allowed: true }
  | { allowed: false; reason: 'PROCESSING' | 'NO_UPLOADED_PHOTO' };

/**
 * Prevents Photo Studio AI generation or quota deduction when no real user portrait has been uploaded
 * (auto-loaded sample portraits alone do not satisfy upload validation).
 */
export function canExecutePhotoStudioGeneration(params: {
  hasUploadedPhoto: boolean;
  hasSourceImg: boolean;
  isProcessing?: boolean;
}): StudioGenerationGuardResult {
  if (params.isProcessing) {
    return { allowed: false, reason: 'PROCESSING' };
  }
  if (!params.hasUploadedPhoto || !params.hasSourceImg) {
    return { allowed: false, reason: 'NO_UPLOADED_PHOTO' };
  }
  return { allowed: true };
}

export function clampDragOffset(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(min, Math.min(max, value));
}

export interface DrawRect {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * Computes cover-scaled rectangle centered in (dstW, dstH) with zoom and normalized pan offsets.
 */
export function computeCoverDrawRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  zoom = 1,
  panX = 0,
  panY = 0
): DrawRect {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) {
    return { dx: 0, dy: 0, dw: dstW, dh: dstH };
  }
  const safeZoom = Math.max(0.4, Math.min(3.5, zoom));
  const baseScale = Math.max(dstW / srcW, dstH / srcH);
  const scale = baseScale * safeZoom;
  const dw = srcW * scale;
  const dh = srcH * scale;
  const dx = (dstW - dw) / 2 + panX * dstW;
  const dy = (dstH - dh) / 2 + panY * dstH;
  return { dx, dy, dw, dh };
}

/**
 * Computes destination rectangle for overlaying an extracted real-suit garment torso
 * beneath the student portrait's neck and shoulders.
 */
export function computeOutfitOverlayRect(
  dstW: number,
  dstH: number,
  garmentW: number,
  garmentH: number,
  collarOffsetPct = 0,
  scalePct = 100,
  outfitPanXPct = 0
): DrawRect {
  if (dstW <= 0 || dstH <= 0 || garmentW <= 0 || garmentH <= 0) {
    return { dx: 0, dy: Math.round(dstH * 0.6), dw: dstW, dh: Math.round(dstH * 0.45) };
  }
  const scaleFactor = Math.max(0.75, Math.min(1.4, scalePct / 100));
  const dw = dstW * 1.04 * scaleFactor;
  const dh = (dw / garmentW) * garmentH;
  const dx = (dstW - dw) / 2 + (outfitPanXPct / 100) * dstW;
  const baseTop = dstH * 0.58;
  const dy = baseTop + (collarOffsetPct / 100) * dstH;
  return { dx, dy, dw, dh };
}

/**
 * Returns the vertical cutoff Y coordinate for keeping the portrait visible at column `x`
 * when fitting a suit overlay, smoothly hiding old shirt shoulders while preserving the neck center.
 */
export function computeSuitMaskCutoffY(
  x: number,
  dstW: number,
  dstH: number,
  suitTopY: number,
  scalePct = 100
): number {
  const cx = dstW * 0.5;
  const scaleFactor = Math.max(0.75, Math.min(1.4, scalePct / 100));
  const neckHalfW = dstW * 0.13 * Math.min(1.15, scaleFactor);
  const dxNorm = Math.abs(x - cx) / Math.max(1, neckHalfW);

  if (dxNorm >= 1) {
    // Erase old clothing shoulders cleanly inside suit shoulder silhouette
    return suitTopY + dstH * 0.02;
  }

  // Smooth U-shaped neck depth extending inside collar opening
  const extraNeckDrop = dstH * 0.15 * Math.sqrt(Math.max(0, 1 - dxNorm * dxNorm));
  return suitTopY + dstH * 0.02 + extraNeckDrop;
}

/**
 * Draws the user's portrait masked cleanly above the suit's shoulders and collar
 * so original t-shirts or bulky collars never poke out behind the new suit.
 */
export function drawPortraitMaskedForSuit(
  targetCtx: CanvasRenderingContext2D,
  drawable: CanvasImageSource,
  drawRect: DrawRect,
  dstW: number,
  dstH: number,
  suitTopY: number,
  scalePct = 100,
  filterCss = 'none'
): void {
  const temp = document.createElement('canvas');
  temp.width = dstW;
  temp.height = dstH;
  const tCtx = temp.getContext('2d');
  if (!tCtx) return;

  tCtx.save();
  tCtx.filter = filterCss;
  tCtx.drawImage(drawable, drawRect.dx, drawRect.dy, drawRect.dw, drawRect.dh);
  tCtx.restore();

  // Apply smooth feathered alpha cutoff across torso/shoulder zone
  const imgData = tCtx.getImageData(0, 0, dstW, dstH);
  const data = imgData.data;
  const featherPx = Math.max(14, Math.round(dstH * 0.025));
  const minCheckY = Math.max(0, Math.floor(suitTopY - featherPx));

  for (let x = 0; x < dstW; x += 1) {
    const cutoffY = computeSuitMaskCutoffY(x, dstW, dstH, suitTopY, scalePct);
    const fadeStart = Math.max(minCheckY, Math.floor(cutoffY - featherPx));
    const fadeEnd = Math.min(dstH, Math.ceil(cutoffY + featherPx * 0.6));

    for (let y = fadeStart; y < dstH; y += 1) {
      const idx = (y * dstW + x) * 4 + 3;
      if (data[idx] === 0) continue;
      if (y >= fadeEnd) {
        data[idx] = 0;
      } else {
        const ratio = 1 - (y - fadeStart) / Math.max(1, fadeEnd - fadeStart);
        data[idx] = Math.round(data[idx] * Math.max(0, Math.min(1, ratio)));
      }
    }
  }

  tCtx.putImageData(imgData, 0, 0);
  targetCtx.drawImage(temp, 0, 0);
}

/**
 * Extracts the formal jacket/shirt/collar garment region from a portrait template photo,
 * keying out surrounding studio backdrop and carving a smooth U-shaped neckline cutout.
 */
export function buildOutfitGarmentCanvas(
  img: HTMLImageElement,
  collarTopFrac = 0.52,
  throatDropFrac = 0.2,
  isPreCutout = false
): HTMLCanvasElement {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const startY = Math.max(0, Math.min(srcH - 40, Math.round(srcH * collarTopFrac)));
  const cropH = Math.max(40, srcH - startY);

  const canvas = document.createElement('canvas');
  canvas.width = srcW;
  canvas.height = cropH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.drawImage(img, 0, startY, srcW, cropH, 0, 0, srcW, cropH);
  let imgData: ImageData;
  try {
    imgData = ctx.getImageData(0, 0, srcW, cropH);
  } catch {
    return canvas;
  }
  const data = imgData.data;

  // Sample average studio backdrop color & alpha from top-left and top-right corners
  const sampleAt = (sx: number, sy: number) => {
    const idx = (Math.min(cropH - 1, Math.max(0, sy)) * srcW + Math.min(srcW - 1, Math.max(0, sx))) * 4;
    return [data[idx], data[idx + 1], data[idx + 2], data[idx + 3]];
  };
  const c1 = sampleAt(4, 4);
  const c2 = sampleAt(srcW - 5, 4);
  const hasTransparentCorners = isPreCutout || (c1[3] < 24 && c2[3] < 24);

  if (!hasTransparentCorners) {
    const bgR = (c1[0] + c2[0]) / 2;
    const bgG = (c1[1] + c2[1]) / 2;
    const bgB = (c1[2] + c2[2]) / 2;
    const isNearWhiteStudioBg = bgR > 240 && bgG > 240 && bgB > 240;
    const hardEraseDist = isNearWhiteStudioBg ? 24 : 46;
    const maxBgDist = isNearWhiteStudioBg ? 42 : 68;
    const expandDist = isNearWhiteStudioBg ? 30 : 56;

    // Flood-fill outer studio backdrop (tighter threshold for bright white studio backdrops so light shirts never bleed)
    const total = srcW * cropH;
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const isBgPixel = (pIdx: number): number => {
      const off = pIdx * 4;
      const dr = data[off] - bgR;
      const dg = data[off + 1] - bgG;
      const db = data[off + 2] - bgB;
      return Math.sqrt(dr * dr + dg * dg + db * db);
    };

    const enqueue = (x: number, y: number) => {
      if (x < 0 || x >= srcW || y < 0 || y >= cropH) return;
      const pIdx = y * srcW + x;
      if (visited[pIdx]) return;
      visited[pIdx] = 1;
      queue[tail++] = pIdx;
    };

    for (let x = 0; x < srcW; x += 2) {
      enqueue(x, 0);
    }
    for (let y = 0; y < cropH; y += 2) {
      enqueue(0, y);
      enqueue(srcW - 1, y);
    }

    while (head < tail) {
      const pIdx = queue[head++];
      const dist = isBgPixel(pIdx);
      if (dist > maxBgDist) continue;

      const px = pIdx % srcW;
      const py = Math.floor(pIdx / srcW);

      // Protect center shirt/blouse zone below throat opening
      if (px > srcW * 0.34 && px < srcW * 0.66 && py > cropH * 0.14) {
        continue;
      }

      const alphaFactor =
        dist <= hardEraseDist ? 0 : Math.min(1, (dist - hardEraseDist) / Math.max(1, maxBgDist - hardEraseDist));
      data[pIdx * 4 + 3] = Math.round(data[pIdx * 4 + 3] * alphaFactor);

      if (dist <= expandDist) {
        if (px > 0) enqueue(px - 1, py);
        if (px + 1 < srcW) enqueue(px + 1, py);
        if (py > 0) enqueue(px, py - 1);
        if (py + 1 < cropH) enqueue(px, py + 1);
      }
    }
  }

  // Smooth U-shaped throat cutout + skin-fringe cleanup so user's neck blends cleanly
  const throatHalfW = srcW * (hasTransparentCorners ? 0.145 : 0.178);
  const throatMaxY = cropH * throatDropFrac;
  const cx = srcW * 0.5;
  const maxNeckZoneY = Math.min(cropH, Math.round(Math.max(throatMaxY + 34, cropH * 0.42)));

  for (let y = 0; y < maxNeckZoneY; y += 1) {
    for (let x = 0; x < srcW; x += 1) {
      const dxNorm = (x - cx) / throatHalfW;
      const curveY =
        Math.abs(dxNorm) <= 1
          ? throatMaxY * Math.sqrt(Math.max(0, 1 - dxNorm * dxNorm))
          : 0;

      const idx = (y * srcW + x) * 4;
      if (y < curveY - 4) {
        data[idx + 3] = 0;
        continue;
      }

      if (y < curveY + 12) {
        const blend = (y - (curveY - 4)) / 16;
        data[idx + 3] = Math.round(data[idx + 3] * Math.max(0, Math.min(1, blend)));
      }

      // Gently suppress warm neck skin tones inside center collar region above sternum
      if (!hasTransparentCorners && Math.abs(x - cx) < srcW * 0.22 && y < cropH * 0.40 && data[idx + 3] > 0) {
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const isWarmSkin =
          r > 132 &&
          g > 85 &&
          b > 60 &&
          r > g + 8 &&
          g > b - 10 &&
          r - b > 24 &&
          r - b < 118 &&
          r - g < 68;
        if (isWarmSkin) {
          data[idx + 3] = 0;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

export interface PrintSheetCell {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PrintSheetLayout {
  sheetW: number;
  sheetH: number;
  cols: number;
  rows: number;
  rotated: boolean;
  positions: PrintSheetCell[];
}

export const PX_PER_CM_300DPI = 300 / 2.54;

/**
 * Arranges as many copies of the target ID photo as fit cleanly on a 4R sheet (6x4 in @ 300 DPI = 1800x1200 px).
 */
export function computePrintSheetGrid(
  photoW: number,
  photoH: number,
  sheetW = 1800,
  sheetH = 1200,
  gapPx = 36,
  marginPx = 48,
  physicalWidthCm?: number,
  physicalHeightCm?: number
): PrintSheetLayout {
  // True physical 300 DPI: 1 cm = 118.110236 px => 4x6 cm = 472x709 px, 3x4 cm = 354x472 px
  const physicalScale = photoW > 750 ? 0.5 : 0.56;
  const cellW =
    physicalWidthCm && physicalWidthCm > 0
      ? Math.round(physicalWidthCm * PX_PER_CM_300DPI)
      : Math.round(photoW * physicalScale);
  const cellH =
    physicalHeightCm && physicalHeightCm > 0
      ? Math.round(physicalHeightCm * PX_PER_CM_300DPI)
      : Math.round(photoH * physicalScale);

  const usableW = Math.max(100, sheetW - marginPx * 2);
  const usableH = Math.max(100, sheetH - marginPx * 2);

  const calc = (w: number, h: number) => {
    const cols = Math.max(1, Math.floor((usableW + gapPx) / (w + gapPx)));
    const rows = Math.max(1, Math.floor((usableH + gapPx) / (h + gapPx)));
    return { cols, rows, count: cols * rows };
  };

  const upright = calc(cellW, cellH);
  const rotatedCalc = calc(cellH, cellW);

  const useRotated = rotatedCalc.count > upright.count;
  const cols = useRotated ? rotatedCalc.cols : upright.cols;
  const rows = useRotated ? rotatedCalc.rows : upright.rows;
  const finalW = useRotated ? cellH : cellW;
  const finalH = useRotated ? cellW : cellH;

  const totalGridW = cols * finalW + (cols - 1) * gapPx;
  const totalGridH = rows * finalH + (rows - 1) * gapPx;
  const startX = Math.round((sheetW - totalGridW) / 2);
  const startY = Math.round((sheetH - totalGridH) / 2);

  const positions: PrintSheetCell[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      positions.push({
        x: startX + c * (finalW + gapPx),
        y: startY + r * (finalH + gapPx),
        w: finalW,
        h: finalH,
      });
    }
  }

  return {
    sheetW,
    sheetH,
    cols,
    rows,
    rotated: useRotated,
    positions,
  };
}

/**
 * Arranges exactly 8 copies of the chosen ID photo at true physical cm dimensions
 * on an A4 portrait print sheet (21 x 29.7 cm @ 300 DPI = 2480 x 3508 px) so home/shop printers
 * never stretch 4x6 photos oversized across the paper.
 */
export function computePrintSheet8Grid(
  physicalWidthCm: number,
  physicalHeightCm: number,
  sheetW = 2480,
  sheetH = 3508,
  gapPx = 44,
  marginPx = 60
): PrintSheetLayout {
  const cellW = Math.max(120, Math.round(physicalWidthCm * PX_PER_CM_300DPI));
  const cellH = Math.max(120, Math.round(physicalHeightCm * PX_PER_CM_300DPI));
  const usableW = Math.max(200, sheetW - marginPx * 2);
  const usableH = Math.max(200, sheetH - marginPx * 2);

  const candidates: Array<{ cols: number; rows: number; rotated: boolean; w: number; h: number }> = [
    { cols: 4, rows: 2, rotated: false, w: cellW, h: cellH },
    { cols: 2, rows: 4, rotated: false, w: cellW, h: cellH },
    { cols: 4, rows: 2, rotated: true, w: cellH, h: cellW },
    { cols: 2, rows: 4, rotated: true, w: cellH, h: cellW },
  ];

  const chosen =
    candidates.find(
      (c) =>
        c.cols * c.w + (c.cols - 1) * gapPx <= usableW &&
        c.rows * c.h + (c.rows - 1) * gapPx <= usableH
    ) ?? candidates[1];

  const totalGridW = chosen.cols * chosen.w + (chosen.cols - 1) * gapPx;
  const totalGridH = chosen.rows * chosen.h + (chosen.rows - 1) * gapPx;
  const startX = Math.max(16, Math.round((sheetW - totalGridW) / 2));
  const startY = Math.max(marginPx, Math.round((sheetH - totalGridH) / 2));

  const positions: PrintSheetCell[] = [];
  for (let r = 0; r < chosen.rows; r += 1) {
    for (let c = 0; c < chosen.cols; c += 1) {
      positions.push({
        x: startX + c * (chosen.w + gapPx),
        y: startY + r * (chosen.h + gapPx),
        w: chosen.w,
        h: chosen.h,
      });
    }
  }

  return {
    sheetW,
    sheetH,
    cols: chosen.cols,
    rows: chosen.rows,
    rotated: chosen.rotated,
    positions,
  };
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function adjustHexBrightness(hex: string, delta: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = clampByte(parseInt(full.slice(0, 2), 16) + delta);
  const g = clampByte(parseInt(full.slice(2, 4), 16) + delta);
  const b = clampByte(parseInt(full.slice(4, 6), 16) + delta);
  return `rgb(${r}, ${g}, ${b})`;
}

export function drawBackgroundWithSpotlight(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  hexColor: string,
  spotlight: boolean
): void {
  if (!spotlight) {
    ctx.fillStyle = hexColor;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  const grad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.42,
    width * 0.08,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.78
  );
  grad.addColorStop(0, adjustHexBrightness(hexColor, 34));
  grad.addColorStop(0.58, hexColor);
  grad.addColorStop(1, adjustHexBrightness(hexColor, -34));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Renders crisp studio formal collar / blazer vector graphics aligned to the lower shoulder zone.
 */
export function drawAttireOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  attireId: AttirePresetId,
  verticalOffsetPx = 0,
  horizontalOffsetPx = 0
): void {
  if (attireId === 'none') return;

  ctx.save();
  ctx.translate(horizontalOffsetPx, verticalOffsetPx);

  const cx = width * 0.5;
  const shoulderTop = height * 0.725;
  const neckCenterY = height * 0.745;
  const bottomY = height + 40;

  if (attireId === 'white-shirt' || attireId === 'sky-shirt' || attireId === 'student-uniform') {
    const shirtFill = attireId === 'sky-shirt' ? '#dbeafe' : '#f8fafc';
    const collarBorder = attireId === 'sky-shirt' ? '#93c5fd' : '#cbd5e1';

    ctx.fillStyle = shirtFill;
    ctx.beginPath();
    ctx.moveTo(cx - width * 0.14, shoulderTop - height * 0.01);
    ctx.quadraticCurveTo(cx - width * 0.36, shoulderTop + height * 0.04, -24, height * 0.88);
    ctx.lineTo(-24, bottomY);
    ctx.lineTo(width + 24, bottomY);
    ctx.lineTo(width + 24, height * 0.88);
    ctx.quadraticCurveTo(cx + width * 0.36, shoulderTop + height * 0.04, cx + width * 0.14, shoulderTop - height * 0.01);
    ctx.quadraticCurveTo(cx, neckCenterY + height * 0.06, cx - width * 0.14, shoulderTop - height * 0.01);
    ctx.closePath();
    ctx.fill();

    // Subtle placket & button dots
    ctx.strokeStyle = collarBorder;
    ctx.lineWidth = Math.max(2, width * 0.004);
    ctx.beginPath();
    ctx.moveTo(cx, neckCenterY + height * 0.045);
    ctx.lineTo(cx, bottomY);
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    for (const btnY of [0.83, 0.90, 0.96]) {
      ctx.beginPath();
      ctx.arc(cx, height * btnY, Math.max(3, width * 0.006), 0, Math.PI * 2);
      ctx.fill();
    }

    // Student uniform left pocket & school badge
    if (attireId === 'student-uniform') {
      const px = cx + width * 0.155;
      const py = height * 0.845;
      const pw = width * 0.11;
      const ph = height * 0.09;
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = Math.max(1.5, width * 0.0028);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(px, py, pw, ph, Math.max(4, width * 0.008));
      ctx.fill();
      ctx.stroke();

      // Blue & gold Khmer student crest stripe
      ctx.fillStyle = '#1d4ed8';
      ctx.fillRect(px + pw * 0.18, py + ph * 0.2, pw * 0.64, ph * 0.22);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(px + pw * 0.18, py + ph * 0.45, pw * 0.64, ph * 0.14);
    }

    // Collar wings
    ctx.fillStyle = attireId === 'sky-shirt' ? '#eff6ff' : '#ffffff';
    ctx.strokeStyle = collarBorder;
    ctx.beginPath();
    ctx.moveTo(cx - width * 0.135, shoulderTop - height * 0.015);
    ctx.lineTo(cx, neckCenterY + height * 0.048);
    ctx.lineTo(cx - width * 0.16, neckCenterY + height * 0.085);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx + width * 0.135, shoulderTop - height * 0.015);
    ctx.lineTo(cx, neckCenterY + height * 0.048);
    ctx.lineTo(cx + width * 0.16, neckCenterY + height * 0.085);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
    return;
  }

  if (attireId === 'academic-gown') {
    // Black graduation gown with royal blue & gold academic stole
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(cx - width * 0.16, shoulderTop - height * 0.01);
    ctx.quadraticCurveTo(cx - width * 0.4, shoulderTop + height * 0.04, -24, height * 0.89);
    ctx.lineTo(-24, bottomY);
    ctx.lineTo(width + 24, bottomY);
    ctx.lineTo(width + 24, height * 0.89);
    ctx.quadraticCurveTo(cx + width * 0.4, shoulderTop + height * 0.04, cx + width * 0.16, shoulderTop - height * 0.01);
    ctx.lineTo(cx, height * 0.94);
    ctx.closePath();
    ctx.fill();

    // Crisp white collar peek inside gown
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(cx - width * 0.105, shoulderTop);
    ctx.lineTo(cx, height * 0.88);
    ctx.lineTo(cx + width * 0.105, shoulderTop);
    ctx.closePath();
    ctx.fill();

    // Academic stole V-bands (gold trim + royal blue satin)
    const drawStoleSide = (dir: -1 | 1) => {
      ctx.fillStyle = '#1d4ed8';
      ctx.beginPath();
      ctx.moveTo(cx + dir * width * 0.105, shoulderTop - height * 0.005);
      ctx.lineTo(cx + dir * width * 0.195, shoulderTop + height * 0.015);
      ctx.lineTo(cx + dir * width * 0.07, bottomY);
      ctx.lineTo(cx + dir * width * 0.005, bottomY);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = Math.max(2.5, width * 0.0055);
      ctx.beginPath();
      ctx.moveTo(cx + dir * width * 0.105, shoulderTop - height * 0.005);
      ctx.lineTo(cx + dir * width * 0.005, bottomY);
      ctx.stroke();
    };
    drawStoleSide(-1);
    drawStoleSide(1);

    ctx.restore();
    return;
  }

  const jacketColor =
    attireId === 'navy-suit'
      ? '#172554'
      : attireId === 'emerald-blazer'
      ? '#064e3b'
      : attireId === 'burgundy-vest'
      ? '#334155'
      : '#111827';
  const jacketLapel =
    attireId === 'navy-suit'
      ? '#1e3a8a'
      : attireId === 'emerald-blazer'
      ? '#047857'
      : attireId === 'burgundy-vest'
      ? '#475569'
      : '#1f2937';

  // Suit jacket torso + shoulders
  ctx.fillStyle = jacketColor;
  ctx.beginPath();
  ctx.moveTo(cx - width * 0.15, shoulderTop);
  ctx.quadraticCurveTo(cx - width * 0.38, shoulderTop + height * 0.045, -24, height * 0.89);
  ctx.lineTo(-24, bottomY);
  ctx.lineTo(width + 24, bottomY);
  ctx.lineTo(width + 24, height * 0.89);
  ctx.quadraticCurveTo(cx + width * 0.38, shoulderTop + height * 0.045, cx + width * 0.15, shoulderTop);
  ctx.lineTo(cx, height * 0.94);
  ctx.closePath();
  ctx.fill();

  // Inner crisp white dress shirt V
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(cx - width * 0.125, shoulderTop - height * 0.005);
  ctx.lineTo(cx, height * 0.94);
  ctx.lineTo(cx + width * 0.125, shoulderTop - height * 0.005);
  ctx.quadraticCurveTo(cx, neckCenterY + height * 0.045, cx - width * 0.125, shoulderTop - height * 0.005);
  ctx.closePath();
  ctx.fill();

  // Tie
  const tieColor =
    attireId === 'navy-suit'
      ? '#991b1b'
      : attireId === 'emerald-blazer'
      ? '#0f172a'
      : attireId === 'burgundy-vest'
      ? '#b45309'
      : '#1e3a8a';
  ctx.fillStyle = tieColor;
  ctx.beginPath();
  ctx.moveTo(cx - width * 0.028, neckCenterY + height * 0.036);
  ctx.lineTo(cx + width * 0.028, neckCenterY + height * 0.036);
  ctx.lineTo(cx + width * 0.018, neckCenterY + height * 0.072);
  ctx.lineTo(cx + width * 0.038, height * 0.94);
  ctx.lineTo(cx - width * 0.038, height * 0.94);
  ctx.lineTo(cx - width * 0.018, neckCenterY + height * 0.072);
  ctx.closePath();
  ctx.fill();

  // Tie knot highlight
  ctx.fillStyle = adjustHexBrightness(tieColor, 20);
  ctx.beginPath();
  ctx.moveTo(cx - width * 0.03, neckCenterY + height * 0.036);
  ctx.lineTo(cx + width * 0.03, neckCenterY + height * 0.036);
  ctx.lineTo(cx + width * 0.018, neckCenterY + height * 0.074);
  ctx.lineTo(cx - width * 0.018, neckCenterY + height * 0.074);
  ctx.closePath();
  ctx.fill();

  // White shirt collar flaps
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = Math.max(1.5, width * 0.003);
  ctx.beginPath();
  ctx.moveTo(cx - width * 0.125, shoulderTop - height * 0.005);
  ctx.lineTo(cx - width * 0.022, neckCenterY + height * 0.042);
  ctx.lineTo(cx - width * 0.095, neckCenterY + height * 0.09);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx + width * 0.125, shoulderTop - height * 0.005);
  ctx.lineTo(cx + width * 0.022, neckCenterY + height * 0.042);
  ctx.lineTo(cx + width * 0.095, neckCenterY + height * 0.09);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Suit lapels
  ctx.fillStyle = jacketLapel;
  ctx.beginPath();
  ctx.moveTo(cx - width * 0.15, shoulderTop);
  ctx.lineTo(cx - width * 0.21, height * 0.81);
  ctx.lineTo(cx - width * 0.14, height * 0.835);
  ctx.lineTo(cx - width * 0.175, height * 0.855);
  ctx.lineTo(cx, height * 0.945);
  ctx.lineTo(cx - width * 0.115, shoulderTop + height * 0.012);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx + width * 0.15, shoulderTop);
  ctx.lineTo(cx + width * 0.21, height * 0.81);
  ctx.lineTo(cx + width * 0.14, height * 0.835);
  ctx.lineTo(cx + width * 0.175, height * 0.855);
  ctx.lineTo(cx, height * 0.945);
  ctx.lineTo(cx + width * 0.115, shoulderTop + height * 0.012);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

/**
 * Draws crisp studio eyeglasses (photographic transparent cutout or vector frame)
 * aligned to the eye region with draggable offset and scale.
 */
export function drawEyeglassesOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  glassesId: EyeglassesPresetId,
  offsetXNorm = 0,
  offsetYNorm = 0,
  scalePct = 100,
  glassesImg?: HTMLImageElement | null
): void {
  if (glassesId === 'none') return;

  const cx = width * (0.5 + offsetXNorm);
  const eyeY = height * (0.39 + offsetYNorm);
  const s = Math.max(0.65, Math.min(1.45, scalePct / 100));

  if (glassesImg && (glassesImg.naturalWidth || glassesImg.width) > 0) {
    const imgW = glassesImg.naturalWidth || glassesImg.width;
    const imgH = glassesImg.naturalHeight || glassesImg.height;
    const drawW = width * 0.44 * s;
    const drawH = (drawW / imgW) * imgH;
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.18)';
    ctx.shadowBlur = Math.max(2, width * 0.005);
    ctx.shadowOffsetY = Math.max(1, height * 0.002);
    ctx.drawImage(glassesImg, cx - drawW / 2, eyeY - drawH / 2, drawW, drawH);
    ctx.restore();
    return;
  }

  const lensW = width * 0.145 * s;
  const lensH = height * 0.075 * s;
  const bridgeGap = width * 0.048 * s;
  const leftCx = cx - bridgeGap / 2 - lensW / 2;
  const rightCx = cx + bridgeGap / 2 + lensW / 2;

  type VectorGlassesId =
    | 'classic-black'
    | 'gold-round'
    | 'rimless-modern'
    | 'tortoise-scholar'
    | 'cat-eye-navy';

  const styles: Record<
    VectorGlassesId,
    { stroke: string; lineW: number; roundness: number; fill: string }
  > = {
    'classic-black': {
      stroke: '#111827',
      lineW: Math.max(4, width * 0.009 * s),
      roundness: Math.min(lensW, lensH) * 0.28,
      fill: 'rgba(226, 232, 240, 0.14)',
    },
    'gold-round': {
      stroke: '#d97706',
      lineW: Math.max(2.6, width * 0.0052 * s),
      roundness: Math.min(lensW, lensH) * 0.5,
      fill: 'rgba(254, 243, 199, 0.11)',
    },
    'rimless-modern': {
      stroke: '#94a3b8',
      lineW: Math.max(1.8, width * 0.0032 * s),
      roundness: Math.min(lensW, lensH) * 0.22,
      fill: 'rgba(241, 245, 249, 0.16)',
    },
    'tortoise-scholar': {
      stroke: '#78350f',
      lineW: Math.max(4.2, width * 0.0092 * s),
      roundness: Math.min(lensW, lensH) * 0.36,
      fill: 'rgba(254, 249, 195, 0.10)',
    },
    'cat-eye-navy': {
      stroke: '#1e3a8a',
      lineW: Math.max(3.8, width * 0.0082 * s),
      roundness: Math.min(lensW, lensH) * 0.32,
      fill: 'rgba(219, 234, 254, 0.14)',
    },
  };

  const cfg = styles[glassesId as VectorGlassesId] ?? styles['classic-black'];

  ctx.save();
  ctx.strokeStyle = cfg.stroke;
  ctx.lineWidth = cfg.lineW;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
  ctx.shadowBlur = Math.max(2, width * 0.005);
  ctx.shadowOffsetY = Math.max(1, height * 0.002);

  // Left & Right lenses
  for (const [lx, isRight] of [
    [leftCx, false],
    [rightCx, true],
  ] as const) {
    const x0 = lx - lensW / 2;
    const y0 = eyeY - lensH / 2;

    ctx.fillStyle = cfg.fill;
    ctx.beginPath();
    if (glassesId === 'gold-round') {
      ctx.ellipse(lx, eyeY, lensW * 0.48, lensH * 0.54, 0, 0, Math.PI * 2);
    } else if (glassesId === 'cat-eye-navy') {
      const lift = lensH * 0.18;
      if (!isRight) {
        ctx.moveTo(x0, y0 - lift);
        ctx.lineTo(x0 + lensW, y0 + lift * 0.3);
        ctx.quadraticCurveTo(x0 + lensW, y0 + lensH, x0 + lensW * 0.5, y0 + lensH);
        ctx.quadraticCurveTo(x0, y0 + lensH, x0, y0 - lift);
      } else {
        ctx.moveTo(x0, y0 + lift * 0.3);
        ctx.lineTo(x0 + lensW, y0 - lift);
        ctx.quadraticCurveTo(x0 + lensW, y0 + lensH, x0 + lensW * 0.5, y0 + lensH);
        ctx.quadraticCurveTo(x0, y0 + lensH, x0, y0 + lift * 0.3);
      }
      ctx.closePath();
    } else {
      ctx.roundRect(x0, y0, lensW, lensH, cfg.roundness);
    }
    ctx.fill();
    ctx.stroke();

    // Subtle glass sheen highlight
    ctx.save();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.lineWidth = Math.max(1.2, width * 0.0022 * s);
    ctx.beginPath();
    ctx.moveTo(x0 + lensW * 0.18, y0 + lensH * 0.36);
    ctx.lineTo(x0 + lensW * 0.36, y0 + lensH * 0.18);
    ctx.stroke();
    ctx.restore();
  }

  // Nose bridge arc
  ctx.beginPath();
  ctx.moveTo(leftCx + lensW / 2 - cfg.lineW * 0.2, eyeY - lensH * 0.1);
  ctx.quadraticCurveTo(cx, eyeY - lensH * 0.28, rightCx - lensW / 2 + cfg.lineW * 0.2, eyeY - lensH * 0.1);
  ctx.stroke();

  // Short temple arms toward ears
  const templeLen = width * 0.052 * s;
  ctx.beginPath();
  ctx.moveTo(leftCx - lensW / 2, eyeY - lensH * 0.15);
  ctx.lineTo(leftCx - lensW / 2 - templeLen, eyeY - lensH * 0.24);
  ctx.moveTo(rightCx + lensW / 2, eyeY - lensH * 0.15);
  ctx.lineTo(rightCx + lensW / 2 + templeLen, eyeY - lensH * 0.24);
  ctx.stroke();

  ctx.restore();
}

export function drawFrameOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  frameId: FramePresetId
): void {
  if (frameId === 'none') return;

  ctx.save();
  const unit = Math.min(width, height);

  if (frameId === 'thin-white') {
    const border = Math.max(8, Math.round(unit * 0.025));
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = border * 2;
    ctx.strokeRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.14)';
    ctx.lineWidth = Math.max(1.5, unit * 0.003);
    ctx.strokeRect(border, border, width - border * 2, height - border * 2);
  } else if (frameId === 'classic-double') {
    const outer = Math.max(10, Math.round(unit * 0.032));
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = outer * 2;
    ctx.strokeRect(0, 0, width, height);

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = Math.max(2, unit * 0.006);
    ctx.strokeRect(outer * 1.15, outer * 1.15, width - outer * 2.3, height - outer * 2.3);

    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = Math.max(1.5, unit * 0.003);
    ctx.strokeRect(outer * 1.5, outer * 1.5, width - outer * 3, height - outer * 3);
  } else if (frameId === 'rounded') {
    const pad = Math.max(10, Math.round(unit * 0.025));
    const r = Math.round(unit * 0.08);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.moveTo(pad + r, pad);
    ctx.arcTo(width - pad, pad, width - pad, height - pad, r);
    ctx.arcTo(width - pad, height - pad, pad, height - pad, r);
    ctx.arcTo(pad, height - pad, pad, pad, r);
    ctx.arcTo(pad, pad, width - pad, pad, r);
    ctx.closePath();
    ctx.fill('evenodd');
  } else if (frameId === 'studio-card') {
    const side = Math.round(unit * 0.032);
    const bottom = Math.round(height * 0.095);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, side);
    ctx.fillRect(0, 0, side, height);
    ctx.fillRect(width - side, 0, side, height);
    ctx.fillRect(0, height - bottom, width, bottom);

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.12)';
    ctx.lineWidth = Math.max(1.5, unit * 0.003);
    ctx.strokeRect(side, side, width - side * 2, height - side - bottom);
  }

  ctx.restore();
}

/**
 * Returns the photorealistic studio sample portrait URL so users can immediately preview
 * 4x6 ID styling, outfits, hairstyles, and glasses without cartoon drawings.
 */
export function createDemoPortraitDataUrl(): string {
  return DEFAULT_SAMPLE_PORTRAIT_URL;
}
