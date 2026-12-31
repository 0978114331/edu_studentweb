import type { IncomingMessage, ServerResponse } from 'node:http';
import process from 'node:process';

export interface PublicSiteStatsPayload {
  tools: number;
  resources: number;
  courses?: number;
  lessons?: number;
  students: number;
  purchases: number;
  revenue: number;
  cached_at?: string;
}

export interface StatsApiResponse {
  configured: boolean;
  stats: PublicSiteStatsPayload | null;
  cached: boolean;
}

const STATS_CACHE_TTL_MS = 45_000;

let cachedStats: PublicSiteStatsPayload | null = null;
let cachedAtMs = 0;
let inFlightPromise: Promise<StatsApiResponse> | null = null;

function getSupabaseEnv(): { url: string; anonKey: string } | null {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 6000): Promise<Response> {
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
    const res = await fetchWithTimeout(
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

async function querySupabaseStats(env: { url: string; anonKey: string }): Promise<StatsApiResponse> {
  try {
    const res = await fetchWithTimeout(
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
      throw new Error('Invalid stats RPC payload');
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

    const stats: PublicSiteStatsPayload = {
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

export async function getCachedStatsPayload(): Promise<StatsApiResponse> {
  const env = getSupabaseEnv();
  if (!env) {
    return { configured: false, stats: null, cached: false };
  }

  if (cachedStats && Date.now() - cachedAtMs < STATS_CACHE_TTL_MS) {
    return { configured: true, stats: cachedStats, cached: true };
  }

  if (!inFlightPromise) {
    inFlightPromise = querySupabaseStats(env).finally(() => {
      inFlightPromise = null;
    });
  }

  return inFlightPromise;
}

export function resetVercelStatsCacheForTest(): void {
  cachedStats = null;
  cachedAtMs = 0;
  inFlightPromise = null;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  const payload = await getCachedStatsPayload();
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, s-maxage=30, max-age=30, stale-while-revalidate=60');
  res.end(JSON.stringify(payload));
}
