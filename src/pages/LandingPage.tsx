import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Search,
  Camera,
  Mail,
  MapPin,
  Phone,
  ArrowRight,
  CheckCircle2,
  Code2,
  Calculator,
  Languages,
  FlaskConical,
  Landmark,
  BookOpen,
  FileText,
  MessageSquare,
  ListChecks,
  Compass,
  Bot,
  Users,
  Zap,
  QrCode,
  PenLine,
  Braces,
  Layers,
  Search as SearchIcon,
  Palette,
  Mic,
  Star,
  Lock,
  Briefcase,
} from 'lucide-react';
import mascotAiTutorImg from '@/assets/images/mascot_ai_tutor_1796999803142.jpg';
import HeroAiTutorCard from '@/components/HeroAiTutorCard';
import CountUpNumber from '@/components/CountUpNumber';
import SubjectMarqueeStrip, { type MarqueeExtraItem } from '@/components/SubjectMarqueeStrip';
import UserAvatar from '@/components/UserAvatar';
import { TESTIMONIALS as FALLBACK_CREATORS, getToolIcon } from '@/data/catalog';
import { SUBJECTS } from '@/data/lmsCatalog';
import { translateCreator, translateTool } from '@/lib/i18nCatalog';
import { BUILT_IN_CATALOG_TOOLS, DEFAULT_HOME_TOOL_SLUGS, isBuiltInCatalogSlug } from '@/lib/toolCatalogSync';
import { supabase, type AITool, type Testimonial, type SiteStats } from '@/lib/supabase';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import { useAuth } from '@/context/AuthContext';
import { useEducation } from '@/context/EducationContext';
import { useToolPermissions } from '@/lib/useToolPermissions';
import { buildTopUpCheckoutUrl, DEFAULT_CREDITS_PER_USD, resolvePricingConfig } from '@/lib/pricingConfig';

const STATS_SESSION_CACHE_KEY = 'edu_public_stats_cache_v1';
const STATS_SESSION_TTL_MS = 45_000;

function readCachedStatsFromSession(): SiteStats | null {
  try {
    const raw = sessionStorage.getItem(STATS_SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; stats?: SiteStats };
    if (
      parsed &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt < STATS_SESSION_TTL_MS &&
      parsed.stats
    ) {
      return parsed.stats;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedStatsToSession(nextStats: SiteStats): void {
  try {
    sessionStorage.setItem(
      STATS_SESSION_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), stats: nextStats })
    );
  } catch {
    // ignore storage errors
  }
}

const PAYMENTS = ['ABA Pay', 'KHQR', 'Visa', 'MasterCard', 'PayPal', 'Stripe'];

const SUBJECT_ICON_MAP = {
  math: Calculator,
  english: Languages,
  science: FlaskConical,
  cs: Code2,
  history: Landmark,
  khmer: BookOpen,
} as const;

