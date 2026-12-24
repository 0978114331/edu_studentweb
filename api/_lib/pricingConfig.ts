import type { BillingCycle } from './subscriptionEngine';

export type PricingPlanId = 'guest' | 'free' | 'pro';

export interface ResolvedPricingPlan {
  id: PricingPlanId;
  name: string;
  description: string;
  priceUsd: number;
  priceLabel: string;
  periodLabel: string;
  credits: number;
  creditLabel: string;
  features: string[];
  ctaLabel: string;
  highlighted: boolean;
  isPro: boolean;
}

export interface ResolvedPricingSection {
  badge: string;
  title: string;
  subtitle: string;
  proPrice1m: number;
  proPrice1y: number;
  proCredits1m: number;
  proCredits1y: number;
  freeCredits: number;
  guestCredits: number;
  creditPerUsd: number;
  saveLabel: string;
  plans: ResolvedPricingPlan[];
}

export interface PricingContentLike {
  [sectionDotKey: string]: {
    value_en?: string | null;
    value_km?: string | null;
  };
}

export const DEFAULT_CREDITS_PER_USD = 20;

export const DEFAULT_PRICING_VALUES = {
  proPrice1m: 9,
  proPrice1y: 79,
  guestCredits: 0,
  freeCredits: 10,
  proCredits1m: 180,
  proCredits1y: 1580,
};

function getCmsString(
  content: PricingContentLike | undefined,
  key: string,
  lang: 'en' | 'km',
  fallback: string
): string {
  const row = content?.[`pricing.${key}`];
  if (!row) return fallback;
  const val = lang === 'km' ? row.value_km || row.value_en : row.value_en || row.value_km;
  return val && val.trim().length > 0 ? val.trim() : fallback;
}

