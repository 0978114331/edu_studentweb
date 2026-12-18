import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Search,
  Sparkles,
  Brain,
  GraduationCap,
  Shield,
  Globe,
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
  BarChart3,
  MessageSquare,
  ListChecks,
  Compass,
  Bot,
  Users,
  Zap,
  Heart,
  QrCode,
  PenLine,
  PenTool,
  Braces,
  Layers,
  Presentation,

  Search as SearchIcon,
  Palette,
  Mic,

} from 'lucide-react';
import mascotAiTutorImg from '@/assets/images/mascot_ai_tutor_1796999803142.jpg';
import FeaturedSection from '@/components/FeaturedSection';
import HomeEverydayTools from '@/components/HomeEverydayTools';
import HeroAiTutorCard from '@/components/HeroAiTutorCard';
import QRCodeStudio from '@/components/QRCodeStudio';
import SubjectMarqueeStrip from '@/components/SubjectMarqueeStrip';
import UserAvatar from '@/components/UserAvatar';
import { TESTIMONIALS as FALLBACK_CREATORS } from '@/data/catalog';
import { SUBJECTS } from '@/data/lmsCatalog';
import { computeCourseProgress } from '@/lib/lmsEngine';
import {
  translateCommunityPost,
  translateCourseLevel,
  translateCreator,
  translatePostType,
  translateSubjectSlug,
} from '@/lib/i18nCatalog';
import { supabase, type Testimonial, type SiteStats } from '@/lib/supabase';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import { useEducation } from '@/context/EducationContext';
import { useAuth } from '@/context/AuthContext';

const PAYMENTS = ['ABA Pay', 'KHQR', 'Visa', 'MasterCard', 'PayPal', 'Stripe'];

