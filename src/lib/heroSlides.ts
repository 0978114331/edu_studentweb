export type HeroSlideMediaType = 'image' | 'video';

export interface HeroSlideItem {
  id: string;
  mediaType: HeroSlideMediaType;
  mediaUrl: string;
  posterUrl?: string;
  titleEn?: string;
  titleKm?: string;
  subtitleEn?: string;
  subtitleKm?: string;
  linkUrl?: string;
  durationSeconds: number;
  enabled: boolean;
  createdAt: string;
}

export const HERO_SLIDE_RECOMMENDED_WIDTH = 1180;
export const HERO_SLIDE_RECOMMENDED_HEIGHT = 560;
export const HERO_SLIDE_IMAGE_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const HERO_SLIDE_VIDEO_MAX_BYTES = 20 * 1024 * 1024; // 20 MB
export const HERO_SLIDE_VIDEO_IDEAL_BYTES = 10 * 1024 * 1024; // 10 MB
export const HERO_SLIDE_VIDEO_MIN_SECONDS = 10;
export const HERO_SLIDE_VIDEO_MAX_SECONDS = 15;
export const HERO_SLIDE_IMAGE_DEFAULT_SECONDS = 6;
export const HERO_SLIDE_IMAGE_MIN_SECONDS = 2;
export const HERO_SLIDE_IMAGE_MAX_SECONDS = 30;

export const HERO_SLIDE_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const HERO_SLIDE_VIDEO_MIMES = ['video/mp4'] as const;
export const HERO_SLIDE_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'] as const;
export const HERO_SLIDE_VIDEO_EXTS = ['.mp4'] as const;

export const HERO_SLIDES_LS_KEY = 'edu_hero_slides_v1';

export const DEFAULT_HERO_SLIDES: HeroSlideItem[] = [
  {
    id: 'default-edu-tech-slide',
    mediaType: 'image',
    mediaUrl: '/assets/aistudio/image_f1d7f28c.png',
    titleEn: 'EDU Technology Innovation',
    titleKm: 'បច្ចេកវិទ្យាអប់រំ EDU Technology',
    subtitleEn: 'AI Tutor, Study Tools & 4×6 Photo Studio',
    subtitleKm: 'ជំនួយការ AI ឧបករណ៍សិក្សា និងស្ទូឌីយោរូបថត 4×6',
    linkUrl: '/toolai',
    durationSeconds: 6,
    enabled: true,
    createdAt: '2026-12-01T00:00:00.000Z',
  },
  {
    id: 'default-edu-study-slide',
    mediaType: 'image',
    mediaUrl: '/assets/aistudio/image_2ab57d82.png',
    titleEn: 'Learn Smarter Every Day',
    titleKm: 'រៀនបានឆ្លាត និងងាយស្រួលជារៀងរាល់ថ្ងៃ',
    subtitleEn: 'Math, English, Coding & Voice Reports in Khmer & EN',
    subtitleKm: 'គណិត អង់គ្លេស កូដ និងរបាយការណ៍សំឡេង ខ្មែរ & អង់គ្លេស',
    linkUrl: '/courses',
    durationSeconds: 6,
    enabled: true,
    createdAt: '2026-12-01T00:00:00.000Z',
  },
];

export interface HeroMediaValidationResult {
  ok: boolean;
  mediaType?: HeroSlideMediaType;
  errorKm?: string;
  errorEn?: string;
  warningsKm: string[];
  warningsEn: string[];
}

export function formatMegabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? mb.toFixed(1) : mb.toFixed(2);
}

export function getFileExtension(fileName: string): string {
  const clean = (fileName || '').trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx) : '';
}

