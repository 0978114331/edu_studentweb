import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  Check,
  Copy,
  Database,
  ExternalLink,
  ImagePlus,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import {
  BACKGROUND_PRESETS,
  DEFAULT_FEMALE_SAMPLE_PORTRAIT_URL,
  DEFAULT_SAMPLE_PORTRAIT_URL,
  mergeStudioTemplates,
  parseCustomStudioTemplates,
  parseStudioNetworkDefaults,
  type StudioCustomTemplateCategory,
  type StudioCustomTemplateItem,
  type StudioNetworkDefaults,
  type StudioSampleGender,
} from '@/lib/photoStudio';
import { supabase, type SiteContentRow } from '@/lib/supabase';

export const PHOTO_STUDIO_SUPABASE_SQL = `-- EDU 4x6 AI Photo Studio: Complete Supabase CMS & Storage Setup SQL
-- Run this in Supabase SQL Editor (Project -> SQL Editor -> New Query)

-- 1. Ensure site_content table exists with RLS policies
CREATE TABLE IF NOT EXISTS public.site_content (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  section text NOT NULL,
  key text NOT NULL,
  value_en text NOT NULL DEFAULT '',
  value_km text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (section, key)
);

ALTER TABLE public.site_content ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "site_content_public_read" ON public.site_content;
CREATE POLICY "site_content_public_read"
  ON public.site_content FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "site_content_admin_insert" ON public.site_content;
CREATE POLICY "site_content_admin_insert"
  ON public.site_content FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "site_content_admin_update" ON public.site_content;
CREATE POLICY "site_content_admin_update"
  ON public.site_content FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "site_content_admin_delete" ON public.site_content;
CREATE POLICY "site_content_admin_delete"
  ON public.site_content FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 2. Seed Photo Studio CMS rows (Male/Female Samples, Network Card Defaults, Custom Templates)
INSERT INTO public.site_content (section, key, value_en, value_km)
VALUES
  ('photo_studio', 'sampleMale', '${DEFAULT_SAMPLE_PORTRAIT_URL}', '${DEFAULT_SAMPLE_PORTRAIT_URL}'),
  ('photo_studio', 'sampleFemale', '${DEFAULT_FEMALE_SAMPLE_PORTRAIT_URL}', '${DEFAULT_FEMALE_SAMPLE_PORTRAIT_URL}'),
  ('photo_studio', 'networkDefaults', '{"defaultSampleGender":"female","defaultOutfitId":null,"defaultHairstyleId":"none","defaultGlassesId":"none","defaultBgHex":"#1d4ed8"}', '{"defaultSampleGender":"female","defaultOutfitId":null,"defaultHairstyleId":"none","defaultGlassesId":"none","defaultBgHex":"#1d4ed8"}'),
  ('photo_studio', 'customTemplates', '[]', '[]')
ON CONFLICT (section, key) DO NOTHING;

-- 3. Optional public storage bucket for uploaded studio outfits & sample portraits
INSERT INTO storage.buckets (id, name, public)
VALUES ('photo-studio-assets', 'photo-studio-assets', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "photo_studio_assets_public_read" ON storage.objects;
CREATE POLICY "photo_studio_assets_public_read"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'photo-studio-assets');

DROP POLICY IF EXISTS "photo_studio_assets_admin_write" ON storage.objects;
CREATE POLICY "photo_studio_assets_admin_write"
  ON storage.objects FOR ALL
  TO authenticated
  USING (bucket_id = 'photo-studio-assets' AND public.is_admin())
  WITH CHECK (bucket_id = 'photo-studio-assets' AND public.is_admin());
`;

