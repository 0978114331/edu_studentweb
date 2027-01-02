import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {
  DEFAULT_ADMIN_PLATFORM_SETTINGS,
  canUserAccessTool,
  invalidateServerlessToolSettingsCache,
  normalizeAdminToolSettings,
  parseAdminSettingsFromJson,
  sanitizePublicToolSettings,
  type AdminPlatformSettings,
  type PublicToolSettings,
} from './toolPermissions';
import { getEffectiveDailyQuota, type EffectiveQuotaResult } from './subscriptionEngine';
import type { Profile } from './subscriptionEngine';
import { resolveServerToolEntitlement } from './walletStore';

const DATA_DIR = process.env.VERCEL ? path.resolve(os.tmpdir(), 'edu-data') : path.resolve(process.cwd(), '.data');
const SETTINGS_FILE_PATH = path.resolve(DATA_DIR, 'admin-tool-settings.json');
const USAGE_FILE_PATH = path.resolve(DATA_DIR, 'daily-usage-counts.json');

interface DailyUsageStore {
  date: string;
  counts: Record<string, number>;
}

export interface VerifiedCaller {
  authenticated: boolean;
  userId: string | null;
  role: string | null;
  email?: string | null;
  accountName?: string | null;
  profile: Pick<Profile, 'plan' | 'role' | 'pro_expires_at' | 'pro_daily_limit'> | null;
  bearerToken: string | null;
}

let cachedSettings: AdminPlatformSettings | null = null;
let lastSupabaseReadMs = 0;

function getTodayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function getSupabaseEnv(): { url: string; anonKey: string; serviceKey: string } | null {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || (!anonKey && !serviceKey)) return null;
  return { url, anonKey: anonKey || serviceKey, serviceKey };
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function loadLocalAdminSettings(): AdminPlatformSettings {
  if (cachedSettings) return cachedSettings;
  try {
    if (fs.existsSync(SETTINGS_FILE_PATH)) {
      const raw = fs.readFileSync(SETTINGS_FILE_PATH, 'utf8');
      cachedSettings = parseAdminSettingsFromJson(raw);
      return cachedSettings;
    }
  } catch {
    // Fallback to defaults if disk read fails
  }
  cachedSettings = { ...DEFAULT_ADMIN_PLATFORM_SETTINGS };
  return cachedSettings;
}

export function saveLocalAdminSettings(next: Partial<AdminPlatformSettings>): AdminPlatformSettings {
  const normalized = normalizeAdminToolSettings({
    ...next,
    updatedAt: next.updatedAt || new Date().toISOString(),
  });
  cachedSettings = normalized;
  lastSupabaseReadMs = Date.now();
  invalidateServerlessToolSettingsCache();
  try {
    ensureDataDir();
    fs.writeFileSync(SETTINGS_FILE_PATH, JSON.stringify(normalized, null, 2), 'utf8');
  } catch {
    // Keep in memory if filesystem is read-only (e.g. serverless)
  }
  return normalized;
}

export async function getAuthoritativeAdminSettings(forceRefresh = false): Promise<AdminPlatformSettings> {
  const local = loadLocalAdminSettings();
  const supa = getSupabaseEnv();
  if (!supa) return local;

  const nowMs = Date.now();
  if (!forceRefresh && nowMs - lastSupabaseReadMs < 3_000 && cachedSettings) {
    return cachedSettings;
  }

  try {
    lastSupabaseReadMs = nowMs;
    const readKey = supa.serviceKey || supa.anonKey;
    const queryUrl = `${supa.url}/rest/v1/site_content?section=eq.admin&key=eq.tool_settings&select=value_en&limit=1`;
    const res = await fetch(queryUrl, {
      headers: {
        apikey: readKey,
        Authorization: `Bearer ${readKey}`,
      },
      signal: AbortSignal.timeout(2500),
    });
    if (res.ok) {
      const rows = (await res.json()) as Array<{ value_en?: string }>;
      if (Array.isArray(rows) && rows[0]?.value_en) {
        const parsed = parseAdminSettingsFromJson(rows[0].value_en);
        const localMs = Date.parse(local.updatedAt || '');
        const remoteMs = Date.parse(parsed.updatedAt || '');
        if (Number.isFinite(localMs) && (!Number.isFinite(remoteMs) || localMs > remoteMs)) {
          cachedSettings = local;
          return local;
        }
        cachedSettings = parsed;
        return parsed;
      }
    }
  } catch {
    // Fall back gracefully to local cache
  }
  return local;
}

