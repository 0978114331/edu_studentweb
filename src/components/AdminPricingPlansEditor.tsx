import { useEffect, useState } from 'react';
import { Coins, CheckCircle2, Loader2, RefreshCw, Save, Sparkles } from 'lucide-react';
import { supabase, type SiteContentRow } from '@/lib/supabase';
import {
  DEFAULT_CREDITS_PER_USD,
  resolvePricingConfig,
} from '@/lib/pricingConfig';
import { fetchWalletTools, updateAdminCreditRate } from '@/lib/walletApi';

interface AdminPricingPlansEditorProps {
  content: Record<string, SiteContentRow>;
  lang: 'en' | 'km';
  onSaved: () => void;
  authHeaders?: {
    accessToken?: string | null;
    userEmail?: string | null;
    userName?: string | null;
    adminCode?: string | null;
  };
  onRateUpdated?: (nextRate: number) => void;
  hideRateBar?: boolean;
}

interface PricingFormState {
  badgeEn: string;
  badgeKm: string;
  titleEn: string;
  titleKm: string;
  subtitleEn: string;
  subtitleKm: string;
  proPrice1m: string;
  proPrice1y: string;
  proCredits1m: string;
  proCredits1y: string;
  freeCredits: string;
  guestCredits: string;
  guestNameEn: string;
  guestNameKm: string;
  guestDescEn: string;
  guestDescKm: string;
  guestFeaturesEn: string;
  guestFeaturesKm: string;
  guestCtaEn: string;
  guestCtaKm: string;
  freeNameEn: string;
  freeNameKm: string;
  freeDescEn: string;
  freeDescKm: string;
  freeFeaturesEn: string;
  freeFeaturesKm: string;
  freeCtaEn: string;
  freeCtaKm: string;
  proNameEn: string;
  proNameKm: string;
  proDescEn: string;
  proDescKm: string;
  proFeaturesEn: string;
  proFeaturesKm: string;
  proCtaEn: string;
  proCtaKm: string;
}

function getRawOrFallback(
  content: Record<string, SiteContentRow>,
  key: string,
  field: 'value_en' | 'value_km',
  fallback: string
): string {
  const row = content[`pricing.${key}`];
  const val = row?.[field];
  return val && val.trim().length > 0 ? val : fallback;
}

function buildInitialState(
  content: Record<string, SiteContentRow>,
  creditPerUsd: number
): PricingFormState {
  const en1m = resolvePricingConfig(content, 'en', '1m', creditPerUsd);
  const km1m = resolvePricingConfig(content, 'km', '1m', creditPerUsd);

  const guestEn = en1m.plans.find((p) => p.id === 'guest')!;
  const guestKm = km1m.plans.find((p) => p.id === 'guest')!;
  const freeEn = en1m.plans.find((p) => p.id === 'free')!;
  const freeKm = km1m.plans.find((p) => p.id === 'free')!;
  const proEn = en1m.plans.find((p) => p.id === 'pro')!;
  const proKm = km1m.plans.find((p) => p.id === 'pro')!;

  return {
    badgeEn: en1m.badge,
    badgeKm: km1m.badge,
    titleEn: en1m.title,
    titleKm: km1m.title,
    subtitleEn: en1m.subtitle,
    subtitleKm: km1m.subtitle,
    proPrice1m: String(en1m.proPrice1m),
    proPrice1y: String(en1m.proPrice1y),
    proCredits1m: String(en1m.proCredits1m),
    proCredits1y: String(en1m.proCredits1y),
    freeCredits: String(en1m.freeCredits),
    guestCredits: String(en1m.guestCredits),
    guestNameEn: guestEn.name,
    guestNameKm: guestKm.name,
    guestDescEn: guestEn.description,
    guestDescKm: guestKm.description,
    guestFeaturesEn: getRawOrFallback(content, 'guest.features', 'value_en', guestEn.features.join('\n')),
    guestFeaturesKm: getRawOrFallback(content, 'guest.features', 'value_km', guestKm.features.join('\n')),
    guestCtaEn: guestEn.ctaLabel,
    guestCtaKm: guestKm.ctaLabel,
    freeNameEn: freeEn.name,
    freeNameKm: freeKm.name,
    freeDescEn: freeEn.description,
    freeDescKm: freeKm.description,
    freeFeaturesEn: getRawOrFallback(content, 'free.features', 'value_en', freeEn.features.join('\n')),
    freeFeaturesKm: getRawOrFallback(content, 'free.features', 'value_km', freeKm.features.join('\n')),
    freeCtaEn: freeEn.ctaLabel,
    freeCtaKm: freeKm.ctaLabel,
    proNameEn: proEn.name,
    proNameKm: proKm.name,
    proDescEn: proEn.description,
    proDescKm: proKm.description,
    proFeaturesEn: getRawOrFallback(content, 'pro.features', 'value_en', proEn.features.join('\n')),
    proFeaturesKm: getRawOrFallback(content, 'pro.features', 'value_km', proKm.features.join('\n')),
    proCtaEn: proEn.ctaLabel,
    proCtaKm: proKm.ctaLabel,
  };
}

