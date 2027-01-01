import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  Check,
  Copy,
  Database,
  ExternalLink,
  ImagePlus,
  LayoutGrid,
  List,
  Loader2,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  loadLocalCustomStudioTemplates,
  parseCustomStudioTemplates,
  saveLocalCustomStudioTemplates,
  type StudioCustomTemplateCategory,
  type StudioCustomTemplateItem,
  type StudioGender,
} from '@/lib/photoStudio';
import { supabase, type SiteContentRow } from '@/lib/supabase';

const STUDIO_SUPABASE_SQL = `-- 4x6 Photo Studio: Admin Samples (Male/Female), Clothing Styles & Storage Bucket
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin');
$$;

CREATE TABLE IF NOT EXISTS site_content (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  section text NOT NULL,
  key text NOT NULL,
  value_en text,
  value_km text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (section, key)
);
ALTER TABLE site_content ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "site_content_read" ON site_content;
CREATE POLICY "site_content_read" ON site_content FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "site_content_admin_insert" ON site_content;
CREATE POLICY "site_content_admin_insert" ON site_content FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "site_content_admin_update" ON site_content;
CREATE POLICY "site_content_admin_update" ON site_content FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE TABLE IF NOT EXISTS edu_studio_templates (
  id text PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('portrait', 'outfit', 'hairstyle', 'glasses')),
  gender text NOT NULL DEFAULT 'unisex' CHECK (gender IN ('male', 'female', 'unisex')),
  label_en text NOT NULL,
  label_km text NOT NULL DEFAULT '',
  image_url text NOT NULL,
  description text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE edu_studio_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "edu_studio_templates_read" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_read" ON edu_studio_templates FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "edu_studio_templates_admin_insert" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_admin_insert" ON edu_studio_templates FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "edu_studio_templates_admin_update" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_admin_update" ON edu_studio_templates FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "edu_studio_templates_admin_delete" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_admin_delete" ON edu_studio_templates FOR DELETE TO authenticated USING (public.is_admin());

INSERT INTO site_content (section, key, value_en, value_km)
VALUES ('photo_studio', 'customTemplates', '[]', '[]')
ON CONFLICT (section, key) DO NOTHING;

INSERT INTO storage.buckets (id, name, public)
VALUES ('studio-assets', 'studio-assets', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "studio_assets_public_read" ON storage.objects;
CREATE POLICY "studio_assets_public_read" ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'studio-assets');
DROP POLICY IF EXISTS "studio_assets_admin_insert" ON storage.objects;
CREATE POLICY "studio_assets_admin_insert" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'studio-assets' AND public.is_admin());
DROP POLICY IF EXISTS "studio_assets_admin_delete" ON storage.objects;
CREATE POLICY "studio_assets_admin_delete" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'studio-assets' AND public.is_admin());`;

async function resizeTemplateImageToBlobAndDataUrl(file: File): Promise<{
  dataUrl: string;
  blob: Blob;
  ext: 'png' | 'jpg';
  mime: string;
}> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Could not read file'));
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('Invalid image'));
    im.src = rawUrl;
  });

  const maxDim = 560;
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(64, Math.round(srcW * scale));
  canvas.height = Math.max(64, Math.round(srcH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const res = await fetch(rawUrl);
    return { dataUrl: rawUrl, blob: await res.blob(), ext: 'jpg', mime: 'image/jpeg' };
  }
  const preserveAlpha = file.type === 'image/png' || file.type === 'image/webp';
  if (!preserveAlpha) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const mime = preserveAlpha ? 'image/png' : 'image/jpeg';
  const ext: 'png' | 'jpg' = preserveAlpha ? 'png' : 'jpg';
  const dataUrl = preserveAlpha
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL('image/jpeg', 0.86);
  const blob = await new Promise<Blob>((resolve) => {
    canvas.toBlob((b) => resolve(b ?? new Blob()), mime, 0.86);
  });
  return { dataUrl, blob, ext, mime };
}

