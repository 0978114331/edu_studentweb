import type { IncomingMessage } from 'node:http';
import process from 'node:process';

export type AiEngineId = 'gemini' | 'openai' | 'anthropic';
export type GlobalAiEngineSetting = 'auto' | AiEngineId;
export type ToolAiEngineSetting = 'default' | AiEngineId;
export type EnabledAiEnginesMap = Record<AiEngineId, boolean>;

export interface AdminPlatformSettings {
  disabledTools: string[];
  deletedTools?: string[];
  homeToolSlugs?: string[] | null;
  defaultDailyLimit: number | null;
  toolDailyLimits: Record<string, number | null>;
  userDailyLimits: Record<string, number | null>;
  enabledEngines: EnabledAiEnginesMap;
  defaultAiEngine: GlobalAiEngineSetting;
  autoFailover: boolean;
  toolAiEngines: Record<string, ToolAiEngineSetting>;
  updatedAt: string;
}

export const DEFAULT_ENABLED_AI_ENGINES: EnabledAiEnginesMap = {
  gemini: true,
  openai: true,
  anthropic: true,
};

export const DEFAULT_ADMIN_PLATFORM_SETTINGS: AdminPlatformSettings = {
  disabledTools: [],
  deletedTools: [],
  homeToolSlugs: null,
  defaultDailyLimit: null,
  toolDailyLimits: {},
  userDailyLimits: {},
  enabledEngines: { ...DEFAULT_ENABLED_AI_ENGINES },
  defaultAiEngine: 'auto',
  autoFailover: true,
  toolAiEngines: {},
  updatedAt: '',
};

function isValidAiEngineId(value: unknown): value is AiEngineId {
  return value === 'gemini' || value === 'openai' || value === 'anthropic';
}

function normalizeEnabledEngines(raw: unknown): EnabledAiEnginesMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_ENABLED_AI_ENGINES };
  }
  const obj = raw as Record<string, unknown>;
  const normalized: EnabledAiEnginesMap = {
    gemini: typeof obj.gemini === 'boolean' ? obj.gemini : true,
    openai: typeof obj.openai === 'boolean' ? obj.openai : true,
    anthropic: typeof obj.anthropic === 'boolean' ? obj.anthropic : true,
  };
  if (!normalized.gemini && !normalized.openai && !normalized.anthropic) {
    normalized.gemini = true;
  }
  return normalized;
}

function normalizeDefaultAiEngine(raw: unknown): GlobalAiEngineSetting {
  if (raw === 'auto' || isValidAiEngineId(raw)) return raw;
  return 'auto';
}

function normalizeToolAiEngines(raw: unknown): Record<string, ToolAiEngineSetting> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, ToolAiEngineSetting> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey) continue;
    if (isValidAiEngineId(value)) {
      result[cleanKey] = value;
    }
  }
  return result;
}

function normalizeNonNegativeLimit(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return null;
  const floored = Math.floor(num);
  return floored >= 0 ? floored : null;
}

function normalizeLimitRecord(raw: unknown): Record<string, number | null> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number | null> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey) continue;
    const limit = normalizeNonNegativeLimit(value);
    if (limit !== null) {
      result[cleanKey] = limit;
    }
  }
  return result;
}

function normalizeSlugList(raw: unknown): string[] {
  const set = new Set<string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        const clean = item.trim();
        if (clean) set.add(clean);
      }
    }
  }
  return Array.from(set);
}

export function normalizeAdminToolSettings(raw: unknown): AdminPlatformSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ...DEFAULT_ADMIN_PLATFORM_SETTINGS,
      enabledEngines: { ...DEFAULT_ENABLED_AI_ENGINES },
      toolDailyLimits: {},
      userDailyLimits: {},
      toolAiEngines: {},
    };
  }
  const obj = raw as Record<string, unknown>;

  return {
    disabledTools: normalizeSlugList(obj.disabledTools),
    deletedTools: normalizeSlugList(obj.deletedTools),
    homeToolSlugs: Array.isArray(obj.homeToolSlugs) ? normalizeSlugList(obj.homeToolSlugs) : null,
    defaultDailyLimit: normalizeNonNegativeLimit(obj.defaultDailyLimit),
    toolDailyLimits: normalizeLimitRecord(obj.toolDailyLimits),
    userDailyLimits: normalizeLimitRecord(obj.userDailyLimits),
    enabledEngines: normalizeEnabledEngines(obj.enabledEngines),
    defaultAiEngine: normalizeDefaultAiEngine(obj.defaultAiEngine),
    autoFailover: typeof obj.autoFailover === 'boolean' ? obj.autoFailover : true,
    toolAiEngines: normalizeToolAiEngines(obj.toolAiEngines),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
  };
}

