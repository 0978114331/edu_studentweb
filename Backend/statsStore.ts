import process from 'node:process';
import type { SiteStats } from '../Frontend/lib/supabase.ts';

export interface CachedStatsResponse {
  configured: boolean;
  stats: SiteStats | null;
  cached: boolean;
}

const STATS_CACHE_TTL_MS = 45_000;

let cachedStats: SiteStats | null = null;
let cachedAtMs = 0;
let inFlightStatsPromise: Promise<CachedStatsResponse> | null = null;

function getSupabaseEnv(): { url: string; anonKey: string } | null {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 6000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCoursesFallback(url: string, anonKey: string): Promise<{ courses: number; lessons: number } | null> {
  try {
    const res = await fetchJsonWithTimeout(
      `${url}/rest/v1/edu_courses?select=lessons`,
      {
        method: 'GET',
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
        },
      },
      4500
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ lessons?: unknown }>;
    if (!Array.isArray(rows)) return null;
    let lessons = 0;
    for (const row of rows) {
      if (Array.isArray(row?.lessons)) lessons += row.lessons.length;
    }
    return { courses: rows.length, lessons };
  } catch {
    return null;
  }
}

async function loadFreshStats(env: { url: string; anonKey: string }): Promise<CachedStatsResponse> {
  try {
    const res = await fetchJsonWithTimeout(
      `${env.url}/rest/v1/rpc/get_site_stats`,
      {
        method: 'POST',
        headers: {
          apikey: env.anonKey,
          Authorization: `Bearer ${env.anonKey}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
      6000
    );
    if (!res.ok) {
      throw new Error(`Supabase stats RPC returned ${res.status}`);
    }
    const raw = (await res.json()) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') {
      throw new Error('Supabase stats RPC returned invalid payload');
    }

    let courses = typeof raw.courses === 'number' ? raw.courses : undefined;
    let lessons = typeof raw.lessons === 'number' ? raw.lessons : undefined;
    if (courses === undefined || lessons === undefined) {
      const supplemented = await fetchCoursesFallback(env.url, env.anonKey);
      if (supplemented) {
        courses = supplemented.courses;
        lessons = supplemented.lessons;
      }
    }

    const stats: SiteStats = {
      tools: Number(raw.tools ?? 0),
      resources: Number(raw.resources ?? 0),
      courses: Number(courses ?? 0),
      lessons: Number(lessons ?? 0),
      students: Number(raw.students ?? 0),
      purchases: Number(raw.purchases ?? 0),
      revenue: Number(raw.revenue ?? 0),
      cached_at: typeof raw.cached_at === 'string' ? raw.cached_at : new Date().toISOString(),
    };

    cachedStats = stats;
    cachedAtMs = Date.now();
    return { configured: true, stats, cached: false };
  } catch {
    if (cachedStats) {
      return { configured: true, stats: cachedStats, cached: true };
    }
    return { configured: true, stats: null, cached: false };
  }
}

export async function getCachedPublicSiteStats(): Promise<CachedStatsResponse> {
  const env = getSupabaseEnv();
  if (!env) {
    return { configured: false, stats: null, cached: false };
  }

  if (cachedStats && Date.now() - cachedAtMs < STATS_CACHE_TTL_MS) {
    return { configured: true, stats: cachedStats, cached: true };
  }

  if (!inFlightStatsPromise) {
    inFlightStatsPromise = loadFreshStats(env).finally(() => {
      inFlightStatsPromise = null;
    });
  }

  return inFlightStatsPromise;
}

export function resetStatsStoreCacheForTest(): void {
  cachedStats = null;
  cachedAtMs = 0;
  inFlightStatsPromise = null;
}
