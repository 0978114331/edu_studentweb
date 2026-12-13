import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  Shield,
  LayoutGrid,
  Wrench,
  BookOpen,
  Users,
  ShoppingCart,
  Plus,
  Pencil,
  Trash2,
  X,
  DollarSign,
  TrendingUp,
  Loader2,
  Star,
  FileText,
  Save,
  GraduationCap,
  Flag,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  CheckCircle2,
  Search,
  Database,
  BarChart3,
  Activity,
  Copy,
  Check,
  LayoutDashboard,
  Sparkles,
  Crown,
  MessageSquare,
} from 'lucide-react';
import type { AITool, Resource, Profile, Purchase, Testimonial, SiteContentRow, Role, UsageLog } from '@/lib/supabase';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { computeAdminAnalytics } from '@/lib/adminAnalytics';
import AdminAiNetworkGraph from '@/components/AdminAiNetworkGraph';
import { findMissingCatalogTools } from '@/lib/toolCatalogSync';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import { useEducation } from '@/context/EducationContext';
import { TOOL_CATEGORIES, RESOURCE_TYPES, getToolIcon, TOOL_ICONS } from '@/data/catalog';
import { SUBJECTS } from '@/data/lmsCatalog';
import type { CourseItem, GradeLevel, SubjectSlug } from '@/lib/lmsEngine';
import {
  translateCategory,
  translateCreator,
  translateResource,
  translateResourceType,
  translateRoleLabel,
  translateSubjectSlug,
  translateTool,
} from '@/lib/i18nCatalog';

type Tab =
  | 'overview'
  | 'tools'
  | 'resources'
  | 'courses'
  | 'users'
  | 'purchases'
  | 'moderation'
  | 'testimonials'
  | 'content'
  | 'system';