export function parseAdminSettingsFromJson(rawJson: string | null | undefined): AdminPlatformSettings {
  if (!rawJson || !rawJson.trim()) {
    return normalizeAdminToolSettings(null);
  }
  try {
    return normalizeAdminToolSettings(JSON.parse(rawJson));
  } catch {
    return normalizeAdminToolSettings(null);
  }
}

export function canUserAccessTool(
  slug: string | null | undefined,
  settings: Pick<AdminPlatformSettings, 'disabledTools' | 'deletedTools'> | null | undefined,
  role?: string | null
): boolean {
  if (!slug) return true;
  const clean = slug.trim();
  if (settings?.deletedTools?.includes(clean)) return false;
  if (role === 'admin') return true;
  if (!settings?.disabledTools?.length) return true;
  return !settings.disabledTools.includes(clean);
}

export interface PublicToolSettings {
  disabledTools: string[];
  deletedTools?: string[];
  homeToolSlugs?: string[] | null;
  defaultDailyLimit: number | null;
  toolDailyLimits: Record<string, number | null>;
  userDailyLimit: number | null;
}

export function sanitizePublicToolSettings(
  settings: AdminPlatformSettings,
  userIdOrEmail?: string | null
): PublicToolSettings {
  const key = userIdOrEmail?.trim() || '';
  return {
    disabledTools: [...settings.disabledTools],
    deletedTools: [...(settings.deletedTools ?? [])],
    homeToolSlugs: settings.homeToolSlugs ? [...settings.homeToolSlugs] : null,
    defaultDailyLimit: settings.defaultDailyLimit,
    toolDailyLimits: { ...settings.toolDailyLimits },
    userDailyLimit: key ? (settings.userDailyLimits[key] ?? null) : null,
  };
}

export function resolveToolSlugForAiRoute(
  pathname: string,
  body?: Record<string, unknown> | null
): string | null {
  const cleanPath = pathname.split('?')[0].toLowerCase();
  const safeBody = body && typeof body === 'object' ? body : {};

  if (cleanPath.endsWith('/api/ai/tool')) {
    return typeof safeBody.slug === 'string' && safeBody.slug.trim() ? safeBody.slug.trim() : null;
  }

  if (cleanPath.endsWith('/api/ai/chat')) {
    const toolContext = safeBody.toolContext as Record<string, unknown> | undefined;
    if (toolContext && typeof toolContext.slug === 'string' && toolContext.slug.trim()) {
      return toolContext.slug.trim();
    }
    if (typeof safeBody.toolSlug === 'string' && safeBody.toolSlug.trim()) {
      return safeBody.toolSlug.trim();
    }
    return 'ai-chat';
  }

  if (cleanPath.endsWith('/api/ai/image')) {
    const mode = typeof safeBody.mode === 'string' ? safeBody.mode.trim().toLowerCase() : '';
    if (mode === 'tryon' || mode === 'retouch') {
      return 'photo-studio';
    }
    if (typeof safeBody.slug === 'string' && safeBody.slug.trim()) {
      return safeBody.slug.trim();
    }
    if (typeof safeBody.toolSlug === 'string' && safeBody.toolSlug.trim()) {
      return safeBody.toolSlug.trim();
    }
    return 'ai-image-generator';
  }

  if (cleanPath.endsWith('/api/ai/transcribe') || cleanPath.endsWith('/api/ai/live-transcribe')) {
    if (typeof safeBody.toolSlug === 'string' && safeBody.toolSlug.trim()) {
      return safeBody.toolSlug.trim();
    }
    return 'ai-voice-report';
  }

  return null;
}

let cachedSettings: AdminPlatformSettings | null = null;
let lastFetchedMs = 0;