async function resizeTemplateImageToDataUrl(file: File, maxDim = 640): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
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
    im.src = dataUrl;
  });

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(64, Math.round(srcW * scale));
  canvas.height = Math.max(64, Math.round(srcH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const preserveAlpha = file.type === 'image/png' || file.type === 'image/webp';
  return preserveAlpha
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL('image/jpeg', 0.86);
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
  const rawMaleUrl = content['photo_studio.sampleMale']?.value_en || DEFAULT_SAMPLE_PORTRAIT_URL;
  const rawFemaleUrl =
    content['photo_studio.sampleFemale']?.value_en || DEFAULT_FEMALE_SAMPLE_PORTRAIT_URL;
  const rawNetDefaults = content['photo_studio.networkDefaults']?.value_en ?? '{}';

  const [items, setItems] = useState<StudioCustomTemplateItem[]>(() =>
    parseCustomStudioTemplates(rawTemplates)
  );
  const [sampleMaleUrl, setSampleMaleUrl] = useState<string>(rawMaleUrl);
  const [sampleFemaleUrl, setSampleFemaleUrl] = useState<string>(rawFemaleUrl);
  const [networkDefaults, setNetworkDefaults] = useState<StudioNetworkDefaults>(() =>
    parseStudioNetworkDefaults(rawNetDefaults)
  );

  const [category, setCategory] = useState<StudioCustomTemplateCategory>('outfit');
  const [gender, setGender] = useState<StudioSampleGender>('all');
  const [labelEn, setLabelEn] = useState('');
  const [labelKm, setLabelKm] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [description, setDescription] = useState('');

  const [savingSamples, setSavingSamples] = useState(false);
  const [savingNetwork, setSavingNetwork] = useState(false);
  const [savingTemplates, setSavingTemplates] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [showSql, setShowSql] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setItems(parseCustomStudioTemplates(content['photo_studio.customTemplates']?.value_en ?? '[]'));
    setSampleMaleUrl(
      content['photo_studio.sampleMale']?.value_en?.trim() || DEFAULT_SAMPLE_PORTRAIT_URL
    );
    setSampleFemaleUrl(
      content['photo_studio.sampleFemale']?.value_en?.trim() || DEFAULT_FEMALE_SAMPLE_PORTRAIT_URL
    );
    setNetworkDefaults(
      parseStudioNetworkDefaults(content['photo_studio.networkDefaults']?.value_en ?? '{}')
    );
  }, [content]);

  const mergedCatalog = useMemo(
    () =>
      mergeStudioTemplates(items, {
        maleUrl: sampleMaleUrl,
        femaleUrl: sampleFemaleUrl,
      }),
    [items, sampleMaleUrl, sampleFemaleUrl]
  );

  function showToast(ok: boolean, text: string) {
    setMsg({ ok, text });
    window.setTimeout(() => setMsg(null), 4500);
  }

  async function upsertSiteRow(key: string, valEn: string, valKm = valEn): Promise<string | null> {
    const { error } = await supabase.from('site_content').upsert(
      {
        section: 'photo_studio',
        key,
        value_en: valEn,
        value_km: valKm,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'section,key' }
    );
    return error ? error.message : null;
  }

  async function handleSaveSamples() {
    setSavingSamples(true);
    setMsg(null);
    const male = sampleMaleUrl.trim() || DEFAULT_SAMPLE_PORTRAIT_URL;
    const female = sampleFemaleUrl.trim() || DEFAULT_FEMALE_SAMPLE_PORTRAIT_URL;
    const err1 = await upsertSiteRow('sampleMale', male, male);
    const err2 = await upsertSiteRow('sampleFemale', female, female);
    setSavingSamples(false);
    if (err1 || err2) {
      showToast(false, err1 || err2 || 'Save failed');
      return;
    }
    setSampleMaleUrl(male);
    setSampleFemaleUrl(female);
    onSaved();
    showToast(
      true,
      isKm
        ? 'បានរក្សាទុករូបគំរូបុរស និងស្ត្រីដោយជោគជ័យ!'
        : 'Male and Female sample portraits saved successfully!'
    );
  }

  async function handleSaveNetworkDefaults() {
    setSavingNetwork(true);
    setMsg(null);
    const json = JSON.stringify(networkDefaults);
    const err = await upsertSiteRow('networkDefaults', json, json);
    setSavingNetwork(false);
    if (err) {
      showToast(false, err);
      return;
    }
    onSaved();
    showToast(
      true,
      isKm
        ? 'បានរក្សាទុករូបគំរូលំនាំដើមក្នុងប្រអប់ Network ហើយ!'
        : 'Network pipeline card default samples saved!'
    );
  }

  async function persistList(nextList: StudioCustomTemplateItem[]) {
    setSavingTemplates(true);
    setMsg(null);
    const json = JSON.stringify(nextList);
    const err = await upsertSiteRow('customTemplates', json, json);
    setSavingTemplates(false);
    if (err) {
      showToast(false, err);
      return false;
    }
    setItems(nextList);
    onSaved();
    showToast(
      true,
      isKm
        ? 'បានរក្សាទុកឈុតអាវ និងរូបគំរូស្ទូឌីយោទៅ Supabase ហើយ!'
        : 'Studio fashion templates saved to Supabase!'
    );
    return true;
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!labelEn.trim() || !imageUrl.trim()) return;
    const newItem: StudioCustomTemplateItem = {
      id: `custom-${category}-${Date.now()}`,
      category,
      labelEn: labelEn.trim(),
      labelKm: labelKm.trim() || labelEn.trim(),
      imageUrl: imageUrl.trim(),
      description: description.trim() || labelEn.trim(),
      gender,
      createdAt: new Date().toISOString(),
    };
    const ok = await persistList([newItem, ...items]);
    if (ok) {
      setLabelEn('');
      setLabelKm('');
      setImageUrl('');
      setDescription('');
    }
  }

  async function handleFileUploadToSetter(
    file: File | undefined,
    setter: (val: string) => void,
    maxDim = 640
  ) {
    if (!file) return;
    try {
      const resized = await resizeTemplateImageToDataUrl(file, maxDim);
      setter(resized);
    } catch {
      showToast(
        false,
        isKm ? 'មិនអាចអានឯកសាររូបភាពនេះបានទេ។' : 'Could not read image file.'
      );
    }
  }

  const handleCopySql = async () => {
    try {
      await navigator.clipboard?.writeText(PHOTO_STUDIO_SUPABASE_SQL);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      // Clipboard blocked
    }
  };

  const categoryLabels: Record<StudioCustomTemplateCategory, { en: string; km: string }> = {
    outfit: { en: 'Real Clothing / Fashion', km: 'ឈុតអាវពិត / ម៉ូតសម្លៀកបំពាក់' },
    hairstyle: { en: 'Hairstyle', km: 'ម៉ូតសក់' },
    glasses: { en: 'Glasses', km: 'វែនតា' },
    portrait: { en: 'Extra Sample Portrait', km: 'រូបគំរូមនុស្សបន្ថែម' },
  };

  return (
    <div data-testid="admin-photo-studio-templates" className="space-y-6">
      {/* Header */}
      <div className="card p-5 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="grid place-items-center w-10 h-10 rounded-xl bg-brand-500/15 text-brand-600 dark:text-brand-400 shrink-0">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                {isKm
                  ? 'គ្រប់គ្រងរូបគំរូ 4x6 Studio (រក្សាទុកក្នុង Supabase)'
                  : '4×6 Photo Studio · Sample Portraits & Fashion Manager'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isKm
                  ? 'កំណត់រូបគំរូបុរស-ស្ត្រី រូបលំនាំដើមក្នុងប្រអប់ Network និងបន្ថែមម៉ូតសម្លៀកបំពាក់ពិតៗ ចូល Database។'
                  : 'Upload Male & Female sample portraits, customize Network pipeline card samples, and manage real clothing photos.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowSql((s) => !s)}
              className="btn-outline !py-1.5 !px-3 text-xs whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5 text-indigo-500" />
              {isKm ? 'កូដ SQL Supabase' : 'Supabase SQL'}
            </button>
            <Link to="/photo-studio" className="btn-outline !py-1.5 !px-3 text-xs whitespace-nowrap">
              <ExternalLink className="w-3.5 h-3.5 text-brand-500" />
              {isKm ? 'បើក Photo Studio' : 'Open Studio'}
            </Link>
          </div>
        </div>

        {msg && (
          <div
            data-testid="admin-studio-status-msg"
            className={`text-xs font-semibold rounded-xl px-4 py-3 border ${
              msg.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
            }`}
          >
            {msg.text}
          </div>
        )}

        {showSql && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-sky-300">
                {isKm
                  ? 'កូដ SQL ពេញលេញសម្រាប់ Supabase (ចម្លងទៅ Run ក្នុង SQL Editor)'
                  : 'Complete Supabase SQL for 4×6 Photo Studio CMS & Storage'}
              </span>
              <button
                type="button"
                onClick={handleCopySql}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold"
              >
                {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSql ? (isKm ? 'បានចម្លង' : 'Copied') : isKm ? 'ចម្លង SQL' : 'Copy SQL'}
              </button>
            </div>
            <pre className="text-[11px] font-mono overflow-x-auto max-h-64 p-3 rounded-xl bg-slate-900 border border-slate-800 text-slate-200">
              <code>{PHOTO_STUDIO_SUPABASE_SQL}</code>
            </pre>
          </div>
        )}

        {/* Section 1: Male & Female Sample Portraits Upload + Save */}
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <User className="w-4 h-4 text-brand-500" />
                {isKm
                  ? 'រូបគំរូអ្នកប្រើប្រាស់ (បុរស និង ស្ត្រី)'
                  : 'Male & Female Sample Portraits'}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isKm
                  ? 'ផ្ទុករូបផ្ទាល់ ឬបិទភ្ជាប់ URL រូបភាពសម្រាប់បុរស និងស្ត្រី រួចចុច Save ដើម្បីប្រើលើទំព័រ 4x6 Studio។'
                  : 'Upload directly or paste an image URL for Male and Female sample portraits, then click Save.'}
              </p>
            </div>
            <button
              type="button"
              data-testid="save-sample-portraits-btn"
              onClick={handleSaveSamples}
              disabled={savingSamples}
              className="btn-primary !py-2 !px-4 text-xs sm:text-sm whitespace-nowrap disabled:opacity-60"
            >
              {savingSamples ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {isKm ? 'រក្សាទុក (Save)' : 'Save Portraits'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Male Sample Card */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-sky-600 dark:text-sky-400">
                  {isKm ? 'រូបគំរូ · បុរស (Male)' : 'Male Sample Portrait'}
                </span>
                <button
                  type="button"
                  onClick={() => setSampleMaleUrl(DEFAULT_SAMPLE_PORTRAIT_URL)}
                  className="text-[11px] font-semibold text-slate-500 hover:text-brand-600 inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  {isKm ? 'លំនាំដើម' : 'Reset'}
                </button>
              </div>
              <div className="flex items-start gap-3">
                <div className="w-20 h-24 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
                  <img
                    src={sampleMaleUrl || DEFAULT_SAMPLE_PORTRAIT_URL}
                    alt="Male sample"
                    className="w-full h-full object-cover object-top"
                  />
                </div>
                <div className="flex-1 space-y-2 min-w-0">
                  <input
                    data-testid="admin-sample-male-url"
                    value={sampleMaleUrl}
                    onChange={(e) => setSampleMaleUrl(e.target.value)}
                    placeholder="https://... or /assets/..."
                    className="input text-xs font-mono"
                  />
                  <label className="btn-outline !py-1.5 !px-3 text-xs cursor-pointer inline-flex items-center gap-1.5">
                    <ImagePlus className="w-3.5 h-3.5 text-brand-500" />
                    {isKm ? 'ផ្ទុករូបបុរស' : 'Upload Male Photo'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        handleFileUploadToSetter(e.target.files?.[0], setSampleMaleUrl, 768);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Female Sample Card */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-rose-600 dark:text-rose-400">
                  {isKm ? 'រូបគំរូ · ស្ត្រី (Female)' : 'Female Sample Portrait'}
                </span>
                <button
                  type="button"
                  onClick={() => setSampleFemaleUrl(DEFAULT_FEMALE_SAMPLE_PORTRAIT_URL)}
                  className="text-[11px] font-semibold text-slate-500 hover:text-brand-600 inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  {isKm ? 'លំនាំដើម' : 'Reset'}
                </button>
              </div>
              <div className="flex items-start gap-3">
                <div className="w-20 h-24 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
                  <img
                    src={sampleFemaleUrl || DEFAULT_FEMALE_SAMPLE_PORTRAIT_URL}
                    alt="Female sample"
                    className="w-full h-full object-cover object-top"
                  />
                </div>
                <div className="flex-1 space-y-2 min-w-0">
                  <input
                    data-testid="admin-sample-female-url"
                    value={sampleFemaleUrl}
                    onChange={(e) => setSampleFemaleUrl(e.target.value)}
                    placeholder="https://... or /assets/..."
                    className="input text-xs font-mono"
                  />
                  <label className="btn-outline !py-1.5 !px-3 text-xs cursor-pointer inline-flex items-center gap-1.5">
                    <ImagePlus className="w-3.5 h-3.5 text-rose-500" />
                    {isKm ? 'ផ្ទុករូបស្ត្រី' : 'Upload Female Photo'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        handleFileUploadToSetter(e.target.files?.[0], setSampleFemaleUrl, 768);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Section 2: Network Card Default Samples Controller */}
        <div className="rounded-2xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-500" />
                {isKm
                  ? 'រូបគំរូក្នុងប្រអប់កាតបណ្តាញ (Network Pipeline Cards)'
                  : 'Default Samples Inside Network Pipeline Cards'}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isKm
                  ? 'កំណត់រូបភាព ឈុតអាវ ម៉ូតសក់ វែនតា និងពណ៌ Background ដែលបង្ហាញជាគំរូដំបូងក្នុងប្រអប់ Network លើទំព័រ Studio។'
                  : 'Control the default portrait, outfit, hairstyle, glasses, and background displayed inside the Network cards.'}
              </p>
            </div>
            <button
              type="button"
              data-testid="save-network-defaults-btn"
              onClick={handleSaveNetworkDefaults}
              disabled={savingNetwork}
              className="btn-primary !py-2 !px-4 text-xs sm:text-sm whitespace-nowrap disabled:opacity-60"
            >
              {savingNetwork ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {isKm ? 'រក្សាទុកកាត Network' : 'Save Network Defaults'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {isKm ? 'រូបគំរូដំបូង' : 'Default Portrait'}
              </label>
              <select
                value={networkDefaults.defaultSampleGender ?? 'male'}
                onChange={(e) =>
                  setNetworkDefaults((prev) => ({
                    ...prev,
                    defaultSampleGender: e.target.value as 'male' | 'female',
                  }))
                }
                className="input text-xs"
              >
                <option value="male">{isKm ? 'បុរស (Male)' : 'Male Sample'}</option>
                <option value="female">{isKm ? 'ស្ត្រី (Female)' : 'Female Sample'}</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {isKm ? 'ឈុតអាវក្នុងកាត' : 'Card Default Outfit'}
              </label>
              <select
                value={networkDefaults.defaultOutfitId ?? ''}
                onChange={(e) =>
                  setNetworkDefaults((prev) => ({
                    ...prev,
                    defaultOutfitId: e.target.value || null,
                  }))
                }
                className="input text-xs"
              >
                <option value="">{isKm ? 'អាវដើម (Original)' : 'Original Outfit'}</option>
                {mergedCatalog.outfits.map((o) => (
                  <option key={o.id} value={o.id}>
                    {isKm ? o.labelKm : o.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {isKm ? 'ម៉ូតសក់ក្នុងកាត' : 'Card Default Hair'}
              </label>
              <select
                value={networkDefaults.defaultHairstyleId ?? 'none'}
                onChange={(e) =>
                  setNetworkDefaults((prev) => ({
                    ...prev,
                    defaultHairstyleId: e.target.value || 'none',
                  }))
                }
                className="input text-xs"
              >
                {mergedCatalog.hairstyles.map((h) => (
                  <option key={h.id} value={h.id}>
                    {isKm ? h.labelKm : h.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {isKm ? 'វែនតាក្នុងកាត' : 'Card Default Glasses'}
              </label>
              <select
                value={networkDefaults.defaultGlassesId ?? 'none'}
                onChange={(e) =>
                  setNetworkDefaults((prev) => ({
                    ...prev,
                    defaultGlassesId: e.target.value || 'none',
                  }))
                }
                className="input text-xs"
              >
                {mergedCatalog.glasses.map((g) => (
                  <option key={g.id} value={g.id}>
                    {isKm ? g.labelKm : g.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {isKm ? 'ពណ៌ផ្ទៃលំនាំដើម' : 'Default Backdrop'}
              </label>
              <select
                value={networkDefaults.defaultBgHex ?? '#1d4ed8'}
                onChange={(e) =>
                  setNetworkDefaults((prev) => ({
                    ...prev,
                    defaultBgHex: e.target.value,
                  }))
                }
                className="input text-xs"
              >
                {BACKGROUND_PRESETS.map((bg) => (
                  <option key={bg.id} value={bg.hex}>
                    {isKm ? bg.nameKm : bg.nameEn} ({bg.hex})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Section 3: Real Clothing / Fashion Upload Form + Save */}
        <form
          onSubmit={handleAdd}
          className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-50/80 dark:bg-slate-900/50 rounded-2xl p-4 border border-slate-200/70 dark:border-slate-800"
        >
          <div className="md:col-span-3">
            <label htmlFor="studio-tpl-cat" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {isKm ? 'ប្រភេទ' : 'Category'}
            </label>
            <select
              id="studio-tpl-cat"
              data-testid="studio-tpl-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as StudioCustomTemplateCategory)}
              className="input text-xs sm:text-sm"
            >
              {(['outfit', 'hairstyle', 'glasses', 'portrait'] as StudioCustomTemplateCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {isKm ? categoryLabels[cat].km : categoryLabels[cat].en}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="studio-tpl-gender" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {isKm ? 'ភេទ' : 'Gender'}
            </label>
            <select
              id="studio-tpl-gender"
              value={gender}
              onChange={(e) => setGender(e.target.value as StudioSampleGender)}
              className="input text-xs sm:text-sm"
            >
              <option value="all">{isKm ? 'ទាំងពីរភេទ' : 'All'}</option>
              <option value="male">{isKm ? 'បុរស' : 'Male'}</option>
              <option value="female">{isKm ? 'ស្ត្រី' : 'Female'}</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="studio-tpl-en" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {isKm ? 'ឈ្មោះ (English)' : 'Label (English)'}
            </label>
            <input
              id="studio-tpl-en"
              data-testid="studio-tpl-label-en"
              required
              value={labelEn}
              onChange={(e) => setLabelEn(e.target.value)}
              placeholder="e.g. Executive Navy Suit"
              className="input text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-4">
            <label htmlFor="studio-tpl-km" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {isKm ? 'ឈ្មោះ (ខ្មែរ)' : 'Label (Khmer)'}
            </label>
            <input
              id="studio-tpl-km"
              data-testid="studio-tpl-label-km"
              value={labelKm}
              onChange={(e) => setLabelKm(e.target.value)}
              placeholder="ឧ. ឈុតអាវធំខៀវចាស់"
              className="input text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-4">
            <label htmlFor="studio-tpl-desc" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {isKm ? 'ការពិពណ៌នាស្តាយសម្រាប់ AI' : 'AI Fashion Description'}
            </label>
            <input
              id="studio-tpl-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={isKm ? 'ពណ៌នាម៉ូតខោអាវជាក់ស្តែង...' : 'Tailored navy blazer with crisp white shirt...'}
              className="input text-xs sm:text-sm"
            />
          </div>

          <div className="md:col-span-5">
            <label htmlFor="studio-tpl-url" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {isKm ? 'តំណភ្ជាប់រូបភាព ឬផ្ទុករូប' : 'Image URL or Direct Upload'}
            </label>
            <div className="flex items-center gap-2">
              {imageUrl && (
                <img
                  src={imageUrl}
                  alt="Preview"
                  className="w-10 h-10 rounded-lg object-contain bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0"
                />
              )}
              <input
                id="studio-tpl-url"
                data-testid="studio-tpl-url"
                required
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://... or upload real outfit PNG/JPG"
                className="input text-xs sm:text-sm flex-1 font-mono"
              />
              <label className="btn-outline !py-2 !px-3 text-xs cursor-pointer whitespace-nowrap shrink-0">
                <ImagePlus className="w-4 h-4 text-brand-500" />
                {isKm ? 'ផ្ទុករូប' : 'Upload'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    handleFileUploadToSetter(e.target.files?.[0], setImageUrl, 640);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          <div className="md:col-span-3 flex items-end gap-2">
            <button
              type="submit"
              data-testid="studio-tpl-add-btn"
              disabled={savingTemplates || !labelEn.trim() || !imageUrl.trim()}
              className="btn-primary w-full !py-2.5 text-xs sm:text-sm disabled:opacity-60"
            >
              {savingTemplates ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              {isKm ? 'បន្ថែម & រក្សាទុក' : 'Add & Save'}
            </button>
          </div>
        </form>

        {/* Custom Uploaded Items + Save All */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              {isKm
                ? `រូបគំរូផ្ទុកដោយ Admin (${items.length})`
                : `Admin Uploaded Styles (${items.length})`}
            </h4>
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => persistList(items)}
                disabled={savingTemplates}
                className="btn-outline !py-1.5 !px-3 text-xs"
              >
                {savingTemplates ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5 text-brand-500" />}
                {isKm ? 'រក្សាទុកបញ្ជី' : 'Save List'}
              </button>
            )}
          </div>

          {items.length === 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 text-center py-4 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
              {isKm
                ? 'មិនទាន់មានរូបគំរូបន្ថែមដោយ Admin ទេ (ខាងក្រោមជារូបសម្លៀកបំពាក់ពិតៗស្តង់ដារដែលកំពុងប្រើ)។'
                : 'No custom Admin templates added yet. Built-in photorealistic fashion outfits are active below.'}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
              {items.map((item) => (
                <div
                  key={item.id}
                  data-testid={`admin-studio-item-${item.id}`}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col"
                >
                  <div className="aspect-square bg-slate-100 dark:bg-slate-800 flex items-center justify-center p-2 overflow-hidden">
                    <img
                      src={item.imageUrl}
                      alt={isKm ? item.labelKm : item.labelEn}
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="p-2 flex-1 flex flex-col justify-between gap-1.5">
                    <div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="inline-block text-[10px] font-bold uppercase tracking-wide text-brand-600 dark:text-brand-400 truncate">
                          {isKm ? categoryLabels[item.category].km : categoryLabels[item.category].en}
                        </span>
                        {item.gender && item.gender !== 'all' && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                            {item.gender}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-semibold truncate text-slate-800 dark:text-slate-100">
                        {isKm ? item.labelKm : item.labelEn}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => persistList(items.filter((x) => x.id !== item.id))}
                      aria-label={`Delete ${item.labelEn}`}
                      className="text-[11px] font-semibold text-rose-500 hover:text-rose-600 inline-flex items-center gap-1 self-end"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {isKm ? 'លុប' : 'Delete'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Built-in Photorealistic Outfits Showcase */}
        <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-2.5">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            {isKm
              ? `រូបសម្លៀកបំពាក់ផ្លូវការពិតៗស្តង់ដារ (${mergedCatalog.outfits.length})`
              : `Active Studio Clothing Photos (${mergedCatalog.outfits.length})`}
          </h4>
          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
            {mergedCatalog.outfits.map((outfit) => (
              <div
                key={outfit.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
              >
                <div className="aspect-square bg-slate-100 dark:bg-slate-800 p-1.5 flex items-center justify-center">
                  <img
                    src={outfit.imageUrl}
                    alt={isKm ? outfit.labelKm : outfit.labelEn}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="px-2 py-1 text-[10px] font-semibold truncate text-slate-700 dark:text-slate-200 text-center">
                  {isKm ? outfit.labelKm : outfit.labelEn}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
