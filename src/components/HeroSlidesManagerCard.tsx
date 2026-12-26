import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Database,
  Edit2,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Loader2,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_HERO_SLIDES,
  HERO_SLIDE_IMAGE_MAX_SECONDS,
  HERO_SLIDE_IMAGE_MIN_SECONDS,
  HERO_SLIDE_IMAGE_DEFAULT_SECONDS,
  clampImageDurationSeconds,
  formatMegabytes,
  loadLocalHeroSlides,
  parseHeroSlidesJson,
  sanitizeHeroMediaUrl,
  saveLocalHeroSlides,
  validateHeroMediaDescriptor,
  validateHeroMediaMagicBytes,
  type HeroSlideItem,
  type HeroSlideMediaType,
} from '@/lib/heroSlides';
import { isSupabaseConfigured, supabase, type SiteContentRow } from '@/lib/supabase';

const HERO_SLIDES_SUPABASE_SQL = `-- Hero Slides: Images (<= 2 MB) & MP4 H.264 Videos (<= 20 MB)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'hero-slides',
  'hero-slides',
  true,
  20971520,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4']
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 20971520,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4'];

DROP POLICY IF EXISTS "hero_slides_public_read" ON storage.objects;
CREATE POLICY "hero_slides_public_read" ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'hero-slides');
DROP POLICY IF EXISTS "hero_slides_admin_insert" ON storage.objects;
CREATE POLICY "hero_slides_admin_insert" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'hero-slides' AND public.is_admin());
DROP POLICY IF EXISTS "hero_slides_admin_update" ON storage.objects;
CREATE POLICY "hero_slides_admin_update" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'hero-slides' AND public.is_admin());
DROP POLICY IF EXISTS "hero_slides_admin_delete" ON storage.objects;
CREATE POLICY "hero_slides_admin_delete" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'hero-slides' AND public.is_admin());

INSERT INTO public.site_content (section, key, value_en, value_km)
VALUES ('hero', 'slides', '[]', '[]')
ON CONFLICT (section, key) DO NOTHING;`;

interface AdminAuthHeaderContext {
  accessToken?: string | null;
  userEmail?: string | null;
  userName?: string | null;
  adminCode?: string | null;
}

interface PendingUploadFile {
  file: File;
  objectUrl: string;
  mediaType: HeroSlideMediaType;
  width?: number;
  height?: number;
  durationSec?: number;
  warningsKm: string[];
}

