import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

export type AiEngineId = 'gemini' | 'openai' | 'anthropic';
export type GlobalAiEngineSetting = 'auto' | AiEngineId;
export type ToolAiEngineSetting = 'default' | AiEngineId;
export type EnabledAiEnginesMap = Record<AiEngineId, boolean>;

export interface ToolPlanOverride {
  is_pro: boolean;
  price?: number;
  cost?: number;
}

export interface AdminPlatformSettings {
  disabledTools: string[];
  deletedTools?: string[];
  homeToolSlugs?: string[] | null;
  defaultDailyLimit: number | null;
  toolDailyLimits: Record<string, number | null>;
  userDailyLimits: Record<string, number | null>;
  toolPlanOverrides?: Record<string, ToolPlanOverride>;
  proToolFreeTrials?: Record<string, number>;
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
  toolPlanOverrides: {},
  proToolFreeTrials: {},
  enabledEngines: { ...DEFAULT_ENABLED_AI_ENGINES },
  defaultAiEngine: 'auto',
  autoFailover: true,
  toolAiEngines: {},
  updatedAt: '',
};

const DEFAULT_PRO_TOOL_COSTS: Record<string, number> = {
  'ai-pdf-reader': 1,
  'ai-doc-summarizer': 1,
  'ai-image-generator': 1,
  'ai-logo-generator': 1,
  'ai-presentation': 1,
  'ai-research': 1,
  'photo-studio': 1,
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

function normalizeToolPlanOverrides(raw: unknown): Record<string, ToolPlanOverride> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, ToolPlanOverride> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const obj = value as Record<string, unknown>;
    if (typeof obj.is_pro !== 'boolean') continue;
    const rawPrice = typeof obj.price === 'number' ? obj.price : Number(obj.price);
    const rawCost = typeof obj.cost === 'number' ? obj.cost : Number(obj.cost);
    const next: ToolPlanOverride = {
      is_pro: obj.is_pro,
    };
    if (obj.is_pro) {
      if (Number.isFinite(rawPrice) && rawPrice >= 0) {
        next.price = Math.round(rawPrice * 100) / 100;
      }
      if (Number.isFinite(rawCost) && rawCost >= 0) {
        next.cost = Math.round(rawCost);
      }
    } else {
      next.price = 0;
      next.cost = 0;
    }
    result[cleanKey] = next;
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

function normalizeTrialRecord(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey) continue;
    const num = normalizeNonNegativeLimit(value);
    if (num !== null && num > 0) {
      result[cleanKey] = Math.min(100, num);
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
      toolPlanOverrides: {},
      proToolFreeTrials: {},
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
    toolPlanOverrides: normalizeToolPlanOverrides(obj.toolPlanOverrides),
    proToolFreeTrials: normalizeTrialRecord(obj.proToolFreeTrials),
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

export function resolveEffectiveToolPlan(
  tool: {
    slug: string;
    is_pro?: boolean;
    price?: number;
    cost?: number;
  },
  settings?: Pick<AdminPlatformSettings, 'toolPlanOverrides'> | null,
  creditPerUsd = 20
): { is_pro: boolean; price: number; creditCost: number } {
  const cleanSlug = String(tool.slug || '').trim();
  const rate = Math.max(1, Math.round(creditPerUsd || 20));
  const override = cleanSlug ? settings?.toolPlanOverrides?.[cleanSlug] : undefined;

  if (override) {
    if (!override.is_pro) {
      return { is_pro: false, price: 0, creditCost: 0 };
    }
    const baseCost =
      typeof override.cost === 'number' && override.cost > 0
        ? Math.round(override.cost)
        : typeof override.price === 'number' && override.price > 0
          ? Math.max(1, Math.round(override.price * rate))
          : typeof tool.cost === 'number' && tool.cost > 0
            ? Math.round(tool.cost)
            : typeof tool.price === 'number' && tool.price > 0
              ? Math.max(1, Math.round(tool.price * rate))
              : DEFAULT_PRO_TOOL_COSTS[cleanSlug] ?? 1;
    const hasCustomCost = typeof override.cost === 'number' && override.cost > 0;
    const resolvedPrice = hasCustomCost
      ? Math.max(0.01, Math.round((baseCost / rate) * 100) / 100)
      : typeof override.price === 'number' && override.price > 0
        ? Math.round(override.price * 100) / 100
        : Math.max(0.01, Math.round((baseCost / rate) * 100) / 100);
    return {
      is_pro: true,
      price: resolvedPrice,
      creditCost: baseCost,
    };
  }

  const isPro = Boolean(tool.is_pro);
  if (!isPro) {
    return { is_pro: false, price: 0, creditCost: 0 };
  }
  const creditCost =
    typeof tool.cost === 'number' && tool.cost > 0
      ? Math.round(tool.cost)
      : DEFAULT_PRO_TOOL_COSTS[cleanSlug] ??
        (typeof tool.price === 'number' && tool.price > 0
          ? Math.max(1, Math.round(tool.price * rate))
          : 1);
  const price =
    typeof tool.price === 'number' && tool.price > 0
      ? Number(tool.price)
      : Math.round((creditCost / rate) * 100) / 100;

  return {
    is_pro: true,
    price,
    creditCost,
  };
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

export interface ProToolFreeTrialInfo {
  trialLimit: number;
  usedTrials: number;
  remainingTrials: number;
  hasFreeTrialAvailable: boolean;
}

export function getProToolFreeTrialInfo(params: {
  slug: string | null | undefined;
  isProTool: boolean;
  settings?: Pick<AdminPlatformSettings, 'proToolFreeTrials'> | null;
  toolTrialUsage?: Record<string, number> | null;
}): ProToolFreeTrialInfo {
  const cleanSlug = String(params.slug || '').trim();
  if (!cleanSlug || !params.isProTool) {
    return {
      trialLimit: 0,
      usedTrials: 0,
      remainingTrials: 0,
      hasFreeTrialAvailable: false,
    };
  }
  const rawLimit = params.settings?.proToolFreeTrials?.[cleanSlug];
  const trialLimit =
    typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(100, Math.floor(rawLimit))
      : 0;
  const rawUsed = params.toolTrialUsage?.[cleanSlug];
  const usedTrials =
    typeof rawUsed === 'number' && Number.isFinite(rawUsed) && rawUsed > 0
      ? Math.floor(rawUsed)
      : 0;
  const remainingTrials = Math.max(0, trialLimit - usedTrials);
  return {
    trialLimit,
    usedTrials,
    remainingTrials,
    hasFreeTrialAvailable: remainingTrials > 0,
  };
}

export interface PublicToolSettings {
  disabledTools: string[];
  deletedTools?: string[];
  homeToolSlugs?: string[] | null;
  defaultDailyLimit: number | null;
  toolDailyLimits: Record<string, number | null>;
  userDailyLimit: number | null;
  toolPlanOverrides?: Record<string, ToolPlanOverride>;
  proToolFreeTrials?: Record<string, number>;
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
    toolPlanOverrides: { ...(settings.toolPlanOverrides ?? {}) },
    proToolFreeTrials: { ...(settings.proToolFreeTrials ?? {}) },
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

const DATA_DIR = process.env.VERCEL
  ? path.resolve(os.tmpdir(), 'edu-data')
  : path.resolve(process.cwd(), '.data');
const USAGE_FILE_PATH = path.resolve(DATA_DIR, 'daily-usage-counts.json');

interface DailyUsageStore {
  date: string;
  counts: Record<string, number>;
}

function getTodayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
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
    // Reset cleanly on read error
  }
  return { date: today, counts: {} };
}

function saveDailyUsageStore(store: DailyUsageStore): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(USAGE_FILE_PATH, JSON.stringify(store), 'utf8');
  } catch {
    // Ignore read-only filesystem errors gracefully
  }
}

