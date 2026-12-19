import type { AdminPlatformSettings } from '../src/lib/toolPermissions.ts';

export type AiEngine = 'openai' | 'gemini' | 'anthropic';

const OPENAI_PRIMARY_TEXT_TOOLS = new Set([
  'ai-math-solver',
  'ai-presentation',
  'ai-voice-report',
]);

const OPENAI_IMAGE_TOOLS = new Set([
  'ai-image-generator',
  'ai-logo-generator',
]);

export function getEnginePreference(slug?: string): AiEngine {
  if (!slug) return 'gemini';
  if (OPENAI_PRIMARY_TEXT_TOOLS.has(slug) || OPENAI_IMAGE_TOOLS.has(slug)) {
    return 'openai';
  }
  return 'gemini';
}

export function isImageGenerationTool(slug?: string): boolean {
  return Boolean(slug && OPENAI_IMAGE_TOOLS.has(slug));
}

export function hasBinaryPdfAttachment(messages: unknown): boolean {
  if (!Array.isArray(messages)) return false;
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    const atts = (msg as { attachments?: unknown }).attachments;
    if (!Array.isArray(atts)) continue;
    for (const att of atts) {
      if (att && typeof att === 'object' && (att as { kind?: unknown }).kind === 'pdf') {
        return true;
      }
    }
  }
  return false;
}

export function resolvePreferredEngine(params: {
  slug?: string;
  settings?: Partial<AdminPlatformSettings> | null;
  hasPdf?: boolean;
}): AiEngine {
  const { slug, settings, hasPdf } = params;
  const toolOverride = slug ? settings?.toolAiEngines?.[slug] : undefined;
  let preferred: AiEngine;

  if (toolOverride && toolOverride !== 'default') {
    preferred = toolOverride;
  } else if (settings?.defaultAiEngine && settings.defaultAiEngine !== 'auto') {
    preferred = settings.defaultAiEngine;
  } else {
    preferred = getEnginePreference(slug);
  }

  if (hasPdf && preferred === 'openai') {
    return 'gemini';
  }
  return preferred;
}

export function resolveProviderOrder(params: {
  slug?: string;
  settings?: Partial<AdminPlatformSettings> | null;
  configured: Record<AiEngine, boolean>;
  hasPdf?: boolean;
  capableEngines?: AiEngine[];
}): AiEngine[] {
  const { slug, settings, configured, hasPdf } = params;
  const enabledEngines = settings?.enabledEngines ?? {
    gemini: true,
    openai: true,
    anthropic: true,
  };
  const autoFailover = settings?.autoFailover !== false;
  const capable: AiEngine[] =
    params.capableEngines ?? (hasPdf ? ['gemini', 'anthropic'] : ['gemini', 'openai', 'anthropic']);

  const isEligible = (engine: AiEngine) =>
    Boolean(configured[engine] && enabledEngines[engine] !== false && capable.includes(engine));

  const preferred = resolvePreferredEngine({ slug, settings, hasPdf });
  const fallbackPool: AiEngine[] =
    preferred === 'openai'
      ? ['openai', 'gemini', 'anthropic']
      : preferred === 'anthropic'
        ? ['anthropic', 'gemini', 'openai']
        : ['gemini', 'openai', 'anthropic'];

  if (!autoFailover) {
    return isEligible(preferred) ? [preferred] : [];
  }

  return fallbackPool.filter(isEligible);
}

export function resolveImageProviderOrder(params: {
  slug?: string;
  settings?: Partial<AdminPlatformSettings> | null;
  configured: { gemini: boolean; openai: boolean };
}): Array<'openai' | 'gemini'> {
  const { slug, settings, configured } = params;
  const enabledEngines = settings?.enabledEngines ?? {
    gemini: true,
    openai: true,
    anthropic: true,
  };
  const autoFailover = settings?.autoFailover !== false;
  const toolOverride = slug ? settings?.toolAiEngines?.[slug] : undefined;

  let preferred: 'openai' | 'gemini' = 'openai';
  if (toolOverride === 'gemini' || toolOverride === 'openai') {
    preferred = toolOverride;
  } else if (settings?.defaultAiEngine === 'gemini' || settings?.defaultAiEngine === 'openai') {
    preferred = settings.defaultAiEngine;
  }

  const isEligible = (engine: 'openai' | 'gemini') =>
    Boolean(configured[engine] && enabledEngines[engine] !== false);

  const ordered: Array<'openai' | 'gemini'> =
    preferred === 'gemini' ? ['gemini', 'openai'] : ['openai', 'gemini'];

  if (!autoFailover) {
    return isEligible(preferred) ? [preferred] : [];
  }
  return ordered.filter(isEligible);
}
