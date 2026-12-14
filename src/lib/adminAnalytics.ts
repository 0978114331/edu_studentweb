import type { AITool, Profile, UsageLog } from './supabase';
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