export default function AdminPricingPlansEditor({
  content,
  lang,
  onSaved,
  authHeaders,
  onRateUpdated,
  hideRateBar = false,
}: AdminPricingPlansEditorProps) {
  const isKm = lang === 'km';
  const [creditPerUsd, setCreditPerUsd] = useState<number>(DEFAULT_CREDITS_PER_USD);
  const [rateDraft, setRateDraft] = useState<string>(String(DEFAULT_CREDITS_PER_USD));
  const [rateSaving, setRateSaving] = useState(false);
  const [form, setForm] = useState<PricingFormState>(() =>
    buildInitialState(content, DEFAULT_CREDITS_PER_USD)
  );
  const [activePlanTab, setActivePlanTab] = useState<'pro' | 'free' | 'guest'>('pro');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetchWalletTools()
      .then((res) => {
        if (!active) return;
        if (typeof res.creditPerUsd === 'number' && res.creditPerUsd > 0) {
          setCreditPerUsd(res.creditPerUsd);
          setRateDraft(String(res.creditPerUsd));
        }
      })
      .catch(() => {
        // fallback to default conversion rate
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setForm(buildInitialState(content, creditPerUsd));
  }, [content, creditPerUsd]);

  function autoCalculateCredits(overrideRate?: number) {
    const activeRate = overrideRate ?? creditPerUsd;
    const mPrice = Math.max(0, Number(form.proPrice1m) || 0);
    const yPrice = Math.max(0, Number(form.proPrice1y) || 0);
    setForm((prev) => ({
      ...prev,
      proCredits1m: String(Math.round(mPrice * activeRate)),
      proCredits1y: String(Math.round(yPrice * activeRate)),
    }));
  }

  async function handleSaveRate(targetRate: number | null) {
    setRateSaving(true);
    setStatusMsg(null);
    try {
      const res = await updateAdminCreditRate(authHeaders ?? {}, targetRate);
      setCreditPerUsd(res.creditPerUsd);
      setRateDraft(String(res.creditPerUsd));
      onRateUpdated?.(res.creditPerUsd);
      window.dispatchEvent(new Event('edu-site-content-updated'));
      setStatusMsg({
        ok: true,
        text: isKm
          ? `បានកំណត់អត្រាថ្មី៖ $1.00 = ${res.creditPerUsd} Credit (អត្រាគោលប្រព័ន្ធ៖ ${res.defaultCreditPerUsd} Credit)`
          : `Updated exchange rate: $1.00 = ${res.creditPerUsd} Credits (System default: ${res.defaultCreditPerUsd})`,
      });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to save exchange rate.',
      });
    } finally {
      setRateSaving(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);

    const nowIso = new Date().toISOString();
    const entries: Array<{ key: string; en: string; km: string }> = [
      { key: 'badge', en: form.badgeEn, km: form.badgeKm },
      { key: 'title', en: form.titleEn, km: form.titleKm },
      { key: 'subtitle', en: form.subtitleEn, km: form.subtitleKm },
      { key: 'pro.price1m', en: form.proPrice1m.trim(), km: form.proPrice1m.trim() },
      { key: 'pro.price1y', en: form.proPrice1y.trim(), km: form.proPrice1y.trim() },
      { key: 'pro.credits1m', en: form.proCredits1m.trim(), km: form.proCredits1m.trim() },
      { key: 'pro.credits1y', en: form.proCredits1y.trim(), km: form.proCredits1y.trim() },
      { key: 'free.credits', en: form.freeCredits.trim(), km: form.freeCredits.trim() },
      { key: 'guest.credits', en: form.guestCredits.trim(), km: form.guestCredits.trim() },
      { key: 'guest.name', en: form.guestNameEn, km: form.guestNameKm },
      { key: 'guest.desc', en: form.guestDescEn, km: form.guestDescKm },
      { key: 'guest.features', en: form.guestFeaturesEn, km: form.guestFeaturesKm },
      { key: 'guest.cta', en: form.guestCtaEn, km: form.guestCtaKm },
      { key: 'free.name', en: form.freeNameEn, km: form.freeNameKm },
      { key: 'free.desc', en: form.freeDescEn, km: form.freeDescKm },
      { key: 'free.features', en: form.freeFeaturesEn, km: form.freeFeaturesKm },
      { key: 'free.cta', en: form.freeCtaEn, km: form.freeCtaKm },
      { key: 'pro.name', en: form.proNameEn, km: form.proNameKm },
      { key: 'pro.desc', en: form.proDescEn, km: form.proDescKm },
      { key: 'pro.features', en: form.proFeaturesEn, km: form.proFeaturesKm },
      { key: 'pro.cta', en: form.proCtaEn, km: form.proCtaKm },
    ];

    const rows = entries.map((item) => ({
      section: 'pricing',
      key: item.key,
      value_en: item.en,
      value_km: item.km,
      updated_at: nowIso,
    }));

    const { error } = await supabase
      .from('site_content')
      .upsert(rows, { onConflict: 'section,key' });

    setSaving(false);
    if (error) {
      setStatusMsg({ ok: false, text: error.message });
      return;
    }

    onSaved();
    window.dispatchEvent(new Event('edu-site-content-updated'));
    setStatusMsg({
      ok: true,
      text: isKm
        ? 'បានរក្សាទុកតម្លៃ កម្រិត Credit និងខ្លឹមសារកញ្ចប់ទាំងអស់ទៅប្រព័ន្ធរួចរាល់!'
        : 'Saved pricing, Credit allocations, and plan copy across the platform!',
    });
    setTimeout(() => setStatusMsg(null), 4000);
  }

  return (
    <form
      onSubmit={handleSave}
      data-testid="admin-pricing-plans-editor"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-6 mb-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800 pb-4">
        <div className="flex items-start gap-3">
          <div className="grid place-items-center w-10 h-10 rounded-xl bg-brand-600/10 text-brand-600 dark:text-brand-400 shrink-0">
            <Coins className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100">
              {isKm ? 'គ្រប់គ្រងកញ្ចប់តម្លៃ និង Credit (Pricing & Credits)' : 'Pricing & Credit Plans Manager'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isKm
                ? 'រាល់ការកែប្រែនៅទីនេះ នឹងធ្វើបច្ចុប្បន្នភាពភ្លាមៗលើទំព័រដើម ទំព័រតម្លៃ និងលំហូរបង់លុយ Pay QR។'
                : 'Changes sync immediately to Home, Pricing, and the Dashboard Pay QR checkout flow.'}
            </p>
          </div>
        </div>
        <button
          type="submit"
          data-testid="admin-save-pricing-btn"
          disabled={saving}
          className="btn-primary !py-2 !px-4 text-xs sm:text-sm shrink-0"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {isKm ? 'រក្សាទុកកញ្ចប់តម្លៃ' : 'Save Pricing & Credits'}
        </button>
      </div>

      {statusMsg && (
        <div
          data-testid="admin-pricing-saved-msg"
          className={`flex items-center gap-2 rounded-xl px-4 py-3 text-xs sm:text-sm font-medium border ${
            statusMsg.ok
              ? 'border-accent-200 bg-accent-50 text-accent-700 dark:border-accent-800 dark:bg-accent-950/40 dark:text-accent-300'
              : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Numeric Price & Credit Allocation Grid */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5 text-brand-500" />
            <span className="tabular-nums">
              {isKm
                ? `តម្លៃ USD និងចំនួន Credit (អត្រាប្រព័ន្ធបច្ចុប្បន្ន៖ $1 = ${creditPerUsd} Credit · គោល 20)`
                : `Plan Prices & Credits (Active rate: $1 = ${creditPerUsd} Credits · Default 20)`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => autoCalculateCredits()}
            className="btn-outline !py-1.5 !px-3 text-xs transition-transform active:scale-[0.98]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {isKm ? 'គណនា Credit ពីតម្លៃ $' : 'Sync Credits from USD'}
          </button>
        </div>

        {/* Flexible $1 -> Credit Rate Bar for Promotions / VIP / API Cost Changes */}
        {!hideRateBar && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {isKm ? 'ប្តូរអត្រាប្រូម៉ូសិន ($1.00 = ? Credit)៖' : 'Promo / Cost Rate ($1.00 = ? Credits):'}
            </span>{' '}
            <span className="text-slate-500 dark:text-slate-400">
              {isKm ? 'អាចកំណត់ 30 ឬ 40 ដោយមិនឡើងប្រាក់ $' : 'Set 30 or 40 without raising USD price'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { val: 20, label: isKm ? '20 (គោល)' : '20 (Default)' },
              { val: 30, label: '30 (Promo)' },
              { val: 40, label: '40 (Promo)' },
            ].map((preset) => (
              <button
                key={preset.val}
                type="button"
                disabled={rateSaving}
                onClick={() => handleSaveRate(preset.val === 20 ? null : preset.val)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold tabular-nums transition-all duration-150 active:scale-[0.97] ${
                  creditPerUsd === preset.val
                    ? 'bg-brand-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {preset.label}
              </button>
            ))}
            <input
              type="number"
              min="1"
              max="10000"
              step="1"
              value={rateDraft}
              onChange={(e) => setRateDraft(e.target.value)}
              aria-label="Credits per $1.00"
              className="input !w-20 !py-1 !px-2 text-xs tabular-nums"
            />
            <button
              type="button"
              disabled={rateSaving}
              onClick={() => handleSaveRate(Number(rateDraft) || 20)}
              className="btn-outline !py-1 !px-2.5 text-xs active:scale-[0.98]"
            >
              {rateSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : isKm ? 'អនុវត្តអត្រា' : 'Apply Rate'}
            </button>
          </div>
        </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
              {isKm ? 'តម្លៃ Pro ប្រចាំខែ (USD)' : 'Pro Monthly Price (USD)'}
            </label>
            <input
              type="number"
              min="1"
              step="0.01"
              value={form.proPrice1m}
              onChange={(e) => setForm((p) => ({ ...p, proPrice1m: e.target.value }))}
              className="input text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
              {isKm ? 'Credit ទទួលបាន (Pro ប្រចាំខែ)' : 'Pro Monthly Credits'}
            </label>
            <input
              type="number"
              min="0"
              step="1"
              value={form.proCredits1m}
              onChange={(e) => setForm((p) => ({ ...p, proCredits1m: e.target.value }))}
              className="input text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
              {isKm ? 'Credit ចាប់ផ្តើម (Free Account)' : 'Free Account Credits'}
            </label>
            <input
              type="number"
              min="0"
              step="1"
              value={form.freeCredits}
              onChange={(e) => setForm((p) => ({ ...p, freeCredits: e.target.value }))}
              className="input text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
              {isKm ? 'តម្លៃ Pro ប្រចាំឆ្នាំ (USD)' : 'Pro Yearly Price (USD)'}
            </label>
            <input
              type="number"
              min="1"
              step="0.01"
              value={form.proPrice1y}
              onChange={(e) => setForm((p) => ({ ...p, proPrice1y: e.target.value }))}
              className="input text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
              {isKm ? 'Credit ទទួលបាន (Pro ប្រចាំឆ្នាំ)' : 'Pro Yearly Credits'}
            </label>
            <input
              type="number"
              min="0"
              step="1"
              value={form.proCredits1y}
              onChange={(e) => setForm((p) => ({ ...p, proCredits1y: e.target.value }))}
              className="input text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
              {isKm ? 'Credit សាកល្បង (Guest)' : 'Guest Trial Credits'}
            </label>
            <input
              type="number"
              min="0"
              step="1"
              value={form.guestCredits}
              onChange={(e) => setForm((p) => ({ ...p, guestCredits: e.target.value }))}
              className="input text-sm tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Section Header Copy */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
            Badge (English)
          </label>
          <input
            value={form.badgeEn}
            onChange={(e) => setForm((p) => ({ ...p, badgeEn: e.target.value }))}
            className="input text-sm"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
            Badge (ខ្មែរ)
          </label>
          <input
            value={form.badgeKm}
            onChange={(e) => setForm((p) => ({ ...p, badgeKm: e.target.value }))}
            className="input text-sm"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
            Section Title (English)
          </label>
          <input
            value={form.titleEn}
            onChange={(e) => setForm((p) => ({ ...p, titleEn: e.target.value }))}
            className="input text-sm"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
            Section Title (ខ្មែរ)
          </label>
          <input
            value={form.titleKm}
            onChange={(e) => setForm((p) => ({ ...p, titleKm: e.target.value }))}
            className="input text-sm"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
            Subtitle (English)
          </label>
          <textarea
            rows={2}
            value={form.subtitleEn}
            onChange={(e) => setForm((p) => ({ ...p, subtitleEn: e.target.value }))}
            className="input text-sm"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
            Subtitle (ខ្មែរ)
          </label>
          <textarea
            rows={2}
            value={form.subtitleKm}
            onChange={(e) => setForm((p) => ({ ...p, subtitleKm: e.target.value }))}
            className="input text-sm"
          />
        </div>
      </div>

      {/* Per-Plan Copy Switcher */}
      <div className="space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
          {(
            [
              { id: 'pro', label: isKm ? 'កញ្ចប់ Pro' : 'Pro Plan' },
              { id: 'free', label: isKm ? 'កញ្ចប់ Free' : 'Free Plan' },
              { id: 'guest', label: isKm ? 'ភ្ញៀវ (Guest)' : 'Guest Plan' },
            ] as const
          ).map((tabItem) => (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => setActivePlanTab(tabItem.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activePlanTab === tabItem.id
                  ? 'bg-brand-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              {tabItem.label}
            </button>
          ))}
        </div>

        {activePlanTab === 'pro' && (
          <PlanCopyFields
            prefix="Pro"
            isKm={isKm}
            nameEn={form.proNameEn}
            nameKm={form.proNameKm}
            descEn={form.proDescEn}
            descKm={form.proDescKm}
            featuresEn={form.proFeaturesEn}
            featuresKm={form.proFeaturesKm}
            ctaEn={form.proCtaEn}
            ctaKm={form.proCtaKm}
            onChange={(patch) =>
              setForm((prev) => ({
                ...prev,
                ...(patch.nameEn !== undefined ? { proNameEn: patch.nameEn } : {}),
                ...(patch.nameKm !== undefined ? { proNameKm: patch.nameKm } : {}),
                ...(patch.descEn !== undefined ? { proDescEn: patch.descEn } : {}),
                ...(patch.descKm !== undefined ? { proDescKm: patch.descKm } : {}),
                ...(patch.featuresEn !== undefined ? { proFeaturesEn: patch.featuresEn } : {}),
                ...(patch.featuresKm !== undefined ? { proFeaturesKm: patch.featuresKm } : {}),
                ...(patch.ctaEn !== undefined ? { proCtaEn: patch.ctaEn } : {}),
                ...(patch.ctaKm !== undefined ? { proCtaKm: patch.ctaKm } : {}),
              }))
            }
          />
        )}

        {activePlanTab === 'free' && (
          <PlanCopyFields
            prefix="Free"
            isKm={isKm}
            nameEn={form.freeNameEn}
            nameKm={form.freeNameKm}
            descEn={form.freeDescEn}
            descKm={form.freeDescKm}
            featuresEn={form.freeFeaturesEn}
            featuresKm={form.freeFeaturesKm}
            ctaEn={form.freeCtaEn}
            ctaKm={form.freeCtaKm}
            onChange={(patch) =>
              setForm((prev) => ({
                ...prev,
                ...(patch.nameEn !== undefined ? { freeNameEn: patch.nameEn } : {}),
                ...(patch.nameKm !== undefined ? { freeNameKm: patch.nameKm } : {}),
                ...(patch.descEn !== undefined ? { freeDescEn: patch.descEn } : {}),
                ...(patch.descKm !== undefined ? { freeDescKm: patch.descKm } : {}),
                ...(patch.featuresEn !== undefined ? { freeFeaturesEn: patch.featuresEn } : {}),
                ...(patch.featuresKm !== undefined ? { freeFeaturesKm: patch.featuresKm } : {}),
                ...(patch.ctaEn !== undefined ? { freeCtaEn: patch.ctaEn } : {}),
                ...(patch.ctaKm !== undefined ? { freeCtaKm: patch.ctaKm } : {}),
              }))
            }
          />
        )}

        {activePlanTab === 'guest' && (
          <PlanCopyFields
            prefix="Guest"
            isKm={isKm}
            nameEn={form.guestNameEn}
            nameKm={form.guestNameKm}
            descEn={form.guestDescEn}
            descKm={form.guestDescKm}
            featuresEn={form.guestFeaturesEn}
            featuresKm={form.guestFeaturesKm}
            ctaEn={form.guestCtaEn}
            ctaKm={form.guestCtaKm}
            onChange={(patch) =>
              setForm((prev) => ({
                ...prev,
                ...(patch.nameEn !== undefined ? { guestNameEn: patch.nameEn } : {}),
                ...(patch.nameKm !== undefined ? { guestNameKm: patch.nameKm } : {}),
                ...(patch.descEn !== undefined ? { guestDescEn: patch.descEn } : {}),
                ...(patch.descKm !== undefined ? { guestDescKm: patch.descKm } : {}),
                ...(patch.featuresEn !== undefined ? { guestFeaturesEn: patch.featuresEn } : {}),
                ...(patch.featuresKm !== undefined ? { guestFeaturesKm: patch.featuresKm } : {}),
                ...(patch.ctaEn !== undefined ? { guestCtaEn: patch.ctaEn } : {}),
                ...(patch.ctaKm !== undefined ? { guestCtaKm: patch.ctaKm } : {}),
              }))
            }
          />
        )}
      </div>
    </form>
  );
}

function PlanCopyFields({
  prefix,
  isKm,
  nameEn,
  nameKm,
  descEn,
  descKm,
  featuresEn,
  featuresKm,
  ctaEn,
  ctaKm,
  onChange,
}: {
  prefix: string;
  isKm: boolean;
  nameEn: string;
  nameKm: string;
  descEn: string;
  descKm: string;
  featuresEn: string;
  featuresKm: string;
  ctaEn: string;
  ctaKm: string;
  onChange: (patch: {
    nameEn?: string;
    nameKm?: string;
    descEn?: string;
    descKm?: string;
    featuresEn?: string;
    featuresKm?: string;
    ctaEn?: string;
    ctaKm?: string;
  }) => void;
}) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
          {prefix} Name (English)
        </label>
        <input
          value={nameEn}
          onChange={(e) => onChange({ nameEn: e.target.value })}
          className="input text-sm"
        />
      </div>
      <div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
          {prefix} Name (ខ្មែរ)
        </label>
        <input
          value={nameKm}
          onChange={(e) => onChange({ nameKm: e.target.value })}
          className="input text-sm"
        />
      </div>
      <div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
          {prefix} Description (English)
        </label>
        <textarea
          rows={2}
          value={descEn}
          onChange={(e) => onChange({ descEn: e.target.value })}
          className="input text-sm"
        />
      </div>
      <div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
          {prefix} Description (ខ្មែរ)
        </label>
        <textarea
          rows={2}
          value={descKm}
          onChange={(e) => onChange({ descKm: e.target.value })}
          className="input text-sm"
        />
      </div>
      <div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
          {isKm ? `${prefix} លក្ខណៈពិសេស (English - ១ ជួរ ១ ចំណុច)` : `${prefix} Features (English, one per line)`}
        </label>
        <textarea
          rows={4}
          value={featuresEn}
          onChange={(e) => onChange({ featuresEn: e.target.value })}
          className="input text-sm"
        />
      </div>
      <div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
          {isKm ? `${prefix} លក្ខណៈពិសេស (ខ្មែរ - ១ ជួរ ១ ចំណុច)` : `${prefix} Features (Khmer, one per line)`}
        </label>
        <textarea
          rows={4}
          value={featuresKm}
          onChange={(e) => onChange({ featuresKm: e.target.value })}
          className="input text-sm"
        />
      </div>
      <div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
          {prefix} CTA Button (English)
        </label>
        <input
          value={ctaEn}
          onChange={(e) => onChange({ ctaEn: e.target.value })}
          className="input text-sm"
        />
      </div>
      <div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
          {prefix} CTA Button (ខ្មែរ)
        </label>
        <input
          value={ctaKm}
          onChange={(e) => onChange({ ctaKm: e.target.value })}
          className="input text-sm"
        />
      </div>
    </div>
  );
}