const FEATURES = [
  { key: 'aiLearning', icon: Brain, to: '/tools' },
  { key: 'resources', icon: GraduationCap, to: '/resources' },
  { key: 'fast', icon: Zap, to: '/assistant' },
] as const;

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
  const { get: c } = useSiteContent();
  const { courses, posts, userProgress } = useEducation();
  const { profile } = useAuth();
  const [query, setQuery] = useState('');
  const [contactForm, setContactForm] = useState({ name: '', email: '', message: '' });
  const [sent, setSent] = useState(false);
  const [creators, setCreators] = useState<Testimonial[]>(
    FALLBACK_CREATORS as unknown as Testimonial[]
  );
  const [stats, setStats] = useState<SiteStats>({
    tools: 17,
    resources: 8,
    students: 1200,
    purchases: 0,
    revenue: 0,
  });
  const navigate = useNavigate();
  const isKm = lang === 'km';

  useEffect(() => {
    supabase
      .from('testimonials')
      .select('*')
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (data && data.length > 0) setCreators(data as Testimonial[]);
      });

    supabase
      .rpc('get_site_stats')
      .then(({ data }) => {
        if (data) {
          const parsed = data as SiteStats;
          setStats({ ...parsed, tools: Math.max(parsed.tools ?? 0, 17) });
        }
      });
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

  function handleContact(e: React.FormEvent) {
    e.preventDefault();
    setSent(true);
    setContactForm({ name: '', email: '', message: '' });
    setTimeout(() => setSent(false), 4000);
  }

  const activeCourse = courses.find((cr) => userProgress.enrolledCourseIds.includes(cr.id));
  const activeProgress = activeCourse
    ? computeCourseProgress(activeCourse.lessons, userProgress.completedLessonIds)
    : null;

  const quickTools = [
    {
      titleEn: 'Photo Studio',
      titleKm: 'ស្ទូឌីយោរូបថត',
      icon: Camera,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/photo-studio',
    },
    {
      titleEn: 'Voice to Text',
      titleKm: 'បំម្លែងសំឡេងជាអត្ថបទ',
      icon: Bot,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/tools/ai-voice-report',
    },
    {
      titleEn: 'AI Tutor',
      titleKm: 'ជំនួយការ AI Tutor',
      icon: Mic,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/assistant',
    },
    {
      titleEn: 'Programming',
      titleKm: 'សរសេរកូដ',
      icon: Code2,
      tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
      to: '/tools/ai-programming',
    },
    {
      titleEn: 'បង្កើត Logo',
      titleKm: 'create logo',
      icon: PenTool,
      tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
      to: '/tools/ai-logo-generator',
    },
    {
      titleEn: 'AI Presentation Generator',
      titleKm: 'បង្កើតស្លាយបទបង្ហាញ AI',
      icon: Presentation,
      tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
      to: '/tools/ai-presentation',
    },
    {
      titleEn: 'QR Code Studio',
      titleKm: 'បង្កើត QR Code',
      icon: QrCode,
      tone: 'bg-cyan-50 text-cyan-600 dark:bg-cyan-950/50 dark:text-cyan-400',
      to: '/toolmore',
    },
  ];

  const eduHighlights = [
    {
      titleEn: 'Personalized Learning Paths',
      titleKm: 'រៀនតាមផ្លូវផ្ទាល់ខ្លួន',
      subEn: 'Structured Subject Tracks',
      subKm: 'Learning Paths',
      icon: Compass,
      tone: 'bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400',
      to: '/courses',
    },
    {
      titleEn: 'Interactive AI Quizzes',
      titleKm: 'បង្កើតលំហាត់ និងប្រឡង AI Quiz',
      subEn: 'MCQ, True/False & Fill-in',
      subKm: 'AI Quiz Practice',
      icon: ListChecks,
      tone: 'bg-accent-50 text-accent-600 dark:bg-accent-950/40 dark:text-accent-400',
      to: '/tools/ai-quiz-generator',
    },
    {
      titleEn: 'PDF Study Summaries',
      titleKm: 'សង្ខេបឯកសារ PDF & Notes',
      subEn: 'Export & Download PDF',
      subKm: 'PDF & Study Notes',
      icon: FileText,
      tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40 dark:text-indigo-400',
      to: '/resources',
    },
    {
      titleEn: 'Progress & Study Streaks',
      titleKm: 'តាមដានការរីកចម្រើន',
      subEn: 'Student Analytics',
      subKm: 'Progress Tracking',
      icon: BarChart3,
      tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400',
      to: '/dashboard',
    },
    {
      titleEn: 'Peer & Teacher Q&A',
      titleKm: 'សហគមន៍ចែករំលែកចំណេះដឹង',
      subEn: 'Community Discussions',
      subKm: 'Community',
      icon: MessageSquare,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/40 dark:text-brand-400',
      to: '/community',
    },
    {
      titleEn: 'Teacher Course Studio',
      titleKm: 'ធនធានសម្រាប់គ្រូបង្រៀន',
      subEn: 'Publish & Grade Work',
      subKm: 'Teacher Resources',
      icon: GraduationCap,
      tone: 'bg-sky-50 text-sky-600 dark:bg-sky-950/40 dark:text-sky-400',
      to: '/teacher',
    },
  ];
  const quickToolsMore = [
    {
      titleEn: 'Photo Studio',
      titleKm: 'ស្ទូឌីយោរូបថត',
      icon: Camera,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/photo-studio',
    },
    {
      titleEn: 'Photo Studio',
      titleKm: 'ស្ទូឌីយោរូបថត',
      icon: Camera,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/photo-studio',
    },
    {
      titleEn: 'Photo Studio',
      titleKm: 'ស្ទូឌីយោរូបថត',
      icon: Camera,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/photo-studio',
    },
    {
      titleEn: 'Photo Studio',
      titleKm: 'ស្ទូឌីយោរូបថត',
      icon: Camera,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/photo-studio',
    },
    {
      titleEn: 'Photo Studio',
      titleKm: 'ស្ទូឌីយោរូបថត',
      icon: Camera,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/photo-studio',
    },
    {
      titleEn: 'Photo Studio',
      titleKm: 'ស្ទូឌីយោរូបថត',
      icon: Camera,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/photo-studio',
    },
    {
      titleEn: 'Photo Studio',
      titleKm: 'ស្ទូឌីយោរូបថត',
      icon: Camera,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/photo-studio',
    },
    {
      titleEn: 'Photo Studio',
      titleKm: 'ស្ទូឌីយោរូបថត',
      icon: Camera,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/photo-studio',
    },
    {
      titleEn: 'Voice to Text',
      titleKm: 'បំម្លែងសំឡេងជាអត្ថបទ',
      icon: Bot,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/tools/ai-voice-report',
    },
    {
      titleEn: 'AI Tutor',
      titleKm: 'ជំនួយការ AI Tutor',
      icon: Mic,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
      to: '/assistant',
    },
    {
      titleEn: 'Programming',
      titleKm: 'សរសេរកូដ',
      icon: Code2,
      tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
      to: '/tools/ai-programming',
    },
    {
      titleEn: 'បង្កើត Logo',
      titleKm: 'create logo',
      icon: PenTool,
      tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
      to: '/tools/ai-logo-generator',
    },
    {
      titleEn: 'AI Presentation Generator',
      titleKm: 'បង្កើតស្លាយបទបង្ហាញ AI',
      icon: Presentation,
      tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
      to: '/tools/ai-presentation',
    },
    {
      titleEn: 'QR Code Studio',
      titleKm: 'បង្កើត QR Code',
      icon: QrCode,
      tone: 'bg-cyan-50 text-cyan-600 dark:bg-cyan-950/50 dark:text-cyan-400',
      to: '/toolmore',
    },
  ];

  const eduHighlight = [
    {
      titleEn: 'Personalized Learning Paths',
      titleKm: 'រៀនតាមផ្លូវផ្ទាល់ខ្លួន',
      subEn: 'Structured Subject Tracks',
      subKm: 'Learning Paths',
      icon: Compass,
      tone: 'bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400',
      to: '/courses',
    },
    {
      titleEn: 'Interactive AI Quizzes',
      titleKm: 'បង្កើតលំហាត់ និងប្រឡង AI Quiz',
      subEn: 'MCQ, True/False & Fill-in',
      subKm: 'AI Quiz Practice',
      icon: ListChecks,
      tone: 'bg-accent-50 text-accent-600 dark:bg-accent-950/40 dark:text-accent-400',
      to: '/tools/ai-quiz-generator',
    },
    {
      titleEn: 'PDF Study Summaries',
      titleKm: 'សង្ខេបឯកសារ PDF & Notes',
      subEn: 'Export & Download PDF',
      subKm: 'PDF & Study Notes',
      icon: FileText,
      tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40 dark:text-indigo-400',
      to: '/resources',
    },
    {
      titleEn: 'Progress & Study Streaks',
      titleKm: 'តាមដានការរីកចម្រើន',
      subEn: 'Student Analytics',
      subKm: 'Progress Tracking',
      icon: BarChart3,
      tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400',
      to: '/dashboard',
    },
    {
      titleEn: 'Peer & Teacher Q&A',
      titleKm: 'សហគមន៍ចែករំលែកចំណេះដឹង',
      subEn: 'Community Discussions',
      subKm: 'Community',
      icon: MessageSquare,
      tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/40 dark:text-brand-400',
      to: '/community',
    },
    {
      titleEn: 'Teacher Course Studio',
      titleKm: 'ធនធានសម្រាប់គ្រូបង្រៀន',
      subEn: 'Publish & Grade Work',
      subKm: 'Teacher Resources',
      icon: GraduationCap,
      tone: 'bg-sky-50 text-sky-600 dark:bg-sky-950/40 dark:text-sky-400',
      to: '/teacher',
    },
  ];

  const activeCommunityPosts = posts.filter((p) => p.status === 'active').slice(0, 3);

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

        {/* Continuous Auto-Scrolling Subject Strip with Manual Swipe */}
        <SubjectMarqueeStrip 
          ariaLabel={t('hero.subjectsTitle')}
          subjects={SUBJECTS}
          iconMap={SUBJECT_ICON_MAP}
        />
      </section>
      

      {/* DESKTOP & TABLET HERO — matches full EDU showcase */}
      <section className="hidden md:block relative overflow-hidden bg-gradient-to-b from-[#EFF6FF] via-white to-[#F1F5F9] dark:from-brand-950/30 dark:via-slate-950 dark:to-slate-950 pt-10 pb-14">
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
                <p className={`mt-7 text-brand-600 dark:text-brand-400 ${isKm ? '' : 'inline-block'}`}>
                  {c('hero', 'title.highlight', t('hero.title.highlight'))}
                </p>
              </h1>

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
                <Link to="/photo-studio" className="btn-ghost text-sm">
                  <Camera className="w-4 h-4 text-accent-600" />
                  {t('nav.photoStudio')}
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
                  
        </div>


          <div className=" flex justify-center  pt-10 md:pt-20 gap-6 sm:gap-10 text-center ">
            <div>
              <div className="text-2xl sm:text-3xl font-extrabold tabular-nums flex items-center justify-center gap-1.5 text-blue-600">
                <Users className="w-5 h-5 text-slate-900 hidden sm:block" />
                {stats.students >= 1000 ? `${Math.round(stats.students / 1000)}K+` : '100K+'}
              </div>
              <div className="text-xs text-slate-900 mt-0.5">{isKm ? 'អ្នកប្រើប្រាស់' : 'Learners'}</div>
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-extrabold tabular-nums flex items-center justify-center gap-1.5 text-blue-600" >
                <BookOpen className="w-5 h-5  text-slate-900 hidden sm:block" />
                1K+
              </div>
              <div className="text-xs text-gray-600 mt-0.5">{isKm ? 'មេរៀន & ឧបករណ៍' : 'Lessons & Tools'}</div>
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-extrabold tabular-nums flex items-center justify-center gap-1.5 text-blue-600">
                <Zap className="w-5 h-5  text-slate-900  hidden sm:block" />
                24/7
              </div>
              <div className="text-xs text-gray-600 mt-0.5">{isKm ? 'មានប៉ូលជំនួយ AI' : 'AI Support'}</div>
            </div>
          </div>

      </section>

      <section className="section py-8 md:py-10" aria-label={isKm ? 'ឧបករណ៍ AI' : 'AI tools'}>
        <div className="mb-4 flex items-end justify-between gap-3">
          <div>
            <h2 className="mt-1 text-xl font-extrabold sm:text-2xl">
              {isKm ? 'ជ្រើសរើសឧបករណ៍របស់អ្នក' : 'Choose an AI tool'}
            </h2>
          </div>
        
        </div>
        <div className="grid grid-cols-3 gap-5 sm:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 sm:hidden  ">
          {quickTools.map((item, idx) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.titleEn}
                to={item.to}
                style={{ animationDelay: `${idx * 45}ms` }}
                className="card edu-desktop-lift animate-edu-reveal flex min-h-[100px] flex-col items-center p-3 text-center hover:border-brand-400 group  sm:p-4 justify-center"
              >
                <div className={`grid h-7 w-5 place-items-center rounded-2xl ${item.tone} mb-2.5 transition-transform duration-300 group-hover:scale-110 group-hover:rotate-3 sm:h-15 sm:w-11`}>
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="text-[10px] font-bold text-slate-900 dark:text-slate-100 sm:text-[12px]">
                  {isKm ? item.titleKm : item.titleEn}
                </h3>
            
              </Link>
            );
          })}
        </div>
        <div className="hidden sm:grid grid-cols-3 gap-5 sm:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7  ">
          {quickToolsMore.map((item, idx) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.titleEn}
                to={item.to}
                style={{ animationDelay: `${idx * 45}ms` }}
                className="card edu-desktop-lift animate-edu-reveal flex min-h-[100px] flex-col items-center p-3 text-center hover:border-brand-400 group  sm:p-4 justify-center"
              >
                <div className={`grid h-7 w-5 place-items-center rounded-2xl ${item.tone} mb-2.5 transition-transform duration-300 group-hover:scale-110 group-hover:rotate-3 sm:h-15 sm:w-11`}>
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="text-[10px] font-bold text-slate-900 dark:text-slate-100 sm:text-[12px]">
                  {isKm ? item.titleKm : item.titleEn}
                </h3>
            
              </Link>
            );
          })}
        </div>
       <div className="flex  justify-center md:gap-10 gap-5 md:justify-end ">
          <div className="mt-5 flex justify-center hover:opacity-[0.8] active:scale-[1.1]">
            <Link to="/toolai" className="bg-blue-600 btn  text-white !px-4 !py-2 text-xs">
              {isKm ? 'ឩបករណ៍ AI' : 'AI tools'}
            </Link>
          </div>
          <div className="mt-5 flex justify-center hover:opacity-[0.8] active:scale-[1.1]">
            <Link to="/toolmore" className="bg-blue-600 btn  text-white  !px-4 !py-2 text-xs">
              {isKm ? 'ឧបករណ៍បន្ថែម' : 'More tools'}
            </Link>
          </div>
       </div>
      </section>


      {/* Why Choose EDU Features */}
      <section className="section py-12">
        <div className="text-center mb-8">
          <h2 className="text-2xl sm:text-3xl font-extrabold">{c('features', 'title', t('section.features'))}</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {FEATURES.map((f) => (
            <Link key={f.key} to={f.to} className="card edu-desktop-lift p-6 group">
              <div className="grid place-items-center w-12 h-12 rounded-xl bg-gradient-to-br from-brand-500/15 to-accent-500/15 text-brand-600 dark:text-brand-400 mb-4 group-hover:scale-110 group-hover:rotate-3 transition-transform duration-300">
                <f.icon className="w-6 h-6" />
              </div>
              <h3 className="font-semibold text-lg">{c('features', `${f.key}.title`, t(`feature.${f.key}.title`))}</h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">{c('features', `${f.key}.desc`, t(`feature.${f.key}.desc`))}</p>
              <div className="flex items-center gap-1 text-sm text-brand-600 dark:text-brand-400 mt-3 font-semibold group-hover:gap-2 transition-all">
                {t(`feature.${f.key}.cta`)}
                <ArrowRight className="w-4 h-4" />
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Creator Team (Preserved intact) */}
      <section id="creators" className="section py-14">
        <div className="text-center max-w-2xl mx-auto mb-10">
          <h2 className="text-2xl sm:text-3xl font-extrabold">{t('section.creators')}</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {creators.map((member, idx) => {
            const trMember = translateCreator(member, lang);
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

   
    </div>
  );
}

function PlanCard({
  name,
  price,
  features,
  highlighted,
}: {
  name: string;
  price: string;
  features: string[];
  highlighted?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl p-6 text-left ${
        highlighted
          ? 'bg-gradient-to-br from-brand-600 to-brand-700 text-white shadow-xl shadow-brand-600/30'
          : 'glass'
      }`}
    >
      <div className="text-sm font-semibold opacity-80">{name}</div>
      <div className="text-3xl font-extrabold mt-1">{price}</div>
      <ul className="space-y-2 mt-4">
        {features.map((f) => (
          <li key={f} className="flex items-center gap-2 text-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {f}
          </li>
        ))}
      </ul>
    </div>
  );
}

