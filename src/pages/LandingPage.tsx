import { lazy, Suspense, useEffect, useState } from 'react';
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
const HomeHeroRobot3D = lazy(() => import('@/components/HomeHeroRobot3D'));
import CountUpNumber from '@/components/CountUpNumber';
import SubjectMarqueeStrip, { type MarqueeExtraItem } from '@/components/SubjectMarqueeStrip';
import UserAvatar from '@/components/UserAvatar';
import './homePage.css';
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

function WelcomeEduWaveHeading({ testId }: { testId?: string }) {
  return (
    <h1
      data-testid={testId}
      aria-label="សូមស្វាគមន៍មកកាន់ EDU បច្ចេកវិទ្យា"
      className="font-extrabold tracking-tight select-none space-y-0.5 py-1"
    >
      <span className="home-tape-line text-[clamp(1.18rem,4.9vw,1.7rem)] sm:text-4xl xl:text-[2.85rem] leading-[1.3] text-slate-900 dark:text-white">
        <span className="home-gradient-text"></span>
      </span>
      <span
        className="home-tape-line text-[clamp(1.02rem,4.1vw,1.45rem)] sm:text-[1.85rem] xl:text-[2.35rem] leading-[1.48] text-slate-900 dark:text-white"
        style={{ animationDelay: '240ms' }}
      >
        សូមស្វាគមន៍មកកាន់ <span className="home-gradient-text">EDU បច្ចេកវិទ្យា</span>
      </span>
    </h1>
  );
}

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

  useEffect(() => {
    const targets = Array.from(document.querySelectorAll('.home-scroll-reveal'));
    if (targets.length === 0) return;
    if (
      typeof IntersectionObserver === 'undefined' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      for (const el of targets) el.classList.add('is-visible');
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -32px 0px' }
    );

    for (const el of targets) observer.observe(el);
    return () => observer.disconnect();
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
        tone: 'bg-brand-600 text-white dark:bg-brand-600 dark:text-white',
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
        tone: 'bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400',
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
        tone: 'bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300',
        to: '/tools/ai-math-solver',
      },
    ],
    [
      'ai-doc-summarizer',
      {
        slug: 'ai-doc-summarizer',
        titleEn: 'Study Notes',
        titleKm: 'សង្ខេប PDF',
        descEn: 'Summarize PDF & study notes',
        descKm: 'សង្ខេប PDF និងកំណត់ត្រា',
        icon: FileText,
        tone: 'bg-blue-100/80 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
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
        tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400',
        to: '/tools/ai-writing',
      },
    ],
    [
      'ai-coding-helper',
      {
        slug: 'ai-coding-helper',
        titleEn: 'Code Helper',
        titleKm: 'ជំនួយកូដ AI',
        descEn: 'Explain code and suggest improvements',
        descKm: 'ពន្យល់កូដ និងជួយកែសម្រួល',
        icon: Braces,
        tone: 'bg-sky-100/80 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
        to: '/tools/ai-coding-helper',
      },
    ],
    [
      'ai-chat',
      {
        slug: 'ai-chat',
        titleEn: 'AI Chat',
        titleKm: 'ឆាត AI',
        descEn: 'Get help with questions and ideas',
        descKm: 'សួរសំណួរ និងពិភាក្សាគំនិត',
        icon: MessageSquare,
        tone: 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400',
        to: '/tools/ai-chat',
      },
    ],
    [
      'ai-quiz-generator',
      {
        slug: 'ai-quiz-generator',
        titleEn: 'Quiz Maker',
        titleKm: 'បង្កើត Quiz',
        descEn: 'Create quizzes from any topic',
        descKm: 'បង្កើតលំហាត់ពីប្រធានបទ',
        icon: ListChecks,
        tone: 'bg-brand-100/80 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300',
        to: '/tools/ai-quiz-generator',
      },
    ],
    [
      'ai-flashcards',
      {
        slug: 'ai-flashcards',
        titleEn: 'Flashcards',
        titleKm: 'កាតរំលឹក',
        descEn: 'Turn notes into study flashcards',
        descKm: 'បំប្លែងមេរៀនជាកាតរំលឹក',
        icon: Layers,
        tone: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
        to: '/tools/ai-flashcards',
      },
    ],
    [
      'ai-research',
      {
        slug: 'ai-research',
        titleEn: 'Research AI',
        titleKm: 'ស្រាវជ្រាវ AI',
        descEn: 'Find and organize research sources',
        descKm: 'ស្វែងរក និងរៀបចំឯកសារ',
        icon: SearchIcon,
        tone: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
        to: '/tools/ai-research',
      },
    ],
    [
      'ai-image-generator',
      {
        slug: 'ai-image-generator',
        titleEn: 'Image AI',
        titleKm: 'បង្កើតរូប AI',
        descEn: 'Create images from text prompts',
        descKm: 'បង្កើតរូបភាពពីអត្ថបទ',
        icon: Palette,
        tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400',
        to: '/tools/ai-image-generator',
      },
    ],
    [
      'ai-voice-report',
      {
        slug: 'ai-voice-report',
        titleEn: 'Voice Report',
        titleKm: 'របាយការណ៍សំឡេង',
        descEn: 'Turn recordings into clear reports',
        descKm: 'បំប្លែងសំឡេងជារបាយការណ៍',
        icon: Mic,
        tone: 'bg-sky-100/70 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
        to: '/tools/ai-voice-report',
      },
    ],
    [
      'photo-studio',
      {
        slug: 'photo-studio',
        titleEn: '4x6 Studio',
        titleKm: 'រូបថត 4x6 AI',
        descEn: 'ID photos & studio outfits',
        descKm: 'បង្កើតរូបថត 4x6 និងឈុតផ្លូវការ',
        icon: Camera,
        tone: 'bg-blue-600 text-white dark:bg-blue-600 dark:text-white',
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
      tone: 'bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300',
      to: '/courses',
      rating: 4.9,
      isPro: false,
    },
    {
      key: 'qr-home',
      titleEn: 'QR Studio',
      titleKm: 'បង្កើត QR',
      descEn: 'Create a custom QR code',
      descKm: 'បង្កើត QR code តាមចិត្ត',
      icon: QrCode,
      tone: 'bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400',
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
            accentBg: 'bg-brand-50 dark:bg-brand-950/60',
            accentText: 'text-brand-600 dark:text-brand-400',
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
            accentBg: 'bg-sky-50 dark:bg-sky-950/60',
            accentText: 'text-sky-600 dark:text-sky-400',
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
            accentBg: 'bg-blue-50 dark:bg-blue-950/60',
            accentText: 'text-blue-600 dark:text-blue-400',
          },
        ]
      : []),
    {
      id: 'qr-studio',
      to: '/toolmore',
      labelKm: 'បង្កើត QR',
      labelEn: 'QR Studio',
      icon: QrCode,
      accentBg: 'bg-sky-50 dark:bg-sky-950/60',
      accentText: 'text-sky-600 dark:text-sky-400',
    },
    ...(isVisibleInCatalog('ai-resume-builder')
      ? [
          {
            id: 'ai-resume-builder',
            to: '/tools/ai-resume-builder',
            labelKm: 'ធ្វើ CV',
            labelEn: 'CV Builder',
            icon: Briefcase,
            accentBg: 'bg-brand-50 dark:bg-brand-950/60',
            accentText: 'text-brand-700 dark:text-brand-300',
          },
        ]
      : []),
  ];

  const learnersCount = Math.max(0, Number(stats.students ?? 0));
  const lessonsAndToolsCount =
    Math.max(Number(stats.tools ?? 0), allCatalogToolsMap.size) +
    Math.max(
      Number(stats.lessons ?? 0),
      courses.reduce(
        (sum, item) => sum + (Array.isArray(item.lessons) ? item.lessons.length : 0),
        0
      )
    ) +
    Math.max(0, Number(stats.resources ?? 0));

  return (
    <div className="home-page-root relative min-h-screen pt-14 md:pt-16 pb-20 md:pb-0">
      {/* PRIMARY INTERACTIVE 3D ROBOT HERO (Desktop & Tablet Only) */}
      <section className="hidden md:block relative bg-transparent section pt-5 sm:pt-8 md:pt-10 pb-8 md:pb-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
          {/* Left Copy, CTAs & Live Glass Stats */}
          <div className="lg:col-span-6 space-y-5 text-left">
            <div className="home-glass-card inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 max-w-full">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {isKm
                  ? 'ជំនួយការ AI ២៤/៧ · គណិត · អង់គ្លេស · កូដ · PDF'
                  : '24/7 AI Companion · Math · English · Code · PDF'}
              </span>
            </div>

            <div>
              <WelcomeEduWaveHeading testId="home-welcome-heading-desktop" />
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400" aria-hidden="true" />
                  {isKm ? 'ពង្រឹងការអប់រំ' : 'Empowering Education'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400" aria-hidden="true" />
                  {isKm ? 'បំផុសគំនិតច្នៃប្រឌិត' : 'Inspiring Innovation'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400" aria-hidden="true" />
                  {isKm ? 'កសាងអនាគត' : 'Building Tomorrow'}
                </span>
              </div>
            </div>

            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-xl leading-relaxed">
              {isKm
                ? 'រៀនឆ្លាតជាមួយបច្ចេកវិទ្យា AI — មេរៀន លំហាត់ និងជំនួយការផ្ទាល់ខ្លួន សម្រាប់សិស្សគ្រប់រូប គ្រប់ពេលវេលា។'
                : 'Learn smarter with AI technology — structured lessons, guided practice, and your 24/7 personal study companion anytime, anywhere.'}
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                to="/courses"
                className="home-cta-primary inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-3 min-h-[44px] text-sm font-bold whitespace-nowrap"
              >
                <span>{isKm ? 'ចាប់ផ្តើមរៀន' : 'Start Learning'}</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/assistant"
                className="home-cta-secondary inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-3 min-h-[44px] text-sm font-bold whitespace-nowrap"
              >
                <span>{isKm ? 'សាកល្បង AI' : 'Try AI Tutor'}</span>
              </Link>
            </div>

            <div
              data-testid="hero-proof-banner"
              className="grid grid-cols-3 gap-2 sm:gap-3.5 pt-2 max-w-lg"
            >
              <div className="home-glass-card rounded-2xl p-2.5 sm:p-4 min-w-0">
                <div className="text-lg sm:text-2xl font-extrabold tabular-nums text-sky-600 dark:text-sky-400">
                  <CountUpNumber target={learnersCount} />
                </div>
                <div className="text-[10.5px] sm:text-xs font-medium text-slate-600 dark:text-slate-300 leading-tight mt-0.5">
                  {isKm ? 'អ្នកប្រើប្រាស់' : 'Learners'}
                </div>
              </div>

              <div className="home-glass-card rounded-2xl p-2.5 sm:p-4 min-w-0">
                <div className="text-lg sm:text-2xl font-extrabold tabular-nums text-sky-600 dark:text-sky-400">
                  <CountUpNumber target={lessonsAndToolsCount} />
                </div>
                <div className="text-[10.5px] sm:text-xs font-medium text-slate-600 dark:text-slate-300 leading-tight mt-0.5">
                  {isKm ? 'មេរៀន & ឧបករណ៍' : 'Resources'}
                </div>
              </div>

              <div className="home-glass-card rounded-2xl p-2.5 sm:p-4 min-w-0">
                <div className="text-lg sm:text-2xl font-extrabold tabular-nums text-sky-600 dark:text-sky-400">
                  24/7
                </div>
                <div className="text-[10.5px] sm:text-xs font-medium text-slate-600 dark:text-slate-300 leading-tight mt-0.5">
                  {isKm ? 'ជំនួយ AI' : 'AI Support'}
                </div>
              </div>
            </div>
          </div>

          {/* Right 3D Animated Robot + 6 Floating Khmer Glass Chips */}
          <div className="lg:col-span-6">
            <Suspense
              fallback={
                <div
                  className="relative mx-auto w-full max-w-[540px] min-h-[300px] sm:min-h-[360px] lg:min-h-[440px]"
                  aria-hidden="true"
                />
              }
            >
              <HomeHeroRobot3D isKm={isKm} />
            </Suspense>
          </div>
        </div>
      </section>

      {/* MOBILE APP SEARCH, GREETING, AI TUTOR & SUBJECT STRIP */}
      <section className="md:hidden section pt-2 pb-4 space-y-3.5 bg-transparent">
        <div className="pt-1 pb-0.5">
          <WelcomeEduWaveHeading testId="home-welcome-heading-mobile" />
        </div>
        <div className="card relative overflow-hidden p-4">
          <img
            src="/assets/aistudio/image_f1d7f28c.png"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-right opacity-25 dark:opacity-20"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/95 via-white/80 to-white/35 dark:from-slate-900/95 dark:via-slate-900/80 dark:to-slate-900/40"
          />
          <div className="relative z-10">
            <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
              {profile?.full_name
                ? isKm
                  ? `សួស្តី ${profile.full_name.split(' ')[0]}! 👋`
                  : `Hi ${profile.full_name.split(' ')[0]}! 👋`
                : t('mobile.greeting')}
            </p>
            <p
              className={`text-base font-extrabold text-slate-900 dark:text-white mt-0.5 ${
                isKm ? 'leading-[1.45]' : 'leading-snug'
              }`}
            >
              {t('mobile.question')}
            </p>
          </div>
        </div>

        <form onSubmit={handleSearch} className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('mobile.searchPlaceholder')}
            className="w-full h-12 pl-10 pr-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-soft text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
          <button
            type="submit"
            className="btn-primary absolute right-1.5 top-1/2 -translate-y-1/2 !px-3.5 !py-1.5 !min-h-[36px] text-xs font-bold"
          >
            {t('common.search')}
          </button>
        </form>

        <HeroAiTutorCard
          isKm={isKm}
          bannerTitle={t('mobile.aiBannerTitle')}
          ctaLabel={t('mobile.aiBannerCta')}
          mascotSrc={mascotAiTutorImg}
        />

        <SubjectMarqueeStrip
          ariaLabel={t('hero.subjectsTitle')}
          subjects={SUBJECTS}
          iconMap={SUBJECT_ICON_MAP}
          extraItems={marqueePopularTools}
        />
      </section>

      <section className="section py-8 md:py-10 bg-transparent home-scroll-reveal" aria-label={isKm ? 'ឧបករណ៍ AI' : 'AI tools'}>
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 className="text-slate-900 dark:text-white home-desktop-gradient-text text-xl font-extrabold sm:text-2xl">
            {isKm ? 'ឧបករណ៍ AI' : 'AI Tools'}
          </h2>
          <Link to="/tools" className="btn-dark home-desktop-cta-secondary !py-2 !px-3.5 !min-h-[36px] text-xs font-bold">
            <span>{isKm ? 'មើលទាំងអស់' : 'All Tools'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5 xl:grid-cols-7">
          {quickTools.map((item, idx) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.key}
                to={item.to}
                style={{ animationDelay: `${idx * 35}ms` }}
                className="card home-desktop-glass relative edu-desktop-lift animate-edu-reveal flex min-h-[116px] flex-col items-center justify-center rounded-2xl p-3 text-center hover:-translate-y-1 active:scale-[0.98] group sm:min-h-[144px] sm:p-4"
              >
                {item.isPro && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2.5 right-2.5 text-brand-600 dark:text-brand-400 md:text-sky-600 md:dark:text-sky-400"
                  >
                    <Lock className="w-3.5 h-3.5" />
                  </span>
                )}
                <div className={`grid h-10 w-10 place-items-center rounded-2xl ${item.tone} ring-1 ring-inset ring-slate-200/70 dark:ring-slate-700/60 md:ring-sky-400/20 mb-2 transition-transform duration-200 group-hover:scale-110 sm:h-12 sm:w-12`}>
                  <Icon className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <h3 className="text-[11px] font-bold leading-tight text-slate-900 dark:text-slate-100 line-clamp-2 sm:text-sm">
                  {isKm ? item.titleKm : item.titleEn}
                </h3>
                <div className="mt-1.5 flex items-center justify-center gap-1 text-[10px] sm:text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  <Star className="w-3 h-3 fill-brand-500 text-brand-500 md:fill-sky-500 md:text-sky-500 shrink-0" />
                  <span className="tabular-nums">{item.rating.toFixed(1)}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      item.isPro
                        ? 'text-brand-700 dark:text-brand-300 md:text-indigo-600 md:dark:text-indigo-300 font-semibold'
                        : 'text-brand-600 dark:text-brand-400 md:text-sky-600 md:dark:text-sky-400 font-semibold'
                    }
                  >
                    {item.isPro ? t('common.pro') : t('common.free')}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Creator Team (Crsp card on mobile, Glassmorphism on desktop) */}
      <section id="creators" className="section py-14 bg-transparent home-scroll-reveal">
        <div className="text-center max-w-2xl mx-auto mb-10">
          <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-brand-600 dark:text-brand-400 md:text-sky-600 md:dark:text-sky-400 mb-2">
            <Code2 className="w-4 h-4" />
            <span>{isKm ? 'កម្មវិធី EDU Web App' : 'EDU Web App'}</span>
          </div>
          <h2 className="text-slate-900 dark:text-white home-desktop-gradient-text text-2xl sm:text-3xl font-extrabold">{t('section.creators')}</h2>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 mt-2">
            {t('section.creators.desc')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {creators.map((member, idx) => {
            const trMember = translateCreator(member, lang, content);
            return (
              <article
                key={member.id ?? `${member.name}-${idx}`}
                className="card home-desktop-glass group relative rounded-2xl p-6 hover:-translate-y-1 flex flex-col"
              >
                <div className="flex items-center gap-4">
                  <UserAvatar
                    fullName={member.name}
                    profileAvatarUrl={member.avatar_url || undefined}
                    size="lg"
                    className="!w-16 !h-16 !rounded-2xl md:ring-2 md:ring-sky-400/30"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      0{idx + 1} · {isKm ? 'អ្នកបង្កើតស្នូល' : 'Core Creator'}
                    </div>
                    <h3 className="font-bold text-lg text-slate-900 dark:text-slate-100 truncate mt-0.5">
                      {member.name}
                    </h3>
                    <p className="text-xs font-medium text-brand-600 dark:text-brand-400 md:text-sky-600 md:dark:text-sky-400 truncate">
                      {trMember.role}
                    </p>
                  </div>
                </div>

                <div className="mt-4 pt-4 border-t border-slate-200/60 dark:border-white/10 text-sm text-slate-600 dark:text-slate-300 leading-relaxed flex-1">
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
          <section className="section py-12 bg-transparent home-scroll-reveal">
            <div className="card home-desktop-glass rounded-3xl p-8 sm:p-12 text-center relative overflow-hidden">
              <div className="relative">
                <h2 className="text-slate-900 dark:text-white home-desktop-gradient-text text-2xl sm:text-3xl font-extrabold">{homePricing.badge}</h2>
                <p className="text-slate-600 dark:text-slate-300 mt-2 max-w-2xl mx-auto">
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
                <Link to="/pricing" className="btn-primary home-desktop-cta-primary mt-8 inline-flex items-center gap-2 rounded-2xl px-6 py-3 min-h-[44px] text-sm font-bold">
                  {homePricing.title} <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          </section>
        );
      })()}

      {/* Contact */}
      <section id="contact" className="section py-12 bg-transparent home-scroll-reveal">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
          <div>
            <h2 className="text-slate-900 dark:text-white home-desktop-gradient-text text-2xl sm:text-3xl font-extrabold">{c('contact', 'title', t('section.contact'))}</h2>
            <p className="text-slate-600 dark:text-slate-300 mt-2">{c('contact', 'desc', t('section.contact.desc'))}</p>
            <div className="space-y-4 mt-8">
              <a href={`mailto:${c('contact', 'email', t('contact.info.emailValue'))}`} className="flex items-center gap-3 group">
                <div className="card home-desktop-glass grid place-items-center w-10 h-10 rounded-xl text-brand-600 dark:text-brand-400 md:text-sky-600 md:dark:text-sky-400 group-hover:scale-105 transition">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-medium">{t('contact.info.email')}</div>
                  <div className="text-sm text-slate-600 dark:text-slate-300 group-hover:text-brand-600 md:group-hover:text-sky-600 dark:group-hover:text-sky-400 transition">{c('contact', 'email', t('contact.info.emailValue'))}</div>
                </div>
              </a>
              <a href={`tel:${c('contact', 'phone', t('contact.info.phoneValue')).replace(/\s/g, '')}`} className="flex items-center gap-3 group">
                <div className="card home-desktop-glass grid place-items-center w-10 h-10 rounded-xl text-brand-600 dark:text-brand-400 md:text-sky-600 md:dark:text-sky-400 group-hover:scale-105 transition">
                  <Phone className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-medium">{t('contact.info.phone')}</div>
                  <div className="text-sm text-slate-600 dark:text-slate-300 group-hover:text-brand-600 md:group-hover:text-sky-600 dark:group-hover:text-sky-400 transition">{c('contact', 'phone', t('contact.info.phoneValue'))}</div>
                </div>
              </a>
              <a href="https://maps.app.goo.gl/tfqKcsGUQm9jWZ7W9" target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 group">
                <div className="card home-desktop-glass grid place-items-center w-10 h-10 rounded-xl text-brand-600 dark:text-brand-400 md:text-sky-600 md:dark:text-sky-400 group-hover:scale-105 transition">
                  <MapPin className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-medium">{t('contact.info.address')}</div>
                  <div className="text-sm text-slate-600 dark:text-slate-300 group-hover:text-brand-600 md:group-hover:text-sky-600 dark:group-hover:text-sky-400 transition">{c('contact', 'address', t('contact.info.addressValue'))}</div>
                </div>
              </a>
            </div>
            <div className="mt-6">
              <div className="text-sm font-medium mb-1.5">{t('contact.payments')}</div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {PAYMENTS.join(' · ')}
              </p>
            </div>
          </div>

          <form onSubmit={handleContact} className="card home-desktop-glass rounded-2xl p-6 space-y-4">
            <div>
              <label className="text-sm font-medium block mb-1.5">{t('contact.name')}</label>
              <input
                required
                value={contactForm.name}
                onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
                className="w-full rounded-xl border border-slate-300/60 dark:border-white/15 bg-white/75 dark:bg-slate-950/45 px-4 py-2.5 min-h-[44px] text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 md:focus:ring-sky-400/60 transition"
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
                className="w-full rounded-xl border border-slate-300/60 dark:border-white/15 bg-white/75 dark:bg-slate-950/45 px-4 py-2.5 min-h-[44px] text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 md:focus:ring-sky-400/60 transition"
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
                className="w-full rounded-xl border border-slate-300/60 dark:border-white/15 bg-white/75 dark:bg-slate-950/45 px-4 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 md:focus:ring-sky-400/60 transition resize-none"
                placeholder={t('contact.messagePlaceholder')}
              />
            </div>
            <button type="submit" className="btn-primary home-desktop-cta-primary w-full inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 min-h-[44px] text-sm font-bold">
              {sent ? <CheckCircle2 className="w-4 h-4" /> : null}
              {sent ? t('contact.sent') : t('contact.send')}
            </button>
          </form>
        </div>
      </section>

      {/* Mobile Proof Banner Strip */}
      <section className="md:hidden section pb-12 bg-transparent home-scroll-reveal">
        <ProofBannerStrip
          title={c('banner', 'title', isKm ? 'រៀនជាមួយ EDU អភិវឌ្ឍជំនាញជារៀងរាល់ថ្ងៃ' : 'Learn with EDU. Grow Every Day.')}
          subtitle={c('banner', 'subtitle', t('hero.slogan'))}
          learnersCount={learnersCount}
          lessonsAndToolsCount={lessonsAndToolsCount}
          isKm={isKm}
        />
      </section>
    </div>
  );
}