function buildAutoLabel(
  category: StudioCustomTemplateCategory,
  gender: StudioGender
): { en: string; km: string } {
  const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const genderEn = gender === 'male' ? 'Male' : gender === 'female' ? 'Female' : 'Studio';
  const genderKm = gender === 'male' ? 'បុរស' : gender === 'female' ? 'នារី' : 'ទូទៅ';
  switch (category) {
    case 'portrait':
      return { en: `${genderEn} Sample · ${stamp}`, km: `រូបគំរូ${genderKm} · ${stamp}` };
    case 'outfit':
      return { en: `${genderEn} Fashion Outfit · ${stamp}`, km: `ឈុតអាវ${genderKm} · ${stamp}` };
    case 'hairstyle':
      return { en: `${genderEn} Hairstyle · ${stamp}`, km: `ម៉ូតសក់${genderKm} · ${stamp}` };
    case 'glasses':
      return { en: `Glasses Style · ${stamp}`, km: `ម៉ូតវែនតា · ${stamp}` };
  }
}

function SafeThumbImg({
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
        className={`${className} grid place-items-center text-slate-400 dark:text-slate-500`}
      >
        <Camera className="w-4 h-4 opacity-70" />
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

export default function StudioTemplatesManagerCard({
  content,
  lang,
  onSaved,
}: {
  content: Record<string, SiteContentRow>;
  lang: 'en' | 'km';
  onSaved: () => void;
}) {
  const isKm = lang === 'km';
  const rawTemplates = content['photo_studio.customTemplates']?.value_en ?? '[]';

  const [items, setItems] = useState<StudioCustomTemplateItem[]>(() => {
    const fromCms = parseCustomStudioTemplates(rawTemplates);
    const fromLocal = loadLocalCustomStudioTemplates();
    const map = new Map<string, StudioCustomTemplateItem>();
    for (const entry of [...fromCms, ...fromLocal]) {
      map.set(entry.id, entry);
    }
    return Array.from(map.values());
  });

  const [category, setCategory] = useState<StudioCustomTemplateCategory>('outfit');
  const [gender, setGender] = useState<StudioGender>('female');
  const [labelEn, setLabelEn] = useState('');
  const [labelKm, setLabelKm] = useState('');
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [uploadedPreview, setUploadedPreview] = useState<{
    dataUrl: string;
    blob: Blob;
    ext: 'png' | 'jpg';
    mime: string;
    fileName: string;
  } | null>(null);
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [filterGender, setFilterGender] = useState<'all' | StudioGender>('all');
  const [filterCategory, setFilterCategory] = useState<'all' | StudioCustomTemplateCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [showSqlBox, setShowSqlBox] = useState(false);
  const [sqlCopied, setSqlCopied] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const fromCms = parseCustomStudioTemplates(content['photo_studio.customTemplates']?.value_en ?? '[]');
    const fromLocal = loadLocalCustomStudioTemplates();
    const map = new Map<string, StudioCustomTemplateItem>();
    for (const entry of [...fromCms, ...fromLocal]) {
      map.set(entry.id, entry);
    }
    setItems(Array.from(map.values()));
  }, [content]);

  async function resolveFinalImageUrl(itemId: string): Promise<string> {
    if (uploadedPreview) {
      // Attempt Supabase Storage upload first; gracefully fall back to compact compressed data URL
      try {
        const storagePath = `templates/${category}/${itemId}.${uploadedPreview.ext}`;
        const { error: upErr } = await supabase.storage
          .from('studio-assets')
          .upload(storagePath, uploadedPreview.blob, {
            contentType: uploadedPreview.mime,
            upsert: true,
          });
        if (!upErr) {
          const { data: urlData } = supabase.storage.from('studio-assets').getPublicUrl(storagePath);
          if (urlData?.publicUrl) {
            try {
              const probe = await fetch(urlData.publicUrl, { method: 'HEAD' });
              if (probe.ok) {
                return urlData.publicUrl;
              }
            } catch {
              // Fall back to embedded dataUrl if public bucket URL is unreachable
            }
          }
        }
      } catch {
        // Bucket not yet created — fall back to compact base64 data URL cleanly
      }
      return uploadedPreview.dataUrl;
    }
    return imageUrlInput.trim();
  }

  async function persistList(
    nextList: StudioCustomTemplateItem[],
    addedItem?: StudioCustomTemplateItem,
    removedId?: string
  ) {
    setSaving(true);
    setMsg(null);
    saveLocalCustomStudioTemplates(nextList);

    const json = JSON.stringify(nextList);
    let cmsError: string | null = null;

    const { error } = await supabase.from('site_content').upsert(
      {
        section: 'photo_studio',
        key: 'customTemplates',
        value_en: json,
        value_km: json,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'section,key' }
    );

    if (error) {
      cmsError = error.message;
    }

    // Also sync to dedicated edu_studio_templates table if migrated
    try {
      if (addedItem) {
        await supabase.from('edu_studio_templates').upsert({
          id: addedItem.id,
          category: addedItem.category,
          gender: addedItem.gender ?? 'unisex',
          label_en: addedItem.labelEn,
          label_km: addedItem.labelKm,
          image_url: addedItem.imageUrl,
          description: addedItem.description ?? '',
          created_at: addedItem.createdAt,
        });
      }
      if (removedId) {
        await supabase.from('edu_studio_templates').delete().eq('id', removedId);
      }
    } catch {
      // Optional table before migration
    }

    setSaving(false);
    setItems(nextList);
    onSaved();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('edu-studio-templates-updated'));
    }

    if (cmsError) {
      setMsg({
        ok: true,
        text: isKm
          ? `បានរក្សាទុកក្នុងកម្មវិធីភ្លាមៗ! (ចំណាំ Supabase៖ ${cmsError} — ចុច "Supabase SQL" ដើម្បី Run SQL បើកការរក្សាទុកលើ Cloud)`
          : `Saved to Studio immediately! (Supabase note: ${cmsError} — Run the SQL script below to enable cloud table & storage sync.)`,
      });
      return true;
    }

    setMsg({
      ok: true,
      text: isKm
        ? 'បានរក្សាទុករូបគំរូទៅ Supabase និង 4×6 Studio ដោយជោគជ័យ!'
        : 'Saved! Sample images & fashion styles synced to Supabase and /photo-studio.',
    });
    setTimeout(() => setMsg(null), 5000);
    return true;
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const hasImage = Boolean(uploadedPreview || imageUrlInput.trim());
    if (!hasImage) {
      setMsg({
        ok: false,
        text: isKm
          ? 'សូមផ្ទុករូបភាព ឬបញ្ចូលតំណភ្ជាប់ URL រូបភាពជាមុនសិន។'
          : 'Please upload an image file or paste an image URL before saving.',
      });
      return;
    }

    const itemId = `custom-${category}-${gender}-${Date.now()}`;
    const finalUrl = await resolveFinalImageUrl(itemId);
    const auto = buildAutoLabel(category, gender);
    const resolvedEn = labelEn.trim() || auto.en;
    const resolvedKm = labelKm.trim() || labelEn.trim() || auto.km;

    const newItem: StudioCustomTemplateItem = {
      id: itemId,
      category,
      gender,
      labelEn: resolvedEn,
      labelKm: resolvedKm,
      imageUrl: finalUrl,
      description:
        description.trim() ||
        `${gender === 'female' ? 'Women' : gender === 'male' ? 'Men' : 'Formal'} ${resolvedEn} realistic photo`,
      createdAt: new Date().toISOString(),
    };

    const ok = await persistList([newItem, ...items], newItem);
    if (ok) {
      setLabelEn('');
      setLabelKm('');
      setImageUrlInput('');
      setUploadedPreview(null);
      setDescription('');
    }
  }

  async function handleFileSelect(file?: File | null) {
    if (!file) return;
    try {
      const processed = await resizeTemplateImageToBlobAndDataUrl(file);
      setUploadedPreview({ ...processed, fileName: file.name });
      setImageUrlInput('');
      if (!labelEn.trim()) {
        const clean = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        if (clean) setLabelEn(clean);
      }
      setMsg(null);
    } catch {
      setMsg({
        ok: false,
        text: isKm ? 'មិនអាចអានឯកសាររូបភាពនេះបានទេ។' : 'Could not read that image file.',
      });
    }
  }

  const categoryLabels: Record<StudioCustomTemplateCategory, { en: string; km: string }> = {
    outfit: { en: 'Clothing / Fashion Style', km: 'ឈុតអាវ / ស្តាយម៉ូដសម្លៀកបំពាក់' },
    portrait: { en: 'Sample Portrait (Male / Female)', km: 'រូបគំរូមនុស្ស (ប្រុស / ស្រី)' },
    hairstyle: { en: 'Hairstyle Photo', km: 'ម៉ូតសក់' },
    glasses: { en: 'Eyeglasses', km: 'វែនតា' },
  };

  const genderLabels: Record<StudioGender, { en: string; km: string }> = {
    male: { en: 'Male', km: 'ប្រុស' },
    female: { en: 'Female', km: 'ស្រី' },
    unisex: { en: 'Unisex', km: 'ទូទៅ' },
  };

  const activePreviewUrl = uploadedPreview?.dataUrl || imageUrlInput.trim() || null;
  const visibleItems = items.filter((item) => {
    if (filterGender !== 'all' && (item.gender ?? 'unisex') !== filterGender) return false;
    if (filterCategory !== 'all' && item.category !== filterCategory) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      item.labelEn.toLowerCase().includes(q) ||
      item.labelKm.toLowerCase().includes(q) ||
      (item.description ?? '').toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q)
    );
  });

  return (
    <div data-testid="admin-photo-studio-templates" className="card p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid place-items-center w-10 h-10 rounded-xl bg-brand-500/15 text-brand-600 dark:text-brand-400 shrink-0">
            <Camera className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              {isKm
                ? 'រូបគំរូ 4×6 Studio (ប្រុស / ស្រី និងឈុតម៉ូដពិត)'
                : '4×6 Photo Studio · Male / Female Samples & Fashion Upload'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isKm
                ? 'ផ្ទុករូបភាពដោយផ្ទាល់ ឬបញ្ចូល URL សម្រាប់បុរស និងនារី រួចចុច Save ដើម្បីបង្ហាញលើទំព័រ 4×6 Studio ។'
                : 'Upload real clothing photos, Male/Female sample portraits, or paste an image URL, then click Save to sync.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="toggle-studio-sql-btn"
            onClick={() => setShowSqlBox((v) => !v)}
            className="btn-outline !py-1.5 !px-3 text-xs whitespace-nowrap"
          >
            <Database className="w-3.5 h-3.5 text-brand-500" />
            Supabase SQL
          </button>
          <Link to="/photo-studio" className="btn-outline !py-1.5 !px-3 text-xs whitespace-nowrap">
            <ExternalLink className="w-3.5 h-3.5 text-brand-500" />
            {isKm ? 'បើក Photo Studio' : 'Open Studio'}
          </Link>
        </div>
      </div>

      {showSqlBox && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-sky-300">
              {isKm ? 'កូដ SQL សម្រាប់ Supabase SQL Editor (Copy & Run)' : 'Complete Studio Supabase SQL (Copy & Run)'}
            </span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(STUDIO_SUPABASE_SQL);
                setSqlCopied(true);
                setTimeout(() => setSqlCopied(false), 2500);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold"
            >
              {sqlCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {sqlCopied ? (isKm ? 'បានចម្លង!' : 'Copied!') : (isKm ? 'ចម្លង SQL' : 'Copy SQL')}
            </button>
          </div>
          <pre className="text-[11px] font-mono overflow-x-auto max-h-56 leading-relaxed text-slate-200">
            <code>{STUDIO_SUPABASE_SQL}</code>
          </pre>
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="grid grid-cols-1 md:grid-cols-12 gap-3.5 bg-slate-50/80 dark:bg-slate-900/50 rounded-2xl p-4 border border-slate-200/70 dark:border-slate-800"
      >
        <div className="md:col-span-4">
          <label htmlFor="studio-tpl-cat" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            {isKm ? 'ប្រភេទរូបគំរូ' : 'Category'}
          </label>
          <select
            id="studio-tpl-cat"
            data-testid="studio-tpl-category"
            value={category}
            onChange={(e) => setCategory(e.target.value as StudioCustomTemplateCategory)}
            className="input text-xs sm:text-sm"
          >
            {(['outfit', 'portrait', 'hairstyle', 'glasses'] as StudioCustomTemplateCategory[]).map((cat) => (
              <option key={cat} value={cat}>
                {isKm ? categoryLabels[cat].km : categoryLabels[cat].en}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-4">
          <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            {isKm ? 'សម្រាប់ភេទ (ប្រុស / ស្រី)' : 'Target Gender (Male / Female)'}
          </span>
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Target Gender">
            {(['male', 'female', 'unisex'] as StudioGender[]).map((g) => (
              <button
                key={g}
                type="button"
                data-testid={`studio-tpl-gender-${g}`}
                onClick={() => setGender(g)}
                className={`py-2 px-2 rounded-xl border text-xs font-bold transition ${
                  gender === g
                    ? 'bg-brand-600 border-brand-600 text-white shadow-sm'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-brand-400'
                }`}
              >
                {isKm ? genderLabels[g].km : genderLabels[g].en}
              </button>
            ))}
          </div>
        </div>

        <div className="md:col-span-4">
          <label htmlFor="studio-tpl-en" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            {isKm ? 'ឈ្មោះ (English — ទំនេរក៏បាន)' : 'Style Name (English — auto-fills)'}
          </label>
          <input
            id="studio-tpl-en"
            data-testid="studio-tpl-label-en"
            value={labelEn}
            onChange={(e) => setLabelEn(e.target.value)}
            placeholder="e.g. Women Executive Navy Suit"
            className="input text-xs sm:text-sm"
          />
        </div>

        <div className="md:col-span-4">
          <label htmlFor="studio-tpl-km" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            {isKm ? 'ឈ្មោះ (ខ្មែរ)' : 'Style Name (Khmer)'}
          </label>
          <input
            id="studio-tpl-km"
            data-testid="studio-tpl-label-km"
            value={labelKm}
            onChange={(e) => setLabelKm(e.target.value)}
            placeholder="ឧ. ឈុតនារីខៀវផ្លូវការ"
            className="input text-xs sm:text-sm"
          />
        </div>

        <div className="md:col-span-4">
          <label htmlFor="studio-tpl-desc" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            {isKm ? 'ការពិពណ៌នាម៉ូដ (AI Style Note)' : 'Fashion Description (Optional)'}
          </label>
          <input
            id="studio-tpl-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={isKm ? 'ឧ. អាវធំកបើកសាច់ក្រណាត់ស្អាត...' : 'Tailored collar, natural lapel texture...'}
            className="input text-xs sm:text-sm"
          />
        </div>

        <div className="md:col-span-4">
          <label htmlFor="studio-tpl-url" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            {isKm ? 'បញ្ចូល URL រូបភាព (ឬផ្ទុកពីម៉ាស៊ីន)' : 'Image URL (or Upload File)'}
          </label>
          <input
            id="studio-tpl-url"
            data-testid="studio-tpl-url"
            value={imageUrlInput}
            onChange={(e) => {
              setImageUrlInput(e.target.value);
              if (e.target.value.trim()) setUploadedPreview(null);
            }}
            placeholder="https://example.com/photo.jpg"
            className="input text-xs sm:text-sm font-mono"
          />
        </div>

        {/* Direct File Upload + Visual Preview + Save Button */}
        <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200/70 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3">
            <label className="btn-outline !py-2 !px-3.5 text-xs cursor-pointer whitespace-nowrap">
              <ImagePlus className="w-4 h-4 text-brand-500" />
              {isKm ? 'ផ្ទុករូបភាពពីម៉ាស៊ីន' : 'Upload Photo File'}
              <input
                type="file"
                data-testid="studio-tpl-file-input"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  handleFileSelect(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>

            {activePreviewUrl && (
              <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 pr-2.5">
                <SafeThumbImg
                  src={activePreviewUrl}
                  alt="Preview"
                  className="w-10 h-10 rounded-lg object-cover bg-slate-100 dark:bg-slate-800"
                />
                <div className="text-[11px] max-w-[160px] truncate font-medium text-slate-700 dark:text-slate-200">
                  {uploadedPreview ? uploadedPreview.fileName : isKm ? 'រូបភាពពី URL' : 'URL Preview'}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setUploadedPreview(null);
                    setImageUrlInput('');
                  }}
                  aria-label="Clear preview"
                  className="text-slate-400 hover:text-rose-500 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <button
            type="submit"
            data-testid="studio-tpl-add-btn"
            disabled={saving || (!uploadedPreview && !imageUrlInput.trim())}
            className="btn-primary !py-2.5 !px-5 text-xs sm:text-sm min-w-[150px] disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {isKm ? 'រក្សាទុក (Save)' : 'Save to Studio'}
          </button>
        </div>
      </form>

      {msg && (
        <div
          data-testid="studio-tpl-save-msg"
          className={`text-xs font-semibold rounded-xl px-3.5 py-2.5 ${
            msg.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
              : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Saved Templates: Bounded Scrollable List/Table + Compact Grid Toggle */}
      <div className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
              {isKm ? `រូបគំរូដែលបានរក្សាទុក (${visibleItems.length})` : `Saved Custom Templates (${visibleItems.length})`}
            </span>

            {/* Category filter */}
            <select
              aria-label={isKm ? 'ច្រោះតាមប្រភេទ' : 'Filter by category'}
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value as 'all' | StudioCustomTemplateCategory)}
              className="input !w-auto !py-1.5 !px-2.5 text-xs min-h-[36px]"
            >
              <option value="all">{isKm ? 'គ្រប់ប្រភេទ' : 'All Categories'}</option>
              {(['outfit', 'portrait', 'hairstyle', 'glasses'] as StudioCustomTemplateCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {isKm ? categoryLabels[cat].km : categoryLabels[cat].en}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial min-w-[160px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isKm ? 'ស្វែងរកឈ្មោះ...' : 'Search styles...'}
                className="input !py-1.5 !pl-8 !pr-2.5 text-xs min-h-[36px]"
              />
            </div>

            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
              {(['all', 'male', 'female', 'unisex'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setFilterGender(g)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition ${
                    filterGender === g
                      ? 'bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {g === 'all'
                    ? isKm
                      ? 'ទាំងអស់'
                      : 'All'
                    : isKm
                    ? genderLabels[g].km
                    : genderLabels[g].en}
                </button>
              ))}
            </div>

            {/* List vs Grid Switch */}
            <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label={isKm ? 'ទម្រង់តារាង' : 'List view'}
                data-testid="studio-view-list-btn"
                className={`p-1.5 rounded-lg transition ${
                  viewMode === 'list'
                    ? 'bg-brand-600 text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label={isKm ? 'ទម្រង់ក្រឡាចត្រង្គ' : 'Grid view'}
                data-testid="studio-view-grid-btn"
                className={`p-1.5 rounded-lg transition ${
                  viewMode === 'grid'
                    ? 'bg-brand-600 text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {visibleItems.length === 0 ? (
          <div className="text-xs text-slate-500 dark:text-slate-400 text-center py-5 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
            {isKm
              ? 'មិនមានរូបគំរូត្រូវនឹងការស្វែងរកទេ — ផ្ទុករូបភាពបុរស ឬនារីខាងលើ ហើយចុច "រក្សាទុក (Save)"។'
              : 'No matching templates found. Upload a Male/Female sample or fashion photo above and click Save.'}
          </div>
        ) : viewMode === 'list' ? (
          <div
            data-testid="studio-templates-scrollbox"
            className="max-h-[380px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70"
          >
            {/* Desktop Sticky Table */}
            <table className="hidden md:table w-full text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 text-left text-xs uppercase text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-2.5 pl-3.5">{isKm ? 'រូបភាព' : 'Photo'}</th>
                  <th className="p-2.5">{isKm ? 'ឈ្មោះម៉ូដ' : 'Style Name'}</th>
                  <th className="p-2.5">{isKm ? 'ប្រភេទ' : 'Category'}</th>
                  <th className="p-2.5">{isKm ? 'ភេទ' : 'Gender'}</th>
                  <th className="p-2.5 pr-3.5 text-right">{isKm ? 'សកម្មភាព' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleItems.map((item) => {
                  const g = item.gender ?? 'unisex';
                  return (
                    <tr
                      key={item.id}
                      data-testid={`admin-studio-item-${item.id}`}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <td className="p-2 pl-3.5 w-14">
                        <SafeThumbImg
                          src={item.imageUrl}
                          alt={isKm ? item.labelKm : item.labelEn}
                          className="w-11 h-11 rounded-lg object-cover bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700"
                        />
                      </td>
                      <td className="p-2.5 min-w-0">
                        <div className="font-semibold text-xs text-slate-900 dark:text-slate-100 truncate max-w-[260px]">
                          {isKm ? item.labelKm : item.labelEn}
                        </div>
                        {item.description && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                            {item.description}
                          </div>
                        )}
                      </td>
                      <td className="p-2.5 text-xs font-semibold text-brand-600 dark:text-brand-400 whitespace-nowrap">
                        {isKm ? categoryLabels[item.category].km : categoryLabels[item.category].en}
                      </td>
                      <td className="p-2.5 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {isKm ? genderLabels[g].km : genderLabels[g].en}
                      </td>
                      <td className="p-2.5 pr-3.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            persistList(
                              items.filter((x) => x.id !== item.id),
                              undefined,
                              item.id
                            )
                          }
                          aria-label={`Delete ${item.labelEn}`}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{isKm ? 'លុប' : 'Delete'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Mobile Compact Stacked List */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {visibleItems.map((item) => {
                const g = item.gender ?? 'unisex';
                return (
                  <div
                    key={item.id}
                    data-testid={`admin-studio-item-mobile-${item.id}`}
                    className="p-3 flex items-center gap-3"
                  >
                    <SafeThumbImg
                      src={item.imageUrl}
                      alt={isKm ? item.labelKm : item.labelEn}
                      className="w-12 h-12 rounded-xl object-cover bg-slate-100 dark:bg-slate-800 shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {isKm ? item.labelKm : item.labelEn}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {isKm ? categoryLabels[item.category].km : categoryLabels[item.category].en} ·{' '}
                        {isKm ? genderLabels[g].km : genderLabels[g].en}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        persistList(
                          items.filter((x) => x.id !== item.id),
                          undefined,
                          item.id
                        )
                      }
                      aria-label={`Delete ${item.labelEn}`}
                      className="min-w-[38px] min-h-[38px] grid place-items-center rounded-xl text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div
            data-testid="studio-templates-scrollbox"
            className="max-h-[380px] overflow-y-auto pr-1 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 bg-slate-50/40 dark:bg-slate-950/30"
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
              {visibleItems.map((item) => {
                const g = item.gender ?? 'unisex';
                return (
                  <div
                    key={item.id}
                    data-testid={`admin-studio-item-${item.id}`}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col"
                  >
                    <div className="aspect-square bg-slate-100 dark:bg-slate-800 flex items-center justify-center p-1.5 overflow-hidden relative">
                      <SafeThumbImg
                        src={item.imageUrl}
                        alt={isKm ? item.labelKm : item.labelEn}
                        className="w-full h-full object-cover rounded-lg"
                      />
                      <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-slate-900/75 text-white text-[9px] font-bold uppercase">
                        {isKm ? genderLabels[g].km : genderLabels[g].en}
                      </span>
                    </div>
                    <div className="p-2 flex-1 flex flex-col justify-between gap-1.5">
                      <div>
                        <span className="inline-block text-[10px] font-bold uppercase tracking-wide text-brand-600 dark:text-brand-400">
                          {isKm ? categoryLabels[item.category].km : categoryLabels[item.category].en}
                        </span>
                        <div className="text-xs font-semibold truncate text-slate-800 dark:text-slate-100">
                          {isKm ? item.labelKm : item.labelEn}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          persistList(
                            items.filter((x) => x.id !== item.id),
                            undefined,
                            item.id
                          )
                        }
                        aria-label={`Delete ${item.labelEn}`}
                        className="text-[11px] font-semibold text-rose-500 hover:text-rose-600 inline-flex items-center gap-1 self-end"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {isKm ? 'លុប' : 'Delete'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