export default function LandingPage() {
  const { lang, t } = useLang();
  const { get: c, content } = useSiteContent();
  const { session, profile } = useAuth();
  const { courses } = useEducation();
  const { settings, isVisibleInCatalog, resolveToolPlan } = useToolPermissions();
  const [query, setQuery] = useState('');
  const [contactForm, setContactForm] = useState({ name: '', email: '', message: '' });
  const [sent, setSent] = useState(false);
  const [remoteTools, setRemoteTools] = useState<AITool[]>([]);
  const [creators, setCreators] = useState<Testimonial[]>(
    FALLBACK_CREATORS as unknown as Testimonial[]
  );
  const [stats, setStats] = useState<SiteStats>(() => {
    const cached = readCachedStatsFromSession();
    return (
      cached ?? {
        tools: BUILT_IN_CATALOG_TOOLS.length,
        resources: 8,
        courses: 0,
        lessons: 0,
        students: 0,
        purchases: 0,
        revenue: 0,
      }
    );
  });
  const navigate = useNavigate();
  const isKm = lang === 'km';

  useEffect(() => {
    let active = true;

    const loadCatalog = () => {
      supabase
        .from('testimonials')
        .select('*')
        .order('created_at', { ascending: false })
        .then(({ data }) => {
          if (active && data && data.length > 0) setCreators(data as Testimonial[]);
        });

      supabase
        .from('ai_tools')
        .select('*')
        .order('rating', { ascending: false })
        .then(({ data }) => {
          if (active && data) setRemoteTools(data as AITool[]);
        });
    };

    loadCatalog();

    const loadLiveStats = async () => {
      try {
        const res = await fetch('/api/stats');
        if (res.ok) {
          const payload = (await res.json()) as {
            configured?: boolean;
            stats?: SiteStats | null;
          };
          if (payload.configured && payload.stats) {
            const normalized: SiteStats = {
              ...payload.stats,
              tools: Math.max(Number(payload.stats.tools ?? 0), BUILT_IN_CATALOG_TOOLS.length),
            };
            if (active) setStats(normalized);
            writeCachedStatsToSession(normalized);
            return;
          }
        }
      } catch {
        // Fallback cleanly to client Supabase RPC
      }

      const { data } = await supabase.rpc('get_site_stats');
      if (active && data && typeof data === 'object') {
        const parsed = data as SiteStats;
        const normalized: SiteStats = {
          ...parsed,
          tools: Math.max(Number(parsed.tools ?? 0), BUILT_IN_CATALOG_TOOLS.length),
        };
        setStats(normalized);
        writeCachedStatsToSession(normalized);
      }
    };

    void loadLiveStats();

    const handleSync = () => {
      loadCatalog();
    };
    window.addEventListener('edu-tool-settings-updated', handleSync);
    window.addEventListener('edu-site-content-updated', handleSync);

    return () => {
      active = false;
      window.removeEventListener('edu-tool-settings-updated', handleSync);
      window.removeEventListener('edu-site-content-updated', handleSync);
    };
  }, []);

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      navigate('/courses');
      return;
    }
    if (trimmed.endsWith('?') || trimmed.toLowerCase().startsWith('how ') || trimmed.toLowerCase().startsWith('what ')) {
      navigate(`/assistant?q=${encodeURIComponent(trimmed)}`);
      return;
    }
    navigate(`/courses?q=${encodeURIComponent(trimmed)}`);
  }

  async function handleContact(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      name: contactForm.name.trim(),
      email: contactForm.email.trim(),
      message: contactForm.message.trim(),
    };
    if (!payload.name || !payload.email || !payload.message) return;
    try {
      await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch {
      // keep confirmation responsive
    }
    setSent(true);
    setContactForm({ name: '', email: '', message: '' });
    setTimeout(() => setSent(false), 4000);
  }

  const curatedToolMap = new Map<
    string,
    {
      slug: string;
      titleEn: string;
      titleKm: string;
      descEn: string;
      descKm: string;
      icon: typeof Bot;
      tone: string;
      to: string;
    }
  >([
    [
      'ai-programming',
      {
        slug: 'ai-programming',
        titleEn: 'Programming',
        titleKm: 'សរសេរកូដ',
        descEn: 'Learn coding step by step',
        descKm: 'រៀន Coding ជាជំហានៗ',
        icon: Code2,
        tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
        to: '/tools/ai-programming',
      },
    ],
    [
      'ai-grammar-checker',
      {
        slug: 'ai-grammar-checker',
        titleEn: 'English',
        titleKm: 'ភាសាអង់គ្លេស',
        descEn: 'Grammar & Vocabulary tutor',
        descKm: 'វេយ្យាករណ៍ និងវាក្យសព្ទអង់គ្លេស',
        icon: Languages,
        tone: 'bg-accent-50 text-accent-600 dark:bg-accent-950/50 dark:text-accent-400',
        to: '/tools/ai-grammar-checker',
      },
    ],
    [
      'ai-math-solver',
      {
        slug: 'ai-math-solver',
        titleEn: 'Math Solver',
        titleKm: 'ដោះស្រាយគណិត',
        descEn: 'Solve & explain equations',
        descKm: 'ដោះស្រាយលំហាត់ និងពន្យល់',
        icon: Calculator,
        tone: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400',
        to: '/tools/ai-math-solver',
      },
    ],
    [
      'ai-doc-summarizer',
      {
        slug: 'ai-doc-summarizer',
        titleEn: 'Study Assistant',
        titleKm: 'ជំនួយការសិក្សា',
        descEn: 'Summarize PDF & study notes',
        descKm: 'សង្ខេប PDF និងកំណត់ត្រា',
        icon: FileText,
        tone: 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400',
        to: '/tools/ai-doc-summarizer',
      },
    ],
    [
      'ai-writing',
      {
        slug: 'ai-writing',
        titleEn: 'AI Writing',
        titleKm: 'សរសេរអត្ថបទ AI',
        descEn: 'Draft essays and creative content',
        descKm: 'សរសេរអត្ថបទ និងគំនិតច្នៃប្រឌិត',
        icon: PenLine,
        tone: 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400',
        to: '/tools/ai-writing',
      },
    ],
    [
      'ai-coding-helper',
      {
        slug: 'ai-coding-helper',
        titleEn: 'AI Coding Helper',
        titleKm: 'ជំនួយកូដ AI',
        descEn: 'Explain code and suggest improvements',
        descKm: 'ពន្យល់កូដ និងជួយកែសម្រួល',
        icon: Braces,
        tone: 'bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400',
        to: '/tools/ai-coding-helper',
      },
    ],
    [
      'ai-chat',
      {
        slug: 'ai-chat',
        titleEn: 'AI Chat Assistant',
        titleKm: 'ជំនួយការឆាត AI',
        descEn: 'Get help with questions and ideas',
        descKm: 'សួរសំណួរ និងពិភាក្សាគំនិត',
        icon: MessageSquare,
        tone: 'bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400',
        to: '/tools/ai-chat',
      },
    ],
    [
      'ai-quiz-generator',
      {
        slug: 'ai-quiz-generator',
        titleEn: 'AI Quiz Generator',
        titleKm: 'បង្កើតលំហាត់ Quiz AI',
        descEn: 'Create quizzes from any topic',
        descKm: 'បង្កើតលំហាត់ពីប្រធានបទ',
        icon: ListChecks,
        tone: 'bg-orange-50 text-orange-600 dark:bg-orange-950/50 dark:text-orange-400',
        to: '/tools/ai-quiz-generator',
      },
    ],
    [
      'ai-flashcards',
      {
        slug: 'ai-flashcards',
        titleEn: 'AI Flashcards',
        titleKm: 'កាតរំលឹកមេរៀន AI',
        descEn: 'Turn notes into study flashcards',
        descKm: 'បំប្លែងមេរៀនជាកាតរំលឹក',
        icon: Layers,
        tone: 'bg-fuchsia-50 text-fuchsia-600 dark:bg-fuchsia-950/50 dark:text-fuchsia-400',
        to: '/tools/ai-flashcards',
      },
    ],
    [
      'ai-research',
      {
        slug: 'ai-research',
        titleEn: 'AI Research Assistant',
        titleKm: 'ជំនួយការស្រាវជ្រាវ AI',
        descEn: 'Find and organize research sources',
        descKm: 'ស្វែងរក និងរៀបចំឯកសារ',
        icon: SearchIcon,
        tone: 'bg-teal-50 text-teal-600 dark:bg-teal-950/50 dark:text-teal-400',
        to: '/tools/ai-research',
      },
    ],
    [
      'ai-image-generator',
      {
        slug: 'ai-image-generator',
        titleEn: 'AI Image Generator',
        titleKm: 'បង្កើតរូបភាព AI',
        descEn: 'Create images from text prompts',
        descKm: 'បង្កើតរូបភាពពីអត្ថបទ',
        icon: Palette,
        tone: 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400',
        to: '/tools/ai-image-generator',
      },
    ],
    [
      'ai-voice-report',
      {
        slug: 'ai-voice-report',
        titleEn: 'AI Voice Report',
        titleKm: 'របាយការណ៍សំឡេង AI',
        descEn: 'Turn recordings into clear reports',
        descKm: 'បំប្លែងសំឡេងជារបាយការណ៍',
        icon: Mic,
        tone: 'bg-lime-50 text-lime-700 dark:bg-lime-950/50 dark:text-lime-400',
        to: '/tools/ai-voice-report',
      },
    ],
    [
      'photo-studio',
      {
        slug: 'photo-studio',
        titleEn: '4x6 AI Photo Studio',
        titleKm: 'ស្ទូឌីយោរូបថត 4x6 AI',
        descEn: 'ID photos & studio outfits',
        descKm: 'បង្កើតរូបថត 4x6 និងឈុតផ្លូវការ',
        icon: Camera,
        tone: 'bg-pink-50 text-pink-600 dark:bg-pink-950/50 dark:text-pink-400',
        to: '/photo-studio',
      },
    ],
  ]);

  const allCatalogToolsMap = new Map<string, AITool>();
  for (const tl of BUILT_IN_CATALOG_TOOLS) {
    allCatalogToolsMap.set(tl.slug, tl);
  }
  for (const tl of remoteTools) {
    allCatalogToolsMap.set(tl.slug, tl);
  }

  const customDbSlugs = remoteTools
    .filter((tl) => !isBuiltInCatalogSlug(tl.slug))
    .map((tl) => tl.slug);
  const selectedToolSlugs = Array.isArray(settings.homeToolSlugs)
    ? settings.homeToolSlugs
    : [...DEFAULT_HOME_TOOL_SLUGS, ...customDbSlugs];

  const featuredToolCards = selectedToolSlugs
    .filter((slug) => isVisibleInCatalog(slug))
    .map((slug) => {
      const dbTool = allCatalogToolsMap.get(slug);
      const rating = dbTool ? Number(dbTool.rating ?? 4.8) : 4.8;
      const isPro = resolveToolPlan(dbTool ?? { slug, is_pro: false, price: 0 }).is_pro;
      const curated = curatedToolMap.get(slug);
      if (curated) {
        return {
          ...curated,
          rating,
          isPro,
        };
      }
      if (!dbTool) return null;
      const trEn = translateTool(dbTool, 'en');
      const trKm = translateTool(dbTool, 'km');
      return {
        slug: dbTool.slug,
        titleEn: trEn.name,
        titleKm: trKm.name,
        descEn: trEn.description,
        descKm: trKm.description,
        icon: getToolIcon(dbTool.icon),
        tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
        to: dbTool.slug === 'photo-studio' ? '/photo-studio' : `/tools/${dbTool.slug}`,
        rating,
        isPro,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const staticShortcuts = [
    {
      key: 'courses-home',
      titleEn: 'Learning Paths',
      titleKm: 'ផ្លូវមេរៀន',
      descEn: 'Follow guided study courses',
      descKm: 'រៀនតាមផ្លូវមេរៀនច្បាស់លាស់',
      icon: Compass,
      tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
      to: '/courses',
      rating: 4.9,
      isPro: false,
    },
    {
      key: 'qr-home',
      titleEn: 'QR Code Studio',
      titleKm: 'បង្កើត QR Code',
      descEn: 'Create a custom QR code',
      descKm: 'បង្កើត QR code តាមចិត្ត',
      icon: QrCode,
      tone: 'bg-cyan-50 text-cyan-600 dark:bg-cyan-950/50 dark:text-cyan-400',
      to: '/toolmore',
      rating: 4.8,
      isPro: false,
    },
  ];

  const quickTools = [
    ...featuredToolCards.slice(0, 4).map((it) => ({ ...it, key: it.slug })),
    ...staticShortcuts,
    ...featuredToolCards.slice(4).map((it) => ({ ...it, key: it.slug })),
  ];

  const marqueePopularTools: MarqueeExtraItem[] = [
    ...(isVisibleInCatalog('photo-studio')
      ? [
          {
            id: 'photo-studio',
            to: '/photo-studio',
            labelKm: 'ស្ទូឌីយោរូបថត 4×6',
            labelEn: '4×6 Photo Studio',
            icon: Camera,
            accentBg: 'bg-pink-50 dark:bg-pink-950/50',
            accentText: 'text-pink-600 dark:text-pink-400',
          },
        ]
      : []),
    ...(isVisibleInCatalog('ai-voice-report')
      ? [
          {
            id: 'ai-voice-report',
            to: '/tools/ai-voice-report',
            labelKm: 'របាយការណ៍សំឡេង',
            labelEn: 'Voice Report',
            icon: Mic,
            accentBg: 'bg-lime-50 dark:bg-lime-950/50',
            accentText: 'text-lime-700 dark:text-lime-400',
          },
        ]
      : []),
    ...(isVisibleInCatalog('ai-image-generator')
      ? [
          {
            id: 'ai-image-generator',
            to: '/tools/ai-image-generator',
            labelKm: 'បង្កើតរូបភាព',
            labelEn: 'Image AI',
            icon: Palette,
            accentBg: 'bg-violet-50 dark:bg-violet-950/50',
            accentText: 'text-violet-600 dark:text-violet-400',
          },
        ]
      : []),
    {
      id: 'qr-studio',
      to: '/toolmore',
      labelKm: 'បង្កើត QR',
      labelEn: 'QR Studio',
      icon: QrCode,
      accentBg: 'bg-cyan-50 dark:bg-cyan-950/50',
      accentText: 'text-cyan-600 dark:text-cyan-400',
    },
    ...(isVisibleInCatalog('ai-resume-builder')
      ? [
          {
            id: 'ai-resume-builder',
            to: '/tools/ai-resume-builder',
            labelKm: 'ធ្វើ CV',
            labelEn: 'CV Builder',
            icon: Briefcase,
            accentBg: 'bg-amber-50 dark:bg-amber-950/50',
            accentText: 'text-amber-600 dark:text-amber-400',
          },
        ]
      : []),
  ];

  return (
    <div className="pt-14 md:pt-16 pb-20 md:pb-0">
      {/* MOBILE FIRST APP HERO */}
      <section className="md:hidden section pt-3 pb-4 space-y-3.5">
        {/* Greeting Banner Card with subtle background image */}
        <div className="relative rounded-2xl bg-gradient-to-r from-[#EEF5FF] via-[#E5F0FF] to-[#DBEAFE] dark:from-brand-950/70 dark:via-slate-900 dark:to-slate-900 border border-brand-100 dark:border-brand-900/50 p-4 overflow-hidden">
          <img
            src="/assets/aistudio/image_2ab57d82.png"
            alt={isKm ? 'ផ្ទៃរូបភាពស្វាគមន៍ EDU' : 'EDU Learning Visual'}
            className="absolute inset-0 w-full h-full object-cover opacity-20 dark:opacity-15 pointer-events-none select-none"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#EEF5FF]/90 via-[#E5F0FF]/75 to-transparent dark:from-slate-950/90 dark:via-slate-900/75 dark:to-transparent pointer-events-none" />
          <div className="relative z-10 pr-16">
            <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
              {profile?.full_name
                ? isKm
                  ? `សួស្តី ${profile.full_name.split(' ')[0]}! 👋`
                  : `Hi ${profile.full_name.split(' ')[0]}! 👋`
                : t('mobile.greeting')}
            </p>
            <h1
              className={`text-lg font-extrabold text-slate-900 dark:text-white mt-0.5 ${
                isKm ? 'leading-[1.45]' : 'leading-snug'
              }`}
            >
              {t('mobile.question')}
            </h1>
          </div>
        </div>

        {/* Rounded Mobile Search Pill */}
        <form onSubmit={handleSearch} className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('mobile.searchPlaceholder')}
            className="w-full h-12 pl-10 pr-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30"
          />
          <button
            type="submit"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-xl bg-brand-600 text-white text-xs font-bold min-h-[36px]"
          >
            {t('common.search')}
          </button>
        </form>

        {/* Cobalt AI Tutor Hero Box with Portfolio forward/backward showcase */}
        <HeroAiTutorCard
          isKm={isKm}
          bannerTitle={t('mobile.aiBannerTitle')}
          ctaLabel={t('mobile.aiBannerCta')}
          mascotSrc={mascotAiTutorImg}
        />

        {/* Continuous Auto-Scrolling Subject & Popular Tools Strip */}
        <SubjectMarqueeStrip
          ariaLabel={t('hero.subjectsTitle')}
          subjects={SUBJECTS}
          iconMap={SUBJECT_ICON_MAP}
          extraItems={marqueePopularTools}
        />
      </section>

      {/* DESKTOP & TABLET HERO — matches full EDU showcase */}
      <section className="hidden md:block relative overflow-hidden bg-gradient-to-b from-[#F4F8FF] via-white to-white dark:from-brand-950/30 dark:via-slate-950 dark:to-slate-950 pt-10 pb-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 right-1/4 w-96 h-96 rounded-full bg-brand-400/15 blur-3xl animate-edu-float"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-1/4 w-80 h-80 rounded-full bg-accent-400/10 blur-3xl animate-edu-wave"
        />
        <div className="section relative z-10">
          <div className="grid grid-cols-12 gap-8 lg:gap-10 items-center">
            <div className="col-span-12 lg:col-span-6 animate-edu-reveal">
              <p className="text-xs font-bold tracking-wider uppercase text-brand-600 dark:text-brand-400 mb-3">
                {c('hero', 'badge', t('hero.slogan'))}
              </p>
              <h1
                className={` text-3xl lg:text-4xl   xl:text-[2.75rem] font-extrabold text-slate-900 dark:text-white ${
                  isKm ? 'leading-[1.74] tracking-normal' : 'leading-[1.15] tracking-tight'
                }`}
              >
                {c('hero', 'title', t('hero.title'))}{' '}
                <span className={`mt-7 text-brand-600 dark:text-brand-400 ${isKm ? 'block' : 'inline-block'}`}>
                  {c('hero', 'title.highlight', t('hero.title.highlight'))}
                </span>
              </h1>
              <p className="mt-4 text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                {c('hero', 'subtitle', t('hero.desktopSub'))}
              </p>

              <ul className="mt-5 space-y-2">
                {[t('hero.bullet1'), t('hero.bullet2'), t('hero.bullet3')].map((item) => (
                  <li key={item} className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200">
                    <CheckCircle2 className="w-4 h-4 text-brand-600 shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <form onSubmit={handleSearch} className="mt-6 max-w-lg">
                <div className="relative">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={c('hero', 'search.placeholder', t('hero.search.placeholder'))}
                    className="input !pl-12 !pr-28 !py-3.5 text-sm rounded-2xl shadow-sm"
                  />
                  <button
                    type="submit"
                    className="btn-primary !rounded-xl !py-2 !px-4 absolute right-1.5 top-1/2 -translate-y-1/2 text-xs"
                  >
                    {c('hero', 'search.button', t('hero.search.button'))}
                  </button>
                </div>
              </form>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Link to="/courses" className="btn-primary !rounded-full !px-6">
                  {t('hero.startNow')}
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link to="/assistant" className="btn-outline !rounded-full !px-5">
                  <Bot className="w-4 h-4 text-brand-600" />
                  {t('nav.aiTutor')}
                </Link>
              </div>
            </div>

            <div className="col-span-12 lg:col-span-6 animate-edu-reveal [animation-delay:110ms]">
              <div className="relative rounded-3xl overflow-hidden border border-slate-200/80 dark:border-slate-800 shadow-2xl bg-white dark:bg-slate-900 sm:hover:-translate-y-1.5 transition-transform duration-500 group">
                <div className="bg-gradient-to-br from-[#d9f0ff] via-[#eef7ff] to-white dark:from-slate-900 dark:to-slate-900 overflow-hidden">
                  <img
                    src="/assets/aistudio/image_f1d7f28c.png"
                    alt={isKm ? 'បច្ចេកវិទ្យាអប់រំ EDU Technology' : 'EDU Technology Innovation'}
                    className="w-full h-auto block object-cover group-hover:scale-[1.02] transition-transform duration-700"
                  />
                </div>
                <div className="p-4 bg-white/95 dark:bg-slate-900/95 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <img
                      src={mascotAiTutorImg}
                      alt={isKm ? 'AI Tutor របស់ EDU' : 'EDU AI Tutor'}
                      className="w-10 h-10 rounded-xl object-cover shrink-0 animate-edu-float"
                    />
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {isKm ? 'ជំនួយការសិក្សា AI ២៤/៧' : '24/7 AI Study Companion'}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {isKm ? 'គណិតវិទ្យា · ភាសាអង់គ្លេស · កូដ · PDF' : 'Math · English · Coding · PDF Notes'}
                      </div>
                    </div>
                  </div>
                  <Link to="/assistant" className="btn-primary !py-2 !px-3.5 text-xs shrink-0">
                    {t('mobile.aiBannerCta')}
                  </Link>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-8 lg:mt-10 animate-edu-reveal [animation-delay:160ms]">
            <ProofBannerStrip
              title={c('banner', 'title', isKm ? 'រៀនជាមួយ EDU អភិវឌ្ឍជំនាញជារៀងរាល់ថ្ងៃ' : 'Learn with EDU. Grow Every Day.')}
              subtitle={c('banner', 'subtitle', t('hero.slogan'))}
              learnersCount={Math.max(0, Number(stats.students ?? 0))}
              lessonsAndToolsCount={
                Math.max(Number(stats.tools ?? 0), allCatalogToolsMap.size) +
                Math.max(
                  Number(stats.lessons ?? 0),
                  courses.reduce(
                    (sum, item) => sum + (Array.isArray(item.lessons) ? item.lessons.length : 0),
                    0
                  )
                ) +
                Math.max(0, Number(stats.resources ?? 0))
              }
              isKm={isKm}
            />
          </div>
        </div>
      </section>

      <section className="section py-8 md:py-10" aria-label={isKm ? 'ឧបករណ៍ AI' : 'AI tools'}>
        <div className="mb-4 flex items-end justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400">
              {isKm ? 'ឧបករណ៍ AI' : 'AI tools'}
            </p>
            <h2 className="mt-1 text-xl font-extrabold sm:text-2xl">
              {isKm ? 'ជ្រើសរើសឧបករណ៍របស់អ្នក' : 'Choose an AI tool'}
            </h2>
          </div>
          <Link to="/tools" className="text-xs font-bold text-brand-600 hover:underline dark:text-brand-400">
            {isKm ? 'មើលទាំងអស់' : 'View all'}
          </Link>
        </div>
        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5 xl:grid-cols-7">
          {quickTools.map((item, idx) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.key}
                to={item.to}
                style={{ animationDelay: `${idx * 45}ms` }}
                className="relative card edu-desktop-lift animate-edu-reveal flex min-h-[118px] flex-col items-center p-2.5 text-center hover:border-brand-400 active:scale-[0.98] group sm:min-h-[164px] sm:p-4"
              >
                {item.isPro && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 right-2 text-brand-500 dark:text-brand-400"
                  >
                    <Lock className="w-3 h-3" />
                  </span>
                )}
                <div className={`grid h-9 w-9 place-items-center rounded-xl ${item.tone} mb-1.5 transition-transform duration-300 group-hover:scale-110 group-hover:rotate-3 sm:mb-2.5 sm:h-11 sm:w-11 sm:rounded-2xl`}>
                  <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
                </div>
                <h3 className="text-[11px] font-bold leading-tight text-slate-900 dark:text-slate-100 line-clamp-2 sm:text-sm">
                  {isKm ? item.titleKm : item.titleEn}
                </h3>
                <p className="hidden sm:block mt-1 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                  {isKm ? item.descKm : item.descEn}
                </p>
                <div className="mt-auto pt-1.5 flex items-center justify-center gap-1 text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
                  <span className="tabular-nums">{item.rating.toFixed(1)}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      item.isPro
                        ? 'text-brand-600 dark:text-brand-400 font-semibold'
                        : 'text-emerald-600 dark:text-emerald-400 font-semibold'
                    }
                  >
                    {item.isPro ? t('common.pro') : t('common.free')}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
        <div className="mt-5 flex justify-center">
          <Link to="/toolmore" className="btn-outline !px-4 !py-2 text-xs">
            {isKm ? 'ឧបករណ៍បន្ថែម' : 'More tools'}
          </Link>
        </div>
      </section>

     

      {/* Creator Team (Preserved intact) */}
      <section id="creators" className="section py-14">
        <div className="text-center max-w-2xl mx-auto mb-10">
          <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-brand-600 dark:text-brand-400 mb-2">
            <Code2 className="w-4 h-4" />
            <span>{isKm ? 'កម្មវិធី EDU Web App' : 'EDU Web App'}</span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold">{t('section.creators')}</h2>
          <p className="text-sm sm:text-base text-slate-500 dark:text-slate-400 mt-2">
            {t('section.creators.desc')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {creators.map((member, idx) => {
            const trMember = translateCreator(member, lang, content);
            return (
              <article
                key={member.id ?? `${member.name}-${idx}`}
                className="group relative rounded-2xl bg-white/90 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 p-6 shadow-soft hover:shadow-glass hover:-translate-y-1 transition-all duration-300 flex flex-col"
              >
                <div className="flex items-center gap-4">
                  <UserAvatar
                    fullName={member.name}
                    profileAvatarUrl={member.avatar_url || undefined}
                    size="lg"
                    className="!w-16 !h-16 !rounded-2xl ring-2 ring-brand-500/20"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-mono tabular-nums text-slate-400 dark:text-slate-500">
                      0{idx + 1} · {isKm ? 'អ្នកបង្កើតស្នូល' : 'Core Creator'}
                    </div>
                    <h3 className="font-bold text-lg text-slate-900 dark:text-slate-100 truncate mt-0.5">
                      {member.name}
                    </h3>
                    <p className="text-xs font-medium text-brand-600 dark:text-brand-400 truncate">
                      {trMember.role}
                    </p>
                  </div>
                </div>

                <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800/80 text-sm text-slate-600 dark:text-slate-300 leading-relaxed flex-1">
                  {trMember.text}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Pricing Teaser synced with Admin CMS & Credits */}
      {(() => {
        const homePricing = resolvePricingConfig(content, lang, '1m', DEFAULT_CREDITS_PER_USD);
        return (
          <section className="section py-12">
            <div className="glass-strong rounded-3xl p-8 sm:p-12 text-center relative overflow-hidden">
              <div className="relative">
                <h2 className="text-2xl sm:text-3xl font-extrabold">{homePricing.badge}</h2>
                <p className="text-slate-500 dark:text-slate-400 mt-2 max-w-2xl mx-auto">
                  {homePricing.subtitle}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-4xl mx-auto mt-8 items-stretch">
                  {homePricing.plans.map((plan) => {
                    const proCheckoutUrl = buildTopUpCheckoutUrl({
                      amountUsd: plan.priceUsd,
                      billingCycle: '1m',
                      credits: plan.credits,
                      planName: plan.name,
                    });
                    const targetTo = plan.isPro
                      ? session
                        ? proCheckoutUrl
                        : `/login?redirect=${encodeURIComponent(proCheckoutUrl)}`
                      : plan.id === 'free'
                        ? session
                          ? '/dashboard?tab=account'
                          : '/signup'
                        : '/tools';
                    return (
                      <PlanCard
                        key={plan.id}
                        name={plan.name}
                        description={plan.description}
                        price={`${plan.priceLabel}${plan.periodLabel}`}
                        creditLabel={plan.creditLabel}
                        features={plan.features}
                        highlighted={plan.highlighted}
                        ctaLabel={plan.ctaLabel}
                        ctaTo={targetTo}
                      />
                    );
                  })}
                </div>
                <Link to="/pricing" className="btn-primary mt-8 inline-flex">
                  {homePricing.title} <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          </section>
        );
      })()}

      {/* Contact (Preserved intact) */}
      <section id="contact" className="section py-12">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
          <div>
            <h2 className="text-2xl sm:text-3xl font-extrabold">{c('contact', 'title', t('section.contact'))}</h2>
            <p className="text-slate-500 dark:text-slate-400 mt-2">{c('contact', 'desc', t('section.contact.desc'))}</p>
            <div className="space-y-4 mt-8">
              <a href={`mailto:${c('contact', 'email', t('contact.info.emailValue'))}`} className="flex items-center gap-3 group">
                <div className="grid place-items-center w-10 h-10 rounded-lg glass text-brand-600 group-hover:bg-brand-600 group-hover:text-white transition">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-medium">{t('contact.info.email')}</div>
                  <div className="text-sm text-slate-500 dark:text-slate-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 transition">{c('contact', 'email', t('contact.info.emailValue'))}</div>
                </div>
              </a>
              <a href={`tel:${c('contact', 'phone', t('contact.info.phoneValue')).replace(/\s/g, '')}`} className="flex items-center gap-3 group">
                <div className="grid place-items-center w-10 h-10 rounded-lg glass text-brand-600 group-hover:bg-brand-600 group-hover:text-white transition">
                  <Phone className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-medium">{t('contact.info.phone')}</div>
                  <div className="text-sm text-slate-500 dark:text-slate-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 transition">{c('contact', 'phone', t('contact.info.phoneValue'))}</div>
                </div>
              </a>
              <a href="https://maps.app.goo.gl/tfqKcsGUQm9jWZ7W9" target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 group">
                <div className="grid place-items-center w-10 h-10 rounded-lg glass text-brand-600 group-hover:bg-brand-600 group-hover:text-white transition">
                  <MapPin className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-medium">{t('contact.info.address')}</div>
                  <div className="text-sm text-slate-500 dark:text-slate-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 transition">{c('contact', 'address', t('contact.info.addressValue'))}</div>
                </div>
              </a>
            </div>
            <div className="mt-6">
              <div className="text-sm font-medium mb-1.5">{t('contact.payments')}</div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {PAYMENTS.join(' · ')}
              </p>
            </div>
          </div>

          <form onSubmit={handleContact} className="card p-6 space-y-4">
            <div>
              <label className="text-sm font-medium block mb-1.5">{t('contact.name')}</label>
              <input
                required
                value={contactForm.name}
                onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
                className="input"
                placeholder={t('contact.namePlaceholder')}
              />
            </div>
            <div>
              <label className="text-sm font-medium block mb-1.5">{t('contact.email')}</label>
              <input
                required
                type="email"
                value={contactForm.email}
                onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
                className="input"
                placeholder={t('contact.emailPlaceholder')}
              />
            </div>
            <div>
              <label className="text-sm font-medium block mb-1.5">{t('contact.message')}</label>
              <textarea
                required
                value={contactForm.message}
                onChange={(e) => setContactForm({ ...contactForm, message: e.target.value })}
                rows={4}
                className="input resize-none"
                placeholder={t('contact.messagePlaceholder')}
              />
            </div>
            <button type="submit" className="btn-primary w-full">
              {sent ? <CheckCircle2 className="w-4 h-4" /> : null}
              {sent ? t('contact.sent') : t('contact.send')}
            </button>
          </form>
        </div>
      </section>

      {/* Mobile Proof Banner Strip (desktop displays inside Hero directly below CTAs) */}
      <section className="md:hidden section pb-12">
        <ProofBannerStrip
          title={c('banner', 'title', isKm ? 'រៀនជាមួយ EDU អភិវឌ្ឍជំនាញជារៀងរាល់ថ្ងៃ' : 'Learn with EDU. Grow Every Day.')}
          subtitle={c('banner', 'subtitle', t('hero.slogan'))}
          learnersCount={Math.max(0, Number(stats.students ?? 0))}
          lessonsAndToolsCount={
            Math.max(Number(stats.tools ?? 0), allCatalogToolsMap.size) +
            Math.max(
              Number(stats.lessons ?? 0),
              courses.reduce(
                (sum, item) => sum + (Array.isArray(item.lessons) ? item.lessons.length : 0),
                0
              )
            ) +
            Math.max(0, Number(stats.resources ?? 0))
          }
          isKm={isKm}
        />
      </section>
    </div>
  );
}

function ProofBannerStrip({
  title,
  subtitle,
  learnersCount,
  lessonsAndToolsCount,
  isKm,
}: {
  title: string;
  subtitle: string;
  learnersCount: number;
  lessonsAndToolsCount: number;
  isKm: boolean;
}) {
  return (
    <div
      data-testid="hero-proof-banner"
      className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-[#1D63D8] via-[#2563EB] to-[#1E40AF] dark:from-[#0f1f44] dark:via-[#142c66] dark:to-[#0d1b3d] text-white border border-blue-400/25 dark:border-brand-400/25 p-6 sm:p-7 lg:px-9 shadow-xl shadow-brand-600/20 dark:shadow-black/50 flex flex-col lg:flex-row items-center justify-between gap-6"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-12 -top-12 w-52 h-52 rounded-full bg-white/10 dark:bg-brand-400/10 blur-2xl"
      />
      <div className="relative z-10 text-center lg:text-left">
        <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
          {title}
        </h2>
        <p className="text-sm text-blue-100 dark:text-brand-200 mt-1">
          {subtitle}
        </p>
      </div>
      <div className="relative z-10 grid grid-cols-3 gap-3 sm:gap-5 w-full lg:w-auto text-center">
        <div className="rounded-2xl bg-white/10 dark:bg-white/[0.06] border border-white/15 dark:border-white/10 backdrop-blur-sm px-3 py-3 sm:px-5">
          <div className="text-xl sm:text-3xl font-extrabold tabular-nums flex items-center justify-center gap-1.5 text-white">
            <Users className="w-5 h-5 text-blue-200 dark:text-brand-300 hidden sm:block shrink-0" />
            <CountUpNumber target={learnersCount} />
          </div>
          <div className="text-[11px] sm:text-xs text-blue-100 dark:text-brand-200 mt-0.5 font-medium">
            {isKm ? 'អ្នកប្រើប្រាស់' : 'Learners'}
          </div>
        </div>
        <div className="rounded-2xl bg-white/10 dark:bg-white/[0.06] border border-white/15 dark:border-white/10 backdrop-blur-sm px-3 py-3 sm:px-5">
          <div className="text-xl sm:text-3xl font-extrabold tabular-nums flex items-center justify-center gap-1.5 text-white">
            <BookOpen className="w-5 h-5 text-blue-200 dark:text-brand-300 hidden sm:block shrink-0" />
            <CountUpNumber target={lessonsAndToolsCount} />
          </div>
          <div className="text-[11px] sm:text-xs text-blue-100 dark:text-brand-200 mt-0.5 font-medium">
            {isKm ? 'មេរៀន & ឧបករណ៍' : 'Lessons & Tools'}
          </div>
        </div>
        <div className="rounded-2xl bg-white/10 dark:bg-white/[0.06] border border-white/15 dark:border-white/10 backdrop-blur-sm px-3 py-3 sm:px-5">
          <div className="text-xl sm:text-3xl font-extrabold tabular-nums flex items-center justify-center gap-1.5 text-white">
            <Zap className="w-5 h-5 text-blue-200 dark:text-brand-300 hidden sm:block shrink-0" />
            24/7
          </div>
          <div className="text-[11px] sm:text-xs text-blue-100 dark:text-brand-200 mt-0.5 font-medium">
            {isKm ? 'មានប៉ូលជំនួយ AI' : 'AI Support'}
          </div>
        </div>
      </div>
    </div>
  );
}

function PlanCard({
  name,
  description,
  price,
  creditLabel,
  features,
  highlighted,
  ctaLabel,
  ctaTo,
}: {
  name: string;
  description: string;
  price: string;
  creditLabel: string;
  features: string[];
  highlighted?: boolean;
  ctaLabel: string;
  ctaTo: string;
}) {
  return (
    <div
      className={`rounded-2xl p-6 text-left flex flex-col ${
        highlighted
          ? 'bg-gradient-to-br from-brand-600 to-brand-700 text-white shadow-xl shadow-brand-600/30'
          : 'glass'
      }`}
    >
      <div className="text-sm font-bold opacity-90">{name}</div>
      <div className="text-3xl font-extrabold mt-1 tabular-nums">{price}</div>
      <p className={`text-xs mt-1 leading-relaxed ${highlighted ? 'text-white/80' : 'text-slate-500 dark:text-slate-400'}`}>
        {description}
      </p>
      <div
        className={`mt-3 rounded-lg px-2.5 py-1.5 text-xs font-bold tabular-nums ${
          highlighted
            ? 'bg-white/15 text-white'
            : 'bg-brand-50 dark:bg-brand-950/50 text-brand-700 dark:text-brand-300'
        }`}
      >
        {creditLabel}
      </div>
      <ul className="space-y-2 mt-4 flex-1">
        {features.map((f) => (
          <li key={f} className="flex items-start gap-2 text-xs sm:text-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      <Link
        to={ctaTo}
        className={`mt-5 btn !py-2 !px-3 text-xs w-full ${
          highlighted ? 'bg-white text-brand-700 hover:bg-white/90 font-bold' : 'btn-outline'
        }`}
      >
        {ctaLabel}
      </Link>
    </div>
  );
}

