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

export const HERO_SLIDE_IMAGE_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const HERO_SLIDE_VIDEO_MAX_BYTES = 20 * 1024 * 1024; // 20 MB
export const HERO_SLIDE_VIDEO_IDEAL_BYTES = 10 * 1024 * 1024; // 10 MB
export const HERO_SLIDE_VIDEO_MAX_SECONDS = 15;
export const HERO_SLIDE_IMAGE_DEFAULT_SECONDS = 6;
export const HERO_SLIDE_IMAGE_MIN_SECONDS = 2;
export const HERO_SLIDE_IMAGE_MAX_SECONDS = 30;

export const HERO_SLIDE_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const HERO_SLIDE_VIDEO_MIMES = ['video/mp4'] as const;
export const HERO_SLIDE_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'] as const;
export const HERO_SLIDE_VIDEO_EXTS = ['.mp4'] as const;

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
      errorKm: 'ឯកសារទទេ ឬមិនអាចអានបានទេ។ សូមជ្រើសរើសឯកសារថ្ុី។'.replace('ថ្ុី', 'ថ្មី'),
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

  const hasFtyp =
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70;

  if (!hasFtyp) {
    return {
      ok: false,
      errorKm: 'ឯកសារនេះមិនមែនជា MP4 ត្រឹមត្រូវទេ។ សូមផ្ទុកវីដេអូ MP4 (H.264) ពិតប្រាកដ។',
      errorEn: 'File is not a valid MP4 container. Please upload an MP4 (H.264) video.',
    };
  }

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

export function sanitizeHeroMediaUrl(
  rawUrl: string | null | undefined,
  options: { allowDataImage?: boolean } = { allowDataImage: true }
): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^data:video\//i.test(trimmed)) return '';
  if (/^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(trimmed)) {
    return options.allowDataImage !== false ? trimmed : '';
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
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