export async function syncAdminSettingsToSupabase(
  settings: AdminPlatformSettings,
  bearerToken: string
): Promise<{ ok: boolean; error?: string }> {
  const supa = getSupabaseEnv();
  if (!supa) return { ok: true };
  const authToken = supa.serviceKey || bearerToken;
  const apiKey = supa.serviceKey || supa.anonKey;
  if (!authToken || !apiKey) {
    return { ok: false, error: 'Missing Supabase credentials for tool settings sync.' };
  }

  try {
    const normalized = normalizeAdminToolSettings(settings);
    const serialized = JSON.stringify(normalized);
    const res = await fetch(`${supa.url}/rest/v1/site_content?on_conflict=section,key`, {
      method: 'POST',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify([
        {
          section: 'admin',
          key: 'tool_settings',
          value_en: serialized,
          value_km: serialized,
          updated_at: normalized.updatedAt || new Date().toISOString(),
        },
      ]),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Supabase site_content sync failed (${res.status})${msg ? `: ${msg.slice(0, 140)}` : ''}`,
      };
    }
    cachedSettings = normalized;
    lastSupabaseReadMs = Date.now();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Supabase site_content sync failed.',
    };
  }
}

export function extractBearerToken(
  headers: Record<string, string | string[] | undefined>
): string | null {
  const raw = headers.authorization;
  const headerStr = Array.isArray(raw) ? raw[0] : raw;
  if (!headerStr || typeof headerStr !== 'string') return null;
  const match = headerStr.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function verifyCallerIdentity(
  headers: Record<string, string | string[] | undefined>
): Promise<VerifiedCaller> {
  const token = extractBearerToken(headers);
  if (!token) {
    return { authenticated: false, userId: null, role: null, profile: null, bearerToken: null };
  }

  const supa = getSupabaseEnv();
  if (supa) {
    try {
      const userRes = await fetch(`${supa.url}/auth/v1/user`, {
        headers: {
          apikey: supa.anonKey,
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(3500),
      });
      if (!userRes.ok) {
        return { authenticated: false, userId: null, role: null, profile: null, bearerToken: null };
      }
      const userData = (await userRes.json()) as {
        id?: string;
        email?: string;
        user_metadata?: { full_name?: string; name?: string };
      };
      const userId = typeof userData?.id === 'string' ? userData.id : null;
      const email = typeof userData?.email === 'string' ? userData.email : null;
      const accountName =
        typeof userData?.user_metadata?.full_name === 'string'
          ? userData.user_metadata.full_name
          : typeof userData?.user_metadata?.name === 'string'
            ? userData.user_metadata.name
            : null;
      if (!userId) {
        return { authenticated: false, userId: null, role: null, profile: null, bearerToken: null };
      }

      const profileRes = await fetch(
        `${supa.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,full_name,role,plan,pro_expires_at,pro_daily_limit&limit=1`,
        {
          headers: {
            apikey: supa.anonKey,
            Authorization: `Bearer ${token}`,
          },
          signal: AbortSignal.timeout(3500),
        }
      );
      if (profileRes.ok) {
        const rows = (await profileRes.json()) as Array<
          Pick<Profile, 'plan' | 'role' | 'pro_expires_at' | 'pro_daily_limit'> & {
            full_name?: string | null;
          }
        >;
        const prof = rows?.[0] ?? null;
        return {
          authenticated: true,
          userId,
          role: prof?.role ?? 'user',
          email,
          accountName: prof?.full_name || accountName,
          profile: prof,
          bearerToken: token,
        };
      }
      return {
        authenticated: true,
        userId,
        role: 'user',
        email,
        accountName,
        profile: null,
        bearerToken: token,
      };
    } catch {
      return { authenticated: false, userId: null, role: null, profile: null, bearerToken: null };
    }
  }

  // Preview/local mock mode (strictly active ONLY when Supabase env vars are absent)
  if (token.startsWith('mock-access-token-')) {
    const userId = token.slice('mock-access-token-'.length).trim();
    if (!userId) {
      return { authenticated: false, userId: null, role: null, profile: null, bearerToken: null };
    }
    const rawCode = headers['x-admin-code'];
    const adminCodeHeader = Array.isArray(rawCode) ? rawCode[0] : rawCode;
    const configuredAdminCode = (process.env.ADMIN_ACCESS_CODE || 'EDU-ADMIN-2026').trim();
    const isSeededAdmin = userId === 'user-admin-1';
    const hasValidAdminCode =
      typeof adminCodeHeader === 'string' &&
      configuredAdminCode.length > 0 &&
      adminCodeHeader.trim() === configuredAdminCode;

    const role = isSeededAdmin || hasValidAdminCode ? 'admin' : 'user';
    return {
      authenticated: true,
      userId,
      role,
      profile: {
        plan: role === 'admin' ? 'pro' : 'free',
        role: role as Profile['role'],
        pro_expires_at: null,
        pro_daily_limit: null,
      },
      bearerToken: token,
    };
  }

  return { authenticated: false, userId: null, role: null, profile: null, bearerToken: null };
}

export async function isCallerAuthorizedAdmin(
  headers: Record<string, string | string[] | undefined>
): Promise<{ ok: true; caller: VerifiedCaller; email: string | null } | { ok: false; status: number; error: string }> {
  const caller = await verifyCallerIdentity(headers);
  if (!caller.authenticated) {
    return { ok: false, status: 401, error: 'Authentication required for admin settings.' };
  }
  if (caller.role !== 'admin') {
    return { ok: false, status: 403, error: 'Administrator access is required.' };
  }
  return { ok: true, caller, email: caller.email ?? null };
}

export async function getPublicSettingsForCaller(
  headers: Record<string, string | string[] | undefined>
): Promise<PublicToolSettings> {
  const settings = await getAuthoritativeAdminSettings();
  const caller = await verifyCallerIdentity(headers);
  return sanitizePublicToolSettings(settings, caller.userId);
}

export async function checkToolPermissionOnServer(
  slug: string | null,
  headers: Record<string, string | string[] | undefined>
): Promise<
  | { allowed: true; caller: VerifiedCaller; settings: AdminPlatformSettings }
  | {
      allowed: false;
      status: number;
      code: string;
      error: string;
      required?: number;
      credit?: number;
      balance?: number;
      toolName?: string;
      toolSlug?: string;
    }
> {
  const settings = await getAuthoritativeAdminSettings();
  const caller = await verifyCallerIdentity(headers);
  if (slug && !canUserAccessTool(slug, settings, caller.role)) {
    return {
      allowed: false,
      status: 403,
      code: 'TOOL_DISABLED',
      error: 'This AI tool is currently disabled by the administrator.',
    };
  }
  if (slug) {
    const entitlement = await resolveServerToolEntitlement({
      slug,
      userId: caller.userId,
      role: caller.role,
      profile: caller.profile,
      bearerToken: caller.bearerToken,
      settings,
    });
    if (!entitlement.entitled) {
      if (entitlement.code === 'AUTHENTICATION_REQUIRED') {
        return {
          allowed: false,
          status: 401,
          code: 'UNAUTHENTICATED',
          error: 'Authentication is required to use paid Pro tools.',
        };
      }
      return {
        allowed: false,
        status: entitlement.status,
        code: entitlement.code,
        error: entitlement.error,
        required: entitlement.required,
        credit: entitlement.credit,
        balance: entitlement.balance,
        toolName: entitlement.toolName,
        toolSlug: entitlement.toolSlug,
      };
    }
  }
  return { allowed: true, caller, settings };
}

function loadDailyUsageStore(): DailyUsageStore {
  const today = getTodayUtcDate();
  try {
    if (fs.existsSync(USAGE_FILE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(USAGE_FILE_PATH, 'utf8')) as DailyUsageStore;
      if (parsed && parsed.date === today && parsed.counts && typeof parsed.counts === 'object') {
        return parsed;
      }
    }
  } catch {
    // Reset cleanly on parse/read failure
  }
  return { date: today, counts: {} };
}

function saveDailyUsageStore(store: DailyUsageStore): void {
  try {
    ensureDataDir();
    fs.writeFileSync(USAGE_FILE_PATH, JSON.stringify(store), 'utf8');
  } catch {
    // Ignore read-only filesystem gracefully
  }
}

export function checkAndConsumeServerQuota(params: {
  caller: VerifiedCaller;
  slug: string | null;
  settings: AdminPlatformSettings;
}): { allowed: true; quota: EffectiveQuotaResult } | { allowed: false; status: number; code: string; error: string } {
  const { caller, slug, settings } = params;
  if (caller.role === 'admin') {
    return {
      allowed: true,
      quota: getEffectiveDailyQuota({
        profile: caller.profile,
        usedToday: 0,
      }),
    };
  }

  const userKey = caller.userId;
  if (!userKey) {
    const guestQuota = getEffectiveDailyQuota({
      profile: null,
      adminDefaultLimit: settings.defaultDailyLimit,
      adminToolLimit: slug ? (settings.toolDailyLimits[slug] ?? null) : null,
      usedToday: 0,
    });
    if (guestQuota.hasConfiguredLimit && guestQuota.reachedLimit) {
      return {
        allowed: false,
        status: 429,
        code: 'DAILY_LIMIT_REACHED',
        error: `Daily usage limit (${guestQuota.limit}) reached for today.`,
      };
    }
    return {
      allowed: true,
      quota: guestQuota,
    };
  }

  const store = loadDailyUsageStore();
  const adminUserLimit = settings.userDailyLimits[userKey] ?? null;
  const adminToolLimit = slug ? (settings.toolDailyLimits[slug] ?? null) : null;
  const countKey = adminToolLimit !== null && slug ? `${userKey}::${slug}` : userKey;
  const usedToday = Number(store.counts[countKey] ?? 0);

  const quota = getEffectiveDailyQuota({
    profile: caller.profile,
    adminDefaultLimit: settings.defaultDailyLimit,
    adminToolLimit,
    adminUserLimit,
    usedToday,
  });

  if (quota.hasConfiguredLimit && quota.reachedLimit) {
    return {
      allowed: false,
      status: 429,
      code: 'DAILY_LIMIT_REACHED',
      error: `Daily usage limit (${quota.limit}) reached for today.`,
    };
  }

  store.counts[countKey] = usedToday + 1;
  saveDailyUsageStore(store);

  return { allowed: true, quota };
}

export function resetServerStoreForTests(): void {
  cachedSettings = null;
  lastSupabaseReadMs = 0;
  invalidateServerlessToolSettingsCache();
  try {
    if (fs.existsSync(SETTINGS_FILE_PATH)) fs.unlinkSync(SETTINGS_FILE_PATH);
    if (fs.existsSync(USAGE_FILE_PATH)) fs.unlinkSync(USAGE_FILE_PATH);
  } catch {
    // Ignore
  }
}