export function inferMediaTypeFromDescriptor(
  mimeType: string,
  fileName: string
): HeroSlideMediaType | null {
  const mime = (mimeType || '').trim().toLowerCase();
  const ext = getFileExtension(fileName);

  if (
    HERO_SLIDE_IMAGE_MIMES.includes(mime as (typeof HERO_SLIDE_IMAGE_MIMES)[number]) ||
    HERO_SLIDE_IMAGE_EXTS.includes(ext as (typeof HERO_SLIDE_IMAGE_EXTS)[number])
  ) {
    // Reject obvious mismatch like image/svg+xml or .gif
    if (mime && !mime.startsWith('image/')) return null;
    if (mime === 'image/gif' || mime === 'image/svg+xml' || mime === 'image/bmp') return null;
    if (ext && !HERO_SLIDE_IMAGE_EXTS.includes(ext as (typeof HERO_SLIDE_IMAGE_EXTS)[number])) {
      return null;
    }
    return 'image';
  }

  if (
    HERO_SLIDE_VIDEO_MIMES.includes(mime as (typeof HERO_SLIDE_VIDEO_MIMES)[number]) ||
    HERO_SLIDE_VIDEO_EXTS.includes(ext as (typeof HERO_SLIDE_VIDEO_EXTS)[number])
  ) {
    if (mime && mime !== 'video/mp4' && mime !== 'application/octet-stream') return null;
    if (ext && ext !== '.mp4') return null;
    return 'video';
  }

  return null;
}

export function validateHeroMediaDescriptor(params: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  expectedKind?: 'any' | HeroSlideMediaType;
}): HeroMediaValidationResult {
  const { fileName, mimeType, sizeBytes, expectedKind = 'any' } = params;
  const warningsKm: string[] = [];
  const warningsEn: string[] = [];

  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return {
      ok: false,
      errorKm: 'ឯកសារទទេ ឬមិនអាចអានបានទេ។ សូមជ្រើសរើសឯកសារថ្មី។',
      errorEn: 'File is empty or unreadable. Please choose another file.',
      warningsKm,
      warningsEn,
    };
  }

  const detected = inferMediaTypeFromDescriptor(mimeType, fileName);

  if (expectedKind === 'image') {
    if (detected !== 'image') {
      return {
        ok: false,
        errorKm:
          'ទម្រង់រូបភាពមិនត្រឹមត្រូវទេ។ សូមប្រើតែរូបភាព JPG, PNG ឬ WebP ប៉ុណ្ណោះ (ណែនាំ 1180 × 560 px)។',
        errorEn: 'Unsupported image format. Only JPG, PNG, and WebP are allowed (recommended 1180 × 560 px).',
        warningsKm,
        warningsEn,
      };
    }
    if (sizeBytes > HERO_SLIDE_IMAGE_MAX_BYTES) {
      const sizeStr = formatMegabytes(sizeBytes);
      return {
        ok: false,
        errorKm: `ទំហំរូបភាពធំពេក (${sizeStr} MB)។ អតិបរមាអនុញ្ញាតត្រឹម 2 MB ប៉ុណ្ណោះ (ណែនាំ 1180 × 560 px)។`,
        errorEn: `Image file is too large (${sizeStr} MB). Maximum allowed size is 2 MB.`,
        warningsKm,
        warningsEn,
      };
    }
    return { ok: true, mediaType: 'image', warningsKm, warningsEn };
  }

  if (expectedKind === 'video') {
    if (detected !== 'video') {
      return {
        ok: false,
        errorKm:
          'ទម្រង់វីដេអូមិនត្រឹមត្រូវទេ។ សូមប្រើតែវីដេអូ MP4 (H.264) ប៉ុណ្ណោះ (ណែនាំ 1180 × 560 px)។',
        errorEn: 'Unsupported video format. Only MP4 (H.264) videos are allowed.',
        warningsKm,
        warningsEn,
      };
    }
    if (sizeBytes > HERO_SLIDE_VIDEO_MAX_BYTES) {
      const sizeStr = formatMegabytes(sizeBytes);
      return {
        ok: false,
        errorKm: `ទំហំវីដេអូធំពេក (${sizeStr} MB)។ អតិបរមាអនុញ្ញាតត្រឹម 20 MB ប៉ុណ្ណោះ (ល្អបំផុតក្រោម 10 MB)។`,
        errorEn: `Video file is too large (${sizeStr} MB). Maximum allowed size is 20 MB.`,
        warningsKm,
        warningsEn,
      };
    }
    if (sizeBytes > HERO_SLIDE_VIDEO_IDEAL_BYTES) {
      const sizeStr = formatMegabytes(sizeBytes);
      warningsKm.push(`ទំហំវីដេអូ ${sizeStr} MB — គួរប្រើក្រោម 10 MB ដើម្បីផ្ទុកលឿនលើទូរស័ព្ទ។`);
      warningsEn.push(`Video is ${sizeStr} MB — keeping it under 10 MB loads faster for visitors.`);
    }
    return { ok: true, mediaType: 'video', warningsKm, warningsEn };
  }

  // expectedKind === 'any'
  if (!detected) {
    return {
      ok: false,
      errorKm:
        'ប្រភេទឯកសារមិនត្រឹមត្រូវទេ។ សូមប្រើរូបភាព (JPG, PNG, WebP អតិបរមា 2 MB) ឬវីដេអូ MP4 (H.264 អតិបរមា 20 MB)។',
      errorEn:
        'Unsupported file type. Use JPG/PNG/WebP images (max 2 MB) or MP4 (H.264) videos (max 20 MB).',
      warningsKm,
      warningsEn,
    };
  }

  return validateHeroMediaDescriptor({
    fileName,
    mimeType,
    sizeBytes,
    expectedKind: detected,
  });
}

