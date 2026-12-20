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

export function isToolVisibleInCatalog(
  slug: string | null | undefined,
  settings: Pick<AdminPlatformSettings, 'disabledTools' | 'deletedTools'> | null | undefined
): boolean {
  if (!slug) return true;
  const clean = slug.trim();
  if (settings?.deletedTools?.includes(clean)) return false;
  if (settings?.disabledTools?.includes(clean)) return false;
  return true;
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