function extractBearerToken(req: IncomingMessage): string | null {
  const raw = req.headers.authorization;
  const headerStr = Array.isArray(raw) ? raw[0] : raw;
  if (!headerStr || typeof headerStr !== 'string') return null;
  const match = headerStr.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

interface ResolvedCallerContext {
  userId: string | null;
  role: string | null;
  isProActive: boolean;
  proDailyLimit: number | null;
}

function isProfileProActive(prof: {
  plan?: string | null;
  role?: string | null;
  pro_expires_at?: string | null;
}): boolean {
  if (prof.role === 'admin' || prof.role === 'teacher') return true;
  if (prof.plan !== 'pro') return false;
  if (!prof.pro_expires_at) return true;
  const expiry = Date.parse(prof.pro_expires_at);
  return Number.isNaN(expiry) || expiry > Date.now();
}

async function resolveCallerContext(req: IncomingMessage): Promise<ResolvedCallerContext> {
  const empty: ResolvedCallerContext = { userId: null, role: null, isProActive: false, proDailyLimit: null };
  const token = extractBearerToken(req);
  if (!token) return empty;

  const url = (process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (url && anonKey) {
    try {
      const userRes = await fetch(`${url}/auth/v1/user`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(2500),
      });
      if (!userRes.ok) return empty;
      const userData = (await userRes.json()) as { id?: string };
      if (!userData?.id) return empty;

      const profileRes = await fetch(
        `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(userData.id)}&select=role,plan,pro_expires_at,pro_daily_limit&limit=1`,
        {
          headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(2500),
        }
      );
      if (profileRes.ok) {
        const rows = (await profileRes.json()) as Array<{
          role?: string;
          plan?: string;
          pro_expires_at?: string | null;
          pro_daily_limit?: number | null;
        }>;
        const prof = rows?.[0];
        if (prof) {
          return {
            userId: userData.id,
            role: prof.role ?? 'user',
            isProActive: isProfileProActive(prof),
            proDailyLimit: normalizeNonNegativeLimit(prof.pro_daily_limit),
          };
        }
      }
      return { userId: userData.id, role: 'user', isProActive: false, proDailyLimit: null };
    } catch {
      return empty;
    }
  }

  if (token.startsWith('mock-access-token-')) {
    const userId = token.slice('mock-access-token-'.length).trim() || null;
    const rawCode = req.headers['x-admin-code'];
    const adminCodeHeader = Array.isArray(rawCode) ? rawCode[0] : rawCode;
    const configuredAdminCode = (process.env.ADMIN_ACCESS_CODE || 'EDU-ADMIN-2026').trim();
    const hasValidAdminCode =
      typeof adminCodeHeader === 'string' &&
      configuredAdminCode.length > 0 &&
      adminCodeHeader.trim() === configuredAdminCode;
    const role = userId === 'user-admin-1' || hasValidAdminCode ? 'admin' : 'user';
    return {
      userId,
      role,
      isProActive: role === 'admin',
      proDailyLimit: null,
    };
  }
  return empty;
}

export async function getServerlessToolSettings(): Promise<AdminPlatformSettings> {
  const url = (process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey) {
    return normalizeAdminToolSettings(null);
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
  return cachedSettings ?? normalizeAdminToolSettings(null);
}

export async function assertToolEnabledForRequest(
  req: IncomingMessage,
  slug: string | null
): Promise<
  | { allowed: true; settings: AdminPlatformSettings }
  | { allowed: false; status: number; code: string; error: string }
> {
  const settings = await getServerlessToolSettings();
  const toolCap = slug ? (settings.toolDailyLimits[slug] ?? null) : null;
  const hasZeroDefault = settings.defaultDailyLimit === 0;
  const hasZeroUserCap = Object.values(settings.userDailyLimits).some((v) => v === 0);
  const needsZeroQuotaCheck = toolCap === 0 || hasZeroDefault || hasZeroUserCap;

  const isDisabledOrDeleted =
    Boolean(slug) &&
    (settings.disabledTools.includes(slug!) || settings.deletedTools?.includes(slug!));

  if (!isDisabledOrDeleted && !needsZeroQuotaCheck) {
    return { allowed: true, settings };
  }

  const caller = await resolveCallerContext(req);

  if (slug && !canUserAccessTool(slug, settings, caller.role)) {
    return {
      allowed: false,
      status: 403,
      code: 'TOOL_DISABLED',
      error: 'This EDU tool is currently disabled by the administrator.',
    };
  }

  if (caller.role !== 'admin') {
    const userCap = caller.userId ? (settings.userDailyLimits[caller.userId] ?? null) : null;
    const zeroBlocked =
      toolCap === 0 ||
      userCap === 0 ||
      caller.proDailyLimit === 0 ||
      (!caller.isProActive && toolCap === null && userCap === null && settings.defaultDailyLimit === 0);

    if (zeroBlocked) {
      return {
        allowed: false,
        status: 429,
        code: 'DAILY_LIMIT_REACHED',
        error: 'Daily usage limit (0) reached for today.',
      };
    }
  }

  return { allowed: true, settings };
}
