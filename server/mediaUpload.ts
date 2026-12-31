import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import crypto from 'node:crypto';
import {
  HERO_SLIDE_IMAGE_MAX_BYTES,
  HERO_SLIDE_VIDEO_MAX_BYTES,
  parseHeroSlidesJson,
  validateHeroMediaDescriptor,
  validateHeroMediaMagicBytes,
  type HeroSlideItem,
  type HeroSlideMediaType,
} from '../client/lib/heroSlides.ts';

export const HERO_MEDIA_BUCKET = 'hero-slides';
export const SERVER_HERO_IMAGE_MAX_BYTES = HERO_SLIDE_IMAGE_MAX_BYTES; // 2 MB
export const SERVER_HERO_VIDEO_MAX_BYTES = HERO_SLIDE_VIDEO_MAX_BYTES; // 20 MB

const DATA_DIR = path.resolve(process.cwd(), '.data');
const HERO_MEDIA_DIR = path.resolve(DATA_DIR, 'hero-media');
const HERO_SLIDES_FILE = path.resolve(DATA_DIR, 'hero-slides.json');

function getSupabaseServerConfig(): { url: string; serviceKey: string } | null {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  const hasServiceRole = Boolean((process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim());
  if (!url || !serviceKey || !hasServiceRole) return null;
  return { url, serviceKey };
}

function getSupabaseReadConfig(): { url: string; key: string } | null {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !key) return null;
  return { url, key };
}

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function getHeroMediaDir(): string {
  try {
    ensureDir(HERO_MEDIA_DIR);
    return HERO_MEDIA_DIR;
  } catch {
    const tmpDir = path.resolve('/tmp', 'edu-hero-media');
    ensureDir(tmpDir);
    return tmpDir;
  }
}

export function resolveSafeHeroMediaFilePath(rawFilename: string): string | null {
  const base = path.basename(rawFilename || '');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,120}$/.test(base)) return null;
  const dirs = [HERO_MEDIA_DIR, path.resolve('/tmp', 'edu-hero-media')];
  for (const dir of dirs) {
    const candidate = path.resolve(dir, base);
    if (candidate.startsWith(`${dir}${path.sep}`) && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export interface SaveHeroMediaOutcome {
  ok: boolean;
  status: number;
  url?: string;
  mediaType?: HeroSlideMediaType;
  mimeType?: string;
  sizeBytes?: number;
  storage?: 'supabase' | 'local';
  errorKm?: string;
  errorEn?: string;
  warningsKm?: string[];
}

function resolveFileExtAndMime(
  mediaType: HeroSlideMediaType,
  fileName: string,
  mimeType: string
): { ext: string; mime: string } {
  const cleanMime = (mimeType || '').toLowerCase();
  const cleanName = (fileName || '').toLowerCase();
  if (mediaType === 'video') {
    return { ext: 'mp4', mime: 'video/mp4' };
  }
  if (cleanMime === 'image/png' || cleanName.endsWith('.png')) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (cleanMime === 'image/webp' || cleanName.endsWith('.webp')) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return { ext: 'jpg', mime: 'image/jpeg' };
}

export async function validateAndStoreHeroMedia(params: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  expectedKind?: 'any' | HeroSlideMediaType;
}): Promise<SaveHeroMediaOutcome> {
  const { buffer, fileName, mimeType, expectedKind = 'any' } = params;

  const descriptorCheck = validateHeroMediaDescriptor({
    fileName,
    mimeType,
    sizeBytes: buffer?.length ?? 0,
    expectedKind,
  });
  if (!descriptorCheck.ok || !descriptorCheck.mediaType) {
    const status = (buffer?.length ?? 0) > HERO_SLIDE_VIDEO_MAX_BYTES ? 413 : 400;
    return {
      ok: false,
      status,
      errorKm: descriptorCheck.errorKm,
      errorEn: descriptorCheck.errorEn,
    };
  }

  const magicCheck = validateHeroMediaMagicBytes(
    new Uint8Array(buffer.buffer, buffer.byteOffset, Math.min(buffer.byteLength, 65536)),
    descriptorCheck.mediaType
  );
  if (!magicCheck.ok) {
    return {
      ok: false,
      status: 400,
      errorKm: magicCheck.errorKm,
      errorEn: magicCheck.errorEn,
    };
  }

  const { ext, mime } = resolveFileExtAndMime(descriptorCheck.mediaType, fileName, mimeType);
  const safeId = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const storedFileName = `hero-${descriptorCheck.mediaType}-${safeId}.${ext}`;

  // Prefer Supabase Storage bucket (20 MB limit configured in migration) when service role is available
  const supa = getSupabaseServerConfig();
  if (supa) {
    try {
      const objectPath = `${descriptorCheck.mediaType}s/${storedFileName}`;
      const uploadRes = await fetch(
        `${supa.url}/storage/v1/object/${HERO_MEDIA_BUCKET}/${objectPath}`,
        {
          method: 'POST',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
            'Content-Type': mime,
            'x-upsert': 'true',
          },
          body: new Uint8Array(buffer),
        }
      );
      if (uploadRes.ok) {
        const publicUrl = `${supa.url}/storage/v1/object/public/${HERO_MEDIA_BUCKET}/${objectPath}`;
        return {
          ok: true,
          status: 200,
          url: publicUrl,
          mediaType: descriptorCheck.mediaType,
          mimeType: mime,
          sizeBytes: buffer.length,
          storage: 'supabase',
          warningsKm: descriptorCheck.warningsKm,
        };
      }
    } catch {
      // Fall back to local/tmp media store cleanly
    }
  }

  try {
    const dir = getHeroMediaDir();
    const targetPath = path.resolve(dir, storedFileName);
    fs.writeFileSync(targetPath, buffer);
    return {
      ok: true,
      status: 200,
      url: `/api/hero-media/${storedFileName}`,
      mediaType: descriptorCheck.mediaType,
      mimeType: mime,
      sizeBytes: buffer.length,
      storage: 'local',
      warningsKm: descriptorCheck.warningsKm,
    };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      errorKm: 'មិនអាចរក្សាទុកឯកសារនៅលើ Server បានទេ។ សូមព្យាយាមម្តងទៀត។',
      errorEn: err instanceof Error ? err.message : 'Failed to store uploaded media.',
    };
  }
}

