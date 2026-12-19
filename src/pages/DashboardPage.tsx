import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Heart,
  Clock,
  Sparkles,
  TrendingUp,
  Bell,
  Crown,
  Flame,
  ArrowRight,
  BookOpen,
  Award,
  Printer,
  CheckCircle2,
  Bookmark,
  X,
  Shield,
  Receipt,
  Camera,
  Download,
  Mail,
  History,
  MessageSquare,
} from 'lucide-react';
import type { AITool, Purchase } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import { useEducation } from '@/context/EducationContext';
import { getToolIcon } from '@/data/catalog';
import { isAdminRole } from '@/lib/rbac';
import { translateCourseLevel, translateTool } from '@/lib/i18nCatalog';
import {
  calculateStudyStreak,
  computeAchievements,
  computeCourseProgress,
} from '@/lib/lmsEngine';
import { computeDaysRemaining } from '@/lib/subscriptionEngine';
import InvoiceModal from '@/components/InvoiceModal';
import StudioTemplatesManagerCard from '@/components/StudioTemplatesManagerCard';
import { useToolPermissions } from '@/lib/useToolPermissions';
import {
  listAccountToolMemories,
  loadToolMemory,
  type AccountToolMemorySummary,
} from '@/lib/userMemory';
import {
  loadUserStudioHistory,
  saveUserStudioHistory,
  type StudioHistoryItem,
} from '@/lib/photoStudio';
import { downloadImageFile } from '@/lib/downloadImage';