function ProofBannerStrip({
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
      data-testid="mobile-proof-banner"
      className="grid grid-cols-3 gap-2.5 sm:gap-4"
    >
      <div className="bg-gradient-to-br from-brand-600 to-blue-600 text-white shadow-soft rounded-2xl p-3.5 sm:p-5 flex flex-col justify-between min-h-[102px] sm:min-h-[120px]">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] sm:text-sm font-semibold text-blue-50 truncate">
            {isKm ? 'អ្នកប្រើប្រាស់' : 'Learners'}
          </span>
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-white/20 shrink-0">
            <Users className="w-3.5 h-3.5 text-white" />
          </span>
        </div>
        <div className="text-xl sm:text-3xl font-extrabold tabular-nums tracking-tight mt-2">
          <CountUpNumber target={learnersCount} />
        </div>
      </div>

      <div className="card home-desktop-glass rounded-2xl p-3.5 sm:p-5 flex flex-col justify-between min-h-[102px] sm:min-h-[120px]">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] sm:text-sm font-semibold text-slate-600 dark:text-slate-300 truncate">
            {isKm ? 'មេរៀន & ឧបករណ៍' : 'Resources'}
          </span>
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-500/10 shrink-0">
            <BookOpen className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
          </span>
        </div>
        <div className="text-xl sm:text-3xl font-extrabold tabular-nums tracking-tight text-slate-900 dark:text-white mt-2">
          <CountUpNumber target={lessonsAndToolsCount} />
        </div>
      </div>

      <div className="card home-desktop-glass rounded-2xl p-3.5 sm:p-5 flex flex-col justify-between min-h-[102px] sm:min-h-[120px]">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] sm:text-sm font-semibold text-slate-600 dark:text-slate-300 truncate">
            {isKm ? 'ជំនួយ AI' : 'AI Support'}
          </span>
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-500/10 shrink-0">
            <Zap className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
          </span>
        </div>
        <div className="text-xl sm:text-3xl font-extrabold tabular-nums tracking-tight text-slate-900 dark:text-white mt-2">
          24/7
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
          ? 'bg-brand-600 text-white shadow-lg shadow-brand-600/25 home-desktop-cta-primary'
          : 'card home-desktop-glass'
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