function bytesContainAscii(bytes: Uint8Array, token: string): boolean {
  if (bytes.length < token.length) return false;
  const target = Array.from(token).map((ch) => ch.charCodeAt(0));
  for (let i = 0; i <= bytes.length - target.length; i++) {
    let matched = true;
    for (let j = 0; j < target.length; j++) {
      if (bytes[i + j] !== target[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

export function validateHeroMediaMagicBytes(
  bytes: Uint8Array,
  mediaType: HeroSlideMediaType
): { ok: boolean; errorKm?: string; errorEn?: string } {
  if (!bytes || bytes.length < 12) {
    return {
      ok: false,
      errorKm: 'ឯកសារមិនពេញលេញ ឬខូចទ្រង់ទ្រាយ។',
      errorEn: 'File header is incomplete or corrupted.',
    };
  }

  if (mediaType === 'image') {
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isPng =
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a;
    const isWebp =
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50;

    if (!isJpeg && !isPng && !isWebp) {
      return {
        ok: false,
        errorKm: 'ខ្លឹមសារឯកសារមិនមែនជារូបភាព JPG, PNG ឬ WebP ពិតប្រាកដទេ។',
        errorEn: 'File contents do not match a valid JPG, PNG, or WebP image.',
      };
    }
    return { ok: true };
  }

  // MP4 ISO BMFF starts with size (4 bytes) + "ftyp" (bytes 4..7)
  const hasFtyp =
    bytes[4] === 0x66 && // f
    bytes[5] === 0x74 && // t
    bytes[6] === 0x79 && // y
    bytes[7] === 0x70; // p

  if (!hasFtyp) {
    return {
      ok: false,
      errorKm: 'ឯកសារនេះមិនមែនជា MP4 ត្រឹមត្រូវទេ។ សូមផ្ទុកវីដេអូ MP4 (H.264) ពិតប្រាកដ។',
      errorEn: 'File is not a valid MP4 container. Please upload an MP4 (H.264) video.',
    };
  }

  // If the scanned header exposes non-H.264 video codecs without AVC/H.264, reject clearly
  const headerSlice = bytes.subarray(0, Math.min(bytes.length, 65536));
  const hasAvc = bytesContainAscii(headerSlice, 'avc1') || bytesContainAscii(headerSlice, 'avc3');
  const hasIncompatibleCodec =
    bytesContainAscii(headerSlice, 'hvc1') ||
    bytesContainAscii(headerSlice, 'hev1') ||
    bytesContainAscii(headerSlice, 'vp09') ||
    bytesContainAscii(headerSlice, 'vp08') ||
    bytesContainAscii(headerSlice, 'av01');

  if (hasIncompatibleCodec && !hasAvc) {
    return {
      ok: false,
      errorKm:
        'កូដិចវីដេអូមិនមែន H.264 ទេ។ សូមបម្លែងវីដេអូទៅជា MP4 (H.264) ដើម្បីអាចចាក់បានគ្រប់ឧបករណ៍។',
      errorEn: 'Video codec is not H.264. Please encode as MP4 (H.264).',
    };
  }

  return { ok: true };
}

export function clampImageDurationSeconds(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return HERO_SLIDE_IMAGE_DEFAULT_SECONDS;
  return Math.min(
    HERO_SLIDE_IMAGE_MAX_SECONDS,
    Math.max(HERO_SLIDE_IMAGE_MIN_SECONDS, Math.round(num))
  );
}

export function extractUrlFromHtmlOrText(rawInput: string | null | undefined): string {
  if (!rawInput || typeof rawInput !== 'string') return '';
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  // Support copied/dragged HTML <img> snippets
  const imgSrcMatch = trimmed.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgSrcMatch?.[1]) {
    return imgSrcMatch[1].trim();
  }

  // Support text/uri-list (multi-line comments starting with #)
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  let candidate = (lines[0] || trimmed).trim();
  if (
    (candidate.startsWith('"') && candidate.endsWith('"')) ||
    (candidate.startsWith("'") && candidate.endsWith("'")) ||
    (candidate.startsWith('<') && candidate.endsWith('>'))
  ) {
    candidate = candidate.slice(1, -1).trim();
  }
  return candidate;
}

export function normalizeExternalShareMediaUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();

    // Google Drive share link -> direct view stream URL
    if (host === 'drive.google.com') {
      const fileIdMatch = parsed.pathname.match(/^\/file\/d\/([^/]+)/);
      const queryId = parsed.searchParams.get('id');
      const fileId = fileIdMatch?.[1] || queryId;
      if (fileId && !parsed.pathname.startsWith('/uc')) {
        return `https://drive.google.com/uc?export=view&id=${encodeURIComponent(fileId)}`;
      }
    }

    // Dropbox share link -> raw direct stream URL
    if (host === 'www.dropbox.com' || host === 'dropbox.com') {
      parsed.searchParams.delete('dl');
      parsed.searchParams.set('raw', '1');
      return parsed.toString();
    }

    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function sanitizeHeroMediaUrl(
  rawUrl: string | null | undefined,
  options: { allowDataImage?: boolean } = { allowDataImage: true }
): string {
  const trimmed = extractUrlFromHtmlOrText(rawUrl);
  if (!trimmed) return '';
  // Explicitly block large raw data:video/* base64 strings from entering database/CMS state
  if (/^data:video\//i.test(trimmed)) return '';
  if (/^data:image\/(?:jpeg|jpg|png|webp|gif|avif);base64,/i.test(trimmed)) {
    return options.allowDataImage !== false ? trimmed : '';
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const normalized = normalizeExternalShareMediaUrl(trimmed);
    const parsed = new URL(normalized);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function isExternalHttpMediaUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  return /^https?:\/\//i.test(rawUrl.trim());
}

export function normalizeHeroSlide(raw: Partial<HeroSlideItem>, fallbackIndex = 0): HeroSlideItem | null {
  const mediaUrl = sanitizeHeroMediaUrl(typeof raw.mediaUrl === 'string' ? raw.mediaUrl : '', {
    allowDataImage: true,
  });
  if (!mediaUrl) return null;

  const inferredVideo =
    raw.mediaType === 'video' ||
    /\.mp4(?:[?#].*)?$/i.test(mediaUrl);

  const mediaType: HeroSlideMediaType = raw.mediaType === 'image' ? 'image' : inferredVideo ? 'video' : 'image';
  const rawPoster =
    mediaType === 'video' && typeof raw.posterUrl === 'string'
      ? sanitizeHeroMediaUrl(raw.posterUrl, { allowDataImage: true })
      : '';
  const posterUrl = rawPoster || undefined;

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `slide-${Date.now()}-${fallbackIndex}`,
    mediaType,
    mediaUrl,
    posterUrl,
    titleEn: typeof raw.titleEn === 'string' ? raw.titleEn.trim() : '',
    titleKm: typeof raw.titleKm === 'string' ? raw.titleKm.trim() : '',
    subtitleEn: typeof raw.subtitleEn === 'string' ? raw.subtitleEn.trim() : '',
    subtitleKm: typeof raw.subtitleKm === 'string' ? raw.subtitleKm.trim() : '',
    linkUrl: typeof raw.linkUrl === 'string' ? raw.linkUrl.trim() : '',
    durationSeconds:
      mediaType === 'video'
        ? HERO_SLIDE_VIDEO_MAX_SECONDS
        : clampImageDurationSeconds(raw.durationSeconds),
    enabled: raw.enabled !== false,
    createdAt:
      typeof raw.createdAt === 'string' && raw.createdAt.trim()
        ? raw.createdAt
        : new Date().toISOString(),
  };
}

export function parseHeroSlidesJson(rawJson: string | null | undefined): HeroSlideItem[] {
  if (!rawJson || typeof rawJson !== 'string') return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    const items: HeroSlideItem[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const normalized = normalizeHeroSlide(parsed[i] as Partial<HeroSlideItem>, i);
      if (normalized) items.push(normalized);
    }
    return items;
  } catch {
    return [];
  }
}

export function loadLocalHeroSlides(): HeroSlideItem[] {
  if (typeof window === 'undefined') return [];
  try {
    return parseHeroSlidesJson(window.localStorage.getItem(HERO_SLIDES_LS_KEY));
  } catch {
    return [];
  }
}

export function saveLocalHeroSlides(slides: HeroSlideItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HERO_SLIDES_LS_KEY, JSON.stringify(slides));
  } catch {
    // Ignore storage quota errors
  }
}

export function resolveActiveHomepageSlides(
  cmsSlidesJson: string | null | undefined,
  apiSlides?: HeroSlideItem[] | null
): HeroSlideItem[] {
  const cmsParsed = parseHeroSlidesJson(cmsSlidesJson);
  const localParsed = loadLocalHeroSlides();
  const candidate =
    cmsParsed.length > 0
      ? cmsParsed
      : Array.isArray(apiSlides) && apiSlides.length > 0
        ? apiSlides
        : localParsed;

  const active = candidate.filter((s) => s.enabled && s.mediaUrl.trim().length > 0);
  if (active.length > 0) return active;
  return DEFAULT_HERO_SLIDES;
}

export function computeEffectiveVideoMaxSeconds(videoDurationSeconds?: number | null): number {
  if (
    typeof videoDurationSeconds !== 'number' ||
    !Number.isFinite(videoDurationSeconds) ||
    videoDurationSeconds <= 0
  ) {
    return HERO_SLIDE_VIDEO_MAX_SECONDS;
  }
  return Math.min(videoDurationSeconds, HERO_SLIDE_VIDEO_MAX_SECONDS);
}

export function computeVideoProgress(params: {
  currentTime: number;
  duration?: number | null;
  maxSeconds?: number;
}): { progress: number; shouldAdvance: boolean; effectiveMax: number } {
  const maxSeconds = params.maxSeconds ?? HERO_SLIDE_VIDEO_MAX_SECONDS;
  const effectiveMax =
    typeof params.duration === 'number' &&
    Number.isFinite(params.duration) &&
    params.duration > 0
      ? Math.min(params.duration, maxSeconds)
      : maxSeconds;
  const currentTime = Math.max(0, Number.isFinite(params.currentTime) ? params.currentTime : 0);
  const progress = effectiveMax > 0 ? Math.min(1, currentTime / effectiveMax) : 0;
  const shouldAdvance = currentTime >= maxSeconds || (progress >= 0.999 && effectiveMax > 0);
  return { progress, shouldAdvance, effectiveMax };
}

/**
 * Only load/mount a video element when its slide is active or about to play (next slide near transition).
 * With reduced motion enabled, never auto-load/autoplay videos (poster image is displayed instead).
 */
export function shouldLoadVideoForSlide(params: {
  slideIndex: number;
  activeIndex: number;
  totalSlides: number;
  progress: number;
  reducedMotion: boolean;
}): boolean {
  const { slideIndex, activeIndex, totalSlides, progress, reducedMotion } = params;
  if (reducedMotion || totalSlides <= 0) return false;
  if (slideIndex === activeIndex) return true;
  if (totalSlides <= 1) return false;
  const nextIndex = (activeIndex + 1) % totalSlides;
  return slideIndex === nextIndex && progress >= 0.55;
}

export function getNextSlideIndexSkippingFailed(params: {
  currentIndex: number;
  slides: Pick<HeroSlideItem, 'id'>[];
  failedIds: Set<string>;
  step?: 1 | -1;
}): number | null {
  const { currentIndex, slides, failedIds, step = 1 } = params;
  if (slides.length === 0) return null;
  for (let offset = 1; offset <= slides.length; offset++) {
    const candidateIdx = (currentIndex + offset * step + slides.length * 2) % slides.length;
    if (!failedIds.has(slides[candidateIdx].id)) {
      return candidateIdx;
    }
  }
  return null;
}

export interface HeroScrollTransform {
  progress: number;
  scale: number;
  opacity: number;
  translateY: number;
}

/**
 * Computes smooth scroll-driven zoom/scale, parallax drift, and opacity fade for the homepage hero video.
 * Starts at exact scale 1 / opacity 1 when scrollY <= 0 so no hero text is cropped on initial load.
 */
export function computeHeroScrollTransform(params: {
  scrollY: number;
  heroHeight: number;
  maxScale?: number;
  minOpacity?: number;
  parallaxFactor?: number;
}): HeroScrollTransform {
  const safeHeight = Math.max(1, Number.isFinite(params.heroHeight) ? params.heroHeight : 1);
  const safeScrollY = Math.max(0, Number.isFinite(params.scrollY) ? params.scrollY : 0);
  const maxScale = params.maxScale ?? 1.2;
  const minOpacity = params.minOpacity ?? 0.06;
  const parallaxFactor = params.parallaxFactor ?? 0.42;

  const progress = Math.min(1, safeScrollY / safeHeight);
  const scale = 1 + (maxScale - 1) * progress;
  const opacity = Math.max(minOpacity, 1 - Math.pow(progress, 0.92) * (1 - minOpacity));
  const translateY = progress * safeHeight * parallaxFactor;

  return {
    progress,
    scale: Number(scale.toFixed(4)),
    opacity: Number(opacity.toFixed(4)),
    translateY: Number(translateY.toFixed(2)),
  };
}

export const HERO_MEDIA_CACHE_NAME = 'edu-hero-media-v1';
const HERO_CLIENT_CACHE_MAX_BYTES = 20 * 1024 * 1024;
const inFlightCacheWarmups = new Map<string, Promise<void>>();

export function isCacheableHeroMediaUrl(rawUrl: string | null | undefined): boolean {
  const safe = sanitizeHeroMediaUrl(rawUrl, { allowDataImage: false });
  if (!safe || safe.startsWith('data:') || safe.startsWith('blob:')) return false;
  if (safe.startsWith('/')) return true;
  if (typeof window !== 'undefined') {
    try {
      return new URL(safe, window.location.origin).origin === window.location.origin;
    } catch {
      return false;
    }
  }
  return false;
}

export async function warmHeroMediaCache(rawUrl: string | null | undefined): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  if (!isCacheableHeroMediaUrl(rawUrl)) return;
  const targetUrl = sanitizeHeroMediaUrl(rawUrl, { allowDataImage: false });
  if (!targetUrl) return;

  const existingTask = inFlightCacheWarmups.get(targetUrl);
  if (existingTask) return existingTask;

  const task = (async () => {
    try {
      const cache = await window.caches.open(HERO_MEDIA_CACHE_NAME);
      const cached = await cache.match(targetUrl);
      if (cached) return;
      const res = await fetch(targetUrl, { mode: 'cors', credentials: 'same-origin' });
      if (!res.ok || res.type === 'opaque') return;
      const len = Number(res.headers.get('content-length') || '0');
      if (Number.isFinite(len) && len > HERO_CLIENT_CACHE_MAX_BYTES) return;
      await cache.put(targetUrl, res.clone());
    } catch {
      // Cross-origin CDN without CORS headers or offline mode: skip silently and play directly
    } finally {
      inFlightCacheWarmups.delete(targetUrl);
    }
  })();

  inFlightCacheWarmups.set(targetUrl, task);
  return task;
}

export async function resolveCachedMediaSrc(
  rawUrl: string | null | undefined
): Promise<{ src: string; objectUrlToRevoke?: string }> {
  const fallback = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (typeof window === 'undefined' || !('caches' in window) || !isCacheableHeroMediaUrl(fallback)) {
    return { src: fallback };
  }
  const safeUrl = sanitizeHeroMediaUrl(fallback, { allowDataImage: false });
  if (!safeUrl) return { src: fallback };

  try {
    const cache = await window.caches.open(HERO_MEDIA_CACHE_NAME);
    const cached = await cache.match(safeUrl);
    if (cached && cached.ok && cached.type !== 'opaque') {
      const blob = await cached.blob();
      if (blob.size > 0 && blob.size <= HERO_CLIENT_CACHE_MAX_BYTES) {
        const objUrl = URL.createObjectURL(blob);
        return { src: objUrl, objectUrlToRevoke: objUrl };
      }
    }
  } catch {
    // Fall back to direct media URL
  }
  return { src: fallback };
}