export function invalidateServerlessToolSettingsCache(next?: AdminPlatformSettings | null): void {
  if (next) {
    cachedSettings = normalizeAdminToolSettings(next);
    lastFetchedMs = Date.now();
  } else {
    cachedSettings = null;
    lastFetchedMs = 0;
  }
}

function getSupabaseEnv(): { url: string; anonKey: string; serviceKey: string } {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, anonKey, serviceKey };
}

function extractBearerToken(req: IncomingMessage): string | null {
  const raw = req.headers.authorization;
  const headerStr = Array.isArray(raw) ? raw[0] : raw;
  if (!headerStr || typeof headerStr !== 'string') return null;
  const match = headerStr.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

function extractClientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'anon';
}

interface ResolvedCallerContext {
  userId: string | null;
  email: string | null;
  role: string | null;
  isProActive: boolean;
  proDailyLimit: number | null;
  bearerToken: string | null;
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
  const empty: ResolvedCallerContext = {
    userId: null,
    email: null,
    role: null,
    isProActive: false,
    proDailyLimit: null,
    bearerToken: null,
  };
  const token = extractBearerToken(req);
  if (!token) return empty;

  const { url, anonKey, serviceKey } = getSupabaseEnv();
  if (url && (anonKey || serviceKey)) {
    const apiKey = anonKey || serviceKey;
    try {
      const userRes = await fetch(`${url}/auth/v1/user`, {
        headers: { apikey: apiKey, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(2500),
      });
      if (!userRes.ok) return empty;
      const userData = (await userRes.json()) as { id?: string; email?: string };
      if (!userData?.id) return empty;

      const profileAuth = serviceKey || token;
      const profileRes = await fetch(
        `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(userData.id)}&select=role,plan,pro_expires_at,pro_daily_limit&limit=1`,
        {
          headers: { apikey: serviceKey || apiKey, Authorization: `Bearer ${profileAuth}` },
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
            email: typeof userData.email === 'string' ? userData.email : null,
            role: prof.role ?? 'user',
            isProActive: isProfileProActive(prof),
            proDailyLimit: normalizeNonNegativeLimit(prof.pro_daily_limit),
            bearerToken: token,
          };
        }
      }
      return {
        userId: userData.id,
        email: typeof userData.email === 'string' ? userData.email : null,
        role: 'user',
        isProActive: false,
        proDailyLimit: null,
        bearerToken: token,
      };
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
      email: null,
      role,
      isProActive: role === 'admin',
      proDailyLimit: null,
      bearerToken: token,
    };
  }
  return empty;
}