export default function AdminDashboardPage() {
  const { session, profile, loading } = useAuth();
  const { t, lang } = useLang();
  const {
    courses,
    posts,
    reports,
    supabaseSyncStatus,
    createCourse,
    updateCourse,
    deleteCourse,
    deletePost,
    setPostStatus,
    resolveReport,
  } = useEducation();
  const [tab, setTab] = useState<Tab>('overview');
  const [tools, setTools] = useState<AITool[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [users, setUsers] = useState<Profile[]>([]);
  const [usageLogs, setUsageLogs] = useState<UsageLog[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [testimonials, setTestimonials] = useState<Testimonial[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  // Admin code verification (persisted for current browser tab session)
  const [codeVerified, setCodeVerified] = useState(() => {
    try {
      return typeof window !== 'undefined' && sessionStorage.getItem('edu_admin_code_verified') === '1';
    } catch {
      return false;
    }
  });
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeVerifying, setCodeVerifying] = useState(false);

  // Change admin code
  const [newCode, setNewCode] = useState('');
  const [codeChangeMsg, setCodeChangeMsg] = useState<string | null>(null);

  // Edit modals
  const [editingTool, setEditingTool] = useState<AITool | null>(null);
  const [showToolModal, setShowToolModal] = useState(false);
  const [editingResource, setEditingResource] = useState<Resource | null>(null);
  const [showResourceModal, setShowResourceModal] = useState(false);
  const [editingTestimonial, setEditingTestimonial] = useState<Testimonial | null>(null);
  const [showTestimonialModal, setShowTestimonialModal] = useState(false);
  const [editingCourse, setEditingCourse] = useState<CourseItem | null>(null);
  const [showCourseModal, setShowCourseModal] = useState(false);
  const [editingUser, setEditingUser] = useState<Profile | null>(null);
  const [showUserModal, setShowUserModal] = useState(false);
  const [courseSearch, setCourseSearch] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [sqlCopied, setSqlCopied] = useState(false);

  // Content management
  const { content, refresh: refreshContent } = useSiteContent();
  const [contentSaving, setContentSaving] = useState(false);
  const [contentMsg, setContentMsg] = useState<string | null>(null);
  const [contentSection, setContentSection] = useState<string>('hero');
  const [healthStatus, setHealthStatus] = useState<{
    aiConfigured: boolean;
    geminiConfigured: boolean;
    openAiConfigured: boolean;
  } | null>(null);

  useEffect(() => {
    if (!codeVerified) return;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data === 'object') {
          setHealthStatus({
            aiConfigured: Boolean(data.aiConfigured),
            geminiConfigured: Boolean(data.geminiConfigured),
            openAiConfigured: Boolean(data.openAiConfigured),
          });
        }
      })
      .catch(() => {
        setHealthStatus(null);
      });
  }, [codeVerified]);

  useEffect(() => {
    if (!session?.user || profile?.role !== 'admin') return;
    setDataLoading(true);
    Promise.all([
      supabase.from('ai_tools').select('*').order('created_at', { ascending: false }),
      supabase.from('resources').select('*').order('created_at', { ascending: false }),
      supabase.from('profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('purchases').select('*').order('created_at', { ascending: false }),
      supabase.from('testimonials').select('*').order('created_at', { ascending: false }),
      supabase.from('usage_logs').select('*').order('created_at', { ascending: false }).limit(2000),
    ]).then(async ([toolsRes, resRes, usersRes, purRes, testRes, usageRes]) => {
      let loadedTools = (toolsRes.data as AITool[]) ?? [];
      const missingCatalogTools = findMissingCatalogTools(loadedTools);
      if (missingCatalogTools.length > 0 && loadedTools.length > 0) {
        const rowsToSeed = missingCatalogTools.map((tool) => ({
          name: tool.name,
          slug: tool.slug,
          description: tool.description,
          icon: tool.icon,
          category: tool.category,
          is_pro: tool.is_pro,
          usage_limit_free: tool.usage_limit_free,
          price: tool.price,
          rating: tool.rating,
          reviews_count: tool.reviews_count,
        }));
        const { data: insertedTools } = await supabase
          .from('ai_tools')
          .insert(rowsToSeed)
          .select();
        if (insertedTools && insertedTools.length > 0) {
          loadedTools = [...(insertedTools as AITool[]), ...loadedTools];
        }
      }
      setTools(loadedTools);
      setResources((resRes.data as Resource[]) ?? []);
      setUsers((usersRes.data as Profile[]) ?? []);
      setPurchases((purRes.data as Purchase[]) ?? []);
      setTestimonials((testRes.data as Testimonial[]) ?? []);
      setUsageLogs((usageRes.data as UsageLog[]) ?? []);
      setDataLoading(false);
    });
  }, [session, profile]);

  if (loading) {
    return (
      <div className="pt-16 section py-20">
        <div className="card p-8 h-96 animate-pulse" />
      </div>
    );
  }
  if (!session) return <Navigate to="/login" replace />;
  if (profile?.role !== 'admin') {
    return (
      <div className="pt-16 min-h-screen flex items-center justify-center">
        <div className="card p-8 text-center max-w-md">
          <Shield className="w-12 h-12 text-rose-500 mx-auto mb-3" />
          <h2 className="text-xl font-bold">{t('admin.accessDenied')}</h2>
          <Link to="/dashboard" className="btn-primary mt-4">
            {t('nav.dashboard')}
          </Link>
        </div>
      </div>
    );
  }

  // Admin code verification gate
  if (!codeVerified) {
    return (
      <div className="pt-16 min-h-screen flex items-center justify-center">
        <div className="card p-8 max-w-md w-full">
          <div className="grid place-items-center w-14 h-14 rounded-2xl bg-gradient-to-br from-accent-500 to-brand-500 text-white mx-auto mb-4">
            <Shield className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold text-center">{t('admin.code.title')}</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 text-center mt-1">{t('admin.code.desc')}</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setCodeVerifying(true);
              setCodeError(null);
              const { data } = await supabase.rpc('verify_admin_code', { input_code: codeInput });
              setCodeVerifying(false);
              if (data) {
                try {
                  sessionStorage.setItem('edu_admin_code_verified', '1');
                } catch {
                  // ignore storage errors
                }
                setCodeVerified(true);
              } else {
                setCodeError(t('admin.code.invalid'));
              }
            }}
            className="mt-6 space-y-4"
          >
            <input
              required
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder={t('admin.code.placeholder')}
              className="input text-center font-mono"
              autoFocus
            />
            {codeError && (
              <div className="text-sm text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-3 text-center">
                {codeError}
              </div>
            )}
            <button type="submit" disabled={codeVerifying} className="btn-primary w-full">
              {codeVerifying ? <Loader2 className="w-4 h-4 animate-spin" /> : t('admin.code.verify')}
            </button>
          </form>
          <Link to="/dashboard" className="btn-ghost w-full mt-2">
            {t('nav.dashboard')}
          </Link>
        </div>
      </div>
    );
  }

  const totalRevenue = purchases
    .filter((p) => p.status === 'completed')
    .reduce((sum, p) => sum + Number(p.amount), 0);

  const analytics = computeAdminAnalytics({
    usageLogs,
    tools,
    profiles: users,
    courses,
    posts,
  });

  const tabs: { key: Tab; label: string; icon: typeof Shield }[] = [
    { key: 'overview', label: t('admin.overview'), icon: LayoutGrid },
    { key: 'tools', label: t('admin.tools'), icon: Wrench },
    { key: 'resources', label: t('admin.resources'), icon: BookOpen },
    { key: 'courses', label: t('admin.courses'), icon: GraduationCap },
    { key: 'users', label: t('admin.users'), icon: Users },
    { key: 'purchases', label: t('admin.purchases'), icon: ShoppingCart },
    { key: 'moderation', label: t('admin.moderation'), icon: Flag },
    { key: 'testimonials', label: t('admin.testimonials'), icon: Star },
    { key: 'content', label: t('admin.content'), icon: FileText },
    { key: 'system', label: t('admin.system'), icon: Cpu },
  ];

  async function deleteTool(id: string) {
    if (!confirm(t('admin.confirmDelete'))) return;
    await supabase.from('ai_tools').delete().eq('id', id);
    setTools((prev) => prev.filter((t) => t.id !== id));
  }

  async function deleteResource(id: string) {
    if (!confirm(t('admin.confirmDelete'))) return;
    await supabase.from('resources').delete().eq('id', id);
    setResources((prev) => prev.filter((r) => r.id !== id));
  }

  async function updateUserPlan(uid: string, plan: 'free' | 'pro') {
    await supabase.from('profiles').update({ plan }).eq('id', uid);
    setUsers((prev) => prev.map((u) => (u.id === uid ? { ...u, plan } : u)));
  }

  async function updateUserRole(uid: string, role: Role) {
    await supabase.from('profiles').update({ role }).eq('id', uid);
    setUsers((prev) => prev.map((u) => (u.id === uid ? { ...u, role } : u)));
  }

  async function deleteTestimonial(id: string) {
    if (!confirm(t('admin.confirmDelete'))) return;
    await supabase.from('testimonials').delete().eq('id', id);
    setTestimonials((prev) => prev.filter((tm) => tm.id !== id));
  }

  async function changeAdminCode() {
    if (!newCode.trim()) return;
    const { error } = await supabase.rpc('update_admin_code', { new_code: newCode });
    if (error) {
      setCodeChangeMsg('Error: ' + error.message);
    } else {
      setCodeChangeMsg(t('admin.codeChanged'));
      setNewCode('');
    }
    setTimeout(() => setCodeChangeMsg(null), 4000);
  }

  async function saveContentRow(row: SiteContentRow, valueEn: string, valueKm: string) {
    setContentSaving(true);
    const { error } = await supabase
      .from('site_content')
      .update({ value_en: valueEn, value_km: valueKm, updated_at: new Date().toISOString() })
      .eq('id', row.id);
    setContentSaving(false);
    if (error) {
      setContentMsg('Error: ' + error.message);
    } else {
      setContentMsg(t('admin.codeChanged'));
      refreshContent();
    }
    setTimeout(() => setContentMsg(null), 3000);
  }

  async function addContentKey(section: string, key: string, valueEn: string, valueKm: string) {
    setContentSaving(true);
    const { error } = await supabase.from('site_content').upsert(
      {
        section: section.trim(),
        key: key.trim(),
        value_en: valueEn,
        value_km: valueKm,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'section,key' }
    );
    setContentSaving(false);
    if (error) {
      setContentMsg('Error: ' + error.message);
      return false;
    }
    setContentMsg(t('admin.codeChanged'));
    setContentSection(section.trim());
    refreshContent();
    setTimeout(() => setContentMsg(null), 3000);
    return true;
  }

  return (
    <div className="pt-16 min-h-screen">
      <div className="section py-10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div className="flex items-center gap-3">
            <div className="grid place-items-center w-11 h-11 rounded-xl bg-gradient-to-br from-accent-500 to-brand-500 text-white shrink-0">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-accent-600 dark:text-accent-400 mb-0.5">
                <span className="text-sm font-semibold">{t('nav.admin')}</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold">{t('admin.title')}</h1>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Link to="/dashboard" className="btn-outline !py-2 !px-3.5 text-xs">
              <LayoutDashboard className="w-4 h-4 text-brand-500" />
              {lang === 'km' ? 'មើលផ្ទាំងសិស្ស' : 'Student View'}
            </Link>
            <Link to="/teacher" className="btn-outline !py-2 !px-3.5 text-xs">
              <GraduationCap className="w-4 h-4 text-accent-500" />
              {t('nav.teacher')}
            </Link>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 mb-6 border-b border-slate-200 dark:border-slate-800 pb-3">
          {tabs.map((tb) => (
            <button
              key={tb.key}
              onClick={() => setTab(tb.key)}
              className={`btn !rounded-lg ${
                tab === tb.key
                  ? 'bg-brand-600 text-white hover:bg-brand-700'
                  : 'btn-ghost'
              }`}
            >
              <tb.icon className="w-4 h-4" />
              {tb.label}
            </button>
          ))}
        </div>

        {dataLoading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
          </div>
        ) : (
          <>
            {/* Overview & Usage Analytics */}
            {tab === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
                  <StatBox icon={Users} label={t('admin.totalUsers')} value={users.length} color="brand" />
                  <StatBox
                    icon={Crown}
                    label={lang === 'km' ? 'អ្នកប្រើ Pro' : 'Pro Users'}
                    value={`${analytics.proUsersCount} (${analytics.proRatePercent}%)`}
                    color="amber"
                  />
                  <StatBox
                    icon={Sparkles}
                    label={lang === 'km' ? 'ការប្រើ AI សរុប' : 'AI Usage Runs'}
                    value={analytics.totalUsage}
                    subLabel={
                      lang === 'km'
                        ? `ថ្ងៃនេះ៖ ${analytics.usageToday}`
                        : `Today: ${analytics.usageToday}`
                    }
                    color="accent"
                  />
                  <StatBox
                    icon={GraduationCap}
                    label={lang === 'km' ? 'វគ្គសិក្សាសរុប' : 'Courses'}
                    value={courses.length}
                    color="brand"
                  />
                  <StatBox
                    icon={MessageSquare}
                    label={lang === 'km' ? 'សកម្មភាពសហគមន៍' : 'Community'}
                    value={analytics.totalCommunityEngagement}
                    subLabel={`${posts.length} ${lang === 'km' ? 'អត្ថបទ' : 'posts'}`}
                    color="accent"
                  />
                  <StatBox icon={DollarSign} label={t('admin.totalRevenue')} value={`$${totalRevenue.toFixed(2)}`} color="rose" />
                </div>

                {/* Most Reached Highlight Banner */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-2xl border border-brand-200/80 dark:border-brand-800/60 bg-gradient-to-br from-brand-50/90 via-white to-slate-50 dark:from-brand-950/50 dark:via-slate-900 dark:to-slate-900 p-5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wide text-brand-600 dark:text-brand-400">
                        {lang === 'km' ? 'ឧបករណ៍ AI ដែលមាន Reach ខ្ពស់ជាងគេ' : 'Most Reached AI Tool'}
                      </div>
                      <div className="text-lg sm:text-xl font-extrabold mt-1">
                        {analytics.mostReachedTool
                          ? (() => {
                              const matched = tools.find((tl) => tl.id === analytics.mostReachedTool?.toolId);
                              return matched ? translateTool(matched, lang).name : analytics.mostReachedTool.name;
                            })()
                          : lang === 'km'
                            ? 'មិនទាន់មានទិន្នន័យ'
                            : 'No usage data yet'}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {analytics.mostReachedTool
                          ? lang === 'km'
                            ? `ប្រើប្រាស់ ${analytics.mostReachedTool.count} ដង (${analytics.mostReachedTool.sharePercent}% នៃការប្រើសរុប)`
                            : `${analytics.mostReachedTool.count} runs (${analytics.mostReachedTool.sharePercent}% of total usage)`
                          : lang === 'km'
                            ? 'នឹងបង្ហាញស្វ័យប្រវត្តិពេលសិស្សប្រើឧបករណ៍ AI'
                            : 'Updates automatically as students use AI tools'}
                      </p>
                    </div>
                    <div className="grid place-items-center w-12 h-12 rounded-2xl bg-brand-600 text-white shrink-0">
                      <BarChart3 className="w-6 h-6" />
                    </div>
                  </div>

                  <div className="rounded-2xl border border-accent-200/80 dark:border-accent-800/60 bg-gradient-to-br from-accent-50/90 via-white to-slate-50 dark:from-accent-950/50 dark:via-slate-900 dark:to-slate-900 p-5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wide text-accent-600 dark:text-accent-400">
                        {lang === 'km' ? 'ប្រភេទមុខងារពេញនិយមបំផុត' : 'Top Reached Category'}
                      </div>
                      <div className="text-lg sm:text-xl font-extrabold mt-1">
                        {analytics.mostReachedCategory
                          ? translateCategory(analytics.mostReachedCategory.category, lang)
                          : lang === 'km'
                            ? 'មិនទាន់មានទិន្នន័យ'
                            : 'No category data yet'}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {analytics.mostReachedCategory
                          ? lang === 'km'
                            ? `${analytics.mostReachedCategory.count} ដង · ${analytics.mostReachedCategory.sharePercent}%`
                            : `${analytics.mostReachedCategory.count} runs · ${analytics.mostReachedCategory.sharePercent}% share`
                          : lang === 'km'
                            ? 'កំពុងរង់ចាំកំណត់ត្រាការប្រើប្រាស់'
                            : 'Waiting for tool usage logs'}
                      </p>
                    </div>
                    <div className="grid place-items-center w-12 h-12 rounded-2xl bg-accent-600 text-white shrink-0">
                      <Activity className="w-6 h-6" />
                    </div>
                  </div>
                </div>

                {/* Interactive AI Network Telemetry Graph */}
                <AdminAiNetworkGraph analytics={analytics} tools={tools} lang={lang} />

                {/* Usage Charts Row */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* 7-Day Usage Bar Graph */}
                  <div className="card p-6">
                    <div className="flex items-center justify-between gap-2 mb-5">
                      <div>
                        <h3 className="font-bold text-base flex items-center gap-2">
                          <Activity className="w-4 h-4 text-brand-500" />
                          {lang === 'km' ? 'ក្រាហ្វការប្រើប្រាស់ ៧ ថ្ងៃចុងក្រោយ' : 'Usage Over Last 7 Days'}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {lang === 'km'
                            ? `សរុប ៧ ថ្ងៃ៖ ${analytics.usageLast7Days} ដង`
                            : `${analytics.usageLast7Days} total runs in the past 7 days`}
                        </p>
                      </div>
                    </div>
                    {(() => {
                      const maxDaily = Math.max(1, ...analytics.dailySeries.map((d) => d.count));
                      return (
                        <div className="grid grid-cols-7 gap-2 sm:gap-3 items-end h-44 pt-4">
                          {analytics.dailySeries.map((pt) => {
                            const heightPct = pt.count > 0 ? Math.max(14, Math.round((pt.count / maxDaily) * 100)) : 6;
                            return (
                              <div key={pt.dateKey} className="flex flex-col items-center justify-end h-full gap-1.5">
                                <span className="text-[11px] font-bold tabular-nums text-slate-600 dark:text-slate-300">
                                  {pt.count}
                                </span>
                                <div className="w-full max-w-[36px] flex-1 flex items-end bg-slate-100/70 dark:bg-slate-800/60 rounded-lg overflow-hidden p-0.5">
                                  <div
                                    className={`w-full rounded-md transition-all duration-500 ${
                                      pt.count > 0
                                        ? 'bg-gradient-to-t from-brand-600 to-accent-500'
                                        : 'bg-slate-200 dark:bg-slate-700'
                                    }`}
                                    style={{ height: `${heightPct}%` }}
                                    title={`${pt.dateKey}: ${pt.count}`}
                                  />
                                </div>
                                <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                                  {pt.label}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Most Reached AI Tools Ranked Graph */}
                  <div className="card p-6">
                    <div className="flex items-center justify-between gap-2 mb-5">
                      <div>
                        <h3 className="font-bold text-base flex items-center gap-2">
                          <BarChart3 className="w-4 h-4 text-accent-500" />
                          {lang === 'km' ? 'ការវិភាគ Reach ឧបករណ៍ AI ពេញនិយម' : 'Most Reached AI Tools'}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {lang === 'km'
                            ? 'បង្ហាញឧបករណ៍ដែលសិស្សចូលប្រើច្រើនជាងគេ'
                            : 'Ranked by total logged runs across all students'}
                        </p>
                      </div>
                    </div>
                    {analytics.topTools.length === 0 ? (
                      <div className="py-10 text-center text-sm text-slate-500">
                        {lang === 'km' ? 'មិនទាន់មានទិន្នន័យការប្រើប្រាស់នៅឡើយទេ។' : 'No tool usage logs recorded yet.'}
                      </div>
                    ) : (
                      <div className="space-y-3.5">
                        {(() => {
                          const maxTool = Math.max(1, ...analytics.topTools.map((tl) => tl.count));
                          return analytics.topTools.map((item, idx) => {
                            const matched = tools.find((tl) => tl.id === item.toolId);
                            const label = matched ? translateTool(matched, lang).name : item.name;
                            const widthPct = Math.max(8, Math.round((item.count / maxTool) * 100));
                            return (
                              <div key={item.toolId}>
                                <div className="flex items-center justify-between text-xs mb-1 gap-2">
                                  <span className="font-semibold truncate">
                                    #{idx + 1} {label}
                                  </span>
                                  <span className="font-bold tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                                    {item.count} ({item.sharePercent}%)
                                  </span>
                                </div>
                                <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-gradient-to-r from-brand-600 to-accent-500 transition-all duration-500"
                                    style={{ width: `${widthPct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          });
                        })()}
                      </div>
                    )}
                  </div>
                </div>

                {/* Category Reach + Top Enrolled Courses */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="card p-6 space-y-5">
                    <div>
                      <h3 className="font-bold text-base mb-1">
                        {lang === 'km' ? 'សមាមាត្រតាមប្រភេទ AI & គណនី' : 'Category Reach & User Mix'}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {lang === 'km'
                          ? `អ្នកប្រើសរុប ${users.length} · Pro ${analytics.proUsersCount} · Free ${analytics.freeUsersCount}`
                          : `${users.length} Users · ${analytics.proUsersCount} Pro · ${analytics.freeUsersCount} Free`}
                      </p>
                      <div className="mt-3 h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                        <div
                          className="h-full bg-amber-500"
                          style={{ width: `${analytics.proRatePercent}%` }}
                          title={`Pro: ${analytics.proUsersCount}`}
                        />
                        <div
                          className="h-full bg-brand-500"
                          style={{ width: `${Math.max(0, 100 - analytics.proRatePercent)}%` }}
                          title={`Free: ${analytics.freeUsersCount}`}
                        />
                      </div>
                    </div>

                    <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                      {analytics.topCategories.map((cat) => (
                        <div key={cat.category}>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="font-semibold">{translateCategory(cat.category, lang)}</span>
                            <span className="tabular-nums text-slate-500">
                              {cat.count} ({cat.sharePercent}%)
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-accent-500"
                              style={{ width: `${Math.max(8, cat.sharePercent)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="card p-6">
                    <h3 className="font-bold text-base mb-4 flex items-center gap-2">
                      <GraduationCap className="w-4 h-4 text-brand-500" />
                      {lang === 'km' ? 'វគ្គសិក្សាដែលមានសិស្សចុះឈ្មោះច្រើនជាងគេ' : 'Top Enrolled Courses'}
                    </h3>
                    <div className="space-y-3.5">
                      {(() => {
                        const maxEnrolled = Math.max(1, ...analytics.topCourses.map((c) => c.enrolledCount));
                        return analytics.topCourses.map((course) => {
                          const widthPct = Math.max(10, Math.round((course.enrolledCount / maxEnrolled) * 100));
                          return (
                            <div key={course.id}>
                              <div className="flex items-center justify-between text-xs mb-1 gap-2">
                                <span className="font-semibold truncate">
                                  {lang === 'km' ? course.titleKm : course.titleEn}
                                </span>
                                <span className="font-bold tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                                  {course.enrolledCount} {lang === 'km' ? 'នាក់' : 'students'}
                                </span>
                              </div>
                              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-brand-600"
                                  style={{ width: `${widthPct}%` }}
                                />
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                </div>

                <div className="card p-6">
                  <h3 className="font-bold mb-4 flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-brand-500" />
                    {t('admin.purchases')}
                  </h3>
                  <PurchaseTable purchases={purchases.slice(0, 10)} tools={tools} />
                </div>
                <div className="card p-6">
                  <h3 className="font-bold mb-4 flex items-center gap-2">
                    <Shield className="w-5 h-5 text-accent-500" />
                    {t('admin.changeCode')}
                  </h3>
                  <div className="flex gap-2">
                    <input
                      value={newCode}
                      onChange={(e) => setNewCode(e.target.value)}
                      placeholder={t('admin.newCode')}
                      className="input"
                    />
                    <button onClick={changeAdminCode} className="btn-accent whitespace-nowrap">
                      {t('common.save')}
                    </button>
                  </div>
                  {codeChangeMsg && (
                    <div className="text-sm text-accent-600 dark:text-accent-400 mt-2">{codeChangeMsg}</div>
                  )}
                </div>
              </div>
            )}

            {/* Tools */}
            {tab === 'tools' && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-xl font-bold">{t('admin.tools')}</h2>
                  <button
                    onClick={() => { setEditingTool(null); setShowToolModal(true); }}
                    className="btn-primary"
                  >
                    <Plus className="w-4 h-4" /> {t('admin.addTool')}
                  </button>
                </div>
                <div className="card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-900/50 text-left text-xs uppercase text-slate-500">
                        <tr>
                          <th className="p-3">{t('common.name')}</th>
                          <th className="p-3">{t('common.category')}</th>
                          <th className="p-3">{t('common.plan')}</th>
                          <th className="p-3">{t('common.price')}</th>
                          <th className="p-3">{t('common.actions')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tools.map((tool) => {
                          const Icon = getToolIcon(tool.icon);
                          const trTool = translateTool(tool, lang);
                          return (
                            <tr key={tool.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/30">
                              <td className="p-3">
                                <div className="flex items-center gap-2">
                                  <div className="grid place-items-center w-8 h-8 rounded-lg bg-brand-500/10 text-brand-600 dark:text-brand-400">
                                    <Icon className="w-4 h-4" />
                                  </div>
                                  <span className="font-medium">{trTool.name}</span>
                                </div>
                              </td>
                              <td className="p-3 text-slate-500">{trTool.category}</td>
                              <td className="p-3">
                                {tool.is_pro ? <span className="badge-pro">{t('common.pro')}</span> : <span className="badge-free">{t('common.free')}</span>}
                              </td>
                              <td className="p-3 font-semibold">${Number(tool.price).toFixed(2)}</td>
                              <td className="p-3">
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => { setEditingTool(tool); setShowToolModal(true); }}
                                    className="btn-ghost !p-2"
                                    aria-label={t('common.edit')}
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={() => deleteTool(tool.id)}
                                    className="btn-ghost !p-2 text-rose-500 hover:text-rose-600"
                                    aria-label={t('common.delete')}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* Resources */}
            {tab === 'resources' && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-xl font-bold">{t('admin.resources')}</h2>
                  <button
                    onClick={() => { setEditingResource(null); setShowResourceModal(true); }}
                    className="btn-primary"
                  >
                    <Plus className="w-4 h-4" /> {t('admin.addResource')}
                  </button>
                </div>
                <div className="card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-900/50 text-left text-xs uppercase text-slate-500">
                        <tr>
                          <th className="p-3">{t('common.name')}</th>
                          <th className="p-3">{t('common.category')}</th>
                          <th className="p-3">{t('admin.resourceType')}</th>
                          <th className="p-3">{t('common.status')}</th>
                          <th className="p-3">{t('common.actions')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {resources.map((r) => {
                          const trRes = translateResource(r, lang);
                          return (
                            <tr key={r.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/30">
                              <td className="p-3 font-medium">{trRes.name}</td>
                              <td className="p-3 text-slate-500">{trRes.category}</td>
                              <td className="p-3 capitalize text-slate-500">{trRes.type}</td>
                            <td className="p-3">
                              {r.is_premium ? <span className="badge-pro">{t('common.premium')}</span> : <span className="badge-free">{t('common.free')}</span>}
                            </td>
                            <td className="p-3">
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => { setEditingResource(r); setShowResourceModal(true); }}
                                  className="btn-ghost !p-2"
                                  aria-label={t('common.edit')}
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => deleteResource(r.id)}
                                  className="btn-ghost !p-2 text-rose-500 hover:text-rose-600"
                                  aria-label={t('common.delete')}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* Courses */}
            {tab === 'courses' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="text-xl font-bold">
                    {t('admin.courses')} ({courses.length})
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCourse(null);
                        setShowCourseModal(true);
                      }}
                      className="btn-primary text-sm"
                    >
                      <Plus className="w-4 h-4" />
                      {t('teacher.createCourse')}
                    </button>
                    <Link to="/teacher" className="btn-outline text-sm">
                      <ExternalLink className="w-4 h-4" />
                      {lang === 'km' ? 'គ្រប់គ្រងមេរៀន & Quiz' : 'Lessons Studio'}
                    </Link>
                  </div>
                </div>

                <div className="relative mb-4">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={courseSearch}
                    onChange={(e) => setCourseSearch(e.target.value)}
                    placeholder={
                      lang === 'km'
                        ? 'ស្វែងរកវគ្គសិក្សាតាមឈ្មោះ មុខវិជ្ជា ឬគ្រូបង្រៀន...'
                        : 'Filter courses by title, subject, or instructor...'
                    }
                    className="input !pl-10"
                  />
                </div>

                <div className="card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-900/50 text-left text-xs uppercase text-slate-500">
                        <tr>
                          <th className="p-3">{t('common.name')}</th>
                          <th className="p-3">{lang === 'km' ? 'គ្រូបង្រៀន' : 'Instructor'}</th>
                          <th className="p-3">{lang === 'km' ? 'មេរៀន / Quiz' : 'Lessons / Quiz'}</th>
                          <th className="p-3">{t('common.plan')}</th>
                          <th className="p-3">{t('common.actions')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {courses
                          .filter((course) => {
                            const qLower = courseSearch.trim().toLowerCase();
                            if (!qLower) return true;
                            return (
                              course.titleEn.toLowerCase().includes(qLower) ||
                              course.titleKm.toLowerCase().includes(qLower) ||
                              course.teacherName.toLowerCase().includes(qLower) ||
                              course.subject.toLowerCase().includes(qLower)
                            );
                          })
                          .map((course) => (
                            <tr
                              key={course.id}
                              className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/30"
                            >
                              <td className="p-3">
                                <div className="font-medium">
                                  {lang === 'km' ? course.titleKm : course.titleEn}
                                </div>
                                <div className="text-xs text-slate-400 capitalize">
                                  {translateSubjectSlug(course.subject, lang)}
                                  {course.gradeLevel ? ` · G${course.gradeLevel}` : ''}
                                </div>
                              </td>
                              <td className="p-3 text-slate-600 dark:text-slate-300">
                                {course.teacherName}
                              </td>
                              <td className="p-3 text-slate-500 tabular-nums">
                                {course.lessons.length} · {course.quiz.length}
                              </td>
                              <td className="p-3">
                                {course.isPremium ? (
                                  <span className="badge-pro">{t('common.pro')}</span>
                                ) : (
                                  <span className="badge-free">{t('common.free')}</span>
                                )}
                              </td>
                              <td className="p-3">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingCourse(course);
                                      setShowCourseModal(true);
                                    }}
                                    className="btn-ghost !p-2"
                                    aria-label={`Edit ${course.titleEn}`}
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <Link
                                    to={`/courses/${course.id}`}
                                    className="btn-ghost !p-2"
                                    aria-label={`Open ${course.titleEn}`}
                                  >
                                    <ExternalLink className="w-4 h-4" />
                                  </Link>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (confirm(t('admin.confirmDelete'))) {
                                        deleteCourse(course.id);
                                      }
                                    }}
                                    className="btn-ghost !p-2 text-rose-500 hover:text-rose-600"
                                    aria-label={`Delete ${course.titleEn}`}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* Users */}
            {tab === 'users' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="text-xl font-bold">
                    {t('admin.users')} ({users.length})
                  </h2>
                </div>
                <div className="relative mb-4">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder={
                      lang === 'km'
                        ? 'ស្វែងរកអ្នកប្រើតាមឈ្មោះ តួនាទី ឬផែនការ...'
                        : 'Filter users by name, role, or plan...'
                    }
                    className="input !pl-10"
                  />
                </div>
                <div className="card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-900/50 text-left text-xs uppercase text-slate-500">
                        <tr>
                          <th className="p-3">{t('common.name')}</th>
                          <th className="p-3">{t('admin.userPlan')}</th>
                          <th className="p-3">{t('admin.userRole')}</th>
                          <th className="p-3">{t('common.actions')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {users
                          .filter((u) => {
                            const qLower = userSearch.trim().toLowerCase();
                            if (!qLower) return true;
                            return (
                              (u.full_name ?? '').toLowerCase().includes(qLower) ||
                              u.role.toLowerCase().includes(qLower) ||
                              u.plan.toLowerCase().includes(qLower)
                            );
                          })
                          .map((u) => (
                            <tr key={u.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/30">
                              <td className="p-3">
                                <div className="font-medium">{u.full_name || '—'}</div>
                                <div className="text-xs text-slate-400">{u.id.slice(0, 8)}...</div>
                              </td>
                              <td className="p-3">
                                {u.plan === 'pro' ? <span className="badge-pro">{t('common.pro')}</span> : <span className="badge-free">{t('common.free')}</span>}
                              </td>
                              <td className="p-3">
                                <span
                                  className={`badge capitalize ${
                                    u.role === 'admin'
                                      ? 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300'
                                      : u.role === 'teacher'
                                        ? 'bg-brand-100 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300'
                                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                  }`}
                                >
                                  {translateRoleLabel(u.role, lang)}
                                </span>
                              </td>
                              <td className="p-3">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingUser(u);
                                      setShowUserModal(true);
                                    }}
                                    className="btn-ghost !p-2"
                                    aria-label={`${t('common.edit')} ${u.full_name || u.id}`}
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  {u.plan === 'free' ? (
                                    <button onClick={() => updateUserPlan(u.id, 'pro')} className="btn-ghost !py-1 !px-2 text-xs">
                                      {t('admin.makePro')}
                                    </button>
                                  ) : (
                                    <button onClick={() => updateUserPlan(u.id, 'free')} className="btn-ghost !py-1 !px-2 text-xs">
                                      {t('admin.makeFree')}
                                    </button>
                                  )}
                                  <select
                                    aria-label={`${lang === 'km' ? 'ប្តូរតួនាទីសម្រាប់' : 'Change role for'} ${u.full_name || u.id}`}
                                    value={u.role}
                                    onChange={(e) => updateUserRole(u.id, e.target.value as Role)}
                                    className="input !w-auto !py-1 !px-2 text-xs"
                                  >
                                    <option value="user">{translateRoleLabel('user', lang)}</option>
                                    <option value="teacher">{translateRoleLabel('teacher', lang)}</option>
                                    <option value="admin">{translateRoleLabel('admin', lang)}</option>
                                  </select>
                                </div>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* Purchases */}
            {tab === 'purchases' && (
              <div>
                <h2 className="text-xl font-bold mb-4">{t('admin.purchases')}</h2>
                <div className="card overflow-hidden">
                  <PurchaseTable purchases={purchases} tools={tools} />
                </div>
              </div>
            )}

            {/* Testimonials */}
            {tab === 'testimonials' && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-xl font-bold">{t('admin.testimonials')}</h2>
                  <button
                    onClick={() => { setEditingTestimonial(null); setShowTestimonialModal(true); }}
                    className="btn-primary"
                  >
                    <Plus className="w-4 h-4" /> {t('admin.addTestimonial')}
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {testimonials.map((tm) => {
                    const trTm = translateCreator(tm, lang);
                    return (
                    <div key={tm.id} className="card p-5">
                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-3">
                          {tm.avatar_url && (
                            <img src={tm.avatar_url} alt={tm.name} className="w-10 h-10 rounded-full object-cover" />
                          )}
                          <div>
                            <div className="font-semibold text-sm">{tm.name}</div>
                            <div className="text-xs text-slate-500">{trTm.role}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => { setEditingTestimonial(tm); setShowTestimonialModal(true); }}
                            className="btn-ghost !p-2"
                            aria-label={t('common.edit')}
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => deleteTestimonial(tm.id)}
                            className="btn-ghost !p-2 text-rose-500 hover:text-rose-600"
                            aria-label={t('common.delete')}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <div className="flex gap-1 mt-2">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star key={i} className={`w-3 h-3 ${i < tm.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
                        ))}
                      </div>
                      <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">"{trTm.text}"</p>
                    </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Moderation */}
            {tab === 'moderation' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold mb-3">
                    {t('admin.moderation')} ({reports.filter((r) => !r.resolved).length}{' '}
                    {lang === 'km' ? 'កំពុងបើក' : 'open'})
                  </h2>
                  {reports.length === 0 ? (
                    <div className="card p-6 text-sm text-slate-500">
                      {lang === 'km' ? 'មិនទាន់មានរបាយការណ៍សហគមន៍ទេ។' : 'No community reports pending.'}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {reports.map((rep) => (
                        <div key={rep.id} className="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <div className="font-semibold text-sm">{rep.postTitle}</div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {rep.reason} · {new Date(rep.createdAt).toLocaleDateString()}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            {rep.resolved ? (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-600">
                                <CheckCircle2 className="w-3.5 h-3.5" />{' '}
                                {lang === 'km' ? 'បានដោះស្រាយ' : 'Resolved'}
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => resolveReport(rep.id, true)}
                                  className="btn-outline !py-1.5 !px-3 text-xs"
                                >
                                  {lang === 'km' ? 'លាក់អត្ថបទ និងដោះស្រាយ' : 'Hide Post & Resolve'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => resolveReport(rep.id, false)}
                                  className="btn-ghost !py-1.5 !px-3 text-xs"
                                >
                                  {lang === 'km' ? 'បដិសេធ' : 'Dismiss'}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => deletePost(rep.postId)}
                              className="btn-ghost !py-1.5 !px-3 text-xs text-rose-600"
                            >
                              {lang === 'km' ? 'លុបអត្ថបទ' : 'Delete Post'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="font-bold text-base mb-3">
                    {lang === 'km' ? 'អត្ថបទសហគមន៍ទាំងអស់' : 'All Community Posts'} ({posts.length})
                  </h3>
                  <div className="card overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-50 dark:bg-slate-900/50 text-left text-xs uppercase text-slate-500">
                          <tr>
                            <th className="p-3">{t('common.name')}</th>
                            <th className="p-3">{lang === 'km' ? 'អ្នកនិពន្ធ' : 'Author'}</th>
                            <th className="p-3">{t('common.status')}</th>
                            <th className="p-3">{t('common.actions')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {posts.map((post) => (
                            <tr key={post.id} className="border-t border-slate-100 dark:border-slate-800">
                              <td className="p-3 font-medium">
                                {lang === 'km' && post.titleKm ? post.titleKm : post.title}
                              </td>
                              <td className="p-3 text-slate-500">{post.authorName}</td>
                              <td className="p-3 capitalize text-slate-500">
                                {post.status === 'active'
                                  ? lang === 'km'
                                    ? 'សកម្ម'
                                    : 'active'
                                  : lang === 'km'
                                    ? 'បានលាក់'
                                    : 'hidden'}
                              </td>
                              <td className="p-3">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPostStatus(post.id, post.status === 'active' ? 'hidden' : 'active')
                                    }
                                    className="btn-ghost !p-2"
                                    aria-label={
                                      post.status === 'active'
                                        ? lang === 'km'
                                          ? 'លាក់អត្ថបទ'
                                          : 'Hide post'
                                        : lang === 'km'
                                          ? 'បង្ហាញអត្ថបទ'
                                          : 'Show post'
                                    }
                                  >
                                    {post.status === 'active' ? (
                                      <EyeOff className="w-4 h-4" />
                                    ) : (
                                      <Eye className="w-4 h-4" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => deletePost(post.id)}
                                    className="btn-ghost !p-2 text-rose-500"
                                    aria-label={`${lang === 'km' ? 'លុបអត្ថបទ' : 'Delete post'} ${post.title}`}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Content CMS */}
            {tab === 'content' && (
              <ContentCMSEditor
                content={content}
                contentSection={contentSection}
                setContentSection={setContentSection}
                saving={contentSaving}
                msg={contentMsg}
                onSave={saveContentRow}
                onAddKey={addContentKey}
              />
            )}

            {/* System */}
            {tab === 'system' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="card p-6 space-y-3">
                  <h2 className="text-lg font-bold">
                    {lang === 'km' ? 'ការកំណត់ AI Engines' : 'AI Engine Configuration'}
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {lang === 'km'
                      ? 'ស្ថានភាពការតភ្ជាប់ API Keys នៅលើ Server ដោយសុវត្ថិភាព។'
                      : 'Server-side AI provider key readiness from /api/health.'}
                  </p>
                  <div className="space-y-2 text-sm pt-2">
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span>{lang === 'km' ? 'ប្រព័ន្ធ Gemini' : 'Gemini Engine'}</span>
                      <span className="font-semibold">
                        {healthStatus?.geminiConfigured
                          ? lang === 'km'
                            ? 'បានកំណត់រចនាសម្ព័ន្ធ'
                            : 'Configured'
                          : lang === 'km'
                            ? 'មិនទាន់កំណត់'
                            : 'Not configured'}
                      </span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span>{lang === 'km' ? 'ប្រព័ន្ធ OpenAI' : 'OpenAI Engine'}</span>
                      <span className="font-semibold">
                        {healthStatus?.openAiConfigured
                          ? lang === 'km'
                            ? 'បានកំណត់រចនាសម្ព័ន្ធ'
                            : 'Configured'
                          : lang === 'km'
                            ? 'មិនទាន់កំណត់'
                            : 'Not configured'}
                      </span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span>{lang === 'km' ? 'ការគាំទ្រ PWA Offline' : 'PWA Service Worker Support'}</span>
                      <span className="font-semibold">
                        {typeof navigator !== 'undefined' && 'serviceWorker' in navigator
                          ? lang === 'km'
                            ? 'គាំទ្រ'
                            : 'Supported'
                          : lang === 'km'
                            ? 'មិនដំណើរការ'
                            : 'Unavailable'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="card p-6 space-y-3">
                  <h2 className="text-lg font-bold flex items-center gap-2">
                    <Database className="w-5 h-5 text-brand-500" />
                    {lang === 'km' ? 'ការតភ្ជាប់ទិន្នន័យ Supabase Cloud' : 'Supabase Database Sync'}
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {lang === 'km'
                      ? 'ស្ថានភាពតារាង Auth, CMS, វគ្គសិក្សា និងសហគមន៍។'
                      : 'Cloud persistence status for Auth, CMS, Courses, and Community.'}
                  </p>
                  <div className="space-y-2 text-sm pt-2">
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span>{lang === 'km' ? 'ការកំណត់ Supabase Env' : 'Supabase Client Config'}</span>
                      <span
                        className={`font-semibold ${
                          isSupabaseConfigured ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'
                        }`}
                      >
                        {isSupabaseConfigured
                          ? lang === 'km'
                            ? 'បានតភ្ជាប់ Cloud'
                            : 'Cloud Connected'
                          : lang === 'km'
                            ? 'Demo Local Mode'
                            : 'Demo Local Mode'}
                      </span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span>{lang === 'km' ? 'តារាង Courses & Community' : 'Courses & Community Sync'}</span>
                      <span
                        className={`font-semibold ${
                          supabaseSyncStatus === 'synced'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {supabaseSyncStatus === 'synced'
                          ? lang === 'km'
                            ? 'Synced ជាមួយ Supabase'
                            : 'Synced with Supabase'
                          : supabaseSyncStatus === 'fallback'
                            ? lang === 'km'
                              ? 'Local Fallback (ត្រូវការ Migration ថ្មី)'
                              : 'Local Fallback (Run SQL Migration)'
                            : lang === 'km'
                              ? 'រក្សាទុកក្នុងឧបករណ៍'
                              : 'LocalStorage Mode'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="card p-6 space-y-3 md:col-span-2">
                  <h2 className="text-lg font-bold">
                    {lang === 'km' ? 'គណនីតួនាទីសាកល្បង (RBAC)' : 'Demo Role Accounts'}
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {lang === 'km'
                      ? 'ប្រើគណនីខាងក្រោមដើម្បីសាកល្បងសិទ្ធិ Student, Teacher និង Admin។'
                      : 'Use these built-in test accounts when running in demo mode.'}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono pt-1">
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                      Student: student@edu.app / password123
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                      Teacher: teacher@edu.app / password123
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                      Admin: admin@edu.app / password123
                    </div>
                  </div>
                </div>

                <div className="card p-6 space-y-3 md:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold flex items-center gap-2">
                        <Database className="w-5 h-5 text-brand-500" />
                        {lang === 'km' ? 'កូដ SQL សម្រាប់ Supabase SQL Editor' : 'Supabase Migration SQL'}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {lang === 'km'
                          ? 'ចម្លងកូដ SQL នេះទៅ Run ក្នុង Supabase SQL Editor ដើម្បីបើកតារាង LMS, Community និង Analytics ពេញលេញ។'
                          : 'Copy and run this SQL in Supabase SQL Editor to enable Courses, Community, Admin Analytics RLS, and CMS seeds.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(ADMIN_SUPABASE_SQL);
                        setSqlCopied(true);
                        setTimeout(() => setSqlCopied(false), 2500);
                      }}
                      className="btn-primary !py-2 !px-3.5 text-xs"
                    >
                      {sqlCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {sqlCopied
                        ? lang === 'km'
                          ? 'បានចម្លង SQL!'
                          : 'SQL Copied!'
                        : lang === 'km'
                          ? 'ចម្លង SQL ទាំងអស់'
                          : 'Copy Full SQL'}
                    </button>
                  </div>
                  <pre className="rounded-xl bg-slate-950 text-slate-100 p-4 text-[11px] font-mono overflow-x-auto max-h-64">
                    <code>{ADMIN_SUPABASE_SQL}</code>
                  </pre>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Tool edit modal */}
      {showToolModal && (
        <ToolModal
          tool={editingTool}
          onClose={() => setShowToolModal(false)}
          onSave={(saved) => {
            if (editingTool) {
              setTools((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
            } else {
              setTools((prev) => [saved, ...prev]);
            }
            setShowToolModal(false);
          }}
        />
      )}

      {/* Resource edit modal */}
      {showResourceModal && (
        <ResourceModal
          resource={editingResource}
          onClose={() => setShowResourceModal(false)}
          onSave={(saved) => {
            if (editingResource) {
              setResources((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
            } else {
              setResources((prev) => [saved, ...prev]);
            }
            setShowResourceModal(false);
          }}
        />
      )}

      {/* Testimonial edit modal */}
      {showTestimonialModal && (
        <TestimonialModal
          testimonial={editingTestimonial}
          onClose={() => setShowTestimonialModal(false)}
          onSave={(saved) => {
            if (editingTestimonial) {
              setTestimonials((prev) => prev.map((tm) => (tm.id === saved.id ? saved : tm)));
            } else {
              setTestimonials((prev) => [saved, ...prev]);
            }
            setShowTestimonialModal(false);
          }}
        />
      )}

      {/* Course create/edit modal */}
      {showCourseModal && (
        <CourseModal
          course={editingCourse}
          onClose={() => setShowCourseModal(false)}
          onSave={(payload) => {
            if (editingCourse) {
              updateCourse(editingCourse.id, payload);
            } else {
              createCourse({
                ...payload,
                teacherId: session.user.id,
              });
            }
            setShowCourseModal(false);
          }}
        />
      )}

      {/* User edit modal */}
      {showUserModal && editingUser && (
        <EditUserModal
          user={editingUser}
          onClose={() => setShowUserModal(false)}
          onSave={(saved) => {
            setUsers((prev) => prev.map((u) => (u.id === saved.id ? saved : u)));
            setShowUserModal(false);
          }}
        />
      )}
    </div>
  );
}

function StatBox({
  icon: Icon,
  label,
  value,
  subLabel,
  color,
}: {
  icon: typeof Users;
  label: string;
  value: string | number;
  subLabel?: string;
  color: string;
}) {
  const colors: Record<string, string> = {
    brand: 'from-brand-500/15 to-brand-500/5 text-brand-600 dark:text-brand-400',
    accent: 'from-accent-500/15 to-accent-500/5 text-accent-600 dark:text-accent-400',
    amber: 'from-amber-500/15 to-amber-500/5 text-amber-600 dark:text-amber-400',
    rose: 'from-rose-500/15 to-rose-500/5 text-rose-600 dark:text-rose-400',
  };
  return (
    <div className="card p-5">
      <div className={`grid place-items-center w-10 h-10 rounded-xl bg-gradient-to-br ${colors[color]} mb-3`}>
        <Icon className="w-5 h-5" />
      </div>
      <div className="text-xl sm:text-2xl font-extrabold tabular-nums">{value}</div>
      <div className="text-sm text-slate-500 dark:text-slate-400">{label}</div>
      {subLabel && <div className="text-[11px] font-medium text-brand-600 dark:text-brand-400 mt-1">{subLabel}</div>}
    </div>
  );
}

function PurchaseTable({ purchases, tools }: { purchases: Purchase[]; tools: AITool[] }) {
  const { t, lang } = useLang();
  if (purchases.length === 0) {
    return <div className="p-6 text-center text-sm text-slate-500">{t('admin.purchases')}</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 dark:bg-slate-900/50 text-left text-xs uppercase text-slate-500">
          <tr>
            <th className="p-3">{t('admin.purchaseItem')}</th>
            <th className="p-3">{t('admin.purchaseAmount')}</th>
            <th className="p-3">{t('admin.purchaseMethod')}</th>
            <th className="p-3">{t('admin.purchaseDate')}</th>
          </tr>
        </thead>
        <tbody>
          {purchases.map((p) => {
            const matchedTool = p.item_type === 'tool' ? tools.find((tl) => tl.id === p.item_id) : undefined;
            const toolName = matchedTool
              ? translateTool(matchedTool, lang).name
              : lang === 'km'
                ? 'ផែនការ Pro'
                : 'Pro Plan';
            return (
              <tr key={p.id} className="border-t border-slate-100 dark:border-slate-800">
                <td className="p-3 font-medium">{toolName}</td>
                <td className="p-3 font-semibold">${Number(p.amount).toFixed(2)}</td>
                <td className="p-3 text-slate-500">{p.payment_method} {p.card_last4 ? `****${p.card_last4}` : ''}</td>
                <td className="p-3 text-slate-500">{new Date(p.created_at).toLocaleDateString()}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ToolModal({ tool, onClose, onSave }: { tool: AITool | null; onClose: () => void; onSave: (t: AITool) => void }) {
  const { t, lang } = useLang();
  const [form, setForm] = useState({
    name: tool?.name ?? '',
    slug: tool?.slug ?? '',
    description: tool?.description ?? '',
    icon: tool?.icon ?? 'MessageSquare',
    category: tool?.category ?? 'Writing',
    is_pro: tool?.is_pro ?? false,
    usage_limit_free: tool?.usage_limit_free ?? 5,
    price: tool?.price ?? 0,
    rating: tool?.rating ?? 0,
    reviews_count: tool?.reviews_count ?? 0,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      name: form.name,
      slug: form.slug || form.name.toLowerCase().replace(/\s+/g, '-'),
      description: form.description,
      icon: form.icon,
      category: form.category,
      is_pro: form.is_pro,
      usage_limit_free: Number(form.usage_limit_free),
      price: Number(form.price),
      rating: Number(form.rating),
      reviews_count: Number(form.reviews_count),
    };
    let result;
    if (tool) {
      result = await supabase.from('ai_tools').update(payload).eq('id', tool.id).select().maybeSingle();
    } else {
      result = await supabase.from('ai_tools').insert(payload).select().maybeSingle();
    }
    setSaving(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    onSave(result.data as AITool);
  }

  return (
    <ModalShell title={tool ? t('admin.editTool') : t('admin.addTool')} onClose={onClose}>
      <form onSubmit={handleSave} className="space-y-3">
        <Field label={t('admin.toolName')}>
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
        </Field>
        <Field label={t('admin.toolSlug')}>
          <input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} className="input" placeholder="auto-generated from name" />
        </Field>
        <Field label={t('common.description')}>
          <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className="input resize-none" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('admin.toolIcon')}>
            <select value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })} className="input">
              {Object.keys(TOOL_ICONS).map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </Field>
          <Field label={t('admin.toolCategory')}>
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="input">
              {TOOL_CATEGORIES.map((c) => (
                <option key={c} value={c}>{translateCategory(c, lang)}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t('admin.toolUsageLimit')}>
            <input type="number" value={form.usage_limit_free} onChange={(e) => setForm({ ...form, usage_limit_free: Number(e.target.value) })} className="input" />
          </Field>
          <Field label={t('admin.toolPrice')}>
            <input type="number" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} className="input" />
          </Field>
          <Field label={t('admin.toolRating')}>
            <input type="number" step="0.1" max="5" value={form.rating} onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })} className="input" />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.is_pro} onChange={(e) => setForm({ ...form, is_pro: e.target.checked })} className="rounded" />
          {t('admin.toolIsPro')}
        </label>
        {error && <div className="text-sm text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-2">{error}</div>}
        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline flex-1">{t('common.cancel')}</button>
          <button type="submit" disabled={saving} className="btn-primary flex-1">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : t('common.save')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function ResourceModal({ resource, onClose, onSave }: { resource: Resource | null; onClose: () => void; onSave: (r: Resource) => void }) {
  const { t, lang } = useLang();
  const [form, setForm] = useState({
    name: resource?.name ?? '',
    description: resource?.description ?? '',
    type: resource?.type ?? 'course',
    category: resource?.category ?? '',
    image_url: resource?.image_url ?? '',
    content_url: resource?.content_url ?? '',
    is_premium: resource?.is_premium ?? false,
    rating: resource?.rating ?? 0,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      name: form.name,
      description: form.description,
      type: form.type,
      category: form.category,
      image_url: form.image_url,
      content_url: form.content_url || null,
      is_premium: form.is_premium,
      rating: Number(form.rating),
    };
    let result;
    if (resource) {
      result = await supabase.from('resources').update(payload).eq('id', resource.id).select().maybeSingle();
    } else {
      result = await supabase.from('resources').insert(payload).select().maybeSingle();
    }
    setSaving(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    onSave(result.data as Resource);
  }

  return (
    <ModalShell title={resource ? t('admin.editResource') : t('admin.addResource')} onClose={onClose}>
      <form onSubmit={handleSave} className="space-y-3">
        <Field label={t('admin.resourceName')}>
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
        </Field>
        <Field label={t('common.description')}>
          <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className="input resize-none" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('admin.resourceType')}>
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="input">
              {RESOURCE_TYPES.map((tp) => (
                <option key={tp} value={tp}>{translateResourceType(tp, lang)}</option>
              ))}
            </select>
          </Field>
          <Field label={t('admin.resourceCategory')}>
            <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="input" />
          </Field>
        </div>
        <Field label={t('admin.resourceImage')}>
          <input value={form.image_url} onChange={(e) => setForm({ ...form, image_url: e.target.value })} className="input" placeholder="https://..." />
        </Field>
        <Field label={lang === 'km' ? 'តំណភ្ជាប់ខ្លឹមសារ' : 'Content URL'}>
          <input
            value={form.content_url}
            onChange={(e) => setForm({ ...form, content_url: e.target.value })}
            className="input"
            placeholder={
              lang === 'km'
                ? 'https://... (តំណភ្ជាប់ទៅវគ្គសិក្សា PDF វីដេអូ ។ល។)'
                : 'https://... (link to course, PDF, video, etc.)'
            }
          />
        </Field>
        <Field label={t('admin.toolRating')}>
          <input type="number" step="0.1" max="5" value={form.rating} onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })} className="input" />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.is_premium} onChange={(e) => setForm({ ...form, is_premium: e.target.checked })} className="rounded" />
          {t('admin.resourceIsPremium')}
        </label>
        {error && <div className="text-sm text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-2">{error}</div>}
        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline flex-1">{t('common.cancel')}</button>
          <button type="submit" disabled={saving} className="btn-primary flex-1">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : t('common.save')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

const CONTENT_SECTIONS = [
  { key: 'hero', labelEn: 'Hero Section', labelKm: 'ផ្នែក Hero' },
  { key: 'stats', labelEn: 'Stats Section', labelKm: 'ផ្នែកស្ថិតិ' },
  { key: 'features', labelEn: 'Features Section', labelKm: 'ផ្នែកលក្ខណៈពិសេស' },
  { key: 'faq', labelEn: 'FAQ Section', labelKm: 'ផ្នែកសំណួរញឹកញាប់' },
  { key: 'contact', labelEn: 'Contact Section', labelKm: 'ផ្នែកទំនាក់ទំនង' },
  { key: 'pricing', labelEn: 'Pricing Section', labelKm: 'ផ្នែកតម្លៃ' },
  { key: 'dashboard', labelEn: 'Student Dashboard', labelKm: 'ផ្ទាំងសិស្ស' },
  { key: 'banner', labelEn: 'Bottom Banner', labelKm: 'ផ្ទាំងខាងក្រោម' },
  { key: 'footer', labelEn: 'Footer', labelKm: 'ផ្នែកខាងក្រោម (Footer)' },
];

function ContentCMSEditor({ content, contentSection, setContentSection, saving, msg, onSave, onAddKey }: {
  content: Record<string, SiteContentRow>;
  contentSection: string;
  setContentSection: (s: string) => void;
  saving: boolean;
  msg: string | null;
  onSave: (row: SiteContentRow, valueEn: string, valueKm: string) => void;
  onAddKey: (section: string, key: string, valueEn: string, valueKm: string) => Promise<boolean>;
}) {
  const { lang } = useLang();
  const [newKey, setNewKey] = useState('');
  const [newEn, setNewEn] = useState('');
  const [newKm, setNewKm] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);

  const knownKeys = new Set(CONTENT_SECTIONS.map((s) => s.key));
  const extraSections = Array.from(
    new Set(Object.values(content).map((r) => r.section))
  ).filter((s) => !knownKeys.has(s));

  const sectionRows = Object.values(content).filter((r) => r.section === contentSection);

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newKey.trim()) return;
    const ok = await onAddKey(contentSection, newKey.trim(), newEn, newKm);
    if (ok) {
      setNewKey('');
      setNewEn('');
      setNewKm('');
      setShowAddForm(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-xl font-bold">
            {lang === 'km' ? 'ការគ្រប់គ្រងខ្លឹមសារគេហទំព័រ' : 'Content Management'}
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {lang === 'km'
              ? 'កែប្រែខ្លឹមសារទំព័រនៅទីនេះ។ ការផ្លាស់ប្តូរនឹងបង្ហាញភ្លាមៗនៅលើគេហទំព័រ។'
              : 'Edit page content here. Changes appear instantly on the frontend.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddForm((o) => !o)}
          className="btn-outline text-xs sm:text-sm"
        >
          <Plus className="w-4 h-4" />
          {lang === 'km' ? 'បន្ថែម Key ខ្លឹមសារថ្មី' : 'Add Content Key'}
        </button>
      </div>

      <div className="flex flex-wrap gap-2 mb-6">
        {[
          ...CONTENT_SECTIONS,
          ...extraSections.map((s) => ({ key: s, labelEn: s, labelKm: s })),
        ].map((s) => (
          <button
            key={s.key}
            onClick={() => setContentSection(s.key)}
            className={`badge transition ${contentSection === s.key ? 'bg-brand-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-brand-100 dark:hover:bg-brand-900/40'}`}
          >
            {lang === 'km' ? s.labelKm : s.labelEn}
          </button>
        ))}
      </div>

      {showAddForm && (
        <form onSubmit={handleAddSubmit} className="card p-4 mb-5 space-y-3 border-brand-200 dark:border-brand-800">
          <div className="text-xs font-bold text-brand-600 dark:text-brand-400">
            {lang === 'km' ? `បន្ថែមក្នុងផ្នែក "${contentSection}"` : `New key in "${contentSection}"`}
          </div>
          <input
            required
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            placeholder={lang === 'km' ? 'ឈ្មោះ Key (ឧ. tagline)' : 'Key name (e.g. tagline)'}
            className="input text-sm font-mono"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              value={newEn}
              onChange={(e) => setNewEn(e.target.value)}
              placeholder="English value"
              className="input text-sm"
            />
            <input
              value={newKm}
              onChange={(e) => setNewKm(e.target.value)}
              placeholder="ខ្មែរ (Khmer value)"
              className="input text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAddForm(false)} className="btn-ghost text-xs">
              {lang === 'km' ? 'បោះបង់' : 'Cancel'}
            </button>
            <button type="submit" disabled={saving || !newKey.trim()} className="btn-primary text-xs">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {lang === 'km' ? 'រក្សាទុក Key' : 'Save Key'}
            </button>
          </div>
        </form>
      )}

      {msg && (
        <div className="text-sm text-accent-600 dark:text-accent-400 bg-accent-50 dark:bg-accent-950/40 rounded-lg p-3 mb-4">
          {msg}
        </div>
      )}

      <div className="space-y-4">
        {sectionRows.length === 0 && (
          <div className="card p-6 text-center text-sm text-slate-500">
            {lang === 'km' ? 'មិនមានខ្លឹមសារសម្រាប់ផ្នែកនេះទេ។' : 'No content for this section.'}
          </div>
        )}
        {sectionRows.map((row) => (
          <ContentRowEditor key={row.id} row={row} saving={saving} onSave={onSave} />
        ))}
      </div>
    </div>
  );
}

function ContentRowEditor({ row, saving, onSave }: { row: SiteContentRow; saving: boolean; onSave: (row: SiteContentRow, en: string, km: string) => void }) {
  const { t } = useLang();
  const [en, setEn] = useState(row.value_en ?? '');
  const [km, setKm] = useState(row.value_km ?? '');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setEn(row.value_en ?? '');
    setKm(row.value_km ?? '');
    setDirty(false);
  }, [row.id, row.value_en, row.value_km]);

  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 mb-3">
        <code className="text-xs font-mono text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-950/40 px-2 py-1 rounded">
          {row.section}.{row.key}
        </code>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-medium text-slate-500 mb-1 block">English</label>
          {row.key.startsWith('a') || row.value_en && row.value_en.length > 60 ? (
            <textarea
              value={en}
              onChange={(e) => { setEn(e.target.value); setDirty(true); }}
              rows={2}
              className="input resize-none text-sm"
            />
          ) : (
            <input
              value={en}
              onChange={(e) => { setEn(e.target.value); setDirty(true); }}
              className="input text-sm"
            />
          )}
        </div>
        <div>
          <label className="text-xs font-medium text-slate-500 mb-1 block">ខ្មែរ (Khmer)</label>
          {row.key.startsWith('a') || row.value_km && row.value_km.length > 60 ? (
            <textarea
              value={km}
              onChange={(e) => { setKm(e.target.value); setDirty(true); }}
              rows={2}
              className="input resize-none text-sm"
            />
          ) : (
            <input
              value={km}
              onChange={(e) => { setKm(e.target.value); setDirty(true); }}
              className="input text-sm"
            />
          )}
        </div>
      </div>
      <div className="flex justify-end mt-2">
        <button
          onClick={() => onSave(row, en, km)}
          disabled={!dirty || saving}
          className="btn-primary text-sm"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {t('common.save')}
        </button>
      </div>
    </div>
  );
}

function TestimonialModal({ testimonial, onClose, onSave }: { testimonial: Testimonial | null; onClose: () => void; onSave: (tm: Testimonial) => void }) {
  const { t, lang } = useLang();
  const [form, setForm] = useState({
    name: testimonial?.name ?? '',
    role: testimonial?.role ?? '',
    avatar_url: testimonial?.avatar_url ?? '',
    text: testimonial?.text ?? '',
    rating: testimonial?.rating ?? 5,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      name: form.name,
      role: form.role,
      avatar_url: form.avatar_url,
      text: form.text,
      rating: Number(form.rating),
    };
    let result;
    if (testimonial) {
      result = await supabase.from('testimonials').update(payload).eq('id', testimonial.id).select().maybeSingle();
    } else {
      result = await supabase.from('testimonials').insert(payload).select().maybeSingle();
    }
    setSaving(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    onSave(result.data as Testimonial);
  }

  return (
    <ModalShell title={testimonial ? t('admin.editTestimonial') : t('admin.addTestimonial')} onClose={onClose}>
      <form onSubmit={handleSave} className="space-y-3">
        <Field label={t('admin.testimonialName')}>
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
        </Field>
        <Field label={t('admin.testimonialRole')}>
          <input
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
            className="input"
            placeholder={lang === 'km' ? 'និស្សិតវិទ្យាសាស្ត្រកុំព្យូទ័រ' : 'Computer Science Student'}
          />
        </Field>
        <Field label={t('admin.testimonialAvatar')}>
          <input value={form.avatar_url} onChange={(e) => setForm({ ...form, avatar_url: e.target.value })} className="input" placeholder="https://..." />
        </Field>
        <Field label={t('admin.testimonialText')}>
          <textarea required value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} rows={3} className="input resize-none" />
        </Field>
        <Field label={t('admin.testimonialRating')}>
          <input type="number" min="1" max="5" value={form.rating} onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })} className="input" />
        </Field>
        {error && <div className="text-sm text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-2">{error}</div>}
        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline flex-1">{t('common.cancel')}</button>
          <button type="submit" disabled={saving} className="btn-primary flex-1">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : t('common.save')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function CourseModal({
  course,
  onClose,
  onSave,
}: {
  course: CourseItem | null;
  onClose: () => void;
  onSave: (payload: {
    titleEn: string;
    titleKm: string;
    descriptionEn: string;
    descriptionKm: string;
    subject: SubjectSlug;
    gradeLevel?: GradeLevel;
    level: 'Beginner' | 'Intermediate' | 'Advanced';
    teacherName: string;
    coverUrl?: string;
    isPremium: boolean;
  }) => void;
}) {
  const { t, lang } = useLang();
  const [form, setForm] = useState({
    titleEn: course?.titleEn ?? '',
    titleKm: course?.titleKm ?? '',
    descriptionEn: course?.descriptionEn ?? '',
    descriptionKm: course?.descriptionKm ?? '',
    subject: (course?.subject ?? 'math') as SubjectSlug,
    gradeLevel: course?.gradeLevel ? String(course.gradeLevel) : '',
    level: (course?.level ?? 'Beginner') as 'Beginner' | 'Intermediate' | 'Advanced',
    teacherName: course?.teacherName ?? 'EDU Instructor',
    coverUrl: course?.coverUrl ?? '',
    isPremium: course?.isPremium ?? false,
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onSave({
      titleEn: form.titleEn.trim(),
      titleKm: form.titleKm.trim() || form.titleEn.trim(),
      descriptionEn: form.descriptionEn.trim(),
      descriptionKm: form.descriptionKm.trim() || form.descriptionEn.trim(),
      subject: form.subject,
      gradeLevel: form.gradeLevel ? (Number(form.gradeLevel) as GradeLevel) : undefined,
      level: form.level,
      teacherName: form.teacherName.trim() || 'EDU Instructor',
      coverUrl: form.coverUrl.trim() || undefined,
      isPremium: form.isPremium,
    });
  }

  return (
    <ModalShell
      title={course ? (lang === 'km' ? 'កែប្រែវគ្គសិក្សា' : 'Edit Course') : t('teacher.createCourse')}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={lang === 'km' ? 'ចំណងជើង (អង់គ្លេស)' : 'Title (English)'}>
            <input
              required
              value={form.titleEn}
              onChange={(e) => setForm({ ...form, titleEn: e.target.value })}
              className="input"
            />
          </Field>
          <Field label={lang === 'km' ? 'ចំណងជើង (ខ្មែរ)' : 'Title (Khmer)'}>
            <input
              value={form.titleKm}
              onChange={(e) => setForm({ ...form, titleKm: e.target.value })}
              className="input"
            />
          </Field>
        </div>

        <Field label={lang === 'km' ? 'ការពិពណ៌នា (អង់គ្លេស)' : 'Description (English)'}>
          <textarea
            rows={2}
            value={form.descriptionEn}
            onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
            className="input resize-none"
          />
        </Field>
        <Field label={lang === 'km' ? 'ការពិពណ៌នា (ខ្មែរ)' : 'Description (Khmer)'}>
          <textarea
            rows={2}
            value={form.descriptionKm}
            onChange={(e) => setForm({ ...form, descriptionKm: e.target.value })}
            className="input resize-none"
          />
        </Field>

        <div className="grid grid-cols-3 gap-2.5">
          <Field label={lang === 'km' ? 'មុខវិជ្ជា' : 'Subject'}>
            <select
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value as SubjectSlug })}
              className="input"
            >
              {SUBJECTS.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {lang === 'km' ? s.nameKm : s.nameEn}
                </option>
              ))}
            </select>
          </Field>
          <Field label={lang === 'km' ? 'កម្រិតថ្នាក់' : 'Grade'}>
            <select
              value={form.gradeLevel}
              onChange={(e) => setForm({ ...form, gradeLevel: e.target.value })}
              className="input"
            >
              <option value="">{lang === 'km' ? 'ទូទៅ' : 'All'}</option>
              {[7, 8, 9, 10, 11, 12].map((g) => (
                <option key={g} value={g}>
                  {lang === 'km' ? `ថ្នាក់ទី ${g}` : `Grade ${g}`}
                </option>
              ))}
            </select>
          </Field>
          <Field label={lang === 'km' ? 'កម្រិត' : 'Level'}>
            <select
              value={form.level}
              onChange={(e) => setForm({ ...form, level: e.target.value as typeof form.level })}
              className="input"
            >
              <option value="Beginner">Beginner</option>
              <option value="Intermediate">Intermediate</option>
              <option value="Advanced">Advanced</option>
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={lang === 'km' ? 'ឈ្មោះគ្រូបង្រៀន' : 'Instructor Name'}>
            <input
              required
              value={form.teacherName}
              onChange={(e) => setForm({ ...form, teacherName: e.target.value })}
              className="input"
            />
          </Field>
          <Field label={lang === 'km' ? 'រូបភាពគម្រប (URL)' : 'Cover Image URL'}>
            <input
              value={form.coverUrl}
              onChange={(e) => setForm({ ...form, coverUrl: e.target.value })}
              placeholder="https://..."
              className="input"
            />
          </Field>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.isPremium}
            onChange={(e) => setForm({ ...form, isPremium: e.target.checked })}
            className="rounded"
          />
          {t('admin.resourceIsPremium')}
        </label>

        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline flex-1">
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn-primary flex-1">
            {t('common.save')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function ModalShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { lang } = useLang();
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-fade-in">
      <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative glass-strong rounded-2xl shadow-glass w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto animate-fade-in-up">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold">{title}</h3>
          <button onClick={onClose} className="btn-ghost !p-1.5" aria-label={lang === 'km' ? 'បិទ' : 'Close'}>
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="text-sm font-medium block mb-1.5">{label}</label>
      {children}
    </div>
  );
}

function EditUserModal({
  user,
  onClose,
  onSave,
}: {
  user: Profile;
  onClose: () => void;
  onSave: (u: Profile) => void;
}) {
  const { t, lang } = useLang();
  const [fullName, setFullName] = useState(user.full_name ?? '');
  const [plan, setPlan] = useState<'free' | 'pro'>(user.plan);
  const [role, setRole] = useState<Role>(user.role);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const { data, error: err } = await supabase
      .from('profiles')
      .update({ full_name: fullName.trim() || null, plan, role })
      .eq('id', user.id)
      .select()
      .maybeSingle();
    setSaving(false);
    if (err) {
      setError(err.message);
      return;
    }
    onSave((data as Profile) ?? { ...user, full_name: fullName.trim() || null, plan, role });
  }

  return (
    <ModalShell title={lang === 'km' ? 'កែប្រែព័ត៌មានអ្នកប្រើប្រាស់' : 'Edit User Profile'} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <Field label={t('common.name')}>
          <input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder={lang === 'km' ? 'ឈ្មោះពេញ' : 'Full name'}
            className="input"
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('admin.userPlan')}>
            <select
              value={plan}
              onChange={(e) => setPlan(e.target.value as 'free' | 'pro')}
              className="input"
            >
              <option value="free">{t('common.free')}</option>
              <option value="pro">{t('common.pro')}</option>
            </select>
          </Field>
          <Field label={t('admin.userRole')}>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="input"
            >
              <option value="user">{translateRoleLabel('user', lang)}</option>
              <option value="teacher">{translateRoleLabel('teacher', lang)}</option>
              <option value="admin">{translateRoleLabel('admin', lang)}</option>
            </select>
          </Field>
        </div>
        {error && <div className="text-sm text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-2">{error}</div>}
        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline flex-1">
            {t('common.cancel')}
          </button>
          <button type="submit" disabled={saving} className="btn-primary flex-1">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : t('common.save')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

const ADMIN_SUPABASE_SQL = `-- EDU Platform: LMS, Community, Admin Analytics & CMS SQL
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_role_check CHECK (role IN ('user', 'teacher', 'admin'));

CREATE OR REPLACE FUNCTION public.is_teacher_or_admin()
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('teacher', 'admin'));
$$;

INSERT INTO ai_tools (name, slug, description, icon, category, is_pro, usage_limit_free, price, rating, reviews_count)
VALUES
  ('AI Voice Report Summarizer', 'ai-voice-report', 'Record or upload voice audio to transcribe and summarize into clean structured reports.', 'Mic', 'Audio', false, 10, 0, 4.9, 145),
  ('4x6 AI Photo Studio', 'photo-studio', 'Create 4x6 ID photos with AI background removal, outfits, eyeglasses, and print sheets.', 'Camera', 'Photo', false, 5, 0, 4.9, 290)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS edu_user_memories (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool_slug text NOT NULL,
  messages jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, tool_slug)
);
ALTER TABLE edu_user_memories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "edu_user_memories_select_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_select_own" ON edu_user_memories FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "edu_user_memories_insert_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_insert_own" ON edu_user_memories FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "edu_user_memories_update_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_update_own" ON edu_user_memories FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "edu_user_memories_delete_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_delete_own" ON edu_user_memories FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS edu_courses (
  id text PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  subject text NOT NULL,
  grade_level integer,
  level text NOT NULL DEFAULT 'Beginner' CHECK (level IN ('Beginner', 'Intermediate', 'Advanced')),
  title_en text NOT NULL,
  title_km text NOT NULL,
  description_en text NOT NULL DEFAULT '',
  description_km text NOT NULL DEFAULT '',
  cover_url text,
  teacher_id text NOT NULL,
  teacher_name text NOT NULL,
  is_premium boolean NOT NULL DEFAULT false,
  featured boolean NOT NULL DEFAULT false,
  rating numeric NOT NULL DEFAULT 5.0,
  enrolled_count integer NOT NULL DEFAULT 0,
  lessons jsonb NOT NULL DEFAULT '[]'::jsonb,
  quiz jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE edu_courses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "edu_courses_read" ON edu_courses;
CREATE POLICY "edu_courses_read" ON edu_courses FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "edu_courses_write_insert" ON edu_courses;
CREATE POLICY "edu_courses_write_insert" ON edu_courses FOR INSERT TO authenticated WITH CHECK (public.is_teacher_or_admin());
DROP POLICY IF EXISTS "edu_courses_write_update" ON edu_courses;
CREATE POLICY "edu_courses_write_update" ON edu_courses FOR UPDATE TO authenticated USING (public.is_admin() OR (public.is_teacher_or_admin() AND teacher_id = auth.uid()::text));
DROP POLICY IF EXISTS "edu_courses_write_delete" ON edu_courses;
CREATE POLICY "edu_courses_write_delete" ON edu_courses FOR DELETE TO authenticated USING (public.is_admin() OR (public.is_teacher_or_admin() AND teacher_id = auth.uid()::text));

CREATE TABLE IF NOT EXISTS edu_community_posts (
  id text PRIMARY KEY,
  author_id text NOT NULL,
  author_name text NOT NULL,
  author_role text NOT NULL DEFAULT 'user',
  type text NOT NULL DEFAULT 'question' CHECK (type IN ('question', 'knowledge', 'resource')),
  subject text NOT NULL DEFAULT 'general',
  title text NOT NULL,
  title_km text,
  content text NOT NULL,
  content_km text,
  likes jsonb NOT NULL DEFAULT '[]'::jsonb,
  saved_by jsonb NOT NULL DEFAULT '[]'::jsonb,
  comments jsonb NOT NULL DEFAULT '[]'::jsonb,
  reports_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE edu_community_posts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "edu_community_posts_read" ON edu_community_posts;
CREATE POLICY "edu_community_posts_read" ON edu_community_posts FOR SELECT TO anon, authenticated USING (status = 'active' OR public.is_admin() OR author_id = auth.uid()::text);
DROP POLICY IF EXISTS "edu_community_posts_insert" ON edu_community_posts;
CREATE POLICY "edu_community_posts_insert" ON edu_community_posts FOR INSERT TO authenticated WITH CHECK (auth.uid()::text = author_id OR public.is_admin());
DROP POLICY IF EXISTS "edu_community_posts_update" ON edu_community_posts;
CREATE POLICY "edu_community_posts_update" ON edu_community_posts FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "edu_community_posts_delete" ON edu_community_posts;
CREATE POLICY "edu_community_posts_delete" ON edu_community_posts FOR DELETE TO authenticated USING (public.is_admin() OR author_id = auth.uid()::text);

DROP POLICY IF EXISTS "usage_logs_admin_select" ON usage_logs;
CREATE POLICY "usage_logs_admin_select" ON usage_logs FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS "purchases_admin_select" ON purchases;
CREATE POLICY "purchases_admin_select" ON purchases FOR SELECT TO authenticated USING (public.is_admin());

INSERT INTO site_content (section, key, value_en, value_km) VALUES
('banner', 'title', 'Learn with EDU. Grow Every Day.', 'រៀនជាមួយ EDU អភិវឌ្ឍជំនាញជារៀងរាល់ថ្ងៃ'),
('banner', 'subtitle', 'Smart AI Learning Platform for Students & Teachers', 'វេទិកាសិក្សា AI ដ៏ឆ្លាតវៃសម្រាប់សិស្ស និងគ្រូបង្រៀន'),
('footer', 'tagline', 'Smart AI education platform helping students study faster with bilingual tools, courses, and an interactive tutor.', 'វេទិកាអប់រំ AI ដ៏ឆ្លាតវៃ ជួយសិស្សរៀនលឿនជាងមុនជាមួយឧបករណ៍ វគ្គសិក្សា និងគ្រូជំនួយ AI ពីរភាសា។'),
('footer', 'rights', 'All rights reserved.', 'រក្សាសិទ្ធិគ្រប់យ៉ាង។'),
('footer', 'built', 'Built for Khmer & Global Learners', 'បង្កើតឡើងសម្រាប់អ្នកសិក្សាខ្មែរ និងសកល'),
('dashboard', 'welcome', 'Welcome back', 'សូមស្វាគមន៍ត្រឡប់មកវិញ'),
('dashboard', 'noticeTitle', 'New Study Sprint Open', 'ដំណឹងថ្មី៖ វគ្គត្រៀមប្រឡងជាមួយ AI បានបើកហើយ'),
('dashboard', 'noticeBody', 'Try AI Math Solver, Voice Report, or Grade 12 courses right from your dashboard.', 'សាកល្បងដោះស្រាយលំហាត់គណិត សង្ខេបសំឡេង ឬរៀនមេរៀនថ្នាក់ទី១២ ដោយផ្ទាល់ពីផ្ទាំងរបស់អ្នក។'),
('dashboard', 'upgradeBanner', 'Unlock unlimited AI', 'ដោះសោការប្រើប្រាស់ AI ឥតដែនកំណត់'),
('dashboard', 'upgradeDesc', 'Upgrade to Pro for unlimited usage, premium tools, and priority support.', 'អាន់គ្រេតទៅ Pro ដើម្បីប្រើឧបករណ៍ AI ពិសេសទាំងអស់ និងគាំទ្រអាទិភាព។')
ON CONFLICT (section, key) DO NOTHING;`;
