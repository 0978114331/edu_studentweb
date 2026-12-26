import type { AITool, Profile, Purchase, UsageLog } from './supabase';
import type { CourseItem, CommunityPost } from './lmsEngine';

export interface DailyUsagePoint {
  dateKey: string;
  label: string;
  count: number;
}

export interface ToolReachMetric {
  toolId: string;
  slug: string;
  name: string;
  category: string;
  count: number;
  sharePercent: number;
}

export interface CategoryReachMetric {
  category: string;
  count: number;
  sharePercent: number;
}

export interface CourseReachMetric {
  id: string;
  titleEn: string;
  titleKm: string;
  subject: string;
  enrolledCount: number;
  lessonsCount: number;
}

export interface AdminAnalyticsSummary {
  totalUsage: number;
  usageToday: number;
  usageLast7Days: number;
  dailySeries: DailyUsagePoint[];
  topTools: ToolReachMetric[];
  topCategories: CategoryReachMetric[];
  topCourses: CourseReachMetric[];
  mostReachedTool: ToolReachMetric | null;
  mostReachedCategory: CategoryReachMetric | null;
  proUsersCount: number;
  freeUsersCount: number;
  proRatePercent: number;
  totalCommunityEngagement: number;
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeAdminAnalytics(params: {
  usageLogs: UsageLog[];
  tools: AITool[];
  profiles: Profile[];
  courses: CourseItem[];
  posts: CommunityPost[];
  referenceDate?: Date;
  days?: number;
}): AdminAnalyticsSummary {
  const ref = params.referenceDate ?? new Date();
  const numDays = Math.max(1, params.days ?? 7);
  const todayKey = toLocalDateKey(ref);

  const dayBuckets = new Map<string, number>();
  const dayKeys: Array<{ key: string; label: string }> = [];

  for (let offset = numDays - 1; offset >= 0; offset--) {
    const dt = new Date(ref);
    dt.setHours(0, 0, 0, 0);
    dt.setDate(dt.getDate() - offset);
    const key = toLocalDateKey(dt);
    const label = `${dt.getMonth() + 1}/${dt.getDate()}`;
    dayKeys.push({ key, label });
    dayBuckets.set(key, 0);
  }

  const toolById = new Map<string, AITool>();
  for (const tl of params.tools) {
    toolById.set(tl.id, tl);
  }

  const toolCounts = new Map<string, number>();
  const categoryCounts = new Map<string, number>();
  let usageToday = 0;

  for (const log of params.usageLogs) {
    const parsed = new Date(log.created_at);
    if (!Number.isNaN(parsed.getTime())) {
      const key = toLocalDateKey(parsed);
      if (key === todayKey) usageToday++;
      if (dayBuckets.has(key)) {
        dayBuckets.set(key, (dayBuckets.get(key) ?? 0) + 1);
      }
    }

    toolCounts.set(log.tool_id, (toolCounts.get(log.tool_id) ?? 0) + 1);
    const matchedTool = toolById.get(log.tool_id);
    const cat = matchedTool?.category || 'General';
    categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
  }

  const totalUsage = params.usageLogs.length;
  const usageLast7Days = Array.from(dayBuckets.values()).reduce((sum, n) => sum + n, 0);

  const dailySeries: DailyUsagePoint[] = dayKeys.map(({ key, label }) => ({
    dateKey: key,
    label,
    count: dayBuckets.get(key) ?? 0,
  }));

  const topTools: ToolReachMetric[] = Array.from(toolCounts.entries())
    .map(([toolId, count]) => {
      const tool = toolById.get(toolId);
      return {
        toolId,
        slug: tool?.slug ?? toolId,
        name: tool?.name ?? toolId,
        category: tool?.category ?? 'General',
        count,
        sharePercent: totalUsage > 0 ? Math.round((count / totalUsage) * 100) : 0,
      };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const topCategories: CategoryReachMetric[] = Array.from(categoryCounts.entries())
    .map(([category, count]) => ({
      category,
      count,
      sharePercent: totalUsage > 0 ? Math.round((count / totalUsage) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const topCourses: CourseReachMetric[] = [...params.courses]
    .sort((a, b) => b.enrolledCount - a.enrolledCount)
    .slice(0, 5)
    .map((course) => ({
      id: course.id,
      titleEn: course.titleEn,
      titleKm: course.titleKm,
      subject: course.subject,
      enrolledCount: course.enrolledCount,
      lessonsCount: course.lessons.length,
    }));

  const proUsersCount = params.profiles.filter((p) => p.plan === 'pro').length;
  const freeUsersCount = Math.max(0, params.profiles.length - proUsersCount);
  const proRatePercent =
    params.profiles.length > 0
      ? Math.round((proUsersCount / params.profiles.length) * 100)
      : 0;

  const totalCommunityEngagement = params.posts.reduce(
    (sum, p) => sum + p.likes.length + p.comments.length,
    0
  );

  return {
    totalUsage,
    usageToday,
    usageLast7Days,
    dailySeries,
    topTools,
    topCategories,
    topCourses,
    mostReachedTool: topTools[0] ?? null,
    mostReachedCategory: topCategories[0] ?? null,
    proUsersCount,
    freeUsersCount,
    proRatePercent,
    totalCommunityEngagement,
  };
}

export interface AiNetworkNode {
  id: string;
  label: string;
  sublabel: string;
  group: 'users' | 'core' | 'tools';
  x: number;
  y: number;
  count: number;
  weight: number;
  isHot: boolean;
}

export interface AiNetworkEdge {
  id: string;
  from: string;
  to: string;
  weight: number;
  runs: number;
}

export interface AiNetworkTopology {
  nodes: AiNetworkNode[];
  edges: AiNetworkEdge[];
}

export function buildAiNetworkTopology(
  summary: AdminAnalyticsSummary,
  tools: AITool[],
  options?: { maxTools?: number }
): AiNetworkTopology {
  const maxTools = Math.max(4, Math.min(8, options?.maxTools ?? 4));
  const useTallLayout = maxTools > 4;

  const nodes: AiNetworkNode[] = [
    {
      id: 'users-free',
      label: 'Free Students',
      sublabel: `${summary.freeUsersCount}`,
      group: 'users',
      x: 96,
      y: useTallLayout ? 115 : 95,
      count: summary.freeUsersCount,
      weight: Math.max(0.25, summary.freeUsersCount / Math.max(1, summary.freeUsersCount + summary.proUsersCount)),
      isHot: summary.freeUsersCount >= summary.proUsersCount,
    },
    {
      id: 'users-pro',
      label: 'Pro & Teachers',
      sublabel: `${summary.proUsersCount}`,
      group: 'users',
      x: 96,
      y: useTallLayout ? 265 : 225,
      count: summary.proUsersCount,
      weight: Math.max(0.25, summary.proUsersCount / Math.max(1, summary.freeUsersCount + summary.proUsersCount)),
      isHot: summary.proUsersCount > 0,
    },
    {
      id: 'core-hub',
      label: 'EDU AI Core',
      sublabel: `${summary.totalUsage} runs`,
      group: 'core',
      x: 348,
      y: useTallLayout ? 190 : 160,
      count: summary.totalUsage,
      weight: 1,
      isHot: true,
    },
  ];

  const edges: AiNetworkEdge[] = [
    {
      id: 'edge-free-core',
      from: 'users-free',
      to: 'core-hub',
      weight: Math.max(0.35, 1 - summary.proRatePercent / 100),
      runs: Math.max(1, Math.round(summary.totalUsage * Math.max(0.2, 1 - summary.proRatePercent / 100))),
    },
    {
      id: 'edge-pro-core',
      from: 'users-pro',
      to: 'core-hub',
      weight: Math.max(0.35, summary.proRatePercent / 100),
      runs: Math.max(1, Math.round(summary.totalUsage * Math.max(0.2, summary.proRatePercent / 100))),
    },
  ];

  const topToolCandidates: Array<{ slug: string; name: string; count: number; toolId: string }> =
    summary.topTools.slice(0, maxTools).map((t) => ({
      slug: t.slug,
      name: t.name,
      count: t.count,
      toolId: t.toolId,
    }));

  const fallbackSlugs = [
    'ai-math-solver',
    'ai-chat',
    'ai-image-generator',
    'ai-voice-report',
    'ai-presentation',
    'photo-studio',
  ];
  for (const slug of fallbackSlugs) {
    if (topToolCandidates.length >= maxTools) break;
    if (topToolCandidates.some((c) => c.slug === slug)) continue;
    const found = tools.find((t) => t.slug === slug);
    const logged = summary.topTools.find((t) => t.slug === slug);
    topToolCandidates.push({
      slug,
      name: found?.name ?? slug,
      count: logged?.count ?? 0,
      toolId: found?.id ?? slug,
    });
  }

  // Always spotlight Photo Studio (4x6) if not already included
  if (!topToolCandidates.some((c) => c.slug === 'photo-studio')) {
    const ps = tools.find((t) => t.slug === 'photo-studio');
    const psLog = summary.topTools.find((t) => t.slug === 'photo-studio');
    if (topToolCandidates.length >= maxTools) topToolCandidates.pop();
    topToolCandidates.push({
      slug: 'photo-studio',
      name: ps?.name ?? '4x6 AI Photo Studio',
      count: psLog?.count ?? 0,
      toolId: ps?.id ?? 'photo-studio',
    });
  }

  const maxCount = Math.max(1, ...topToolCandidates.map((c) => c.count));
  const yPositions = useTallLayout
    ? [42, 102, 162, 222, 282, 342, 372, 396]
    : [46, 122, 198, 274];

  topToolCandidates.forEach((item, idx) => {
    const nodeId = `tool-${item.slug}`;
    const weight = item.count > 0 ? Math.max(0.28, item.count / maxCount) : 0.22;
    nodes.push({
      id: nodeId,
      label: item.name,
      sublabel: item.slug,
      group: 'tools',
      x: 618,
      y: yPositions[idx] ?? 160,
      count: item.count,
      weight,
      isHot: idx === 0 && item.count > 0,
    });
    edges.push({
      id: `edge-core-${item.slug}`,
      from: 'core-hub',
      to: nodeId,
      weight,
      runs: item.count,
    });
  });

  return { nodes, edges };
}

export const METERED_TOOL_SLUGS = new Set([
  'photo-studio',
  'ai-image-generator',
  'ai-logo-generator',
  'ai-voice-report',
]);

export interface MeteredUsageBreakdown {
  photoStudioRuns: number;
  imageGenRuns: number;
  voiceReportRuns: number;
  totalMeteredRuns: number;
  standardChatRuns: number;
  meteredSharePercent: number;
}

export function computeMeteredUsageBreakdown(
  usageLogs: UsageLog[],
  tools: AITool[]
): MeteredUsageBreakdown {
  const slugById = new Map<string, string>();
  for (const t of tools) {
    slugById.set(t.id, t.slug);
  }

  let photoStudioRuns = 0;
  let imageGenRuns = 0;
  let voiceReportRuns = 0;
  let standardChatRuns = 0;

  for (const log of usageLogs) {
    const slug = slugById.get(log.tool_id) ?? log.tool_id;
    if (slug === 'photo-studio') {
      photoStudioRuns++;
    } else if (slug === 'ai-image-generator' || slug === 'ai-logo-generator') {
      imageGenRuns++;
    } else if (slug === 'ai-voice-report') {
      voiceReportRuns++;
    } else {
      standardChatRuns++;
    }
  }

  const totalMeteredRuns = photoStudioRuns + imageGenRuns + voiceReportRuns;
  const total = totalMeteredRuns + standardChatRuns;
  const meteredSharePercent = total > 0 ? Math.round((totalMeteredRuns / total) * 100) : 0;

  return {
    photoStudioRuns,
    imageGenRuns,
    voiceReportRuns,
    totalMeteredRuns,
    standardChatRuns,
    meteredSharePercent,
  };
}

export interface MonthlyAnalyticsArchive {
  monthKey: string;
  archivedAt: string;
  totalUsage: number;
  revenue: number;
  purchasesCount: number;
  activeUsersCount: number;
  meteredRuns: number;
  topToolName: string | null;
}

export function getMonthKey(input: Date | string = new Date()): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    const fallback = new Date();
    return `${fallback.getFullYear()}-${String(fallback.getMonth() + 1).padStart(2, '0')}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function filterLogsByMonth(logs: UsageLog[], monthKey: string): UsageLog[] {
  return logs.filter((l) => getMonthKey(l.created_at) === monthKey);
}

export function filterPurchasesByMonth<T extends { created_at: string }>(
  purchases: T[],
  monthKey: string
): T[] {
  return purchases.filter((p) => getMonthKey(p.created_at) === monthKey);
}

export function rolloverMonthlyArchives(params: {
  usageLogs: UsageLog[];
  purchases: Array<{ user_id: string; amount: number; status: string; created_at: string }>;
  tools: AITool[];
  existingArchives: MonthlyAnalyticsArchive[];
  currentMonthKey?: string;
  now?: Date;
}): { archives: MonthlyAnalyticsArchive[]; changed: boolean } {
  const currentKey = params.currentMonthKey || getMonthKey(params.now ?? new Date());
  const byMonth = new Map<string, MonthlyAnalyticsArchive>();
  for (const item of params.existingArchives) {
    byMonth.set(item.monthKey, item);
  }

  const monthKeys = new Set<string>();
  for (const l of params.usageLogs) {
    const k = getMonthKey(l.created_at);
    if (k < currentKey) monthKeys.add(k);
  }
  for (const p of params.purchases) {
    const k = getMonthKey(p.created_at);
    if (k < currentKey) monthKeys.add(k);
  }

  const toolById = new Map<string, AITool>();
  for (const t of params.tools) {
    toolById.set(t.id, t);
  }

  let changed = false;
  const archivedAt = (params.now ?? new Date()).toISOString();

  for (const monthKey of monthKeys) {
    if (byMonth.has(monthKey)) continue;
    const monthLogs = filterLogsByMonth(params.usageLogs, monthKey);
    const monthPurchases = filterPurchasesByMonth(params.purchases, monthKey).filter(
      (p) => p.status === 'completed'
    );
    const activeUsers = new Set<string>(monthLogs.map((l) => l.user_id));
    const metered = computeMeteredUsageBreakdown(monthLogs, params.tools);

    const toolCounts = new Map<string, number>();
    for (const l of monthLogs) {
      toolCounts.set(l.tool_id, (toolCounts.get(l.tool_id) ?? 0) + 1);
    }
    let topToolId: string | null = null;
    let topCount = 0;
    for (const [tid, cnt] of toolCounts.entries()) {
      if (cnt > topCount) {
        topCount = cnt;
        topToolId = tid;
      }
    }

    byMonth.set(monthKey, {
      monthKey,
      archivedAt,
      totalUsage: monthLogs.length,
      revenue: monthPurchases.reduce((sum, p) => sum + Number(p.amount || 0), 0),
      purchasesCount: monthPurchases.length,
      activeUsersCount: activeUsers.size,
      meteredRuns: metered.totalMeteredRuns,
      topToolName: topToolId ? toolById.get(topToolId)?.name ?? topToolId : null,
    });
    changed = true;
  }

  const archives = Array.from(byMonth.values()).sort((a, b) =>
    b.monthKey.localeCompare(a.monthKey)
  );
  return { archives, changed };
}

const MONTH_LABELS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTH_LABELS_KM = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'] as const;

export interface SalesMonthPoint {
  monthIndex: number;
  monthKey: string;
  labelEn: string;
  labelKm: string;
  revenue: number;
  purchasesCount: number;
  usageCount: number;
  activeUsersCount: number;
}

export interface SalesAndYearOverview {
  year: number;
  availableYears: number[];
  todayKey: string;
  todayRevenue: number;
  todayPurchasesCount: number;
  monthKey: string;
  monthRevenue: number;
  monthPurchasesCount: number;
  prevMonthRevenue: number;
  monthGrowthPercent: number | null;
  yearRevenue: number;
  yearPurchasesCount: number;
  allTimeRevenue: number;
  allTimePurchasesCount: number;
  peakMonth: SalesMonthPoint | null;
  monthlySeries: SalesMonthPoint[];
}

export function computeSalesAndYearOverview(params: {
  purchases: Array<{ user_id: string; amount: number; status: string; created_at: string }>;
  usageLogs: UsageLog[];
  referenceDate?: Date;
  year?: number;
  activeMonthKey?: string;
}): SalesAndYearOverview {
  const ref = params.referenceDate ?? new Date();
  const targetYear = params.year ?? ref.getFullYear();
  const todayKey = toLocalDateKey(ref);
  const activeMonthKey =
    params.activeMonthKey && /^\d{4}-\d{2}$/.test(params.activeMonthKey)
      ? params.activeMonthKey
      : getMonthKey(ref);

  const yearsSet = new Set<number>([ref.getFullYear(), targetYear]);
  const revByMonth = new Map<string, { revenue: number; count: number }>();
  const usageByMonth = new Map<string, { count: number; users: Set<string> }>();

  let todayRevenue = 0;
  let todayPurchasesCount = 0;
  let allTimeRevenue = 0;
  let allTimePurchasesCount = 0;
  let yearRevenue = 0;
  let yearPurchasesCount = 0;

  for (const p of params.purchases) {
    if (p.status !== 'completed') continue;
    const amt = Number(p.amount) || 0;
    const d = new Date(p.created_at);
    if (Number.isNaN(d.getTime())) continue;
    const y = d.getFullYear();
    const mk = getMonthKey(d);
    const dk = toLocalDateKey(d);
    yearsSet.add(y);
    allTimeRevenue += amt;
    allTimePurchasesCount++;
    if (dk === todayKey) {
      todayRevenue += amt;
      todayPurchasesCount++;
    }
    if (y === targetYear) {
      yearRevenue += amt;
      yearPurchasesCount++;
    }
    const existing = revByMonth.get(mk) ?? { revenue: 0, count: 0 };
    existing.revenue += amt;
    existing.count += 1;
    revByMonth.set(mk, existing);
  }

  for (const log of params.usageLogs) {
    const d = new Date(log.created_at);
    if (Number.isNaN(d.getTime())) continue;
    yearsSet.add(d.getFullYear());
    const mk = getMonthKey(d);
    const existing = usageByMonth.get(mk) ?? { count: 0, users: new Set<string>() };
    existing.count += 1;
    if (log.user_id) existing.users.add(log.user_id);
    usageByMonth.set(mk, existing);
  }

  const monthlySeries: SalesMonthPoint[] = [];
  for (let m = 0; m < 12; m++) {
    const mk = `${targetYear}-${String(m + 1).padStart(2, '0')}`;
    const rev = revByMonth.get(mk);
    const usg = usageByMonth.get(mk);
    monthlySeries.push({
      monthIndex: m,
      monthKey: mk,
      labelEn: MONTH_LABELS_EN[m],
      labelKm: MONTH_LABELS_KM[m],
      revenue: rev ? Number(rev.revenue.toFixed(2)) : 0,
      purchasesCount: rev?.count ?? 0,
      usageCount: usg?.count ?? 0,
      activeUsersCount: usg?.users.size ?? 0,
    });
  }

  const activeRev = revByMonth.get(activeMonthKey) ?? { revenue: 0, count: 0 };
  const [ayStr, amStr] = activeMonthKey.split('-');
  const prevDate = new Date(Number(ayStr), Number(amStr) - 2, 1);
  const prevKey = getMonthKey(prevDate);
  const prevRev = revByMonth.get(prevKey)?.revenue ?? 0;
  const monthGrowthPercent =
    prevRev > 0 ? Math.round(((activeRev.revenue - prevRev) / prevRev) * 100) : null;

  let peakMonth: SalesMonthPoint | null = null;
  for (const pt of monthlySeries) {
    if (!peakMonth) {
      if (pt.revenue > 0 || pt.usageCount > 0) peakMonth = pt;
      continue;
    }
    if (pt.revenue > peakMonth.revenue || (pt.revenue === peakMonth.revenue && pt.usageCount > peakMonth.usageCount)) {
      peakMonth = pt;
    }
  }

  return {
    year: targetYear,
    availableYears: Array.from(yearsSet).sort((a, b) => b - a),
    todayKey,
    todayRevenue: Number(todayRevenue.toFixed(2)),
    todayPurchasesCount,
    monthKey: activeMonthKey,
    monthRevenue: Number(activeRev.revenue.toFixed(2)),
    monthPurchasesCount: activeRev.count,
    prevMonthRevenue: Number(prevRev.toFixed(2)),
    monthGrowthPercent,
    yearRevenue: Number(yearRevenue.toFixed(2)),
    yearPurchasesCount,
    allTimeRevenue: Number(allTimeRevenue.toFixed(2)),
    allTimePurchasesCount,
    peakMonth,
    monthlySeries,
  };
}

export interface DailyAiToolRow {
  dateKey: string;
  label: string;
  totalRuns: number;
  uniqueUsers: number;
  topToolId: string | null;
  topToolSlug: string | null;
  topToolName: string | null;
  topToolCount: number;
  topToolSharePercent: number;
}

export interface MonthlyAiToolRank {
  toolId: string;
  slug: string;
  name: string;
  category: string;
  count: number;
  todayCount: number;
  sharePercent: number;
}

export interface DailyAiToolInsights {
  dailyChronological: DailyAiToolRow[];
  dailyLatestFirst: DailyAiToolRow[];
  activeUsersToday: number;
  activeUsersLast7Days: number;
  activeUsersPeriod: number;
  topToolToday: { toolId: string; slug: string; name: string; count: number } | null;
  monthlyToolRanking: MonthlyAiToolRank[];
}

export function computeDailyAiToolInsights(params: {
  usageLogs: UsageLog[];
  tools: AITool[];
  referenceDate?: Date;
  days?: number;
}): DailyAiToolInsights {
  const ref = params.referenceDate ?? new Date();
  const numDays = Math.max(7, Math.min(31, params.days ?? 14));
  const todayKey = toLocalDateKey(ref);

  const toolById = new Map<string, AITool>();
  for (const t of params.tools) {
    toolById.set(t.id, t);
  }

  const dayMeta = new Map<
    string,
    { label: string; totalRuns: number; users: Set<string>; toolCounts: Map<string, number> }
  >();
  const orderedKeys: string[] = [];

  for (let offset = numDays - 1; offset >= 0; offset--) {
    const dt = new Date(ref);
    dt.setHours(0, 0, 0, 0);
    dt.setDate(dt.getDate() - offset);
    const dk = toLocalDateKey(dt);
    const label = `${dt.getMonth() + 1}/${dt.getDate()}`;
    orderedKeys.push(dk);
    dayMeta.set(dk, { label, totalRuns: 0, users: new Set<string>(), toolCounts: new Map<string, number>() });
  }

  const last7Set = new Set(orderedKeys.slice(-7));
  const users7d = new Set<string>();
  const usersPeriod = new Set<string>();
  const totalToolCounts = new Map<string, number>();
  const todayToolCounts = new Map<string, number>();

  for (const log of params.usageLogs) {
    if (log.user_id) usersPeriod.add(log.user_id);
    totalToolCounts.set(log.tool_id, (totalToolCounts.get(log.tool_id) ?? 0) + 1);

    const parsed = new Date(log.created_at);
    if (Number.isNaN(parsed.getTime())) continue;
    const dk = toLocalDateKey(parsed);
    if (dk === todayKey) {
      todayToolCounts.set(log.tool_id, (todayToolCounts.get(log.tool_id) ?? 0) + 1);
    }
    if (last7Set.has(dk) && log.user_id) {
      users7d.add(log.user_id);
    }
    const bucket = dayMeta.get(dk);
    if (bucket) {
      bucket.totalRuns += 1;
      if (log.user_id) bucket.users.add(log.user_id);
      bucket.toolCounts.set(log.tool_id, (bucket.toolCounts.get(log.tool_id) ?? 0) + 1);
    }
  }

  const dailyChronological: DailyAiToolRow[] = orderedKeys.map((dk) => {
    const bucket = dayMeta.get(dk)!;
    let topToolId: string | null = null;
    let topToolCount = 0;
    for (const [tid, cnt] of bucket.toolCounts.entries()) {
      if (cnt > topToolCount) {
        topToolCount = cnt;
        topToolId = tid;
      }
    }
    const matched = topToolId ? toolById.get(topToolId) : undefined;
    return {
      dateKey: dk,
      label: bucket.label,
      totalRuns: bucket.totalRuns,
      uniqueUsers: bucket.users.size,
      topToolId,
      topToolSlug: matched?.slug ?? topToolId,
      topToolName: matched?.name ?? topToolId,
      topToolCount,
      topToolSharePercent: bucket.totalRuns > 0 ? Math.round((topToolCount / bucket.totalRuns) * 100) : 0,
    };
  });

  const dailyLatestFirst = [...dailyChronological].reverse();
  const activeUsersToday = dayMeta.get(todayKey)?.users.size ?? 0;

  let topTodayId: string | null = null;
  let topTodayCount = 0;
  for (const [tid, cnt] of todayToolCounts.entries()) {
    if (cnt > topTodayCount) {
      topTodayCount = cnt;
      topTodayId = tid;
    }
  }
  const topTodayToolObj = topTodayId ? toolById.get(topTodayId) : undefined;
  const topToolToday = topTodayId
    ? {
        toolId: topTodayId,
        slug: topTodayToolObj?.slug ?? topTodayId,
        name: topTodayToolObj?.name ?? topTodayId,
        count: topTodayCount,
      }
    : null;

  const totalPeriodRuns = params.usageLogs.length;
  const monthlyToolRanking: MonthlyAiToolRank[] = Array.from(totalToolCounts.entries())
    .map(([toolId, count]) => {
      const tl = toolById.get(toolId);
      return {
        toolId,
        slug: tl?.slug ?? toolId,
        name: tl?.name ?? toolId,
        category: tl?.category ?? 'General',
        count,
        todayCount: todayToolCounts.get(toolId) ?? 0,
        sharePercent: totalPeriodRuns > 0 ? Math.round((count / totalPeriodRuns) * 100) : 0,
      };
    })
    .sort((a, b) => b.count - a.count);

  return {
    dailyChronological,
    dailyLatestFirst,
    activeUsersToday,
    activeUsersLast7Days: users7d.size,
    activeUsersPeriod: usersPeriod.size,
    topToolToday,
    monthlyToolRanking,
  };
}

export interface InvoiceOverrideLike {
  payment_method?: string;
  status?: 'pending' | 'completed' | 'failed';
  amount?: number;
  created_at?: string;
  expires_at?: string | null;
  note?: string | null;
  invoice_number?: string | null;
}

export interface AdminPaymentLike {
  id: string;
  uniquePaymentId: string;
  tran_id?: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  amountUsd: number;
  currency?: 'USD' | 'KHR' | string;
  credits?: number;
  method: string;
  status: 'pending' | 'verifying_manual' | 'paid' | 'credited' | 'failed' | 'expired' | string;
  createdAt: string;
}

export function normalizePaymentAmountUsd(amount: number, currency?: string | null): number {
  const numeric = Number(amount) || 0;
  if (String(currency || 'USD').toUpperCase() === 'KHR') {
    return Math.round((numeric / 4000) * 100) / 100;
  }
  return Math.round(numeric * 100) / 100;
}

export function mergePurchasesAndPayments(params: {
  purchases: Purchase[];
  adminPayments?: AdminPaymentLike[];
  invoiceOverrides?: Record<string, InvoiceOverrideLike>;
}): Purchase[] {
  const overrides = params.invoiceOverrides ?? {};
  const rawAmountById = new Map<string, number>();
  const merged: Purchase[] = params.purchases.map((p) => {
    rawAmountById.set(p.id, Number(p.amount) || 0);
    const ov = overrides[p.id];
    if (!ov) return p;
    return {
      ...p,
      ...(typeof ov.payment_method === 'string' && ov.payment_method.trim()
        ? { payment_method: ov.payment_method.trim() }
        : {}),
      ...(ov.status === 'pending' || ov.status === 'completed' || ov.status === 'failed'
        ? { status: ov.status }
        : {}),
      ...(typeof ov.amount === 'number' && Number.isFinite(ov.amount) && ov.amount >= 0
        ? { amount: ov.amount }
        : {}),
      ...(typeof ov.created_at === 'string' && ov.created_at.trim()
        ? { created_at: ov.created_at.trim() }
        : {}),
      ...(ov.expires_at !== undefined ? { expires_at: ov.expires_at } : {}),
      ...(ov.note !== undefined ? { note: ov.note } : {}),
      ...(typeof ov.invoice_number === 'string' && ov.invoice_number.trim()
        ? { invoice_number: ov.invoice_number.trim() }
        : {}),
    };
  });

  const existingIds = new Set<string>();
  const existingInvoices = new Set<string>();
  for (const p of merged) {
    if (p.id) existingIds.add(p.id);
    if (p.invoice_number) existingInvoices.add(p.invoice_number.trim().toLowerCase());
  }

  for (const pay of params.adminPayments ?? []) {
    if (pay.status !== 'paid') continue;
    const payKeyId = `wallet-pay-${pay.uniquePaymentId || pay.id}`;
    const refKeys = [pay.id, payKeyId, pay.uniquePaymentId, pay.tran_id]
      .filter((x): x is string => Boolean(x && x.trim()))
      .map((x) => x.trim().toLowerCase());

    if (
      refKeys.some((k) => existingIds.has(k) || existingInvoices.has(k)) ||
      existingIds.has(payKeyId)
    ) {
      continue;
    }

    const amountUsd = normalizePaymentAmountUsd(pay.amountUsd, pay.currency);
    const payMs = Date.parse(pay.createdAt);
    const hasCloseDuplicate = merged.some((existing) => {
      if (existing.status !== 'completed') return false;
      if (existing.user_id !== pay.userId) return false;
      const curAmt = Number(existing.amount) || 0;
      const rawAmt = rawAmountById.get(existing.id) ?? curAmt;
      if (Math.abs(curAmt - amountUsd) > 0.05 && Math.abs(rawAmt - amountUsd) > 0.05) {
        return false;
      }
      const exMs = Date.parse(existing.created_at);
      if (!Number.isFinite(payMs) || !Number.isFinite(exMs)) return false;
      return Math.abs(exMs - payMs) <= 120_000;
    });

    if (hasCloseDuplicate) continue;

    const synthetic: Purchase = {
      id: payKeyId,
      user_id: pay.userId,
      item_type: 'plan',
      item_id: null,
      amount: amountUsd,
      currency: 'USD',
      payment_method: pay.method || 'KHQR',
      status: 'completed',
      card_last4: null,
      invoice_number: pay.uniquePaymentId || pay.tran_id || pay.id,
      note:
        typeof pay.credits === 'number' && pay.credits > 0
          ? `+${pay.credits.toLocaleString('en-US')} Credits${pay.userEmail ? ` · ${pay.userEmail}` : ''}`
          : pay.userEmail || null,
      created_at: pay.createdAt,
    };

    const ov = overrides[synthetic.id];
    const finalRow = ov
      ? {
          ...synthetic,
          ...(typeof ov.payment_method === 'string' && ov.payment_method.trim()
            ? { payment_method: ov.payment_method.trim() }
            : {}),
          ...(ov.status === 'pending' || ov.status === 'completed' || ov.status === 'failed'
            ? { status: ov.status }
            : {}),
          ...(typeof ov.amount === 'number' && Number.isFinite(ov.amount) && ov.amount >= 0
            ? { amount: ov.amount }
            : {}),
          ...(typeof ov.created_at === 'string' && ov.created_at.trim()
            ? { created_at: ov.created_at.trim() }
            : {}),
          ...(ov.expires_at !== undefined ? { expires_at: ov.expires_at } : {}),
          ...(ov.note !== undefined ? { note: ov.note } : {}),
        }
      : synthetic;

    merged.push(finalRow);
    existingIds.add(finalRow.id);
    if (finalRow.invoice_number) {
      existingInvoices.add(finalRow.invoice_number.trim().toLowerCase());
    }
  }

  return merged.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export interface UserPurchaseSummary {
  totalSpentUsd: number;
  completedOrders: number;
  lastPurchaseAt: string | null;
}

export function computeUserPurchaseTotals(
  purchases: Purchase[],
  profiles: Profile[]
): {
  byUserId: Map<string, UserPurchaseSummary>;
  byEmail: Map<string, UserPurchaseSummary>;
} {
  const emailByUserId = new Map<string, string>();
  for (const p of profiles) {
    const em = (p.email || '').trim().toLowerCase();
    if (em) emailByUserId.set(p.id, em);
  }

  const byUserId = new Map<string, UserPurchaseSummary>();
  const byEmail = new Map<string, UserPurchaseSummary>();

  const addTo = (map: Map<string, UserPurchaseSummary>, key: string, amt: number, createdAt: string) => {
    const prev = map.get(key) ?? { totalSpentUsd: 0, completedOrders: 0, lastPurchaseAt: null };
    const nextTotal = Math.round((prev.totalSpentUsd + amt) * 100) / 100;
    const nextLast =
      !prev.lastPurchaseAt || createdAt > prev.lastPurchaseAt ? createdAt : prev.lastPurchaseAt;
    map.set(key, {
      totalSpentUsd: nextTotal,
      completedOrders: prev.completedOrders + 1,
      lastPurchaseAt: nextLast,
    });
  };

  for (const pur of purchases) {
    if (pur.status !== 'completed') continue;
    const amt = normalizePaymentAmountUsd(pur.amount, pur.currency);
    if (pur.user_id) {
      addTo(byUserId, pur.user_id, amt, pur.created_at);
      const em = emailByUserId.get(pur.user_id);
      if (em) {
        addTo(byEmail, em, amt, pur.created_at);
      } else if (pur.user_id.startsWith('email:')) {
        addTo(byEmail, pur.user_id.slice('email:'.length).toLowerCase(), amt, pur.created_at);
      }
    }
  }

  return { byUserId, byEmail };
}
