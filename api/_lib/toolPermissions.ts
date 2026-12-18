import type { IncomingMessage } from 'node:http';
import process from 'node:process';
import {
  DEFAULT_ADMIN_PLATFORM_SETTINGS,
  canUserAccessTool,
  parseAdminSettingsFromJson,
  type AdminPlatformSettings,
} from '../../src/lib/toolPermissions';

let cachedSettings: AdminPlatformSettings | null = null;
let lastFetchedMs = 0;

function extractBearerToken(req: IncomingMessage): string | null {
  const raw = req.headers.authorization;
  const headerStr = Array.isArray(raw) ? raw[0] : raw;
  if (!headerStr || typeof headerStr !== 'string') return null;
  const match = headerStr.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

async function resolveCallerRole(req: IncomingMessage): Promise<string | null> {
  const token = extractBearerToken(req);
  if (!token) return null;

  const url = (process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (url && anonKey) {
    try {
      const userRes = await fetch(`${url}/auth/v1/user`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(2500),
      });
      if (!userRes.ok) return null;
      const userData = (await userRes.json()) as { id?: string };
      if (!userData?.id) return null;

      const profileRes = await fetch(
        `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(userData.id)}&select=role&limit=1`,
        {
          headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(2500),
        }
      );
      if (profileRes.ok) {
        const rows = (await profileRes.json()) as Array<{ role?: string }>;
        return rows?.[0]?.role ?? 'user';
      }
      return 'user';
    } catch {
      return null;
    }
  }

  if (token === 'mock-access-token-user-admin-1') return 'admin';
  if (token.startsWith('mock-access-token-')) return 'user';
  return null;
}

export async function getServerlessToolSettings(): Promise<AdminPlatformSettings> {
  const url = (process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey) {
    return DEFAULT_ADMIN_PLATFORM_SETTINGS;
  }

  const now = Date.now();
  if (cachedSettings && now - lastFetchedMs < 5_000) {
    return cachedSettings;
  }

  try {
    lastFetchedMs = now;
    const res = await fetch(
      `${url}/rest/v1/site_content?section=eq.admin&key=eq.tool_settings&select=value_en&limit=1`,
      {
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ value_en?: string }>;
      if (Array.isArray(rows) && rows[0]?.value_en) {
        cachedSettings = parseAdminSettingsFromJson(rows[0].value_en);
        return cachedSettings;
      }
    }
  } catch {
    // Allow fallback cleanly on network hiccup
  }
  return cachedSettings ?? DEFAULT_ADMIN_PLATFORM_SETTINGS;
}

export async function assertToolEnabledForRequest(
  req: IncomingMessage,
  slug: string | null
): Promise<{ allowed: true } | { allowed: false; status: number; code: string; error: string }> {
  if (!slug) return { allowed: true };
  const settings = await getServerlessToolSettings();
  if (!settings.disabledTools.includes(slug)) {
    return { allowed: true };
  }
  const role = await resolveCallerRole(req);
  if (canUserAccessTool(slug, settings, role)) {
    return { allowed: true };
  }
  return {
    allowed: false,
    status: 403,
    code: 'TOOL_DISABLED',
    error: 'This AI tool is currently disabled by the administrator.',
  };
}
