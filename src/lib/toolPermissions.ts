export interface AdminPlatformSettings {
  disabledTools: string[];
  defaultDailyLimit: number | null;
  toolDailyLimits: Record<string, number | null>;
  userDailyLimits: Record<string, number | null>;
  updatedAt: string;
}

export interface PublicToolSettings {
  disabledTools: string[];
  defaultDailyLimit: number | null;
  toolDailyLimits: Record<string, number | null>;
  myDailyLimit: number | null;
  updatedAt: string;
}

export const ADMIN_SETTINGS_SITE_CONTENT_SECTION = 'admin';
export const ADMIN_SETTINGS_SITE_CONTENT_KEY = 'tool_settings';

export const DEFAULT_ADMIN_PLATFORM_SETTINGS: AdminPlatformSettings = {
  disabledTools: [],
  defaultDailyLimit: null,
  toolDailyLimits: {},
  userDailyLimits: {},
  updatedAt: '',
};

export function normalizePositiveLimit(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return null;
  const floored = Math.floor(num);
  return floored > 0 ? floored : null;
}

function normalizeLimitRecord(raw: unknown): Record<string, number | null> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number | null> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey) continue;
    const limit = normalizePositiveLimit(value);
    if (limit !== null) {
      result[cleanKey] = limit;
    }
  }
  return result;
}

export function normalizeAdminToolSettings(raw: unknown): AdminPlatformSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_ADMIN_PLATFORM_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const disabledSet = new Set<string>();
  if (Array.isArray(obj.disabledTools)) {
    for (const item of obj.disabledTools) {
      if (typeof item === 'string') {
        const clean = item.trim();
        if (clean) disabledSet.add(clean);
      }
    }
  }

  return {
    disabledTools: Array.from(disabledSet),
    defaultDailyLimit: normalizePositiveLimit(obj.defaultDailyLimit),
    toolDailyLimits: normalizeLimitRecord(obj.toolDailyLimits),
    userDailyLimits: normalizeLimitRecord(obj.userDailyLimits),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
  };
}

export function parseAdminSettingsFromJson(rawJson: string | null | undefined): AdminPlatformSettings {
  if (!rawJson || !rawJson.trim()) {
    return { ...DEFAULT_ADMIN_PLATFORM_SETTINGS };
  }
  try {
    return normalizeAdminToolSettings(JSON.parse(rawJson));
  } catch {
    return { ...DEFAULT_ADMIN_PLATFORM_SETTINGS };
  }
}

export function serializeAdminSettings(settings: AdminPlatformSettings): string {
  return JSON.stringify(normalizeAdminToolSettings(settings));
}

export function isToolDisabled(
  slug: string | null | undefined,
  settings: Pick<AdminPlatformSettings, 'disabledTools'> | null | undefined
): boolean {
  if (!slug || !settings?.disabledTools?.length) return false;
  return settings.disabledTools.includes(slug.trim());
}

/**
 * Normal users (guests, students, teachers) cannot access disabled tools.
 * Admins retain visibility and ability to preview/manage tools.
 */
export function canUserAccessTool(
  slug: string | null | undefined,
  settings: Pick<AdminPlatformSettings, 'disabledTools'> | null | undefined,
  role?: string | null
): boolean {
  if (!slug) return true;
  if (role === 'admin') return true;
  return !isToolDisabled(slug, settings);
}

export function sanitizePublicToolSettings(
  settings: AdminPlatformSettings,
  currentUserId?: string | null
): PublicToolSettings {
  const normalized = normalizeAdminToolSettings(settings);
  const uid = currentUserId?.trim();
  return {
    disabledTools: normalized.disabledTools,
    defaultDailyLimit: normalized.defaultDailyLimit,
    toolDailyLimits: normalized.toolDailyLimits,
    myDailyLimit: uid ? (normalized.userDailyLimits[uid] ?? null) : null,
    updatedAt: normalized.updatedAt,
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

export function applyToolToggle(
  settings: AdminPlatformSettings,
  slug: string,
  enabled: boolean,
  nowIso: string = new Date().toISOString()
): AdminPlatformSettings {
  const normalized = normalizeAdminToolSettings(settings);
  const cleanSlug = slug.trim();
  const nextSet = new Set(normalized.disabledTools);
  if (enabled) {
    nextSet.delete(cleanSlug);
  } else if (cleanSlug) {
    nextSet.add(cleanSlug);
  }
  return {
    ...normalized,
    disabledTools: Array.from(nextSet),
    updatedAt: nowIso,
  };
}
