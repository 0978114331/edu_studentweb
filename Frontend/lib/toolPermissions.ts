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