export default function DashboardPage() {
  const { session, profile, loading } = useAuth();
  const { lang, t } = useLang();
  const { content, refresh: refreshContent } = useSiteContent();
  const { courses, posts, userProgress } = useEducation();
  const [favorites, setFavorites] = useState<AITool[]>([]);
  const [recent, setRecent] = useState<AITool[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [selectedInvoice, setSelectedInvoice] = useState<Purchase | null>(null);
  const [usageStats, setUsageStats] = useState<{ total: number; today: number }>({
    total: 0,
    today: 0,
  });
  const [certCourseTitle, setCertCourseTitle] = useState<string | null>(null);
  const [savedPhotos, setSavedPhotos] = useState<StudioHistoryItem[]>([]);
  const [savedMemories, setSavedMemories] = useState<AccountToolMemorySummary[]>([]);
  const isKm = lang === 'km';
  const isAdmin = isAdminRole(profile?.role);
  const { canAccessTool } = useToolPermissions();

  const c = (section: string, key: string, fallback: string) => {
    const row = content[`${section}.${key}`];
    if (!row) return fallback;
    const val = isKm ? row.value_km || row.value_en : row.value_en || row.value_km;
    return val || fallback;
  };

  useEffect(() => {
    if (!session?.user) return;
    const uid = session.user.id;

    supabase
      .from('favorites')
      .select('tool_id, ai_tools(*)')
      .eq('user_id', uid)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        const tools = ((data ?? []) as unknown as { ai_tools: AITool | null }[])
          .map((r) => r.ai_tools)
          .filter((item): item is AITool => !!item);
        setFavorites(tools);
      });

    supabase
      .from('usage_logs')
      .select('tool_id, created_at, ai_tools(*)')
      .eq('user_id', uid)
      .order('created_at', { ascending: false })
      .limit(20)
      .then(({ data }) => {
        const seen = new Set<string>();
        const tools: AITool[] = [];
        for (const r of (data ?? []) as unknown as { ai_tools: AITool | null; tool_id: string }[]) {
          if (r.ai_tools && !seen.has(r.tool_id)) {
            seen.add(r.tool_id);
            tools.push(r.ai_tools);
          }
        }
        setRecent(tools.slice(0, 6));
      });

    supabase
      .from('usage_logs')
      .select('id, created_at', { count: 'exact', head: false })
      .eq('user_id', uid)
      .then(({ data }) => {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const today = ((data ?? []) as { created_at: string }[]).filter(
          (r) => new Date(r.created_at) >= start
        ).length;
        setUsageStats({ total: data?.length ?? 0, today });
      });

    supabase
      .from('purchases')
      .select('*')
      .eq('user_id', uid)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        setPurchases((data ?? []) as Purchase[]);
      });

    const localStudio = loadUserStudioHistory(uid);
    setSavedPhotos(localStudio);
    void loadToolMemory(uid, 'photo-studio-history').then((rows) => {
      if (!Array.isArray(rows) || rows.length === 0) return;
      const byId = new Map<string, StudioHistoryItem>();
      for (const l of localStudio) byId.set(l.id, l);
      for (const row of rows) {
        if (!row.imageUrl) continue;
        let meta: { sizeId?: StudioHistoryItem['sizeId']; bgColor?: string; label?: string } = {};
        try {
          meta = JSON.parse(row.content || '{}');
        } catch {
          meta = {};
        }
        if (!byId.has(row.id)) {
          byId.set(row.id, {
            id: row.id,
            imageDataUrl: row.imageUrl,
            sizeId: meta.sizeId || '4x6',
            bgColor: meta.bgColor || '#1d4ed8',
            label: meta.label || '4 × 6 cm',
            createdAt: row.createdAt || new Date().toISOString(),
          });
        }
      }
      const merged = Array.from(byId.values())
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 12);
      saveUserStudioHistory(uid, merged);
      setSavedPhotos(merged);
    });

    void listAccountToolMemories(uid).then((all) => {
      setSavedMemories(
        all.filter(
          (item) =>
            item.toolSlug !== 'photo-studio-history' &&
            item.toolSlug !== 'ai-voice-report-meta'
        )
      );
    });
  }, [session]);

  if (loading) {
    return (
      <div className="pt-16 section py-20">
        <div className="card p-8 h-96 animate-pulse" />
      </div>
    );
  }

  if (!session) return <Navigate to="/login" replace />;

  const isPro = profile?.plan === 'pro';
  const streak = calculateStudyStreak(userProgress.activityTimestamps);
  const enrolledCourses = courses.filter((c) =>
    userProgress.enrolledCourseIds.includes(c.id)
  );
  const savedCourses = courses.filter((c) => userProgress.savedCourseIds.includes(c.id));
  const completedCoursesCount = enrolledCourses.filter(
    (c) => computeCourseProgress(c.lessons, userProgress.completedLessonIds).isCompleted
  ).length;
  const achievements = computeAchievements({
    completedLessonsCount: userProgress.completedLessonIds.length,
    completedCoursesCount,
    passedQuizzesCount: userProgress.quizAttempts.filter((a) => a.passed).length,
    communityPostsCount: posts.filter((p) => p.authorId === session.user.id).length,
  });

  return (
    <div className="pt-16 pb-20 md:pb-10 min-h-screen">
      <div className="section py-8 sm:py-10">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <div className="flex items-center gap-2 text-brand-600 dark:text-brand-400 mb-1">
              <LayoutDashboard className="w-4 h-4" />
              <span className="text-sm font-semibold">{t('dashboard.title')}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold">
              {c('dashboard', 'welcome', t('dashboard.welcome'))}, {profile?.full_name || (isKm ? 'សិស្ស' : 'Student')}!
            </h1>
            {session.user.email && (
              <div className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Mail className="w-3.5 h-3.5 text-brand-500" />
                <span className="font-medium text-slate-700 dark:text-slate-300">{session.user.email}</span>
                <span>·</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  {isKm ? 'រក្សាទុកទិន្នន័យលើ Cloud គ្រប់ឧបករណ៍' : 'Cloud synced across devices'}
                </span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {isAdmin && (
              <Link
                to="/admin"
                className="btn-accent !py-2 !px-3.5 text-xs shadow-sm"
              >
                <Shield className="w-4 h-4" />
                {isKm ? 'ផ្ទាំងគ្រប់គ្រងអេដមីន' : 'Admin Control Center'}
              </Link>
            )}
            <Link to="/courses" className="btn-outline !py-2 !px-3.5 text-xs">
              <BookOpen className="w-4 h-4" />
              {t('nav.courses')}
            </Link>
            {isPro ? (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="badge-pro">
                  <Crown className="w-3 h-3" /> {t('dashboard.proMember')}
                </span>
                {profile?.pro_expires_at && (() => {
                  const days = computeDaysRemaining(profile.pro_expires_at);
                  if (days === null || days <= 0) return null;
                  return (
                    <span className="badge bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 tabular-nums">
                      {isKm ? `សុពលភាពនៅសល់ ${days} ថ្ងៃ` : `${days}d left`}
                    </span>
                  );
                })()}
                {typeof profile?.pro_daily_limit === 'number' && profile.pro_daily_limit > 0 && (
                  <span className="badge bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 tabular-nums">
                    {isKm ? `កម្រិត ${profile.pro_daily_limit}/ថ្ងៃ` : `Cap ${profile.pro_daily_limit}/day`}
                  </span>
                )}
              </div>
            ) : (
              <Link to="/pricing" className="btn-primary !py-2 !px-4 text-xs">
                <Crown className="w-4 h-4" /> {t('dashboard.upgradeToPro')}
              </Link>
            )}
          </div>
        </div>

        {/* Admin-controlled Student Notice Banner */}
        {(c('dashboard', 'noticeTitle', '') || c('dashboard', 'noticeBody', '')) && (
          <div className="mb-6 rounded-2xl border border-brand-200/80 dark:border-brand-800/60 bg-gradient-to-r from-brand-50/80 via-white to-accent-50/70 dark:from-brand-950/40 dark:via-slate-900 dark:to-accent-950/30 p-4 sm:p-5 flex items-start gap-3.5">
            <div className="grid place-items-center w-10 h-10 rounded-xl bg-brand-600 text-white shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                {c('dashboard', 'noticeTitle', isKm ? 'សេចក្តីជូនដំណឹងសិក្សា' : 'Student Notice')}
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                {c('dashboard', 'noticeBody', '')}
              </p>
            </div>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          <StatCard
            icon={Flame}
            label={isKm ? 'ថ្ងៃសិក្សាជាប់ៗគ្នា' : 'Study Streak'}
            value={isKm ? `${streak} ថ្ងៃ` : `${streak}d`}
            color="amber"
          />
          <StatCard
            icon={BookOpen}
            label={isKm ? 'មេរៀនបានបញ្ចប់' : 'Lessons Done'}
            value={userProgress.completedLessonIds.length}
            color="brand"
          />
          <StatCard
            icon={Sparkles}
            label={t('dashboard.totalUses')}
            value={usageStats.total}
            color="accent"
          />
          <StatCard
            icon={TrendingUp}
            label={t('common.plan')}
            value={isPro ? t('common.pro') : t('common.free')}
            color="rose"
          />
        </div>

        {/* Admin Quick Outfit & Studio Template Upload (Synced to Supabase) */}
        {isAdmin && (
          <section className="mb-8" data-testid="dashboard-studio-upload">
            <StudioTemplatesManagerCard
              content={content}
              lang={lang}
              onSaved={() => refreshContent()}
            />
          </section>
        )}

        {/* Plan banner */}
        {!isPro && (
          <div className="glass-strong rounded-2xl p-5 sm:p-6 mb-8 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <h3 className="font-semibold text-lg">
                {c('dashboard', 'upgradeBanner', t('dashboard.upgradeBanner'))}
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                {c('dashboard', 'upgradeDesc', t('dashboard.upgradeDesc'))}
              </p>
            </div>
            <Link to="/pricing" className="btn-primary whitespace-nowrap text-xs sm:text-sm">
              {t('dashboard.seePlans')} <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        )}

        {/* Synced 4x6 Photos & AI Creations (Recovered Automatically via Email Sign-In) */}
        <section className="mb-8" data-testid="dashboard-synced-creations">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-xl font-bold flex items-center gap-2">
                <Camera className="w-5 h-5 text-brand-600" />
                {isKm
                  ? 'រូបភាព 4x6 និងប្រវត្តិ AI តាមគណនី Email'
                  : 'Saved 4x6 Photos & AI History'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isKm
                  ? 'រូបភាព 4x6 និងប្រវត្តិ AI ទាំងអស់ត្រូវបានរក្សាទុកតាមគណនី Email របស់អ្នក — បើប្តូរទូរស័ព្ទ ឬបើកលើកុំព្យូទ័រ គ្រាន់តែចូល Email ដដែល។'
                  : 'All your 4x6 ID photos and AI tool histories stay attached to your Email across any phone or computer.'}
              </p>
            </div>
            <Link to="/photo-studio" className="btn-outline !py-1.5 !px-3 text-xs">
              <Camera className="w-3.5 h-3.5" />
              {isKm ? 'បើកស្ទូឌីយោ 4x6' : 'Open 4x6 Studio'}
            </Link>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isKm ? 'រូបថត 4x6 AI ដែលបានរក្សាទុក' : 'Saved 4x6 ID Photos'} ({savedPhotos.length})
                </span>
                <Link to="/photo-studio" className="text-xs font-bold text-brand-600 hover:underline">
                  {isKm ? 'បង្កើតថ្មី' : 'Create New'}
                </Link>
              </div>
              {savedPhotos.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-6 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  {isKm
                    ? 'មិនទាន់មានរូបថត 4x6 ទេ — ក្រោយបង្កើត ឬដោនឡូតក្នុងស្ទូឌីយោ រូបភាពនឹងបង្ហាញនៅទីនេះដោយស្វ័យប្រវត្តិ។'
                    : 'No saved 4x6 photos yet — created or downloaded studio photos automatically sync to your account.'}
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                  {savedPhotos.slice(0, 8).map((photo) => (
                    <div
                      key={photo.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col"
                    >
                      <Link
                        to="/photo-studio"
                        className="aspect-[3/4] w-full overflow-hidden bg-slate-100 dark:bg-slate-800 block"
                      >
                        <img
                          src={photo.imageDataUrl}
                          alt={photo.label}
                          className="w-full h-full object-cover object-top"
                        />
                      </Link>
                      <div className="p-2 flex items-center justify-between gap-1">
                        <span className="text-[10px] font-semibold truncate text-slate-700 dark:text-slate-300">
                          {photo.label}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadImageFile({
                              url: photo.imageDataUrl,
                              filename: `edu-studio-${photo.sizeId}-${photo.id.slice(-4)}.jpg`,
                              title: photo.label,
                            })
                          }
                          aria-label={`Download ${photo.label}`}
                          className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-brand-600 dark:text-brand-400 shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-brand-500" />
                  {isKm ? 'ប្រវត្តិ AI ចុងក្រោយ' : 'Synced AI Sessions'} ({savedMemories.length})
                </span>
                <Link to="/assistant" className="text-xs font-bold text-brand-600 hover:underline">
                  {isKm ? 'ជំនួយការ AI' : 'Open Tutor'}
                </Link>
              </div>
              {savedMemories.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-6 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  {isKm
                    ? 'ការសន្ទនា AI នីមួយៗនឹងត្រូវរក្សាទុកដោយស្វ័យប្រវត្តិតាម Email ដើម្បីងាយរកវិញពេលប្តូរឧបករណ៍។'
                    : 'Your AI Tutor and tool sessions save here automatically by Email across devices.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {savedMemories.slice(0, 5).map((mem) => {
                    const lastMsg = mem.messages[mem.messages.length - 1];
                    const href = mem.toolSlug === 'ai-tutor' ? '/assistant' : `/tools/${mem.toolSlug}`;
                    const displayTool =
                      mem.toolSlug === 'ai-tutor'
                        ? isKm
                          ? 'ជំនួយការសិក្សា AI ២៤/៧'
                          : 'AI Tutor Assistant'
                        : mem.toolSlug
                            .split('-')
                            .map((w) => (w === 'ai' ? 'AI' : w.charAt(0).toUpperCase() + w.slice(1)))
                            .join(' ');
                    return (
                      <Link
                        key={mem.toolSlug}
                        to={href}
                        className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 hover:border-brand-300 dark:hover:border-brand-700 bg-slate-50/70 dark:bg-slate-800/40 transition"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                            <MessageSquare className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                            <span className="truncate">{displayTool}</span>
                          </div>
                          {lastMsg?.content && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {lastMsg.content.slice(0, 72)}
                            </p>
                          )}
                        </div>
                        <span className="text-[10px] font-semibold text-brand-600 dark:text-brand-400 shrink-0">
                          {mem.messages.length} msg
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Enrolled Courses Progress + Certificate */}
        <section className="mb-8">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-brand-600" />
              {isKm ? 'វគ្គសិក្សារបស់ខ្ញុំ' : 'My Enrolled Courses'}
            </h2>
            <Link to="/courses" className="text-xs font-bold text-brand-600 hover:underline">
              {t('common.viewAll')}
            </Link>
          </div>
          {enrolledCourses.length === 0 ? (
            <EmptyState text={isKm ? 'អ្នកមិនទាន់បានចុះឈ្មោះវគ្គសិក្សាណាមួយទេ។' : 'No enrolled courses yet. Browse courses to start learning.'} cta to="/courses" />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {enrolledCourses.map((course) => {
                const prog = computeCourseProgress(course.lessons, userProgress.completedLessonIds);
                return (
                  <div key={course.id} className="card p-5 flex flex-col">
                    <div className="text-xs font-semibold text-brand-600 dark:text-brand-400">
                      {translateCourseLevel(course.level, lang)} · {prog.completedCount}/{prog.totalCount} {t('courses.lessonsCount')}
                    </div>
                    <h3 className="font-bold text-base mt-1 line-clamp-1">
                      {isKm ? course.titleKm : course.titleEn}
                    </h3>
                    <div className="mt-3 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-brand-600 rounded-full"
                        style={{ width: `${prog.percentage}%` }}
                      />
                    </div>
                    <div className="mt-4 flex items-center justify-between gap-2">
                      <Link to={`/courses/${course.id}`} className="btn-primary !py-2 !px-3.5 text-xs">
                        {t('courses.continue')}
                      </Link>
                      {prog.isCompleted && (
                        <button
                          type="button"
                          onClick={() =>
                            setCertCourseTitle(isKm ? course.titleKm : course.titleEn)
                          }
                          className="btn-outline !py-2 !px-3 text-xs"
                        >
                          <Award className="w-3.5 h-3.5 text-amber-500" />
                          {isKm ? 'វិញ្ញាបនបត្រ' : 'Certificate'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Achievements & Quiz History */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
          <section className="card p-5">
            <h2 className="text-lg font-extrabold flex items-center gap-2 mb-4">
              <Award className="w-5 h-5 text-amber-500" />
              {isKm ? 'សញ្ញាសម្គាល់សិក្សា' : 'Learning Achievements'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {achievements.map((ach) => (
                <div
                  key={ach.id}
                  className={`rounded-xl border p-3.5 ${
                    ach.unlocked
                      ? 'bg-accent-50/70 dark:bg-accent-950/30 border-accent-300 dark:border-accent-800'
                      : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 opacity-65'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-bold">
                    <CheckCircle2
                      className={`w-4 h-4 ${ach.unlocked ? 'text-accent-600' : 'text-slate-400'}`}
                    />
                    {isKm ? ach.titleKm : ach.titleEn}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {isKm ? ach.descKm : ach.descEn}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section className="card p-5">
            <h2 className="text-lg font-extrabold flex items-center gap-2 mb-4">
              <Bookmark className="w-5 h-5 text-brand-600" />
              {isKm ? 'ប្រវត្តិតេស្ត & វគ្គដែលបានរក្សាទុក' : 'Quiz History & Saved'}
            </h2>
            {userProgress.quizAttempts.length > 0 ? (
              <div className="space-y-2 mb-4">
                {userProgress.quizAttempts.slice(0, 4).map((qa) => (
                  <div
                    key={qa.id}
                    className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60"
                  >
                    <span className="font-semibold truncate pr-2">{qa.courseTitle}</span>
                    <span
                      className={`font-bold shrink-0 ${
                        qa.passed ? 'text-accent-600' : 'text-amber-600'
                      }`}
                    >
                      {qa.score}/{qa.total} ({qa.percentage}%)
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 mb-4">
                {isKm ? 'មិនទាន់មានលទ្ធផលតេស្តទេ។ សូមសាកល្បងតេស្តក្នុងមេរៀន។' : 'Complete a course quiz to see your score history here.'}
              </p>
            )}
            {savedCourses.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-[11px] font-bold uppercase text-slate-400">
                  {isKm ? 'វគ្គដែលបានរក្សាទុក' : 'Saved Courses'}
                </div>
                {savedCourses.map((c) => (
                  <Link
                    key={c.id}
                    to={`/courses/${c.id}`}
                    className="block text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline truncate"
                  >
                    → {isKm ? c.titleKm : c.titleEn}
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* AI Tools Recent & Favorites (preserved) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <section>
            <div className="flex items-center gap-2 mb-4">
              <Clock className="w-5 h-5 text-brand-500" />
              <h2 className="text-xl font-bold">{t('dashboard.recentlyUsed')}</h2>
            </div>
            {recent.filter((tl) => canAccessTool(tl.slug)).length === 0 ? (
              <EmptyState text={t('tools.noResults')} cta to="/tools" />
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {recent
                  .filter((tl) => canAccessTool(tl.slug))
                  .map((tl) => (
                    <MiniToolCard key={tl.id} tool={tl} />
                  ))}
              </div>
            )}
          </section>

          <section>
            <div className="flex items-center gap-2 mb-4">
              <Heart className="w-5 h-5 text-rose-500" />
              <h2 className="text-xl font-bold">{t('dashboard.favoriteTools')}</h2>
            </div>
            {favorites.filter((tl) => canAccessTool(tl.slug)).length === 0 ? (
              <EmptyState
                text={
                  isKm
                    ? 'មិនទាន់មានឧបករណ៍ដែលចូលចិត្តទេ។ ចុចរូបបេះដូងលើឧបករណ៍ណាមួយដើម្បីរក្សាទុក។'
                    : 'No favorites yet. Tap the heart on any tool to save it here.'
                }
                cta
                to="/tools"
              />
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {favorites
                  .filter((tl) => canAccessTool(tl.slug))
                  .map((tl) => (
                    <MiniToolCard key={tl.id} tool={tl} />
                  ))}
              </div>
            )}
          </section>
        </div>

        {/* Notifications */}
        <section className="mt-10">
          <div className="flex items-center gap-2 mb-4">
            <Bell className="w-5 h-5 text-brand-500" />
            <h2 className="text-xl font-bold">{t('dashboard.notifications')}</h2>
          </div>
          <div className="space-y-2">
            <NotificationRow
              title={isKm ? 'ស្វាគមន៍មកកាន់ EDU!' : 'Welcome to EDU!'}
              text={t('hero.badge')}
              time={isKm ? 'ឥឡូវនេះ' : 'just now'}
            />
            {!isPro && (
              <NotificationRow
                title={t('dashboard.upgradeToPro')}
                text={t('dashboard.upgradeDesc')}
                time={isKm ? 'សប្តាហ៍នេះ' : 'this week'}
              />
            )}
          </div>
        </section>
        {/* Invoices & Billing History */}
        <section className="mt-10">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <Receipt className="w-5 h-5 text-brand-500" />
              <h2 className="text-xl font-bold">
                {isKm ? 'វិក្កយបត្រ និងការទូទាត់' : 'Invoices & Billing History'}
              </h2>
            </div>
            <Link to="/pricing" className="text-xs font-bold text-brand-600 hover:underline">
              {isKm ? 'មើលគម្រោង Pro' : 'View Plans'}
            </Link>
          </div>
          {purchases.length === 0 ? (
            <EmptyState
              text={
                isKm
                  ? 'មិនទាន់មានវិក្កយបត្រទូទាត់នៅឡើយទេ។'
                  : 'No invoices yet. Your Pro and tool receipts will appear here.'
              }
              cta
              to="/pricing"
            />
          ) : (
            <div className="card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-left text-xs text-slate-400">
                      <th className="py-3 px-4">{isKm ? 'លេខវិក្កយបត្រ' : 'Invoice #'}</th>
                      <th className="py-3 px-4">{isKm ? 'កញ្ចប់' : 'Plan / Cycle'}</th>
                      <th className="py-3 px-4">{isKm ? 'តម្លៃ' : 'Amount'}</th>
                      <th className="py-3 px-4">{isKm ? 'កាលបរិច្ឆេទ' : 'Date'}</th>
                      <th className="py-3 px-4 text-right">{isKm ? 'សកម្មភាព' : 'Action'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchases.map((p) => {
                      const invNo =
                        p.invoice_number ||
                        `INV-${new Date(p.created_at).getFullYear()}-${p.id.slice(0, 6).toUpperCase()}`;
                      const cycleText =
                        p.billing_cycle === '1y' || p.plan_months === 12
                          ? isKm
                            ? 'Pro ១ ឆ្នាំ'
                            : 'Pro 1 Year'
                          : p.item_type === 'plan'
                            ? isKm
                              ? 'Pro ១ ខែ'
                              : 'Pro 1 Month'
                            : isKm
                              ? 'ឧបករណ៍ពិសេស'
                              : 'Tool Unlock';
                      return (
                        <tr key={p.id} className="border-b border-slate-50 dark:border-slate-800/60">
                          <td className="py-3 px-4 font-mono text-xs font-semibold">{invNo}</td>
                          <td className="py-3 px-4 text-xs font-semibold">{cycleText}</td>
                          <td className="py-3 px-4 font-bold tabular-nums">${Number(p.amount).toFixed(2)}</td>
                          <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                            {new Date(p.created_at).toLocaleDateString()}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedInvoice(p)}
                              className="btn-outline !py-1.5 !px-3 text-xs"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              {isKm ? 'មើលវិក្កយបត្រ' : 'View Invoice'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>

      <InvoiceModal
        open={Boolean(selectedInvoice)}
        onClose={() => setSelectedInvoice(null)}
        purchase={selectedInvoice}
        customerName={profile?.full_name || session?.user?.email}
        customerEmail={session?.user?.email}
      />

      {/* Printable Certificate Modal */}
      {certCourseTitle && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/65 p-4">
          <div className="w-full max-w-xl rounded-3xl bg-white dark:bg-slate-900 border-4 border-brand-500/30 p-8 text-center shadow-2xl relative">
            <button
              type="button"
              onClick={() => setCertCourseTitle(null)}
              className="absolute top-4 right-4 p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 print:hidden"
              aria-label={isKm ? 'បិទវិញ្ញាបនបត្រ' : 'Close certificate'}
            >
              <X className="w-4 h-4" />
            </button>
            <Award className="w-14 h-14 text-amber-500 mx-auto mb-3" />
            <div className="text-xs font-bold uppercase tracking-widest text-brand-600">
              {isKm ? 'វិញ្ញាបនបត្របញ្ចប់វគ្គសិក្សា EDU' : 'EDU Certificate of Completion'}
            </div>
            <h2 className="text-2xl font-extrabold mt-3">
              {profile?.full_name || (isKm ? 'សិស្ស EDU' : 'EDU Student')}
            </h2>
            <p className="text-sm text-slate-500 mt-2">
              {isKm ? 'បានបញ្ចប់វគ្គសិក្សាដោយជោគជ័យ៖' : 'has successfully completed the course:'}
            </p>
            <div className="text-lg font-extrabold text-brand-700 dark:text-brand-300 mt-2">
              {certCourseTitle}
            </div>
            <div className="text-xs text-slate-400 mt-4">
              {isKm
                ? `ចេញផ្សាយថ្ងៃទី ${new Date().toLocaleDateString()} · រៀនឆ្លាតវៃ អភិវឌ្ឍខ្លួនបន្ថែម`
                : `Issued on ${new Date().toLocaleDateString()} · Learn Smarter. Grow Further.`}
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="btn-primary mt-6 !py-2.5 text-xs print:hidden"
            >
              <Printer className="w-4 h-4" />
              {isKm ? 'បោះពុម្ព / រក្សាទុក PDF' : 'Print / Save PDF'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const COLOR_MAP: Record<string, string> = {
  brand: 'from-brand-500/15 to-brand-500/5 text-brand-600 dark:text-brand-400',
  accent: 'from-accent-500/15 to-accent-500/5 text-accent-600 dark:text-accent-400',
  rose: 'from-rose-500/15 to-rose-500/5 text-rose-600 dark:text-rose-400',
  amber: 'from-amber-500/15 to-amber-500/5 text-amber-600 dark:text-amber-400',
};

function StatCard({
  icon: Icon,
  label,
  value,
  color,
}: {
  icon: typeof Flame;
  label: string;
  value: number | string;
  color: string;
}) {
  return (
    <div className="card p-5">
      <div className={`grid place-items-center w-10 h-10 rounded-xl bg-gradient-to-br ${COLOR_MAP[color]} mb-3`}>
        <Icon className="w-5 h-5" />
      </div>
      <div className="text-2xl font-extrabold tabular-nums">{value}</div>
      <div className="text-sm text-slate-500 dark:text-slate-400">{label}</div>
    </div>
  );
}

function MiniToolCard({ tool }: { tool: AITool }) {
  const { lang } = useLang();
  const Icon = getToolIcon(tool.icon);
  const tr = translateTool(tool, lang);
  return (
    <Link to={`/tools/${tool.slug}`} className="card p-4 flex flex-col items-center text-center gap-2">
      <div className="grid place-items-center w-10 h-10 rounded-xl bg-gradient-to-br from-brand-500/15 to-accent-500/15 text-brand-600 dark:text-brand-400">
        <Icon className="w-5 h-5" />
      </div>
      <span className="text-xs font-medium line-clamp-1">{tr.name}</span>
    </Link>
  );
}

function EmptyState({ text, cta, to = '/tools' }: { text: string; cta?: boolean; to?: string }) {
  const { t } = useLang();
  return (
    <div className="card p-8 text-center text-sm text-slate-500 dark:text-slate-400">
      <p>{text}</p>
      {cta && (
        <Link to={to} className="btn-outline mt-4">
          {t('common.viewAll')}
        </Link>
      )}
    </div>
  );
}

function NotificationRow({ title, text, time }: { title: string; text: string; time: string }) {
  return (
    <div className="card p-4 flex items-start gap-3">
      <div className="grid place-items-center w-9 h-9 rounded-lg bg-brand-500/10 text-brand-600 dark:text-brand-400 shrink-0">
        <Bell className="w-4 h-4" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-sm">{title}</span>
          <span className="text-xs text-slate-400 shrink-0">{time}</span>
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{text}</p>
      </div>
    </div>
  );
}