export default function HeroSlidesManagerCard({
  content,
  lang,
  onSaved,
  authHeaders,
}: {
  content: Record<string, SiteContentRow>;
  lang: 'en' | 'km';
  onSaved: () => void;
  authHeaders?: AdminAuthHeaderContext;
}) {
  const isKm = lang === 'km';
  const rawCmsSlides = content['hero.slides']?.value_en ?? '[]';

  const [slides, setSlides] = useState<HeroSlideItem[]>(() => {
    const cms = parseHeroSlidesJson(rawCmsSlides);
    if (cms.length > 0) return cms;
    const local = loadLocalHeroSlides();
    return local.length > 0 ? local : DEFAULT_HERO_SLIDES;
  });

  const [editingId, setEditingId] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<HeroSlideMediaType>('image');
  const [mediaUrlInput, setMediaUrlInput] = useState('');
  const [posterUrlInput, setPosterUrlInput] = useState('');
  const [pendingMedia, setPendingMedia] = useState<PendingUploadFile | null>(null);
  const [pendingPoster, setPendingPoster] = useState<PendingUploadFile | null>(null);
  const [titleEn, setTitleEn] = useState('');
  const [titleKm, setTitleKm] = useState('');
  const [subtitleEn, setSubtitleEn] = useState('');
  const [subtitleKm, setSubtitleKm] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [durationSeconds, setDurationSeconds] = useState<number>(HERO_SLIDE_IMAGE_DEFAULT_SECONDS);
  const [enabled, setEnabled] = useState(true);

  const [saving, setSaving] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewLoadError, setPreviewLoadError] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [uploadWarnings, setUploadWarnings] = useState<string[]>([]);
  const [saveNotice, setSaveNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [showSqlBox, setShowSqlBox] = useState(false);
  const [sqlCopied, setSqlCopied] = useState(false);

  const objectUrlsRef = useRef<Set<string>>(new Set());

  function registerObjectUrl(url: string) {
    objectUrlsRef.current.add(url);
  }

  function revokeObjectUrl(url?: string | null) {
    if (!url) return;
    if (objectUrlsRef.current.has(url)) {
      URL.revokeObjectURL(url);
      objectUrlsRef.current.delete(url);
    }
  }

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
      urls.clear();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const cms = parseHeroSlidesJson(content['hero.slides']?.value_en ?? '[]');
    if (cms.length > 0) {
      setSlides(cms);
      return;
    }
    fetch('/api/hero-slides')
      .then((r) => (r.ok ? r.json() : null))
      .then((payload: { slides?: HeroSlideItem[] } | null) => {
        if (!active || !payload?.slides || payload.slides.length === 0) return;
        setSlides(payload.slides);
      })
      .catch(() => {
        // Keep local fallback cleanly
      });
    return () => {
      active = false;
    };
  }, [content]);

  function buildAuthFetchHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const hdrs: Record<string, string> = { ...extra };
    if (authHeaders?.accessToken) {
      hdrs.Authorization = `Bearer ${authHeaders.accessToken}`;
    }
    if (authHeaders?.userEmail) {
      hdrs['x-user-email'] = authHeaders.userEmail;
    }
    if (authHeaders?.userName) {
      hdrs['x-user-name'] = encodeURIComponent(authHeaders.userName);
    }
    if (authHeaders?.adminCode) {
      hdrs['x-admin-code'] = authHeaders.adminCode;
    }
    return hdrs;
  }

  async function inspectLocalImageDimensions(objectUrl: string): Promise<{ width: number; height: number } | null> {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = objectUrl;
    });
  }

  async function inspectLocalVideoMetadata(
    objectUrl: string
  ): Promise<{ width: number; height: number; durationSec: number } | null> {
    return new Promise((resolve) => {
      const vid = document.createElement('video');
      vid.preload = 'metadata';
      vid.muted = true;
      const timer = window.setTimeout(() => resolve(null), 5000);
      vid.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve({
          width: vid.videoWidth,
          height: vid.videoHeight,
          durationSec: Number.isFinite(vid.duration) ? vid.duration : 0,
        });
      };
      vid.onerror = () => {
        window.clearTimeout(timer);
        resolve(null);
      };
      vid.src = objectUrl;
    });
  }

  async function handleMainFileSelect(file?: File | null) {
    if (!file) return;
    setUploadError(null);
    setUploadWarnings([]);

    const descCheck = validateHeroMediaDescriptor({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      expectedKind: 'any',
    });

    if (!descCheck.ok || !descCheck.mediaType) {
      setUploadError(descCheck.errorKm || descCheck.errorEn || 'ឯកសារមិនត្រឹមត្រូវទេ។');
      return;
    }

    try {
      const slice = await file.slice(0, 65536).arrayBuffer();
      const magicCheck = validateHeroMediaMagicBytes(new Uint8Array(slice), descCheck.mediaType);
      if (!magicCheck.ok) {
        setUploadError(magicCheck.errorKm || magicCheck.errorEn || 'ឯកសារមិនត្រឹមត្រូវទេ។');
        return;
      }
    } catch {
      setUploadError('មិនអាចអានឯកសារនេះបានទេ។ សូមជ្រើសរើសឯកសារផ្សេង។');
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    registerObjectUrl(objectUrl);

    const warnings = [...descCheck.warningsKm];
    let width: number | undefined;
    let height: number | undefined;
    let durationSec: number | undefined;

    if (descCheck.mediaType === 'image') {
      const dims = await inspectLocalImageDimensions(objectUrl);
      if (!dims) {
        revokeObjectUrl(objectUrl);
        setUploadError('មិនអាចបើកមើលរូបភាពនេះបានទេ។ សូមប្រើរូបភាព JPG, PNG ឬ WebP ត្រឹមត្រូវ។');
        return;
      }
      width = dims.width;
      height = dims.height;
    } else {
      const meta = await inspectLocalVideoMetadata(objectUrl);
      if (meta) {
        width = meta.width;
        height = meta.height;
        durationSec = meta.durationSec;
        if (meta.durationSec > 15) {
          warnings.push(
            `វីដេអូមានរយៈពេល ${meta.durationSec.toFixed(1)} វិនាទី — ទំព័រដើមនឹងចាក់អតិបរមា 15 វិនាទី រួចប្តូរទៅស្លាយបន្ទាប់។`
          );
        }
      }
    }

    if (pendingMedia) revokeObjectUrl(pendingMedia.objectUrl);

    setMediaType(descCheck.mediaType);
    setPendingMedia({
      file,
      objectUrl,
      mediaType: descCheck.mediaType,
      width,
      height,
      durationSec,
      warningsKm: warnings,
    });
    setMediaUrlInput('');
    setUploadWarnings(warnings);
  }

  async function handlePosterFileSelect(file?: File | null) {
    if (!file) return;
    setUploadError(null);

    const descCheck = validateHeroMediaDescriptor({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      expectedKind: 'image',
    });

    if (!descCheck.ok) {
      setUploadError(descCheck.errorKm || descCheck.errorEn || 'រូបភាព Poster មិនត្រឹមត្រូវទេ។');
      return;
    }

    try {
      const slice = await file.slice(0, 65536).arrayBuffer();
      const magicCheck = validateHeroMediaMagicBytes(new Uint8Array(slice), 'image');
      if (!magicCheck.ok) {
        setUploadError(magicCheck.errorKm || magicCheck.errorEn || 'រូបភាព Poster មិនត្រឹមត្រូវទេ។');
        return;
      }
    } catch {
      setUploadError('មិនអាចអានឯកសារ Poster នេះបានទេ។');
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    registerObjectUrl(objectUrl);
    const dims = await inspectLocalImageDimensions(objectUrl);
    if (!dims) {
      revokeObjectUrl(objectUrl);
      setUploadError('មិនអាចបើកមើលរូបភាព Poster នេះបានទេ។');
      return;
    }

    if (pendingPoster) revokeObjectUrl(pendingPoster.objectUrl);
    setPendingPoster({
      file,
      objectUrl,
      mediaType: 'image',
      width: dims.width,
      height: dims.height,
      warningsKm: [],
    });
    setPosterUrlInput('');
  }

  async function uploadSingleMediaFile(
    pending: PendingUploadFile,
    expectedKind: HeroSlideMediaType
  ): Promise<string> {
    const file = pending.file;
    const ext = file.name.split('.').pop()?.toLowerCase() || (expectedKind === 'video' ? 'mp4' : 'jpg');

    // 1. Try direct Supabase Storage bucket upload (allows up to 20 MB cleanly without serverless payload limits)
    if (isSupabaseConfigured) {
      try {
        const storagePath = `${expectedKind}s/slide-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from('hero-slides')
          .upload(storagePath, file, {
            contentType: file.type || (expectedKind === 'video' ? 'video/mp4' : 'image/jpeg'),
            upsert: true,
          });
        if (!upErr) {
          const { data } = supabase.storage.from('hero-slides').getPublicUrl(storagePath);
          if (data?.publicUrl) return data.publicUrl;
        }
      } catch {
        // Fall through cleanly to Express binary upload route
      }
    }

    // 2. Upload raw binary stream directly to Express /api/admin/hero-slides/upload (supports up to 20 MB MP4 & 2 MB Image)
    const response = await fetch('/api/admin/hero-slides/upload', {
      method: 'POST',
      headers: buildAuthFetchHeaders({
        'Content-Type': file.type || (expectedKind === 'video' ? 'video/mp4' : 'image/jpeg'),
        'x-file-name': encodeURIComponent(file.name),
        'x-media-kind': expectedKind,
      }),
      body: file,
    });

    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      url?: string;
      error?: string;
      errorKm?: string;
    } | null;

    if (!response.ok || !payload?.ok || !payload.url) {
      throw new Error(
        payload?.errorKm ||
          payload?.error ||
          'ការផ្ទុកឯកសារឡើង Server បរាជ័យ។ សូមពិនិត្យទំហំ និងប្រភេទឯកសារ។'
      );
    }

    return payload.url;
  }

  async function persistSlides(nextSlides: HeroSlideItem[]): Promise<boolean> {
    setSaving(true);
    setSaveNotice(null);

    const sanitizedSlides = parseHeroSlidesJson(JSON.stringify(nextSlides));
    saveLocalHeroSlides(sanitizedSlides);
    const json = JSON.stringify(sanitizedSlides);

    let remoteNote: string | null = null;
    try {
      const { error } = await supabase.from('site_content').upsert(
        {
          section: 'hero',
          key: 'slides',
          value_en: json,
          value_km: json,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'section,key' }
      );
      if (error) remoteNote = error.message;
    } catch {
      // ignore if Supabase not configured
    }

    try {
      await fetch('/api/admin/hero-slides', {
        method: 'POST',
        headers: buildAuthFetchHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ slides: nextSlides }),
      });
    } catch {
      // keep local + Supabase persistence
    }

    setSlides(sanitizedSlides);
    setSaving(false);
    onSaved();

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('edu-site-content-updated'));
      window.dispatchEvent(new CustomEvent('edu-hero-slides-updated'));
    }

    setSaveNotice({
      ok: true,
      text: remoteNote
        ? isKm
          ? `បានរក្សាទុកស្លាយទំព័រដើមជោគជ័យ! (${remoteNote})`
          : `Hero slides saved locally & on server (${remoteNote}).`
        : isKm
          ? 'បានរក្សាទុកស្លាយរូបភាព/វីដេអូទៅទំព័រដើមជោគជ័យ!'
          : 'Hero slides saved and synced to the homepage!',
    });
    setTimeout(() => setSaveNotice(null), 5000);
    return true;
  }

  function resetEditorForm() {
    if (pendingMedia) revokeObjectUrl(pendingMedia.objectUrl);
    if (pendingPoster) revokeObjectUrl(pendingPoster.objectUrl);
    setEditingId(null);
    setMediaType('image');
    setMediaUrlInput('');
    setPosterUrlInput('');
    setPendingMedia(null);
    setPendingPoster(null);
    setTitleEn('');
    setTitleKm('');
    setSubtitleEn('');
    setSubtitleKm('');
    setLinkUrl('');
    setDurationSeconds(HERO_SLIDE_IMAGE_DEFAULT_SECONDS);
    setEnabled(true);
    setUploadError(null);
    setUploadWarnings([]);
  }

  function startEditSlide(slide: HeroSlideItem) {
    if (pendingMedia) revokeObjectUrl(pendingMedia.objectUrl);
    if (pendingPoster) revokeObjectUrl(pendingPoster.objectUrl);
    setPendingMedia(null);
    setPendingPoster(null);
    setEditingId(slide.id);
    setMediaType(slide.mediaType);
    setMediaUrlInput(slide.mediaUrl);
    setPosterUrlInput(slide.posterUrl ?? '');
    setTitleEn(slide.titleEn ?? '');
    setTitleKm(slide.titleKm ?? '');
    setSubtitleEn(slide.subtitleEn ?? '');
    setSubtitleKm(slide.subtitleKm ?? '');
    setLinkUrl(slide.linkUrl ?? '');
    setDurationSeconds(slide.durationSeconds || HERO_SLIDE_IMAGE_DEFAULT_SECONDS);
    setEnabled(slide.enabled);
    setUploadError(null);
    setUploadWarnings([]);
  }

  async function handleSubmitSlide(e: React.FormEvent) {
    e.preventDefault();
    setUploadError(null);

    const hasMedia = Boolean(pendingMedia || mediaUrlInput.trim());
    if (!hasMedia) {
      setUploadError('សូមផ្ទុកឯកសាររូបភាព ឬវីដេអូ MP4 ឬបញ្ចូល URL ជាមុនសិន។');
      return;
    }

    setSaving(true);
    try {
      const resolvedMediaType: HeroSlideMediaType = pendingMedia ? pendingMedia.mediaType : mediaType;
      let finalMediaUrl = pendingMedia
        ? await uploadSingleMediaFile(pendingMedia, resolvedMediaType)
        : mediaUrlInput.trim();

      if (!pendingMedia) {
        if (/^data:video\//i.test(finalMediaUrl)) {
          setSaving(false);
          setUploadError(
            isKm
              ? 'សូមកុំប្រើ base64 video ផ្ទាល់ចូល Database។ សូមបញ្ចូលតំណភ្ជាប់វីដេអូខាងក្រៅ (https://...mp4) ឬចុចផ្ទុកឯកសារ MP4។'
              : 'Do not paste raw base64 videos. Use an external MP4 URL (https://...mp4) or the MP4 upload button.'
          );
          return;
        }
        const cleanedMediaUrl = sanitizeHeroMediaUrl(finalMediaUrl, { allowDataImage: true });
        if (!cleanedMediaUrl) {
          setSaving(false);
          setUploadError(
            isKm
              ? 'តំណ URL មិនត្រឹមត្រូវទេ។ សូមប្រើតំណ https://...mp4 ឬផ្លូវឯកសារត្រឹមត្រូវ។'
              : 'Invalid media URL. Please enter a valid https:// or relative media path.'
          );
          return;
        }
        finalMediaUrl = cleanedMediaUrl;
      }

      let finalPosterUrl: string | undefined;
      if (resolvedMediaType === 'video') {
        if (pendingPoster) {
          finalPosterUrl = await uploadSingleMediaFile(pendingPoster, 'image');
        } else if (posterUrlInput.trim()) {
          const cleanPoster = sanitizeHeroMediaUrl(posterUrlInput.trim(), { allowDataImage: true });
          if (!cleanPoster) {
            setSaving(false);
            setUploadError(
              isKm
                ? 'តំណ URL រូបភាព Poster មិនត្រឹមត្រូវទេ។'
                : 'Invalid poster image URL.'
            );
            return;
          }
          finalPosterUrl = cleanPoster;
        }
      }

      const item: HeroSlideItem = {
        id: editingId ?? `slide-${Date.now()}`,
        mediaType: resolvedMediaType,
        mediaUrl: finalMediaUrl,
        posterUrl: finalPosterUrl,
        titleEn: titleEn.trim(),
        titleKm: titleKm.trim() || titleEn.trim(),
        subtitleEn: subtitleEn.trim(),
        subtitleKm: subtitleKm.trim() || subtitleEn.trim(),
        linkUrl: linkUrl.trim(),
        durationSeconds:
          resolvedMediaType === 'video' ? 15 : clampImageDurationSeconds(durationSeconds),
        enabled,
        createdAt: editingId
          ? slides.find((s) => s.id === editingId)?.createdAt || new Date().toISOString()
          : new Date().toISOString(),
      };

      const nextSlides = editingId
        ? slides.map((s) => (s.id === editingId ? item : s))
        : [...slides, item];

      await persistSlides(nextSlides);
      resetEditorForm();
    } catch (err) {
      setSaving(false);
      setUploadError(
        err instanceof Error
          ? err.message
          : 'មិនអាចផ្ទុកឯកសារឡើងបានទេ។ សូមពិនិត្យទំហំ (Image ≤ 2 MB, MP4 ≤ 20 MB)។'
      );
    }
  }

  function moveSlide(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= slides.length) return;
    const copy = [...slides];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    void persistSlides(copy);
  }

  function applyPastedOrDroppedMediaUrl(rawText: string) {
    const cleaned = sanitizeHeroMediaUrl(rawText, { allowDataImage: true });
    if (!cleaned) {
      setUploadError(
        isKm
          ? 'តំណ URL ដែលបានបិទភ្ជាប់ឬទម្លាក់មិនត្រឹមត្រូវទេ។ សូមប្រើតំណ https://... ត្រឹមត្រូវ។'
          : 'Pasted or dropped link is not a valid image/MP4 URL. Please use a valid https:// link.'
      );
      return;
    }
    setUploadError(null);
    setPreviewLoadError(null);
    if (pendingMedia) {
      revokeObjectUrl(pendingMedia.objectUrl);
      setPendingMedia(null);
    }
    if (/\.mp4(?:[?#].*)?$/i.test(cleaned)) {
      setMediaType('video');
    } else if (/\.(?:jpg|jpeg|png|webp|gif|avif)(?:[?#].*)?$/i.test(cleaned) || /^data:image\//i.test(cleaned)) {
      setMediaType('image');
    }
    setMediaUrlInput(cleaned);
  }

  async function handleFormDrop(e: React.DragEvent<HTMLElement>) {
    e.preventDefault();
    setDropActive(false);
    const droppedFile = e.dataTransfer.files?.[0];
    if (droppedFile) {
      await handleMainFileSelect(droppedFile);
      return;
    }
    const rawLink =
      e.dataTransfer.getData('text/html') ||
      e.dataTransfer.getData('text/uri-list') ||
      e.dataTransfer.getData('text/plain');
    if (rawLink && rawLink.trim()) {
      applyPastedOrDroppedMediaUrl(rawLink);
    }
  }

  const sanitizedMediaInputUrl = mediaUrlInput.trim()
    ? sanitizeHeroMediaUrl(mediaUrlInput.trim(), { allowDataImage: true }) || mediaUrlInput.trim()
    : '';
  const sanitizedPosterInputUrl = posterUrlInput.trim()
    ? sanitizeHeroMediaUrl(posterUrlInput.trim(), { allowDataImage: true }) || posterUrlInput.trim()
    : '';
  const activeMediaPreviewUrl = pendingMedia?.objectUrl || sanitizedMediaInputUrl || null;
  const activePosterPreviewUrl =
    pendingPoster?.objectUrl || sanitizedPosterInputUrl || undefined;
  const effectiveMediaType: HeroSlideMediaType = pendingMedia
    ? pendingMedia.mediaType
    : mediaType;

  return (
    <div data-testid="admin-hero-slides-manager" className="card p-5 sm:p-6 space-y-5 mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid place-items-center w-10 h-10 rounded-xl bg-brand-500/15 text-brand-600 dark:text-brand-400 shrink-0">
            <Film className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              {isKm
                ? 'ស្លាយរូបភាព និងវីដេអូទំព័រដើម (Hero Media Slideshow)'
                : 'Homepage Hero Slides (Images & MP4 Videos)'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isKm
                ? 'ស្លាយនីមួយៗអាចជារូបភាព (≤ 2 MB) ឬវីដេអូ MP4 H.264 (≤ 20 MB) ទំហំដែលណែនាំ 1180 × 560 px។'
                : 'Each slide supports an image (max 2 MB) or MP4 H.264 video (max 20 MB), recommended 1180 × 560 px.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSqlBox((v) => !v)}
            data-testid="hero-slides-sql-btn"
            className="btn-outline !py-1.5 !px-3 text-xs whitespace-nowrap"
          >
            <Database className="w-3.5 h-3.5 text-brand-500" />
            Supabase SQL
          </button>
          <Link to="/" className="btn-outline !py-1.5 !px-3 text-xs whitespace-nowrap">
            <ExternalLink className="w-3.5 h-3.5 text-brand-500" />
            {isKm ? 'មើលទំព័រដើម' : 'View Homepage'}
          </Link>
        </div>
      </div>

      {showSqlBox && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-sky-300">
              {isKm
                ? 'កូដ SQL បង្កើត Bucket hero-slides (20 MB) ក្នុង Supabase'
                : 'Supabase SQL for 20 MB hero-slides Storage Bucket'}
            </span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(HERO_SLIDES_SUPABASE_SQL);
                setSqlCopied(true);
                setTimeout(() => setSqlCopied(false), 2500);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold"
            >
              {sqlCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {sqlCopied ? (isKm ? 'បានចម្លង!' : 'Copied!') : isKm ? 'ចម្លង SQL' : 'Copy SQL'}
            </button>
          </div>
          <pre className="text-[11px] font-mono overflow-x-auto max-h-52 leading-relaxed text-slate-200">
            <code>{HERO_SLIDES_SUPABASE_SQL}</code>
          </pre>
        </div>
      )}

      {/* Create / Edit Slide Form */}
      <form
        onSubmit={handleSubmitSlide}
        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1.5 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              data-testid="hero-slide-type-image"
              onClick={() => {
                setMediaType('image');
                if (pendingMedia?.mediaType === 'video') {
                  revokeObjectUrl(pendingMedia.objectUrl);
                  setPendingMedia(null);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                effectiveMediaType === 'image'
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              {isKm ? 'រូបភាព (Image)' : 'Image Slide'}
            </button>
            <button
              type="button"
              data-testid="hero-slide-type-video"
              onClick={() => {
                setMediaType('video');
                if (pendingMedia?.mediaType === 'image') {
                  revokeObjectUrl(pendingMedia.objectUrl);
                  setPendingMedia(null);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                effectiveMediaType === 'video'
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              {isKm ? 'វីដេអូ MP4 (Video)' : 'Video Slide'}
            </button>
          </div>

          {editingId && (
            <button
              type="button"
              onClick={resetEditorForm}
              className="btn-ghost !py-1.5 !px-3 text-xs text-slate-500"
            >
              <X className="w-3.5 h-3.5" />
              {isKm ? 'បោះបង់ការកែប្រែ' : 'Cancel Edit'}
            </button>
          )}
        </div>

        {/* Upload Button + Drag/Drop Support + Visible Limits Right Next to It */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDropActive(true);
          }}
          onDragLeave={() => setDropActive(false)}
          onDrop={(e) => {
            void handleFormDrop(e);
          }}
          className={`flex flex-col lg:flex-row lg:items-center gap-3.5 rounded-xl border p-3.5 transition-colors ${
            dropActive
              ? 'border-brand-500 bg-brand-50/70 dark:bg-brand-950/30'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80'
          }`}
        >
          <label className="btn-primary !py-2.5 !px-4 text-xs sm:text-sm cursor-pointer whitespace-nowrap shrink-0 self-start">
            <Upload className="w-4 h-4" />
            {effectiveMediaType === 'video'
              ? isKm
                ? 'ផ្ទុកវីដេអូ MP4 ឬរូបភាព'
                : 'Upload MP4 Video or Image'
              : isKm
                ? 'ផ្ទុករូបភាព ឬវីដេអូ MP4'
                : 'Upload Image or MP4 Video'}
            <input
              type="file"
              data-testid="hero-slide-file-input"
              accept="image/jpeg,image/png,image/webp,video/mp4,.jpg,.jpeg,.png,.webp,.mp4"
              className="hidden"
              onChange={(e) => {
                void handleMainFileSelect(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>

          <div
            data-testid="hero-slide-upload-limits"
            className="text-xs text-slate-600 dark:text-slate-300 space-y-1 leading-relaxed"
          >
            <div>
              <span className="font-bold text-slate-900 dark:text-white">
                {isKm ? 'រូបភាព៖ ' : 'Image: '}
              </span>
              {isKm
                ? 'JPG, PNG, WebP · អតិបរមា 2 MB · ទំហំដែលណែនាំ 1180 × 560 px'
                : 'JPG, PNG, WebP · max 2 MB · recommended 1180 × 560 px'}
            </div>
            <div>
              <span className="font-bold text-slate-900 dark:text-white">
                {isKm ? 'វីដេអូ៖ ' : 'Video: '}
              </span>
              {isKm
                ? 'MP4 (H.264) · អតិបរមា 20 MB (ល្អបំផុតក្រោម 10 MB) · 10–15 វិនាទី · ណែនាំ 1180 × 560 px'
                : 'MP4 (H.264) · max 20 MB (ideally under 10 MB) · 10–15s · recommended 1180 × 560 px'}
            </div>
          </div>
        </div>

        {/* Clear Khmer Error Message on Rejection */}
        {uploadError && (
          <div
            role="alert"
            data-testid="hero-slide-upload-error"
            className="rounded-xl border border-rose-200 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
          >
            {uploadError}
          </div>
        )}

        {/* Non-blocking advisory warnings */}
        {uploadWarnings.length > 0 && (
          <div
            data-testid="hero-slide-upload-warning"
            className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200 space-y-0.5"
          >
            {uploadWarnings.map((w, i) => (
              <div key={i}>{w}</div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
          <div className="md:col-span-6">
            <label
              htmlFor="hero-slide-url-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              {effectiveMediaType === 'video'
                ? isKm
                  ? 'តំណភ្ជាប់វីដេអូខាងក្រៅ External MP4 Link (ណែនាំ · លឿន & មិនធ្ងន់ Database)'
                  : 'External Video MP4 Link (Recommended · Fast & Lightweight DB)'
                : isKm
                  ? 'តំណ URL រូបភាព (ឬផ្ទុកពីម៉ាស៊ីនខាងលើ)'
                  : 'Image URL (or Upload File above)'}
            </label>
            <input
              id="hero-slide-url-input"
              data-testid="hero-slide-url-input"
              value={mediaUrlInput}
              onChange={(e) => {
                setPreviewLoadError(null);
                setMediaUrlInput(e.target.value);
                if (e.target.value.trim() && pendingMedia) {
                  revokeObjectUrl(pendingMedia.objectUrl);
                  setPendingMedia(null);
                }
              }}
              onPaste={(e) => {
                const pastedImgFile = Array.from(e.clipboardData?.files ?? []).find((f) =>
                  f.type.startsWith('image/') || f.type === 'video/mp4'
                );
                if (pastedImgFile) {
                  e.preventDefault();
                  void handleMainFileSelect(pastedImgFile);
                  return;
                }
                const htmlOrText =
                  e.clipboardData?.getData('text/html') ||
                  e.clipboardData?.getData('text/uri-list') ||
                  e.clipboardData?.getData('text/plain') ||
                  '';
                const cleaned = sanitizeHeroMediaUrl(htmlOrText, { allowDataImage: true });
                if (cleaned) {
                  e.preventDefault();
                  applyPastedOrDroppedMediaUrl(cleaned);
                }
              }}
              placeholder={
                effectiveMediaType === 'video'
                  ? 'https://cdn.example.com/promo-1180x560.mp4'
                  : 'https://.../hero-slide.jpg'
              }
              className="input text-xs sm:text-sm font-mono"
            />
            {effectiveMediaType === 'video' && (
              <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                {isKm
                  ? 'រក្សាទុកតែតំណ URL និង Metadata ក្នុង Database ប៉ុណ្ណោះ — ឧបករណ៍អ្នកទស្សនានឹង Cache វីដេអូទុកសម្រាប់ចាក់លឿន។'
                  : 'Only URL and metadata are stored in DB — visitor browsers cache the video locally for faster replay.'}
              </p>
            )}
          </div>

          {effectiveMediaType === 'image' ? (
            <div className="md:col-span-3">
              <label
                htmlFor="hero-slide-duration-input"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
              >
                {isKm ? 'រយៈពេលបង្ហាញ (វិនាទី)' : 'Slide Duration (seconds)'}
              </label>
              <input
                id="hero-slide-duration-input"
                data-testid="hero-slide-duration-input"
                type="number"
                min={HERO_SLIDE_IMAGE_MIN_SECONDS}
                max={HERO_SLIDE_IMAGE_MAX_SECONDS}
                value={durationSeconds}
                onChange={(e) => setDurationSeconds(Number(e.target.value))}
                className="input text-xs sm:text-sm tabular-nums"
              />
            </div>
          ) : (
            <div className="md:col-span-3">
              <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {isKm ? 'រយៈពេលវីដេអូ' : 'Video Playback'}
              </span>
              <div className="input text-xs text-slate-600 dark:text-slate-300 bg-slate-100/70 dark:bg-slate-800/60 flex items-center">
                {isKm ? 'ប្តូរពេលវីដេអូចប់ (អតិបរមា 15 វិនាទី)' : 'Advances on end (max 15s)'}
              </div>
            </div>
          )}

          <div className="md:col-span-3">
            <label
              htmlFor="hero-slide-link-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              {isKm ? 'តំណចុចទៅទំព័រ (ស្រេចចិត្ត)' : 'Click Link URL (Optional)'}
            </label>
            <input
              id="hero-slide-link-input"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="/courses or /toolai"
              className="input text-xs sm:text-sm font-mono"
            />
          </div>

          {/* Optional Poster Image Upload + URL for Videos */}
          {effectiveMediaType === 'video' && (
            <div className="md:col-span-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  {isKm
                    ? 'រូបភាពគម្របវីដេអូ Poster (ស្រេចចិត្ត · បង្ហាញពេល Reduced Motion ឬមុនវីដេអូលេង)'
                    : 'Optional Video Poster Image (shown while loading or under Reduced Motion)'}
                </span>
                {(pendingPoster || posterUrlInput.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (pendingPoster) revokeObjectUrl(pendingPoster.objectUrl);
                      setPendingPoster(null);
                      setPosterUrlInput('');
                    }}
                    className="text-xs font-semibold text-rose-500 hover:text-rose-600 inline-flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" />
                    {isKm ? 'ដក Poster ចេញ' : 'Remove Poster'}
                  </button>
                )}
              </div>

              <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                <label className="btn-outline !py-2 !px-3.5 text-xs cursor-pointer whitespace-nowrap shrink-0 self-start">
                  <ImageIcon className="w-3.5 h-3.5 text-brand-500" />
                  {isKm ? 'ផ្ទុករូបភាព Poster' : 'Upload Poster Image'}
                  <input
                    type="file"
                    data-testid="hero-slide-poster-input"
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    className="hidden"
                    onChange={(e) => {
                      void handlePosterFileSelect(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>

                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isKm
                    ? 'JPG, PNG, WebP · អតិបរមា 2 MB · ទំហំដែលណែនាំ 1180 × 560 px'
                    : 'JPG, PNG, WebP · max 2 MB · recommended 1180 × 560 px'}
                </span>

                <input
                  data-testid="hero-slide-poster-url-input"
                  value={posterUrlInput}
                  onChange={(e) => {
                    setPosterUrlInput(e.target.value);
                    if (e.target.value.trim() && pendingPoster) {
                      revokeObjectUrl(pendingPoster.objectUrl);
                      setPendingPoster(null);
                    }
                  }}
                  onPaste={(e) => {
                    const raw =
                      e.clipboardData?.getData('text/html') ||
                      e.clipboardData?.getData('text/uri-list') ||
                      e.clipboardData?.getData('text/plain') ||
                      '';
                    const cleaned = sanitizeHeroMediaUrl(raw, { allowDataImage: true });
                    if (cleaned) {
                      e.preventDefault();
                      if (pendingPoster) {
                        revokeObjectUrl(pendingPoster.objectUrl);
                        setPendingPoster(null);
                      }
                      setPosterUrlInput(cleaned);
                    }
                  }}
                  placeholder={isKm ? 'ឬបញ្ចូល URL រូបភាព Poster...' : 'Or paste Poster image URL...'}
                  className="input !py-1.5 text-xs font-mono flex-1"
                />
              </div>
            </div>
          )}

          <div className="md:col-span-6">
            <label
              htmlFor="hero-slide-title-km"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              {isKm ? 'ចំណងជើងស្លាយ (ខ្មែរ — ស្រេចចិត្ត)' : 'Slide Title (Khmer — Optional)'}
            </label>
            <input
              id="hero-slide-title-km"
              value={titleKm}
              onChange={(e) => setTitleKm(e.target.value)}
              placeholder="ឧ. វេទិកាសិក្សា EDU AI"
              className="input text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-6">
            <label
              htmlFor="hero-slide-title-en"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              {isKm ? 'ចំណងជើងស្លាយ (English — ស្រេចចិត្ត)' : 'Slide Title (English — Optional)'}
            </label>
            <input
              id="hero-slide-title-en"
              value={titleEn}
              onChange={(e) => setTitleEn(e.target.value)}
              placeholder="e.g. EDU Smart Learning Platform"
              className="input text-xs sm:text-sm"
            />
          </div>
        </div>

        {/* Live Preview Before Saving (Both Image & Video) */}
        {activeMediaPreviewUrl && (
          <div
            data-testid="hero-slide-preview-box"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-800 dark:text-slate-100">
                {isKm ? 'មើលជាមុន (Preview 1180 × 560 · មុនរក្សាទុក)' : 'Live Preview Before Saving (1180 × 560)'}
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {pendingMedia
                  ? `${pendingMedia.file.name} · ${formatMegabytes(pendingMedia.file.size)} MB${
                      pendingMedia.width && pendingMedia.height
                        ? ` · ${pendingMedia.width}×${pendingMedia.height} px`
                        : ''
                    }${
                      pendingMedia.durationSec
                        ? ` · ${pendingMedia.durationSec.toFixed(1)}s`
                        : ''
                    }`
                  : effectiveMediaType === 'video'
                    ? 'MP4 Video'
                    : 'Image'}
              </span>
            </div>

            <div className="relative w-full aspect-[1180/560] rounded-xl overflow-hidden bg-slate-900 border border-slate-200/60 dark:border-slate-800">
              {effectiveMediaType === 'video' ? (
                <video
                  key={`${activeMediaPreviewUrl}-${activePosterPreviewUrl || ''}`}
                  data-testid="hero-slide-preview-video"
                  src={activeMediaPreviewUrl}
                  poster={activePosterPreviewUrl}
                  controls
                  muted
                  playsInline
                  onLoadedData={() => setPreviewLoadError(null)}
                  onError={() =>
                    setPreviewLoadError(
                      isKm
                        ? 'មិនអាចផ្ទុកវីដេអូពីតំណនេះបានទេ។ សូមពិនិត្យថា URL ជា MP4 (H.264) សាធារណៈត្រឹមត្រូវ។'
                        : 'Could not load video from this URL. Make sure it is a direct public MP4 (H.264) link.'
                    )
                  }
                  className="w-full h-full object-cover"
                />
              ) : (
                <img
                  data-testid="hero-slide-preview-image"
                  src={activeMediaPreviewUrl}
                  referrerPolicy="no-referrer"
                  alt={titleKm || titleEn || 'Slide preview'}
                  onLoad={() => setPreviewLoadError(null)}
                  onError={() =>
                    setPreviewLoadError(
                      isKm
                        ? 'មិនអាចបើករូបភាពពីតំណនេះបានទេ។ សូមពិនិត្យ URL រូបភាពផ្ទាល់ (https://...jpg/png/webp)។'
                        : 'Could not load image from this URL. Please check that the link points directly to an accessible image.'
                    )
                  }
                  className="w-full h-full object-cover"
                />
              )}
            </div>
            {previewLoadError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300"
              >
                {previewLoadError}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            />
            {isKm ? 'បើកបង្ហាញស្លាយនេះលើទំព័រដើម' : 'Show this slide on homepage'}
          </label>

          <button
            type="submit"
            data-testid="hero-slide-save-btn"
            disabled={saving || (!pendingMedia && !mediaUrlInput.trim())}
            className="btn-primary !py-2.5 !px-5 text-xs sm:text-sm min-w-[165px] disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : editingId ? (
              <Save className="w-4 h-4" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            {editingId
              ? isKm
                ? 'រក្សាទុកការកែប្រែ'
                : 'Update Slide'
              : isKm
                ? 'បន្ថែម និងរក្សាទុកស្លាយ'
                : 'Add & Save Slide'}
          </button>
        </div>
      </form>

      {saveNotice && (
        <div
          data-testid="hero-slide-save-msg"
          className={`text-xs font-semibold rounded-xl px-3.5 py-2.5 ${
            saveNotice.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
              : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70'
          }`}
        >
          {saveNotice.text}
        </div>
      )}

      {/* Existing Slides Queue */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">
            {isKm ? `បញ្ជីស្លាយបច្ចុប្បន្ន (${slides.length})` : `Active & Saved Slides (${slides.length})`}
          </h4>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden">
          {slides.map((slide, idx) => (
            <div
              key={slide.id}
              data-testid={`admin-hero-slide-row-${slide.id}`}
              className={`p-3 flex flex-col sm:flex-row sm:items-center gap-3 ${
                !slide.enabled ? 'opacity-60' : ''
              }`}
            >
              <div className="w-28 aspect-[1180/560] rounded-lg overflow-hidden bg-slate-900 shrink-0 border border-slate-200/70 dark:border-slate-700 relative">
                {slide.mediaType === 'video' ? (
                  slide.posterUrl ? (
                    <img
                      src={slide.posterUrl}
                      referrerPolicy="no-referrer"
                      alt={slide.titleKm || slide.titleEn || 'Video slide poster'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <video
                      src={slide.mediaUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                  )
                ) : (
                  <img
                    src={slide.mediaUrl}
                    referrerPolicy="no-referrer"
                    alt={slide.titleKm || slide.titleEn || 'Image slide'}
                    className="w-full h-full object-cover"
                  />
                )}
              </div>

              <div className="flex-1 min-w-0">
                <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                  {(isKm ? slide.titleKm : slide.titleEn) ||
                    slide.titleEn ||
                    slide.titleKm ||
                    (isKm ? `ស្លាយទី ${idx + 1}` : `Slide ${idx + 1}`)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-brand-600 dark:text-brand-400">
                    {slide.mediaType === 'video'
                      ? isKm
                        ? 'វីដេអូ MP4'
                        : 'MP4 Video'
                      : isKm
                        ? 'រូបភាព'
                        : 'Image'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {slide.mediaType === 'video'
                      ? isKm
                        ? 'ប្តូរពេលចប់ (≤ 15 វិនាទី)'
                        : 'Until end (max 15s)'
                      : `${slide.durationSeconds}s`}
                  </span>
                  {slide.mediaType === 'video' && slide.posterUrl && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{isKm ? 'មាន Poster' : 'Poster attached'}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{slide.enabled ? (isKm ? 'កំពុងបង្ហាញ' : 'Active') : isKm ? 'បានផ្អាក' : 'Hidden'}</span>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                <button
                  type="button"
                  onClick={() => moveSlide(idx, -1)}
                  disabled={idx === 0 || saving}
                  aria-label={`Move slide ${idx + 1} up`}
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveSlide(idx, 1)}
                  disabled={idx === slides.length - 1 || saving}
                  aria-label={`Move slide ${idx + 1} down`}
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void persistSlides(
                      slides.map((s) => (s.id === slide.id ? { ...s, enabled: !s.enabled } : s))
                    )
                  }
                  aria-label={slide.enabled ? 'Hide slide' : 'Show slide'}
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {slide.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => startEditSlide(slide)}
                  aria-label={`Edit slide ${idx + 1}`}
                  className="p-2 rounded-lg text-brand-600 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-950/40"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const remaining = slides.filter((s) => s.id !== slide.id);
                    void persistSlides(remaining);
                  }}
                  aria-label={`Delete slide ${idx + 1}`}
                  className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
