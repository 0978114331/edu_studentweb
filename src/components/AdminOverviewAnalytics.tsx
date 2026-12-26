import { useCallback, useMemo, useState } from 'react';
import {
  Activity,
  Archive,
  BarChart3,
  Calendar,
  Crown,
  DollarSign,
  Flame,
  GraduationCap,
  Layers,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { AITool, Profile, Purchase, UsageLog } from '@/lib/supabase';
import type { CourseItem } from '@/lib/lmsEngine';
import {
  computeDailyAiToolInsights,
  computeSalesAndYearOverview,
  type AdminAnalyticsSummary,
  type MeteredUsageBreakdown,
  type MonthlyAnalyticsArchive,
} from '@/lib/adminAnalytics';
import { translateCategory, translateTool } from '@/lib/i18nCatalog';
import AdminAiNetworkGraph from '@/components/AdminAiNetworkGraph';

interface AdminOverviewAnalyticsProps {
  lang: 'en' | 'km';
  users: Profile[];
  tools: AITool[];
  courses: CourseItem[];
  allUsageLogs: UsageLog[];
  overviewLogs: UsageLog[];
  allPurchases: Purchase[];
  analytics: AdminAnalyticsSummary;
  meteredBreakdown: MeteredUsageBreakdown;
  selectedMonth: string;
  currentMonthKey: string;
  availableArchiveMonths: string[];
  monthlyArchives: MonthlyAnalyticsArchive[];
  onSelectMonth: (month: string) => void;
  onArchiveSelectedMonth: () => void;
}

const CHART_PALETTE = [
  '#2563eb',
  '#7c3aed',
  '#0ea5e9',
  '#ec4899',
  '#10b981',
  '#f59e0b',
  '#64748b',
] as const;

function buildSmoothSvgPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export default function AdminOverviewAnalytics({
  lang,
  users,
  tools,
  courses,
  allUsageLogs,
  overviewLogs,
  allPurchases,
  analytics,
  meteredBreakdown,
  selectedMonth,
  currentMonthKey,
  availableArchiveMonths,
  monthlyArchives,
  onSelectMonth,
  onArchiveSelectedMonth,
}: AdminOverviewAnalyticsProps) {
  const isKm = lang === 'km';
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [annualMetric, setAnnualMetric] = useState<'sales' | 'usage' | 'combined'>('combined');
  const [hoveredMonthIdx, setHoveredMonthIdx] = useState<number | null>(null);
  const [hoveredDayKey, setHoveredDayKey] = useState<string | null>(null);
  const [hoveredToolId, setHoveredToolId] = useState<string | null>(null);
  const [hoveredRadarIdx, setHoveredRadarIdx] = useState<number | null>(null);
  const [dailyWindow, setDailyWindow] = useState<7 | 14>(14);

  const activeMonthForSales =
    selectedMonth !== 'all' && /^\d{4}-\d{2}$/.test(selectedMonth)
      ? selectedMonth
      : currentMonthKey;

  const salesOverview = useMemo(
    () =>
      computeSalesAndYearOverview({
        purchases: allPurchases,
        usageLogs: allUsageLogs,
        year: selectedYear,
        activeMonthKey: activeMonthForSales,
      }),
    [allPurchases, allUsageLogs, selectedYear, activeMonthForSales]
  );

  const dailyAnchor = useMemo(() => {
    if (selectedMonth !== 'all' && selectedMonth !== currentMonthKey && /^\d{4}-\d{2}$/.test(selectedMonth)) {
      const [yStr, mStr] = selectedMonth.split('-');
      return {
        logs: overviewLogs,
        referenceDate: new Date(Number(yStr), Number(mStr), 0, 23, 59, 59),
      };
    }
    return {
      logs: allUsageLogs,
      referenceDate: new Date(),
    };
  }, [selectedMonth, currentMonthKey, overviewLogs, allUsageLogs]);

  // Daily AI insights reflect live daily activity (or archived month's final 7/14 days when inspecting an archive)
  const dailyInsights = useMemo(
    () =>
      computeDailyAiToolInsights({
        usageLogs: dailyAnchor.logs,
        tools,
        referenceDate: dailyAnchor.referenceDate,
        days: dailyWindow,
      }),
    [dailyAnchor, tools, dailyWindow]
  );

  // Period ranking matches the selected month or All Time filter
  const periodRanking = useMemo(
    () =>
      computeDailyAiToolInsights({
        usageLogs: overviewLogs,
        tools,
        referenceDate: dailyAnchor.referenceDate,
        days: dailyWindow,
      }).monthlyToolRanking,
    [overviewLogs, tools, dailyAnchor.referenceDate, dailyWindow]
  );

  const resolveToolName = useCallback(
    (toolId: string | null, fallbackName: string | null) => {
      if (!toolId && !fallbackName) return isKm ? 'គ្មានទិន្នន័យ' : 'No data';
      const found = tools.find((tl) => tl.id === toolId || tl.slug === toolId);
      if (found) return translateTool(found, lang).name;
      return fallbackName || toolId || (isKm ? 'គ្មានទិន្នន័យ' : 'No data');
    },
    [tools, lang, isKm]
  );

  const activeUserRate7d =
    users.length > 0 ? Math.min(100, Math.round((dailyInsights.activeUsersLast7Days / users.length) * 100)) : 0;

  // Determine active highlighted month on the 12-month chart
  const defaultFocusMonthIdx =
    salesOverview.peakMonth?.monthIndex ??
    (selectedYear === currentYear ? new Date().getMonth() : 11);
  const activeMonthPoint =
    salesOverview.monthlySeries[hoveredMonthIdx ?? defaultFocusMonthIdx] ??
    salesOverview.monthlySeries[0];

  // Radar vertices (up to 6 categories or fallback slots)
  const radarAxes = useMemo(() => {
    const base = analytics.topCategories.slice(0, 6).map((cat) => ({
      key: cat.category,
      label: translateCategory(cat.category, lang),
      count: cat.count,
      sharePercent: cat.sharePercent,
    }));
    const defaults = ['Study', 'Writing', 'Coding', 'Visual', 'Audio', 'General'];
    for (const d of defaults) {
      if (base.length >= 6) break;
      if (!base.some((x) => x.key.toLowerCase() === d.toLowerCase())) {
        base.push({
          key: d,
          label: translateCategory(d, lang),
          count: 0,
          sharePercent: 0,
        });
      }
    }
    return base.slice(0, 6);
  }, [analytics.topCategories, lang]);

  // Donut breakdown for Monthly AI Tools
  const donutSegments = useMemo(() => {
    const ranked = periodRanking;
    const top = ranked.slice(0, 6);
    const restCount = ranked.slice(6).reduce((s, r) => s + r.count, 0);
    const total = Math.max(
      1,
      ranked.reduce((s, r) => s + r.count, 0)
    );
    const items = top.map((item, idx) => ({
      id: item.toolId,
      label: resolveToolName(item.toolId, item.name),
      count: item.count,
      todayCount: item.todayCount,
      percent: Math.round((item.count / total) * 100),
      color: CHART_PALETTE[idx % CHART_PALETTE.length],
    }));
    if (restCount > 0) {
      items.push({
        id: 'other-tools',
        label: isKm ? 'ឧបករណ៍ផ្សេងទៀត' : 'Other AI Tools',
        count: restCount,
        todayCount: 0,
        percent: Math.max(1, Math.round((restCount / total) * 100)),
        color: CHART_PALETTE[6],
      });
    }
    return items;
  }, [periodRanking, isKm, resolveToolName]);

  return (
    <div data-testid="admin-overview-dashboard" className="space-y-6">
      {/* Top Bar: Period Filter, Annual Year Selector & Monthly Rollover */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className="grid place-items-center w-10 h-10 rounded-xl bg-brand-600 text-white shrink-0 shadow-xs">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                {isKm
                  ? 'ទិដ្ឋភាពទូទៅ ការវិភាគការលក់ និងការប្រើប្រាស់ AI'
                  : 'Executive Analytics · Sales & AI Usage Intelligence'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isKm
                  ? 'តាមដានចំណូលប្រចាំខែ-ប្រចាំឆ្នាំ អ្នកប្រើប្រាស់ Pro និងឧបករណ៍ AI ពេញនិយមប្រចាំថ្ងៃ។'
                  : 'Track monthly & annual sales, Pro member growth, active users, and daily top AI tools.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={isKm ? 'ជ្រើសរើសឆ្នាំសម្រាប់ក្រាហ្វ' : 'Select chart year'}
              data-testid="admin-year-select"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value) || currentYear)}
              className="input !w-auto !py-2 !px-3 text-xs font-bold min-h-[40px] tabular-nums"
            >
              {salesOverview.availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {isKm ? `ឆ្នាំ ${yr}` : `Year ${yr}`}
                </option>
              ))}
            </select>

            <select
              aria-label={isKm ? 'ជ្រើសរើសខែស្ថិតិ' : 'Select analytics month'}
              data-testid="admin-month-select"
              value={selectedMonth}
              onChange={(e) => {
                const val = e.target.value;
                onSelectMonth(val);
                if (/^\d{4}-\d{2}$/.test(val)) {
                  setSelectedYear(Number(val.slice(0, 4)));
                }
              }}
              className="input !w-auto !py-2 !px-3 text-xs font-semibold min-h-[40px]"
            >
              <option value={currentMonthKey}>
                {currentMonthKey} · {isKm ? 'ខែបច្ចុប្បន្ន' : 'Current Month'}
              </option>
              <option value="all">{isKm ? 'គ្រប់ពេលវេលា (All Time)' : 'All Time'}</option>
              {availableArchiveMonths
                .filter((m) => m !== currentMonthKey)
                .map((m) => (
                  <option key={m} value={m}>
                    {m} ({isKm ? 'បានរក្សាទុក' : 'Archived'})
                  </option>
                ))}
            </select>

            <button
              type="button"
              onClick={onArchiveSelectedMonth}
              className="btn-outline !py-2 !px-3 text-xs min-h-[40px] whitespace-nowrap shrink-0"
            >
              <Archive className="w-4 h-4 text-accent-500" />
              {isKm ? 'រក្សាទុកខែនេះ' : 'Archive Month'}
            </button>
          </div>
        </div>

        {monthlyArchives.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-3 mt-3 border-t border-slate-100 dark:border-slate-800">
            {monthlyArchives.slice(0, 6).map((arc) => (
              <button
                key={arc.monthKey}
                type="button"
                onClick={() => {
                  onSelectMonth(arc.monthKey);
                  if (/^\d{4}-/.test(arc.monthKey)) {
                    setSelectedYear(Number(arc.monthKey.slice(0, 4)));
                  }
                }}
                className={`shrink-0 rounded-xl border px-3 py-1.5 text-left transition ${
                  selectedMonth === arc.monthKey
                    ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/40'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900 hover:border-brand-300'
                }`}
              >
                <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                  {arc.monthKey}
                </div>
                <div className="text-xs font-extrabold tabular-nums text-slate-900 dark:text-slate-100">
                  {arc.totalUsage} {isKm ? 'ដង' : 'runs'} · ${arc.revenue.toFixed(0)}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Row 1: Coupler-style Colored KPI Matrix (Left) + Radial Progress Rings & Sales Balance Card (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* 2x3 High-Contrast Metric Cards */}
        <div className="xl:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-3.5">
          <div className="rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 p-4 text-white shadow-xs flex flex-col justify-between min-h-[116px]">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white/85">
              <span className="truncate">{isKm ? 'អ្នកប្រើ App សរុប' : 'Total App Users'}</span>
              <Users className="w-4 h-4 shrink-0 text-white/80" />
            </div>
            <div className="mt-2">
              <div className="text-2xl sm:text-3xl font-extrabold tabular-nums leading-none">
                {users.length.toLocaleString()}
              </div>
              <div className="mt-1.5 text-[11px] text-white/80 tabular-nums">
                {isKm
                  ? `ចូលប្រើថ្ងៃនេះ៖ ${dailyInsights.activeUsersToday} នាក់`
                  : `Active today: ${dailyInsights.activeUsersToday} users`}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-sky-600 to-blue-700 p-4 text-white shadow-xs flex flex-col justify-between min-h-[116px]">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white/85">
              <span className="truncate">{isKm ? 'អ្នកប្រើប្រាស់ Pro' : 'Pro Members'}</span>
              <Crown className="w-4 h-4 shrink-0 text-amber-300" />
            </div>
            <div className="mt-2">
              <div className="text-2xl sm:text-3xl font-extrabold tabular-nums leading-none">
                {analytics.proUsersCount.toLocaleString()}
              </div>
              <div className="mt-1.5 text-[11px] text-white/80 tabular-nums">
                {analytics.proRatePercent}% · {isKm ? `Free ${analytics.freeUsersCount}` : `${analytics.freeUsersCount} Free`}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-600 p-4 text-white shadow-xs flex flex-col justify-between min-h-[116px]">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white/85">
              <span className="truncate">{isKm ? 'ការលក់ខែនេះ' : 'Monthly Sales'}</span>
              <DollarSign className="w-4 h-4 shrink-0 text-white/80" />
            </div>
            <div className="mt-2">
              <div className="text-2xl sm:text-3xl font-extrabold tabular-nums leading-none">
                ${salesOverview.monthRevenue.toFixed(2)}
              </div>
              <div className="mt-1.5 text-[11px] text-white/90 tabular-nums">
                {isKm
                  ? `ថ្ងៃនេះ៖ $${salesOverview.todayRevenue.toFixed(2)} (${salesOverview.todayPurchasesCount})`
                  : `Today: $${salesOverview.todayRevenue.toFixed(2)} (${salesOverview.todayPurchasesCount})`}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-600 p-4 text-white shadow-xs flex flex-col justify-between min-h-[116px]">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white/85">
              <span className="truncate">{isKm ? 'ការប្រើ AI សរុប' : 'Total AI Runs'}</span>
              <Sparkles className="w-4 h-4 shrink-0 text-white/80" />
            </div>
            <div className="mt-2">
              <div className="text-2xl sm:text-3xl font-extrabold tabular-nums leading-none">
                {analytics.totalUsage.toLocaleString()}
              </div>
              <div className="mt-1.5 text-[11px] text-white/80 tabular-nums">
                {isKm ? `ថ្ងៃនេះ៖ ${analytics.usageToday} ដង` : `Today: ${analytics.usageToday} runs`}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-rose-500 to-pink-600 p-4 text-white shadow-xs flex flex-col justify-between min-h-[116px]">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white/85">
              <span className="truncate">{isKm ? 'AI ប្រើច្រើនថ្ងៃនេះ' : 'Top AI Today'}</span>
              <Flame className="w-4 h-4 shrink-0 text-amber-200" />
            </div>
            <div className="mt-2">
              <div className="text-base sm:text-lg font-extrabold leading-tight truncate">
                {dailyInsights.topToolToday
                  ? resolveToolName(dailyInsights.topToolToday.toolId, dailyInsights.topToolToday.name)
                  : analytics.mostReachedTool
                    ? resolveToolName(analytics.mostReachedTool.toolId, analytics.mostReachedTool.name)
                    : isKm
                      ? 'មិនទាន់មាន'
                      : 'No runs'}
              </div>
              <div className="mt-1.5 text-[11px] text-white/85 tabular-nums">
                {dailyInsights.topToolToday
                  ? isKm
                    ? `${dailyInsights.topToolToday.count} ដងថ្ងៃនេះ`
                    : `${dailyInsights.topToolToday.count} runs today`
                  : analytics.mostReachedTool
                    ? isKm
                      ? `${analytics.mostReachedTool.count} ដងសរុប (${analytics.mostReachedTool.sharePercent}%)`
                      : `${analytics.mostReachedTool.count} total (${analytics.mostReachedTool.sharePercent}%)`
                    : isKm
                      ? 'រង់ចាំទិន្នន័យថ្ងៃនេះ'
                      : 'Waiting for activity'}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-purple-600 to-fuchsia-600 p-4 text-white shadow-xs flex flex-col justify-between min-h-[116px]">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white/85">
              <span className="truncate">{isKm ? 'ចំណូលប្រចាំឆ្នាំ' : 'Annual Revenue'}</span>
              <TrendingUp className="w-4 h-4 shrink-0 text-white/80" />
            </div>
            <div className="mt-2">
              <div className="text-2xl sm:text-3xl font-extrabold tabular-nums leading-none">
                ${salesOverview.yearRevenue.toFixed(2)}
              </div>
              <div className="mt-1.5 text-[11px] text-white/85 tabular-nums">
                {salesOverview.year} · {salesOverview.yearPurchasesCount}{' '}
                {isKm ? 'ការបញ្ជាទិញ' : 'orders'}
              </div>
            </div>
          </div>
        </div>

        {/* Radial Progress Rings + 7d Engagement Pulse (Image 2 Top Row Inspiration) */}
        <div className="xl:col-span-5 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {isKm ? 'សូចនាករប្រតិបត្តិការសំខាន់ៗ' : 'Platform Health & Adoption Rings'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isKm ? 'សមាមាត្រពិតនៃសមាជិក Pro អ្នកប្រើសកម្ម និង AI គិតថ្លៃ' : 'Live Pro rate, active user ratio, and metered AI share'}
              </p>
            </div>
            <span className="text-xs font-bold text-brand-600 dark:text-brand-400 tabular-nums">
              {courses.length} {isKm ? 'វគ្គសិក្សា' : 'Courses'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {[
              {
                label: isKm ? 'សមាជិក Pro' : 'Pro Rate',
                sub: `${analytics.proUsersCount}/${users.length}`,
                percent: analytics.proRatePercent,
                stroke: '#7c3aed',
              },
              {
                label: isKm ? 'ចូលប្រើ ៧ ថ្ងៃ' : '7d Active',
                sub: `${dailyInsights.activeUsersLast7Days} ${isKm ? 'នាក់' : 'users'}`,
                percent: activeUserRate7d,
                stroke: '#0ea5e9',
              },
              {
                label: isKm ? 'AI គិតថ្លៃ' : 'Metered AI',
                sub: `${meteredBreakdown.totalMeteredRuns} ${isKm ? 'ដង' : 'runs'}`,
                percent: meteredBreakdown.meteredSharePercent,
                stroke: '#ec4899',
              },
            ].map((ring) => {
              const radius = 28;
              const circumference = 2 * Math.PI * radius;
              const clamped = Math.max(0, Math.min(100, ring.percent));
              const offset = circumference - (clamped / 100) * circumference;
              return (
                <div
                  key={ring.label}
                  className="flex flex-col items-center text-center rounded-xl border border-slate-100 dark:border-slate-800/90 bg-slate-50/70 dark:bg-slate-950/50 p-3"
                >
                  <div className="relative w-16 h-16 grid place-items-center">
                    <svg className="w-16 h-16 -rotate-90" viewBox="0 0 68 68">
                      <circle
                        cx="34"
                        cy="34"
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="6"
                        className="text-slate-200 dark:text-slate-800"
                      />
                      <circle
                        cx="34"
                        cy="34"
                        r={radius}
                        fill="none"
                        stroke={ring.stroke}
                        strokeWidth="6"
                        strokeLinecap="round"
                        strokeDasharray={circumference}
                        strokeDashoffset={offset}
                      />
                    </svg>
                    <span className="absolute text-xs font-extrabold tabular-nums text-slate-900 dark:text-white">
                      {ring.percent}%
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 truncate w-full">
                    {ring.label}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {ring.sub}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div>
              <div className="text-slate-400 text-[11px]">4x6 Studio</div>
              <div className="font-extrabold tabular-nums text-slate-900 dark:text-white">
                {meteredBreakdown.photoStudioRuns} {isKm ? 'ដង' : 'runs'}
              </div>
            </div>
            <div>
              <div className="text-slate-400 text-[11px]">{isKm ? 'បង្កើតរូបភាព' : 'Image Gen'}</div>
              <div className="font-extrabold tabular-nums text-slate-900 dark:text-white">
                {meteredBreakdown.imageGenRuns} {isKm ? 'ដង' : 'runs'}
              </div>
            </div>
            <div>
              <div className="text-slate-400 text-[11px]">{isKm ? 'សំឡេង AI' : 'Voice Report'}</div>
              <div className="font-extrabold tabular-nums text-slate-900 dark:text-white">
                {meteredBreakdown.voiceReportRuns} {isKm ? 'ដង' : 'runs'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Radar Category Distribution + Monthly/Annual Sales & AI Usage Smooth Curve (Image 2 Center Showcase) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Hexagon Satellite Radar Chart (Category Strength + Orbital Motion + Interactive Hover) */}
        <div
          data-testid="ai-category-radar-card"
          className="lg:col-span-4 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-brand-500" />
                {isKm ? 'តុល្យភាពប្រភេទ AI' : 'AI Category Radar'}
              </h3>
              <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                {analytics.totalUsage} {isKm ? 'ដង' : 'runs'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isKm
                ? 'ដាក់ Mouse លើចំណុចផ្កាយរណបដើម្បីមើលសញ្ញាប្រើប្រាស់លម្អិត'
                : 'Hover any orbital node or category to inspect live signal share'}
            </p>
          </div>

          <div className="my-2 flex flex-col items-center justify-center">
            {(() => {
              const cx = 135;
              const cy = 115;
              const maxR = 72;
              const maxCount = Math.max(1, ...radarAxes.map((a) => a.count));
              const ringScales = [0.25, 0.5, 0.75, 1];
              const angleOf = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / radarAxes.length;
              const ptAt = (i: number, ratio: number) => ({
                x: cx + Math.cos(angleOf(i)) * maxR * ratio,
                y: cy + Math.sin(angleOf(i)) * maxR * ratio,
              });
              const dataPoints = radarAxes.map((a, i) =>
                ptAt(i, a.count > 0 ? Math.max(0.2, a.count / maxCount) : 0.14)
              );
              const dataPoly = dataPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
              const activeRadar =
                hoveredRadarIdx !== null && radarAxes[hoveredRadarIdx]
                  ? { idx: hoveredRadarIdx, axis: radarAxes[hoveredRadarIdx], pt: dataPoints[hoveredRadarIdx] }
                  : null;

              return (
                <>
                  <svg viewBox="0 0 270 230" className="w-full max-w-[270px] h-auto select-none overflow-visible">
                    <defs>
                      <linearGradient id="eduRadarFill" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.52" />
                        <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.52" />
                      </linearGradient>
                      <linearGradient id="eduRadarSweep" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.34" />
                        <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0" />
                      </linearGradient>
                    </defs>

                    {/* Outer orbital satellite ring track */}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={maxR + 10}
                      fill="none"
                      stroke="rgba(56,189,248,0.22)"
                      strokeWidth="1"
                      strokeDasharray="3 5"
                    />

                    {/* Rotating Radar Sweep Wedge + Orbiting Satellites */}
                    <g
                      style={{ transformOrigin: `${cx}px ${cy}px` }}
                      className="animate-edu-orbit-slow pointer-events-none"
                    >
                      <path
                        d={`M ${cx} ${cy} L ${cx} ${cy - maxR} A ${maxR} ${maxR} 0 0 1 ${cx + maxR * 0.72} ${cy - maxR * 0.69} Z`}
                        fill="url(#eduRadarSweep)"
                      />
                      <circle cx={cx} cy={cy - (maxR + 10)} r="3.2" fill="#22d3ee" />
                      <circle cx={cx + maxR + 10} cy={cy} r="2.2" fill="#a855f7" opacity="0.8" />
                    </g>

                    {/* Counter-orbiting inner satellite beacon */}
                    <g
                      style={{ transformOrigin: `${cx}px ${cy}px` }}
                      className="animate-edu-orbit-reverse pointer-events-none"
                    >
                      <circle cx={cx} cy={cy + maxR * 0.56} r="2.4" fill="#34d399" opacity="0.85" />
                    </g>

                    {/* Concentric hexagon rings */}
                    {ringScales.map((s) => {
                      const pts = radarAxes
                        .map((_, i) => {
                          const p = ptAt(i, s);
                          return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                        })
                        .join(' ');
                      return (
                        <polygon
                          key={s}
                          points={pts}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1"
                          className="text-slate-200 dark:text-slate-800"
                        />
                      );
                    })}

                    {/* Radial spokes */}
                    {radarAxes.map((_, i) => {
                      const outer = ptAt(i, 1);
                      const isSpokeActive = hoveredRadarIdx === i;
                      return (
                        <line
                          key={`axis-${i}`}
                          x1={cx}
                          y1={cy}
                          x2={outer.x}
                          y2={outer.y}
                          stroke={isSpokeActive ? '#22d3ee' : 'currentColor'}
                          strokeWidth={isSpokeActive ? '1.8' : '1'}
                          className={isSpokeActive ? '' : 'text-slate-200 dark:text-slate-800'}
                        />
                      );
                    })}

                    {/* Signal Polygon */}
                    <polygon
                      points={dataPoly}
                      fill="url(#eduRadarFill)"
                      stroke="#38bdf8"
                      strokeWidth="2"
                      className="transition-all duration-300"
                    />

                    {/* Interactive Vertex Satellites */}
                    {dataPoints.map((p, idx) => {
                      const axis = radarAxes[idx];
                      const isVertexActive = hoveredRadarIdx === idx;
                      return (
                        <g
                          key={`dot-${idx}`}
                          className="cursor-pointer focus:outline-none"
                          tabIndex={0}
                          role="button"
                          aria-label={`${axis.label}: ${axis.count} (${axis.sharePercent}%)`}
                          onMouseEnter={() => setHoveredRadarIdx(idx)}
                          onMouseLeave={() => setHoveredRadarIdx((curr) => (curr === idx ? null : curr))}
                          onFocus={() => setHoveredRadarIdx(idx)}
                          onBlur={() => setHoveredRadarIdx((curr) => (curr === idx ? null : curr))}
                          onClick={() => setHoveredRadarIdx((curr) => (curr === idx ? null : idx))}
                        >
                          <circle cx={p.x} cy={p.y} r="12" fill="transparent" />
                          {isVertexActive && (
                            <circle
                              cx={p.x}
                              cy={p.y}
                              r="9"
                              fill="#22d3ee"
                              fillOpacity="0.28"
                              style={{ transformOrigin: `${p.x}px ${p.y}px` }}
                              className="animate-edu-radar-beacon"
                            />
                          )}
                          <circle
                            cx={p.x}
                            cy={p.y}
                            r={isVertexActive ? '5.2' : '3.6'}
                            fill={isVertexActive ? '#06b6d4' : '#7c3aed'}
                            stroke="#ffffff"
                            strokeWidth="1.6"
                          />
                        </g>
                      );
                    })}

                    {/* Vertex Labels */}
                    {radarAxes.map((axis, i) => {
                      const labelPt = ptAt(i, 1.24);
                      const anchor =
                        Math.abs(labelPt.x - cx) < 10
                          ? 'middle'
                          : labelPt.x > cx
                            ? 'start'
                            : 'end';
                      const shortLabel =
                        axis.label.length > 13 ? `${axis.label.slice(0, 12)}…` : axis.label;
                      const isLabelActive = hoveredRadarIdx === i;
                      return (
                        <text
                          key={axis.key}
                          x={labelPt.x}
                          y={labelPt.y + 3}
                          textAnchor={anchor}
                          onMouseEnter={() => setHoveredRadarIdx(i)}
                          onMouseLeave={() => setHoveredRadarIdx((curr) => (curr === i ? null : curr))}
                          className={`cursor-pointer text-[10px] transition-colors ${
                            isLabelActive
                              ? 'fill-cyan-600 dark:fill-cyan-300 font-extrabold'
                              : 'fill-slate-600 dark:fill-slate-300 font-semibold'
                          }`}
                        >
                          {shortLabel}
                        </text>
                      );
                    })}
                  </svg>

                  {/* Telemetry Callout Bar */}
                  <div
                    data-testid="radar-hover-callout"
                    className={`mt-1 w-full rounded-lg px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2 transition ${
                      activeRadar
                        ? 'bg-cyan-50 dark:bg-cyan-950/40 border border-cyan-200 dark:border-cyan-500/30 text-cyan-900 dark:text-cyan-100 font-bold'
                        : 'bg-slate-50 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {activeRadar ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <span className="w-2 h-2 rounded-full bg-cyan-500 animate-ping" />
                          {activeRadar.axis.label}
                        </span>
                        <span className="font-mono tabular-nums shrink-0">
                          {activeRadar.axis.count} {isKm ? 'ដង' : 'runs'} · {activeRadar.axis.sharePercent}%
                        </span>
                      </>
                    ) : (
                      <>
                        <span>{isKm ? 'សញ្ញាផ្កាយរណបសកម្ម' : 'Satellite radar active'}</span>
                        <span className="font-mono tabular-nums">
                          {radarAxes[0]?.label}: {radarAxes[0]?.count ?? 0}
                        </span>
                      </>
                    )}
                  </div>
                </>
              );
            })()}
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
            {radarAxes.slice(0, 4).map((axis, idx) => (
              <button
                key={axis.key}
                type="button"
                onMouseEnter={() => setHoveredRadarIdx(idx)}
                onMouseLeave={() => setHoveredRadarIdx((curr) => (curr === idx ? null : curr))}
                onFocus={() => setHoveredRadarIdx(idx)}
                onBlur={() => setHoveredRadarIdx((curr) => (curr === idx ? null : curr))}
                className={`flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-left transition ${
                  hoveredRadarIdx === idx
                    ? 'bg-cyan-50 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-200'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <span className="truncate text-slate-600 dark:text-slate-300">{axis.label}</span>
                <span className="font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
                  {axis.count}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* 12-Month Sales & AI Usage Smooth Area + Peak Column Chart */}
        <div
          data-testid="admin-annual-sales-chart"
          className="lg:col-span-8 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 flex flex-col justify-between gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-brand-500" />
                {isKm
                  ? `ក្រាហ្វការលក់ និងការប្រើប្រាស់ AI ប្រចាំឆ្នាំ ${salesOverview.year}`
                  : `${salesOverview.year} Monthly Sales & AI Usage`}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isKm
                  ? 'ចុច ឬដាក់ Mouse លើខែណាមួយដើម្បីមើលចំណូលលក់ ចំនួនការទិញ និងការប្រើ AI សរុប។'
                  : 'Hover or tap any month to inspect completed sales revenue, orders, and AI usage runs.'}
              </p>
            </div>

            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
              {(
                [
                  { key: 'combined', km: 'ទាំងពីរ', en: 'Combined' },
                  { key: 'sales', km: 'ការលក់ ($)', en: 'Sales ($)' },
                  { key: 'usage', km: 'ការប្រើ AI', en: 'AI Runs' },
                ] as const
              ).map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setAnnualMetric(m.key)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold transition whitespace-nowrap ${
                    annualMetric === m.key
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {isKm ? m.km : m.en}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-center">
            {/* SVG 12-Month Smooth Area + Highlighted Month Column */}
            <div className="xl:col-span-9">
              {(() => {
                const W = 660;
                const H = 220;
                const padL = 44;
                const padR = 16;
                const padT = 22;
                const padB = 28;
                const chartW = W - padL - padR;
                const chartH = H - padT - padB;

                const maxRev = Math.max(10, ...salesOverview.monthlySeries.map((m) => m.revenue));
                const maxUsage = Math.max(10, ...salesOverview.monthlySeries.map((m) => m.usageCount));

                const revPoints = salesOverview.monthlySeries.map((m, idx) => {
                  const x = padL + (idx / 11) * chartW;
                  const y = padT + chartH - (m.revenue / maxRev) * chartH;
                  return { x, y, m };
                });

                const usagePoints = salesOverview.monthlySeries.map((m, idx) => {
                  const x = padL + (idx / 11) * chartW;
                  const y = padT + chartH - (m.usageCount / maxUsage) * chartH;
                  return { x, y, m };
                });

                const primaryPoints = annualMetric === 'usage' ? usagePoints : revPoints;
                const primaryLine = buildSmoothSvgPath(primaryPoints);
                const primaryArea = `${primaryLine} L ${primaryPoints[11].x.toFixed(1)} ${(padT + chartH).toFixed(1)} L ${primaryPoints[0].x.toFixed(1)} ${(padT + chartH).toFixed(1)} Z`;
                const secondaryLine =
                  annualMetric === 'combined' ? buildSmoothSvgPath(usagePoints) : '';

                const focusedIdx = hoveredMonthIdx ?? defaultFocusMonthIdx;
                const focusedPt = primaryPoints[focusedIdx] ?? primaryPoints[0];

                return (
                  <div className="relative rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-2 sm:p-3">
                    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none">
                      <defs>
                        <linearGradient id="eduSalesAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                          <stop offset="0%" stopColor="#a855f7" stopOpacity="0.48" />
                          <stop offset="65%" stopColor="#38bdf8" stopOpacity="0.18" />
                          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
                        </linearGradient>
                        <linearGradient id="eduFocusBarGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                          <stop offset="0%" stopColor="#e11d48" stopOpacity="0.88" />
                          <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.22" />
                        </linearGradient>
                      </defs>

                      {/* Horizontal gridlines */}
                      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                        const y = padT + chartH * (1 - t);
                        const tickVal =
                          annualMetric === 'usage'
                            ? Math.round(maxUsage * t)
                            : `$${Math.round(maxRev * t)}`;
                        return (
                          <g key={`grid-${t}`}>
                            <line
                              x1={padL}
                              y1={y}
                              x2={W - padR}
                              y2={y}
                              stroke="currentColor"
                              strokeDasharray="3 3"
                              strokeWidth="1"
                              className="text-slate-200 dark:text-slate-800"
                            />
                            <text
                              x={padL - 8}
                              y={y + 3}
                              textAnchor="end"
                              className="fill-slate-400 text-[9.5px] font-mono tabular-nums"
                            >
                              {tickVal}
                            </text>
                          </g>
                        );
                      })}

                      {/* Subtle monthly column bars + highlighted active column (Image 2 signature bar) */}
                      {salesOverview.monthlySeries.map((pt, idx) => {
                        const cx = padL + (idx / 11) * chartW;
                        const isFocused = idx === focusedIdx;
                        const barH =
                          annualMetric === 'usage'
                            ? (pt.usageCount / maxUsage) * chartH
                            : (pt.revenue / maxRev) * chartH;
                        const colHeight = isFocused ? Math.max(barH, chartH * 0.85) : barH;
                        return (
                          <g
                            key={pt.monthKey}
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredMonthIdx(idx)}
                            onMouseLeave={() => setHoveredMonthIdx(null)}
                            onClick={() => setHoveredMonthIdx(idx)}
                          >
                            <rect
                              x={cx - 18}
                              y={padT}
                              width={36}
                              height={chartH}
                              fill="transparent"
                            />
                            <rect
                              x={cx - 13}
                              y={padT + chartH - colHeight}
                              width={26}
                              height={Math.max(2, colHeight)}
                              rx={6}
                              fill={isFocused ? 'url(#eduFocusBarGrad)' : 'rgba(148,163,184,0.14)'}
                            />
                            <text
                              x={cx}
                              y={H - 8}
                              textAnchor="middle"
                              className={`text-[10px] font-semibold ${
                                isFocused
                                  ? 'fill-brand-600 dark:fill-brand-400 font-extrabold'
                                  : 'fill-slate-500 dark:fill-slate-400'
                              }`}
                            >
                              {isKm ? pt.labelKm : pt.labelEn}
                            </text>
                          </g>
                        );
                      })}

                      {/* Area + Smooth Curves */}
                      <path d={primaryArea} fill="url(#eduSalesAreaGrad)" className="pointer-events-none" />
                      {secondaryLine && (
                        <path
                          d={secondaryLine}
                          fill="none"
                          stroke="#ec4899"
                          strokeWidth="2"
                          strokeDasharray="4 3"
                          className="pointer-events-none opacity-85"
                        />
                      )}
                      <path
                        d={primaryLine}
                        fill="none"
                        stroke="#0ea5e9"
                        strokeWidth="2.8"
                        strokeLinecap="round"
                        className="pointer-events-none"
                      />

                      {/* Focused point callout */}
                      <circle
                        cx={focusedPt.x}
                        cy={focusedPt.y}
                        r={5}
                        fill="#ffffff"
                        stroke="#0ea5e9"
                        strokeWidth="2.8"
                        className="pointer-events-none"
                      />
                      <g
                        transform={`translate(${Math.min(W - 64, Math.max(padL + 36, focusedPt.x))}, ${Math.max(16, focusedPt.y - 14)})`}
                        className="pointer-events-none"
                      >
                        <rect x={-34} y={-11} width={68} height={20} rx={6} fill="#0f172a" />
                        <text
                          x={0}
                          y={2.5}
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize="10"
                          fontWeight="700"
                        >
                          {annualMetric === 'usage'
                            ? `${focusedPt.m.usageCount} ${isKm ? 'ដង' : 'runs'}`
                            : `$${focusedPt.m.revenue.toFixed(0)}`}
                        </text>
                      </g>
                    </svg>

                    {annualMetric === 'combined' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <div className="flex items-center gap-4">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                            <span className="w-3 h-0.5 bg-sky-500 inline-block rounded" />
                            {isKm ? 'ចំណូលលក់ ($)' : 'Sales Revenue ($)'}
                          </span>
                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                            <span className="w-3 h-0.5 border-t-2 border-dashed border-pink-500 inline-block" />
                            {isKm ? 'ចំនួនប្រើ AI' : 'AI Usage Runs'}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums">
                          {activeMonthPoint.monthKey} · ${activeMonthPoint.revenue.toFixed(2)} ·{' '}
                          {activeMonthPoint.usageCount} {isKm ? 'ដង' : 'runs'}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Right-hand Sales Balance Summary Strip (Image 2 Right Sidebar Panel) */}
            <div className="xl:col-span-3 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3.5">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                  {isKm ? `ចំណូលសរុបឆ្នាំ ${salesOverview.year}` : `${salesOverview.year} Annual Sales`}
                </div>
                <div className="text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white mt-0.5">
                  ${salesOverview.yearRevenue.toFixed(2)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {salesOverview.yearPurchasesCount} {isKm ? 'វិក្កយបត្របានទូទាត់' : 'completed orders'}
                </div>
              </div>

              <div className="grid grid-cols-3 xl:grid-cols-1 gap-2.5 pt-2.5 border-t border-slate-200/80 dark:border-slate-800">
                <div>
                  <div className="text-[11px] text-slate-400">
                    {isKm ? 'ចំណូលថ្ងៃនេះ' : "Today's Revenue"}
                  </div>
                  <div className="text-sm font-extrabold tabular-nums text-cyan-600 dark:text-cyan-400">
                    ${salesOverview.todayRevenue.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">
                    {isKm ? `ខែ ${salesOverview.monthKey}` : `Month (${salesOverview.monthKey})`}
                  </div>
                  <div className="text-sm font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">
                    ${salesOverview.monthRevenue.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">
                    {isKm ? 'សរុបគ្រប់ពេល' : 'All-Time Revenue'}
                  </div>
                  <div className="text-sm font-extrabold tabular-nums text-brand-600 dark:text-brand-400">
                    ${salesOverview.allTimeRevenue.toFixed(2)}
                  </div>
                </div>
              </div>

              {activeMonthPoint && (
                <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 text-xs space-y-1">
                  <div className="font-bold text-slate-800 dark:text-slate-200">
                    {isKm ? activeMonthPoint.labelKm : activeMonthPoint.labelEn} {salesOverview.year}
                  </div>
                  <div className="flex justify-between text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>{isKm ? 'ការលក់៖' : 'Sales:'}</span>
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      ${activeMonthPoint.revenue.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>{isKm ? 'ប្រើ AI៖' : 'AI Runs:'}</span>
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {activeMonthPoint.usageCount}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>{isKm ? 'អ្នកប្រើសកម្ម៖' : 'Active Users:'}</span>
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {activeMonthPoint.activeUsersCount}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Row 3: Daily AI Usage + Which AI Used Most Per Day (Left) & Monthly AI Tool Share Donut + Ranked List (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Coupler-style Strip + Daily Bar Chart + Daily Top Tool Log */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden flex flex-col">
          {/* Colored Inline Telemetry Strip (Image 1 Channel Card Header Style) */}
          <div className="bg-gradient-to-r from-brand-700 via-brand-600 to-indigo-600 px-5 py-3 text-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-sm flex items-center gap-2">
                <Activity className="w-4 h-4 text-sky-200" />
                {isKm ? 'ការវិភាគការប្រើប្រាស់ AI ប្រចាំថ្ងៃ' : 'Daily AI Usage & Top Tool Analysis'}
              </div>
              <div className="inline-flex items-center gap-1 rounded-lg bg-white/15 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setDailyWindow(7)}
                  className={`rounded-md px-2 py-0.5 font-bold transition ${
                    dailyWindow === 7 ? 'bg-white text-brand-700' : 'text-white/85 hover:text-white'
                  }`}
                >
                  7D
                </button>
                <button
                  type="button"
                  onClick={() => setDailyWindow(14)}
                  className={`rounded-md px-2 py-0.5 font-bold transition ${
                    dailyWindow === 14 ? 'bg-white text-brand-700' : 'text-white/85 hover:text-white'
                  }`}
                >
                  14D
                </button>
              </div>
            </div>
            <div className="mt-2.5 grid grid-cols-4 gap-2 text-xs tabular-nums border-t border-white/15 pt-2">
              <div>
                <div className="text-[10px] uppercase text-white/70">{isKm ? 'ថ្ងៃនេះ' : 'Today'}</div>
                <div className="font-extrabold">{analytics.usageToday}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-white/70">{isKm ? '៧ ថ្ងៃ' : 'Last 7d'}</div>
                <div className="font-extrabold">{analytics.usageLast7Days}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-white/70">
                  {isKm ? 'អ្នកចូលប្រើថ្ងៃនេះ' : 'Active Today'}
                </div>
                <div className="font-extrabold">{dailyInsights.activeUsersToday}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-white/70">
                  {isKm ? 'AI នាំមុខថ្ងៃនេះ' : 'Top Today'}
                </div>
                <div className="font-extrabold truncate">
                  {dailyInsights.topToolToday
                    ? resolveToolName(dailyInsights.topToolToday.toolId, dailyInsights.topToolToday.name)
                    : '—'}
                </div>
              </div>
            </div>
          </div>

          <div className="p-5 flex-1 flex flex-col gap-4">
            {/* Hover tooltip header */}
            <div className="flex items-center justify-between gap-2 min-h-[24px]">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {isKm
                  ? `និន្នាការប្រចាំថ្ងៃ (${dailyWindow} ថ្ងៃចុងក្រោយ)`
                  : `Daily activity (${dailyWindow}-day window)`}
              </span>
              {hoveredDayKey &&
                (() => {
                  const pt = dailyInsights.dailyChronological.find((d) => d.dateKey === hoveredDayKey);
                  if (!pt) return null;
                  return (
                    <div
                      data-testid="daily-chart-tooltip"
                      className="rounded-lg bg-slate-900 dark:bg-slate-800 text-white px-2.5 py-1 text-xs font-bold tabular-nums shadow-xs shrink-0"
                    >
                      {pt.dateKey} · {pt.totalRuns} {isKm ? 'ដង' : 'runs'} ·{' '}
                      {pt.topToolId
                        ? resolveToolName(pt.topToolId, pt.topToolName)
                        : isKm
                          ? 'គ្មាន'
                          : 'None'}
                    </div>
                  );
                })()}
            </div>

            {/* Interactive Bar Graph */}
            {(() => {
              const rows = dailyInsights.dailyChronological;
              const maxDaily = Math.max(1, ...rows.map((d) => d.totalRuns));
              return (
                <div
                  className={`grid gap-1.5 sm:gap-2 items-end h-36 ${
                    dailyWindow === 7 ? 'grid-cols-7' : 'grid-cols-14'
                  }`}
                  style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}
                >
                  {rows.map((pt) => {
                    const heightPct =
                      pt.totalRuns > 0 ? Math.max(14, Math.round((pt.totalRuns / maxDaily) * 100)) : 6;
                    const isHovered = hoveredDayKey === pt.dateKey;
                    return (
                      <button
                        key={pt.dateKey}
                        type="button"
                        data-testid={`daily-bar-${pt.dateKey}`}
                        onMouseEnter={() => setHoveredDayKey(pt.dateKey)}
                        onMouseLeave={() =>
                          setHoveredDayKey((curr) => (curr === pt.dateKey ? null : curr))
                        }
                        onFocus={() => setHoveredDayKey(pt.dateKey)}
                        onBlur={() =>
                          setHoveredDayKey((curr) => (curr === pt.dateKey ? null : curr))
                        }
                        className={`flex flex-col items-center justify-end h-full gap-1 rounded-lg p-0.5 transition ${
                          isHovered ? 'bg-brand-50 dark:bg-brand-950/40' : ''
                        }`}
                      >
                        <span className="text-[10px] font-bold tabular-nums text-slate-600 dark:text-slate-300">
                          {pt.totalRuns}
                        </span>
                        <div className="w-full max-w-[26px] flex-1 flex items-end bg-slate-100 dark:bg-slate-800/70 rounded-md overflow-hidden p-0.5">
                          <div
                            className={`w-full rounded-sm transition-all duration-200 ${
                              pt.totalRuns > 0
                                ? isHovered
                                  ? 'bg-gradient-to-t from-brand-500 to-sky-400'
                                  : 'bg-gradient-to-t from-brand-600 to-indigo-500'
                                : 'bg-slate-200 dark:bg-slate-700'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className="text-[9.5px] font-medium text-slate-400 tabular-nums">
                          {pt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })()}

            {/* Day-by-Day Table: Which AI Tool Was Used Most Each Day */}
            <div>
              <div className="text-xs font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center justify-between">
                <span>
                  {isKm
                    ? 'AI ដែលប្រើច្រើនជាងគេតាមថ្ងៃនីមួយៗ'
                    : 'Most Used AI Tool Per Day'}
                </span>
                <span className="text-[11px] font-normal text-slate-400">
                  {isKm ? 'កាលបរិច្ឆេទ · អ្នកប្រើ · នាំមុខប្រចាំថ្ងៃ' : 'Date · Active Users · Daily Winner'}
                </span>
              </div>
              <div
                data-testid="daily-top-tool-table"
                className="max-h-[210px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800"
              >
                <table className="edu-excel-table text-xs">
                  <thead>
                    <tr>
                      <th>{isKm ? 'ថ្ងៃខែ' : 'Date'}</th>
                      <th className="text-right">{isKm ? 'អ្នកប្រើ' : 'Users'}</th>
                      <th className="text-right">{isKm ? 'សរុប/ថ្ងៃ' : 'Runs'}</th>
                      <th>{isKm ? 'AI ប្រើច្រើនជាងគេ' : 'Top AI Tool'}</th>
                      <th className="text-right">{isKm ? 'ចំនួន' : 'Top Runs'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyInsights.dailyLatestFirst.map((row) => (
                      <tr key={row.dateKey}>
                        <td className="font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                          {row.dateKey}
                        </td>
                        <td className="text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {row.uniqueUsers}
                        </td>
                        <td className="text-right font-bold tabular-nums text-slate-900 dark:text-white">
                          {row.totalRuns}
                        </td>
                        <td className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[180px]">
                          {row.topToolId ? (
                            resolveToolName(row.topToolId, row.topToolName)
                          ) : (
                            <span className="text-slate-400 font-normal">—</span>
                          )}
                        </td>
                        <td className="text-right font-mono tabular-nums text-brand-600 dark:text-brand-400 font-bold">
                          {row.topToolCount > 0
                            ? `${row.topToolCount} (${row.topToolSharePercent}%)`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Monthly AI Tool Donut Breakdown & Ranked Table (Image 2 Bottom-Right Donut Style) */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-accent-500" />
                {isKm ? 'សរុបប្រចាំខែតាមឧបករណ៍ AI' : 'Monthly AI Tool Distribution'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isKm
                  ? `ចំណែក និងចំនួនប្រើសរុប (${selectedMonth === 'all' ? 'គ្រប់ពេល' : selectedMonth})`
                  : `Share & monthly totals (${selectedMonth === 'all' ? 'All Time' : selectedMonth})`}
              </p>
            </div>
            {hoveredToolId &&
              (() => {
                const found = periodRanking.find((x) => x.toolId === hoveredToolId);
                if (!found) return null;
                return (
                  <div className="rounded-lg bg-slate-900 dark:bg-slate-800 text-white px-2.5 py-1 text-xs font-bold tabular-nums shrink-0">
                    {found.count} ({found.sharePercent}%)
                  </div>
                );
              })()}
          </div>

          {donutSegments.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              {isKm ? 'មិនទាន់មានទិន្នន័យការប្រើប្រាស់នៅឡើយទេ។' : 'No tool usage logs recorded yet.'}
            </div>
          ) : (
            <>
              {/* Donut Chart + Legend */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                <div className="sm:col-span-5 flex items-center justify-center">
                  {(() => {
                    const r = 52;
                    const c = 2 * Math.PI * r;
                    const totalCount = Math.max(
                      1,
                      donutSegments.reduce((s, seg) => s + seg.count, 0)
                    );
                    let cumulativeLen = 0;
                    return (
                      <div className="relative w-36 h-36 grid place-items-center">
                        <svg viewBox="0 0 140 140" className="w-36 h-36 -rotate-90">
                          <circle
                            cx="70"
                            cy="70"
                            r={r}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="22"
                            className="text-slate-100 dark:text-slate-800"
                          />
                          {donutSegments.map((seg) => {
                            const segLen = (seg.count / totalCount) * c;
                            const dashArray = `${segLen} ${c - segLen}`;
                            const dashOffset = -cumulativeLen;
                            cumulativeLen += segLen;
                            return (
                              <circle
                                key={seg.id}
                                cx="70"
                                cy="70"
                                r={r}
                                fill="none"
                                stroke={seg.color}
                                strokeWidth="22"
                                strokeDasharray={dashArray}
                                strokeDashoffset={dashOffset}
                                className="cursor-pointer transition-opacity hover:opacity-85"
                                onMouseEnter={() => setHoveredToolId(seg.id)}
                                onMouseLeave={() => setHoveredToolId(null)}
                              />
                            );
                          })}
                        </svg>
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                          <span className="text-lg font-extrabold tabular-nums text-slate-900 dark:text-white leading-none">
                            {analytics.totalUsage}
                          </span>
                          <span className="text-[10px] font-semibold text-slate-400 mt-0.5">
                            {isKm ? 'ដងសរុប' : 'Total'}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div className="sm:col-span-7 space-y-2 text-xs">
                  {donutSegments.map((seg) => (
                    <div
                      key={seg.id}
                      onMouseEnter={() => setHoveredToolId(seg.id)}
                      onMouseLeave={() => setHoveredToolId(null)}
                      className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: seg.color }}
                        />
                        <span className="truncate font-semibold text-slate-700 dark:text-slate-200">
                          {seg.label}
                        </span>
                      </div>
                      <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
                        {seg.count} ({seg.percent}%)
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Scrollable Ranked Monthly Breakdown with Today vs Month Runs */}
              <div className="max-h-[210px] overflow-y-auto pr-1 space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                {(() => {
                  const maxTool = Math.max(
                    1,
                    ...periodRanking.map((tl) => tl.count)
                  );
                  return periodRanking.map((item, idx) => {
                    const label = resolveToolName(item.toolId, item.name);
                    const widthPct = Math.max(8, Math.round((item.count / maxTool) * 100));
                    return (
                      <div
                        key={item.toolId}
                        onMouseEnter={() => setHoveredToolId(item.toolId)}
                        onMouseLeave={() =>
                          setHoveredToolId((curr) => (curr === item.toolId ? null : curr))
                        }
                        className="rounded-lg p-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition"
                      >
                        <div className="flex items-center justify-between text-xs mb-1 gap-2">
                          <span className="font-semibold truncate text-slate-800 dark:text-slate-200">
                            #{idx + 1} {label}
                          </span>
                          <span className="font-mono text-[11px] font-bold tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                            {item.todayCount > 0 && (
                              <span className="text-emerald-600 dark:text-emerald-400 mr-1.5">
                                +{item.todayCount} {isKm ? 'ថ្ងៃនេះ' : 'today'} ·
                              </span>
                            )}
                            {item.count} ({item.sharePercent}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${widthPct}%`,
                              backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length],
                            }}
                          />
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Row 4: Image 3 — Preserve Exact Existing EDU AI Core Network Topology Graph */}
      <AdminAiNetworkGraph analytics={analytics} tools={tools} lang={lang} />

      {/* Row 5: Top Enrolled Courses */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5">
        <div className="flex items-center justify-between gap-2 mb-4">
          <h3 className="font-bold text-sm sm:text-base flex items-center gap-2 text-slate-900 dark:text-white">
            <GraduationCap className="w-4 h-4 text-brand-500" />
            {isKm ? 'វគ្គសិក្សាដែលមានសិស្សចុះឈ្មោះច្រើនជាងគេ' : 'Top Enrolled Courses'}
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {courses.length} {isKm ? 'វគ្គសិក្សា' : 'courses'}
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3.5 max-h-[245px] overflow-y-auto pr-1">
          {(() => {
            const maxEnrolled = Math.max(1, ...analytics.topCourses.map((c) => c.enrolledCount));
            return analytics.topCourses.map((course) => {
              const widthPct = Math.max(
                10,
                Math.round((course.enrolledCount / maxEnrolled) * 100)
              );
              return (
                <div key={course.id}>
                  <div className="flex items-center justify-between text-xs mb-1 gap-2">
                    <span className="font-semibold truncate text-slate-800 dark:text-slate-200">
                      {isKm ? course.titleKm : course.titleEn}
                    </span>
                    <span className="font-bold tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                      {course.enrolledCount} {isKm ? 'នាក់' : 'students'}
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
  );
}