async function fetchSupabaseTodayUsageCount(userId: string, bearerToken: string | null): Promise<number> {
  const { url, anonKey, serviceKey } = getSupabaseEnv();
  const auth = serviceKey || bearerToken;
  const apiKey = serviceKey || anonKey;
  if (!url || !apiKey || !auth) return 0;
  try {
    const startOfDay = `${getTodayUtcDate()}T00:00:00.000Z`;
    const res = await fetch(
      `${url}/rest/v1/usage_logs?user_id=eq.${encodeURIComponent(userId)}&created_at=gte.${encodeURIComponent(startOfDay)}&select=id`,
      {
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${auth}`,
          Prefer: 'count=exact',
          Range: '0-0',
        },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (!res.ok) return 0;
    const rangeHeader = res.headers.get('content-range');
    if (rangeHeader) {
      const slashIdx = rangeHeader.indexOf('/');
      if (slashIdx !== -1) {
        const total = Number(rangeHeader.slice(slashIdx + 1));
        if (Number.isFinite(total) && total >= 0) return total;
      }
    }
    const rows = (await res.json()) as unknown[];
    return Array.isArray(rows) ? rows.length : 0;
  } catch {
    return 0;
  }
}

export async function getServerlessToolSettings(): Promise<AdminPlatformSettings> {
  const { url, anonKey, serviceKey } = getSupabaseEnv();
  const apiKey = anonKey || serviceKey;
  if (!url || !apiKey) {
    return normalizeAdminToolSettings(null);
  }

  const now = Date.now();
  if (cachedSettings && now - lastFetchedMs < 5_000) {
    return cachedSettings;
  }

  try {
    lastFetchedMs = now;
    const auth = serviceKey || apiKey;
    const res = await fetch(
      `${url}/rest/v1/site_content?section=eq.admin&key=eq.tool_settings&select=value_en&limit=1`,
      {
        headers: { apikey: apiKey, Authorization: `Bearer ${auth}` },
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
  slug: string | null,
  options?: { consumeQuota?: boolean }
): Promise<
  | { allowed: true; settings: AdminPlatformSettings }
  | { allowed: false; status: number; code: string; error: string }
> {
  const settings = await getServerlessToolSettings();
  const toolCap = slug ? (settings.toolDailyLimits[slug] ?? null) : null;
  const hasAnyQuota =
    toolCap !== null ||
    settings.defaultDailyLimit !== null ||
    Object.keys(settings.userDailyLimits).length > 0;

  const isDisabledOrDeleted =
    Boolean(slug) &&
    (settings.disabledTools.includes(slug!) || settings.deletedTools?.includes(slug!));

  if (!isDisabledOrDeleted && !hasAnyQuota) {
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
    const userCap =
      caller.userId && settings.userDailyLimits[caller.userId] !== undefined
        ? settings.userDailyLimits[caller.userId]
        : caller.email && settings.userDailyLimits[caller.email] !== undefined
          ? settings.userDailyLimits[caller.email]
          : null;

    const effectiveCap = caller.isProActive
      ? toolCap === 0
        ? 0
        : (caller.proDailyLimit ?? userCap)
      : toolCap === 0
        ? 0
        : (userCap ?? toolCap ?? settings.defaultDailyLimit);

    if (effectiveCap === 0) {
      return {
        allowed: false,
        status: 429,
        code: 'DAILY_LIMIT_REACHED',
        error: 'Daily usage limit (0) reached for today.',
      };
    }

    if (effectiveCap !== null && effectiveCap > 0) {
      const counterKey = caller.userId || `guest:${extractClientIp(req)}`;
      const store = loadDailyUsageStore();
      const localCount = Number(store.counts[counterKey] ?? 0);
      const supaCount = caller.userId
        ? await fetchSupabaseTodayUsageCount(caller.userId, caller.bearerToken)
        : 0;
      const usedToday = Math.max(localCount, supaCount);

      if (usedToday >= effectiveCap) {
        return {
          allowed: false,
          status: 429,
          code: 'DAILY_LIMIT_REACHED',
          error: `Daily usage limit (${effectiveCap}) reached for today.`,
        };
      }

      if (options?.consumeQuota !== false) {
        store.counts[counterKey] = usedToday + 1;
        saveDailyUsageStore(store);
      }
    }
  }

  return { allowed: true, settings };
}
