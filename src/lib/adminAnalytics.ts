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