function parsePositiveNumber(raw: string | undefined, fallback: number, min = 0): number {
  if (!raw) return fallback;
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

export function parseFeatureLines(raw: string): string[] {
  return raw
    .split(/\r?\n|,\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function resolvePricingConfig(
  content: PricingContentLike | undefined,
  lang: 'en' | 'km',
  billingCycle: BillingCycle,
  creditPerUsd = DEFAULT_CREDITS_PER_USD
): ResolvedPricingSection {
  const isKm = lang === 'km';
  const safeCreditRate = Number.isFinite(creditPerUsd) && creditPerUsd > 0 ? creditPerUsd : DEFAULT_CREDITS_PER_USD;

  const proPrice1m = parsePositiveNumber(
    content?.['pricing.pro.price1m']?.value_en ?? content?.['pricing.pro.price1m']?.value_km ?? undefined,
    DEFAULT_PRICING_VALUES.proPrice1m,
    1
  );
  const proPrice1y = parsePositiveNumber(
    content?.['pricing.pro.price1y']?.value_en ?? content?.['pricing.pro.price1y']?.value_km ?? undefined,
    DEFAULT_PRICING_VALUES.proPrice1y,
    1
  );

  const proCredits1m = Math.round(
    parsePositiveNumber(
      content?.['pricing.pro.credits1m']?.value_en ?? content?.['pricing.pro.credits1m']?.value_km ?? undefined,
      Math.round(proPrice1m * safeCreditRate),
      0
    )
  );
  const proCredits1y = Math.round(
    parsePositiveNumber(
      content?.['pricing.pro.credits1y']?.value_en ?? content?.['pricing.pro.credits1y']?.value_km ?? undefined,
      Math.round(proPrice1y * safeCreditRate),
      0
    )
  );
  const freeCredits = Math.round(
    parsePositiveNumber(
      content?.['pricing.free.credits']?.value_en ?? content?.['pricing.free.credits']?.value_km ?? undefined,
      DEFAULT_PRICING_VALUES.freeCredits,
      0
    )
  );
  const guestCredits = Math.round(
    parsePositiveNumber(
      content?.['pricing.guest.credits']?.value_en ?? content?.['pricing.guest.credits']?.value_km ?? undefined,
      DEFAULT_PRICING_VALUES.guestCredits,
      0
    )
  );

  const activeProPrice = billingCycle === '1y' ? proPrice1y : proPrice1m;
  const activeProCredits = billingCycle === '1y' ? proCredits1y : proCredits1m;

  const annualFullPrice = proPrice1m * 12;
  const savePct =
    annualFullPrice > proPrice1y
      ? Math.max(1, Math.round(((annualFullPrice - proPrice1y) / annualFullPrice) * 100))
      : 0;

  const badge = getCmsString(
    content,
    'badge',
    lang,
    isKm ? 'តម្លៃសាមញ្ញ និងតម្លាភាព Credit' : 'Simple pricing & transparent Credits'
  );
  const title = getCmsString(
    content,
    'title',
    lang,
    isKm ? 'ជ្រើសរើសផែនការ និងកញ្ចប់ Credit របស់អ្នក' : 'Choose your plan & Credit package'
  );
  const subtitle = getCmsString(
    content,
    'subtitle',
    lang,
    isKm
      ? 'ចាប់ផ្តើមដោយឥតគិតថ្លៃ ឬបញ្ចូល Credit តាម Pay QR ដើម្បីប្រើប្រាស់ឧបករណ៍ AI កម្រិត Pro ទាំងអស់ភ្លាមៗ។'
      : 'Start free, or top up Credits via Pay QR to unlock all Pro AI tools immediately with no hidden fees.'
  );

  const guestFeaturesRaw = getCmsString(
    content,
    'guest.features',
    lang,
    isKm
      ? 'សាកល្បងឧបករណ៍ AI មូលដ្ឋាន, មើលមេរៀន និងធនធានអប់រំសាធារណៈ, អានមតិយោបល់សិស្ស, មិនបាច់ចុះឈ្មោះគណនី'
      : 'Explore public AI study tools, View free educational resources, Read community reviews, No account required to browse'
  );
  const freeFeaturesRaw = getCmsString(
    content,
    'free.features',
    lang,
    isKm
      ? `ទទួលបាន ${freeCredits.toLocaleString()} Credits ចាប់ផ្តើម, ប្រើប្រាស់ឧបករណ៍ AI ឥតគិតថ្លៃប្រចាំថ្ងៃ, ចូលរៀនវគ្គសិក្សា និងលំហាត់, រក្សាទុកប្រវត្តិសិក្សា និងចំណូលចិត្ត, ចូលរួមសហគមន៍ និងផ្ទាំងគណនីផ្ទាល់ខ្លួន`
      : `Includes ${freeCredits.toLocaleString()} starter Credits, Daily access to free AI study tools, Access free courses & quizzes, Save bookmarks & study history, Personal student dashboard & community access`
  );
  const proFeaturesRaw = getCmsString(
    content,
    'pro.features',
    lang,
    isKm
      ? `បញ្ចូល ${activeProCredits.toLocaleString()} Credits (${safeCreditRate} Credits / $1), ប្រើប្រាស់ឧបករណ៍ AI Pro ទាំងអស់ (4×6 Photo Studio, Voice Report, Image Gen), វគ្គសិក្សា និងធនធានសិក្សាពេញលេញ, ឆ្លើយតប AI លឿន និងគាំទ្រអាទិភាព, ទូទាត់តាម Pay QR (KHQR / ABA) បញ្ចូល Credit ភ្លាមៗ`
      : `Includes ${activeProCredits.toLocaleString()} Credits (${safeCreditRate} Credits / $1), Full access to Pro AI tools (4×6 Photo Studio, Voice Report, Image Gen), All premium courses & downloadable resources, Priority high-speed AI processing, Instant Pay QR settlement (KHQR / ABA Pay)`
  );

  const plans: ResolvedPricingPlan[] = [
    {
      id: 'guest',
      name: getCmsString(content, 'guest.name', lang, isKm ? 'ភ្ញៀវ (Guest)' : 'Guest'),
      description: getCmsString(
        content,
        'guest.desc',
        lang,
        isKm
          ? 'សម្រាប់អ្នកចូលទស្សនាដែលចង់សាកល្បងមើលមុខងារ និងមេរៀនទូទៅ'
          : 'For visitors exploring public AI tools, lessons, and study resources'
      ),
      priceUsd: 0,
      priceLabel: '$0',
      periodLabel: '',
      credits: guestCredits,
      creditLabel: isKm
        ? guestCredits > 0
          ? `${guestCredits.toLocaleString()} Credits សាកល្បង`
          : 'ប្រើឧបករណ៍មូលដ្ឋានដោយឥតគិតថ្លៃ'
        : guestCredits > 0
          ? `${guestCredits.toLocaleString()} Trial Credits`
          : 'Public free preview',
      features: parseFeatureLines(guestFeaturesRaw),
      ctaLabel: getCmsString(content, 'guest.cta', lang, isKm ? 'មើលឧបករណ៍ AI' : 'Browse Tools'),
      highlighted: false,
      isPro: false,
    },
    {
      id: 'free',
      name: getCmsString(content, 'free.name', lang, isKm ? 'គណនីឥតគិតថ្លៃ (Free)' : 'Free Student'),
      description: getCmsString(
        content,
        'free.desc',
        lang,
        isKm
          ? 'សម្រាប់សិស្សដែលចាប់ផ្តើមរៀន រក្សាទុកមេរៀន និងតាមដានវឌ្ឍនភាពប្រចាំថ្ងៃ'
          : 'For students starting out with daily AI practice, courses, and saved progress'
      ),
      priceUsd: 0,
      priceLabel: '$0',
      periodLabel: isKm ? '/ខែ' : '/month',
      credits: freeCredits,
      creditLabel: isKm
        ? `រួមបញ្ចូល ${freeCredits.toLocaleString()} Credits`
        : `Includes ${freeCredits.toLocaleString()} Credits`,
      features: parseFeatureLines(freeFeaturesRaw),
      ctaLabel: getCmsString(content, 'free.cta', lang, isKm ? 'ចុះឈ្មោះដោយឥតគិតថ្លៃ' : 'Sign Up Free'),
      highlighted: true,
      isPro: false,
    },
    {
      id: 'pro',
      name: getCmsString(content, 'pro.name', lang, 'Pro'),
      description: getCmsString(
        content,
        'pro.desc',
        lang,
        isKm
          ? 'សម្រាប់សិស្ស និងគ្រូបង្រៀនដែលត្រូវការ Credit ពេញលេញ និងឧបករណ៍ AI កម្រិតខ្ពស់'
          : 'For dedicated learners & creators unlocking full Pro Credits and premium AI tools'
      ),
      priceUsd: activeProPrice,
      priceLabel: `$${Number.isInteger(activeProPrice) ? activeProPrice : activeProPrice.toFixed(2)}`,
      periodLabel: billingCycle === '1y' ? (isKm ? '/ឆ្នាំ' : '/year') : isKm ? '/ខែ' : '/month',
      credits: activeProCredits,
      creditLabel: isKm
        ? `ទទួលបាន +${activeProCredits.toLocaleString()} Credits`
        : `Includes +${activeProCredits.toLocaleString()} Credits`,
      features: parseFeatureLines(proFeaturesRaw),
      ctaLabel: getCmsString(
        content,
        'pro.cta',
        lang,
        isKm ? 'ទិញតាម Pay QR ឥឡូវនេះ' : 'Pay with QR & Upgrade'
      ),
      highlighted: false,
      isPro: true,
    },
  ];

  return {
    badge,
    title,
    subtitle,
    proPrice1m,
    proPrice1y,
    proCredits1m,
    proCredits1y,
    freeCredits,
    guestCredits,
    creditPerUsd: safeCreditRate,
    saveLabel:
      savePct > 0
        ? isKm
          ? `សន្សំ ${savePct}%`
          : `Save ${savePct}%`
        : '',
    plans,
  };
}

export interface TopUpCheckoutParams {
  amountUsd: number;
  billingCycle?: BillingCycle | null;
  toolSlug?: string | null;
  credits?: number | null;
  planName?: string;
}

export function buildTopUpCheckoutUrl(params: TopUpCheckoutParams): string {
  const search = new URLSearchParams();
  search.set('tab', 'topup');
  const cleanAmount = Number.isFinite(params.amountUsd) && params.amountUsd > 0 ? params.amountUsd : 9;
  search.set('amount', cleanAmount.toFixed(cleanAmount % 1 === 0 ? 0 : 2));
  if (params.billingCycle === '1m' || params.billingCycle === '1y') {
    search.set('plan', params.billingCycle);
  }
  if (params.toolSlug && params.toolSlug.trim()) {
    search.set('tool', params.toolSlug.trim());
  }
  if (typeof params.credits === 'number' && Number.isFinite(params.credits) && params.credits > 0) {
    search.set('credits', String(Math.round(params.credits)));
  }
  if (params.planName && params.planName.trim()) {
    search.set('planName', params.planName.trim());
  }
  return `/dashboard?${search.toString()}`;
}

export function parseTopUpCheckoutParams(searchParams: URLSearchParams): {
  amountUsd: number | null;
  billingCycle: BillingCycle | null;
  toolSlug: string | null;
  credits: number | null;
  planName: string | null;
} {
  const rawAmount = searchParams.get('amount');
  const parsedAmount = rawAmount !== null ? Number(rawAmount) : NaN;
  const amountUsd =
    Number.isFinite(parsedAmount) && parsedAmount >= 0.01 && parsedAmount <= 10_000
      ? Math.round(parsedAmount * 100) / 100
      : null;

  const rawPlan = searchParams.get('plan');
  const billingCycle: BillingCycle | null = rawPlan === '1y' || rawPlan === '1m' ? rawPlan : null;

  const rawTool = searchParams.get('tool')?.trim() || '';
  const toolSlug = rawTool && /^[a-z0-9-]+$/i.test(rawTool) ? rawTool : null;

  const rawCredits = searchParams.get('credits');
  const parsedCredits = rawCredits !== null ? Number(rawCredits) : NaN;
  const credits = Number.isFinite(parsedCredits) && parsedCredits > 0 ? Math.round(parsedCredits) : null;

  const rawName = searchParams.get('planName')?.trim() || null;

  return {
    amountUsd,
    billingCycle,
    toolSlug,
    credits,
    planName: rawName,
  };
}

export function sanitizeInternalRedirect(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  if (trimmed.startsWith('/login') || trimmed.startsWith('/signup')) return null;
  return trimmed;
}