export async function loadHeroSlidesOnServer(): Promise<HeroSlideItem[]> {
  let localSlides: HeroSlideItem[] = [];
  try {
    if (fs.existsSync(HERO_SLIDES_FILE)) {
      localSlides = parseHeroSlidesJson(fs.readFileSync(HERO_SLIDES_FILE, 'utf8'));
    }
  } catch {
    // ignore read error
  }

  const supa = getSupabaseReadConfig();
  if (supa) {
    try {
      const res = await fetch(
        `${supa.url}/rest/v1/site_content?section=eq.hero&key=eq.slides&select=value_en&limit=1`,
        {
          headers: {
            apikey: supa.key,
            Authorization: `Bearer ${supa.key}`,
          },
        }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<{ value_en?: string }>;
        if (Array.isArray(rows) && rows[0]?.value_en) {
          const remoteSlides = parseHeroSlidesJson(rows[0].value_en);
          if (remoteSlides.length > 0) return remoteSlides;
        }
      }
    } catch {
      // Fall back to local cache
    }
  }

  return localSlides;
}

export async function saveHeroSlidesOnServer(slides: HeroSlideItem[]): Promise<{
  ok: boolean;
  slides: HeroSlideItem[];
  syncedSupabase: boolean;
}> {
  const normalized = parseHeroSlidesJson(JSON.stringify(slides));
  const json = JSON.stringify(normalized);
  try {
    ensureDir(DATA_DIR);
    fs.writeFileSync(HERO_SLIDES_FILE, JSON.stringify(normalized, null, 2), 'utf8');
  } catch {
    // Serverless may have read-only fs
  }

  let syncedSupabase = false;
  const supa = getSupabaseServerConfig();
  if (supa) {
    try {
      const res = await fetch(`${supa.url}/rest/v1/site_content?on_conflict=section,key`, {
        method: 'POST',
        headers: {
          apikey: supa.serviceKey,
          Authorization: `Bearer ${supa.serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify({
          section: 'hero',
          key: 'slides',
          value_en: json,
          value_km: json,
          updated_at: new Date().toISOString(),
        }),
      });
      syncedSupabase = res.ok;
    } catch {
      syncedSupabase = false;
    }
  }

  return { ok: true, slides: normalized, syncedSupabase };
}
