import { useEffect, useRef, useState } from 'react';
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
import HeroMediaSlideshow from '@/components/HeroMediaSlideshow';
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
import { stepPingPongSlide } from '@/lib/marqueeMotion';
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

function DesktopHeroSlideshowSlot() {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return window.matchMedia('(min-width: 768px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  if (!isDesktop) return null;
  return <HeroMediaSlideshow className="h-full" />;
}

interface DesktopHeroCardProps {
  isKm: boolean;
  title: string;
  highlight: string;
  query: string;
  setQuery: (next: string) => void;
  onSearch: (e: React.FormEvent) => void;
  searchPlaceholder: string;
  searchButtonLabel: string;
  coursesLabel: string;
  aiTutorLabel: string;
  mascotSrc: string;
}

function DesktopHeroCard({
  isKm,
  title,
  highlight,
  query,
  setQuery,
  onSearch,
  searchPlaceholder,
  searchButtonLabel,
  coursesLabel,
  aiTutorLabel,
  mascotSrc,
}: DesktopHeroCardProps) {
  const [slideIndex, setSlideIndex] = useState(0);
  const directionRef = useRef<1 | -1>(1);
  const pausedUntilRef = useRef<number>(0);

  const showcaseItems = [
    {
      id: 'tutor',
      title: isKm ? 'ជំនួយការ AI ២៤/៧' : '24/7 AI Companion',
      subtitle: isKm
        ? 'សួរ AI Tutor ដោះស្រាយលំហាត់ និងពន្យល់មេរៀនភ្លាមៗ'
        : 'Instant step-by-step AI study help anytime',
      to: '/assistant',
      visual: 'mascot' as const,
    },
    {
      id: 'math-code',
      title: isKm ? 'ដោះស្រាយគណិត & កូដងាយយល់' : 'Step-by-Step Math & Code',
      subtitle: isKm
        ? 'បំបែករូបមន្តគណិតវិទ្យា និងកូដ HTML / Python ផ្ទាល់'
        : 'Structured math solutions and live HTML / Python output',
      to: '/tools/ai-math-solver',
      visual: 'math' as const,
    },
    {
      id: 'voice-pdf',
      title: isKm ? 'និយាយសំឡេង ខ្មែរ / EN & PDF' : 'Khmer / EN Voice & PDF',
      subtitle: isKm
        ? 'និយាយសួរជាសំឡេង និងភ្ជាប់រូបភាពឬ PDF សម្រាប់សង្ខេប'
        : 'Speak naturally in Khmer or English, or attach images & PDFs',
      to: '/assistant',
      visual: 'voice' as const,
    },
  ];

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    const timer = window.setInterval(() => {
      if (Date.now() < pausedUntilRef.current) return;
      setSlideIndex((prev) => {
        const next = stepPingPongSlide(prev, directionRef.current, showcaseItems.length);
        directionRef.current = next.direction;
        return next.index;
      });
    }, 3600);

    return () => window.clearInterval(timer);
  }, [showcaseItems.length]);

  function selectShowcase(idx: number) {
    pausedUntilRef.current = Date.now() + 6000;
    if (idx > slideIndex) directionRef.current = 1;
    else if (idx < slideIndex) directionRef.current = -1;
    setSlideIndex(idx);
  }

  return (
    <div className="col-span-12 lg:col-span-6 flex flex-col justify-between animate-edu-reveal bg-white/95 dark:bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-200/80 dark:border-slate-700/50 p-7 lg:p-8 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
      <div>
        <h1
          data-testid="desktop-hero-heading"
          className={`text-2xl md:text-[1.75rem] lg:text-[1.52rem] xl:text-[1.88rem] font-extrabold text-slate-900 dark:text-white ${
            isKm ? 'leading-[1.45] tracking-normal' : 'leading-[1.16] tracking-tight'
          }`}
        >
          <span className="block">{title}</span>
          <span className="block mt-1 text-brand-600 dark:text-brand-400">
            {highlight}
          </span>
        </h1>

        <form onSubmit={onSearch} className="mt-5">
          <div className="relative">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-brand-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="input !pl-12 !pr-28 !py-3 text-sm rounded-2xl bg-[#F4F6FA] dark:bg-slate-800/70 border-slate-200/80 dark:border-slate-700"
            />
            <button
              type="submit"
              className="btn-primary !rounded-xl !py-2 !px-4 !min-h-[38px] absolute right-1.5 top-1/2 -translate-y-1/2 text-xs"
            >
              {searchButtonLabel}
            </button>
          </div>
        </form>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Link to="/courses" className="btn-primary !rounded-xl !px-5">
            <BookOpen className="w-4 h-4" />
            {coursesLabel}
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link to="/assistant" className="btn-dark !rounded-xl !px-5">
            <Bot className="w-4 h-4" />
            {aiTutorLabel}
          </Link>
        </div>
      </div>

      {/* Smooth Back-and-Forth Portfolio Showcase Strip */}
      <div
        data-testid="desktop-hero-portfolio-strip"
        onMouseEnter={() => {
          pausedUntilRef.current = Date.now() + 60000;
        }}
        onMouseLeave={() => {
          pausedUntilRef.current = Date.now() + 1200;
        }}
        className="mt-5 rounded-2xl bg-gradient-to-r from-[#EEF5FF] via-[#E8F1FF] to-[#F4F8FF] dark:from-brand-950/60 dark:via-slate-800/80 dark:to-slate-900/80 border border-brand-100/90 dark:border-brand-900/40 pt-3 pb-2.5 overflow-hidden"
      >
        <div
          className="flex transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ transform: `translate3d(-${slideIndex * 100}%, 0, 0)` }}
        >
          {showcaseItems.map((item) => (
            <Link
              key={item.id}
              to={item.to}
              className="w-full shrink-0 px-4 flex items-center justify-between gap-3 group"
            >
              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold text-brand-700 dark:text-brand-300 truncate group-hover:underline">
                  {item.title}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                  {item.subtitle}
                </div>
              </div>
              {item.visual === 'mascot' ? (
                <div className="w-11 h-11 rounded-xl overflow-hidden shrink-0 border border-brand-200/80 dark:border-brand-800/60 shadow-sm bg-white dark:bg-slate-900 animate-edu-portfolio">
                  <img
                    src={mascotSrc}
                    alt={item.title}
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : item.visual === 'math' ? (
                <div className="w-11 h-11 rounded-xl shrink-0 border border-brand-200/80 dark:border-brand-800/60 shadow-sm bg-brand-600 text-white flex items-center justify-center gap-0.5 animate-edu-portfolio">
                  <Calculator className="w-4 h-4 text-amber-200" />
                  <Code2 className="w-4 h-4 text-cyan-200" />
                </div>
              ) : (
                <div className="w-11 h-11 rounded-xl shrink-0 border border-brand-200/80 dark:border-brand-800/60 shadow-sm bg-brand-600 text-white flex items-center justify-center gap-0.5 animate-edu-portfolio">
                  <Mic className="w-4 h-4 text-emerald-200" />
                  <FileText className="w-4 h-4 text-blue-100" />
                </div>
              )}
            </Link>
          ))}
        </div>

        <div
          className="mt-2 flex items-center justify-center gap-1.5"
          role="tablist"
          aria-label={isKm ? 'ផ្ទាំងបង្ហាញ AI' : 'AI Showcase Slides'}
        >
          {showcaseItems.map((item, idx) => {
            const active = idx === slideIndex;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={item.title}
                onClick={() => selectShowcase(idx)}
                className="p-0.5 flex items-center justify-center"
              >
                <span
                  className={`block h-1.5 rounded-full transition-all duration-300 ${
                    active
                      ? 'w-5 bg-brand-600 dark:bg-brand-400'
                      : 'w-1.5 bg-brand-300/80 dark:bg-slate-600 hover:bg-brand-400'
                  }`}
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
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

      {/* DESKTOP & TABLET HERO — Clean GoAgri-inspired strict EDU Blue layout */}
      <section className="hidden md:block relative overflow-hidden pt-8 pb-8">
        <div className="section relative z-10">
          <div className="grid grid-cols-12 gap-6 lg:gap-8 items-stretch">
            <DesktopHeroCard
              isKm={isKm}
              title={c('hero', 'title', t('hero.title'))}
              highlight={c('hero', 'title.highlight', t('hero.title.highlight'))}
              query={query}
              setQuery={setQuery}
              onSearch={handleSearch}
              searchPlaceholder={c('hero', 'search.placeholder', t('hero.search.placeholder'))}
              searchButtonLabel={c('hero', 'search.button', t('hero.search.button'))}
              coursesLabel={t('nav.courses')}
              aiTutorLabel={t('nav.aiTutor')}
              mascotSrc={mascotAiTutorImg}
            />

            <div className="col-span-12 lg:col-span-6 animate-edu-reveal [animation-delay:90ms]">
              <div className="h-full relative rounded-3xl overflow-hidden border border-slate-200/80 dark:border-slate-800 shadow-[0_1px_3px_rgba(15,23,42,0.04)] bg-brand-600 flex flex-col">
                <div className="flex-1 bg-slate-900 overflow-hidden flex items-center">
                  <DesktopHeroSlideshowSlot />
                </div>
                <div className="px-5 py-3.5 bg-brand-600 text-white flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={mascotAiTutorImg}
                      alt={isKm ? 'AI Tutor របស់ EDU' : 'EDU AI Tutor'}
                      className="w-9 h-9 rounded-xl object-cover shrink-0 ring-2 ring-white/30"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">
                        {isKm ? 'ជំនួយការ AI ២៤/៧' : '24/7 AI Companion'}
                      </div>
                      <div className="text-xs text-blue-100 truncate">
                        {isKm ? 'គណិត · អង់គ្លេស · កូដ · PDF' : 'Math · English · Code · PDF'}
                      </div>
                    </div>
                  </div>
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
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white sm:text-2xl">
            {isKm ? 'ឧបករណ៍ AI' : 'AI Tools'}
          </h2>
          <Link to="/tools" className="btn-dark !py-1.5 !px-3.5 !min-h-[34px] text-xs rounded-xl">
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
                className="relative card edu-desktop-lift animate-edu-reveal flex min-h-[116px] flex-col items-center justify-center p-3 text-center hover:border-brand-500 active:scale-[0.98] group sm:min-h-[144px] sm:p-4"
              >
                {item.isPro && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2.5 right-2.5 text-brand-600 dark:text-brand-400"
                  >
                    <Lock className="w-3.5 h-3.5" />
                  </span>
                )}
                <div className={`grid h-10 w-10 place-items-center rounded-2xl ${item.tone} ring-1 ring-inset ring-brand-500/15 dark:ring-brand-400/25 mb-2 transition-transform duration-200 group-hover:scale-110 sm:h-12 sm:w-12`}>
                  <Icon className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
                <h3 className="text-[11px] font-bold leading-tight text-slate-900 dark:text-slate-100 line-clamp-2 sm:text-sm">
                  {isKm ? item.titleKm : item.titleEn}
                </h3>
                <div className="mt-1.5 flex items-center justify-center gap-1 text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  <Star className="w-3 h-3 fill-brand-500 text-brand-500 shrink-0" />
                  <span className="tabular-nums">{item.rating.toFixed(1)}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      item.isPro
                        ? 'text-brand-700 dark:text-brand-400 font-semibold'
                        : 'text-sky-600 dark:text-sky-400 font-semibold'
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
      className="grid grid-cols-3 gap-3 sm:gap-4"
    >
      {/* Signature GoAgri-inspired solid EDU Blue highlight KPI card */}
      <div className="rounded-3xl bg-brand-600 text-white p-4 sm:p-6 shadow-md shadow-brand-600/20 flex flex-col justify-between min-h-[108px] sm:min-h-[124px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-semibold text-blue-100 truncate">
            {isKm ? 'អ្នកប្រើប្រាស់' : 'Learners'}
          </span>
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-white/15 shrink-0">
            <Users className="w-4 h-4 text-white" />
          </span>
        </div>
        <div className="text-2xl sm:text-4xl font-extrabold tabular-nums tracking-tight mt-2">
          <CountUpNumber target={learnersCount} />
        </div>
      </div>

      {/* Neutral white KPI cards matching reference contrast */}
      <div className="rounded-3xl bg-white/90 dark:bg-slate-900/75 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/50 p-4 sm:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col justify-between min-h-[108px] sm:min-h-[124px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-semibold text-slate-500 dark:text-slate-400 truncate">
            {isKm ? 'មេរៀន & ឧបករណ៍' : 'Resources'}
          </span>
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-brand-50 dark:bg-brand-950/60 shrink-0">
            <BookOpen className="w-4 h-4 text-brand-600 dark:text-brand-400" />
          </span>
        </div>
        <div className="text-2xl sm:text-4xl font-extrabold tabular-nums tracking-tight text-slate-900 dark:text-white mt-2">
          <CountUpNumber target={lessonsAndToolsCount} />
        </div>
      </div>

      <div className="rounded-3xl bg-white/90 dark:bg-slate-900/75 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/50 p-4 sm:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col justify-between min-h-[108px] sm:min-h-[124px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-semibold text-slate-500 dark:text-slate-400 truncate">
            {isKm ? 'ជំនួយ AI' : 'AI Support'}
          </span>
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-sky-50 dark:bg-sky-950/60 shrink-0">
            <Zap className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          </span>
        </div>
        <div className="text-2xl sm:text-4xl font-extrabold tabular-nums tracking-tight text-slate-900 dark:text-white mt-2">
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

