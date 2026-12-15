import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  ExternalLink,
  ImagePlus,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  parseCustomStudioTemplates,
  type StudioCustomTemplateCategory,
  type StudioCustomTemplateItem,
} from '@/lib/photoStudio';
import { supabase, type SiteContentRow } from '@/lib/supabase';

async function resizeTemplateImageToDataUrl(file: File): Promise<string> {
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

  const maxDim = 512;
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
  const [items, setItems] = useState<StudioCustomTemplateItem[]>(() =>
    parseCustomStudioTemplates(rawTemplates)
  );
  const [category, setCategory] = useState<StudioCustomTemplateCategory>('outfit');
  const [labelEn, setLabelEn] = useState('');
  const [labelKm, setLabelKm] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setItems(parseCustomStudioTemplates(content['photo_studio.customTemplates']?.value_en ?? '[]'));
  }, [content]);

  async function persistList(nextList: StudioCustomTemplateItem[]) {
    setSaving(true);
    setMsg(null);
    const json = JSON.stringify(nextList);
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
    setSaving(false);
    if (error) {
      setMsg({ ok: false, text: error.message });
      return false;
    }
    setItems(nextList);
    onSaved();
    setMsg({
      ok: true,
      text: isKm
        ? 'បានរក្សាទុករូបគំរូស្ទូឌីយោទៅ Supabase ហើយ!'
        : 'Studio templates synced to Supabase!',
    });
    setTimeout(() => setMsg(null), 4000);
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

  async function handleFileSelect(file?: File | null) {
    if (!file) return;
    try {
      const resized = await resizeTemplateImageToDataUrl(file);
      setImageUrl(resized);
    } catch {
      setMsg({
        ok: false,
        text: isKm ? 'មិនអាចអានឯកសាររូបភាពនេះបានទេ។' : 'Could not read image file.',
      });
    }
  }

  const categoryLabels: Record<StudioCustomTemplateCategory, { en: string; km: string }> = {
    portrait: { en: 'Sample Portrait', km: 'រូបគំរូមនុស្ស' },
    outfit: { en: 'Suit / Outfit', km: 'ឈុតអាវ' },
    hairstyle: { en: 'Hairstyle', km: 'ម៉ូតសក់' },
    glasses: { en: 'Glasses', km: 'វែនតា' },
  };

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
                ? 'រូបគំរូ 4x6 Studio (រក្សាទុកក្នុង Supabase)'
                : '4×6 Photo Studio Outfit & Template Upload'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isKm
                ? 'បន្ថែមឈុតអាវ ម៉ូតសក់ វែនតា ឬរូបគំរូថ្មី ចូល Database ដើម្បីបង្ហាញលើទំព័រ 4×6 Studio ភ្លាមៗ។'
                : 'Upload formal outfits, hairstyles, glasses, or sample portraits to Supabase for live display in /photo-studio.'}
            </p>
          </div>
        </div>
        <Link to="/photo-studio" className="btn-outline !py-1.5 !px-3 text-xs whitespace-nowrap">
          <ExternalLink className="w-3.5 h-3.5 text-brand-500" />
          {isKm ? 'បើក Photo Studio' : 'Open Studio'}
        </Link>
      </div>

      <form
        onSubmit={handleAdd}
        className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-50/80 dark:bg-slate-900/50 rounded-xl p-4 border border-slate-200/70 dark:border-slate-800"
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

        <div className="md:col-span-3">
          <label htmlFor="studio-tpl-km" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            {isKm ? 'ឈ្មោះ (ខ្មែរ)' : 'Label (Khmer)'}
          </label>
          <input
            id="studio-tpl-km"
            data-testid="studio-tpl-label-km"
            value={labelKm}
            onChange={(e) => setLabelKm(e.target.value)}
            placeholder="ឧ. ឈុតខៀវចាស់"
            className="input text-xs sm:text-sm"
          />
        </div>

        <div className="md:col-span-3">
          <label htmlFor="studio-tpl-desc" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            {isKm ? 'ការពិពណ៌នា AI' : 'AI Style Prompt'}
          </label>
          <input
            id="studio-tpl-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={isKm ? 'ពណ៌នាសម្រាប់ AI...' : 'Optional prompt detail...'}
            className="input text-xs sm:text-sm"
          />
        </div>

        <div className="md:col-span-8">
          <label htmlFor="studio-tpl-url" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            {isKm ? 'តំណភ្ជាប់រូបភាព ឬផ្ទុករូប' : 'Image URL or Upload File'}
          </label>
          <div className="flex items-center gap-2">
            <input
              id="studio-tpl-url"
              data-testid="studio-tpl-url"
              required
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://... or upload PNG/JPG"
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
                  handleFileSelect(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>

        <div className="md:col-span-4 flex items-end">
          <button
            type="submit"
            data-testid="studio-tpl-add-btn"
            disabled={saving || !labelEn.trim() || !imageUrl.trim()}
            className="btn-primary w-full !py-2.5 text-xs sm:text-sm disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {isKm ? 'បន្ថែមចូល Studio' : 'Add Studio Template'}
          </button>
        </div>
      </form>

      {msg && (
        <div
          className={`text-xs font-semibold rounded-xl px-3.5 py-2.5 ${
            msg.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      {items.length === 0 ? (
        <div className="text-xs text-slate-500 dark:text-slate-400 text-center py-4 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
          {isKm
            ? 'មិនទាន់មានរូបគំរូបន្ថែមដោយ Admin ទេ (កំពុងប្រើឈុតស្តង់ដារដែលភ្ជាប់មកជាមួយ)។'
            : 'No custom Admin templates added yet. Built-in studio portraits, outfits, hairstyles, and glasses remain active.'}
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
                  <span className="inline-block text-[10px] font-bold uppercase tracking-wide text-brand-600 dark:text-brand-400">
                    {isKm ? categoryLabels[item.category].km : categoryLabels[item.category].en}
                  </span>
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
  );
}
