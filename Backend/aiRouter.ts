import type { AdminPlatformSettings } from '../Frontend/lib/toolPermissions.ts';

export type AiEngine = 'openai' | 'gemini' | 'anthropic';

const CLAUDE_PRIMARY_TEXT_TOOLS = new Set([
  'ai-programming',
  'ai-coding-helper',
  'code-runner',
]);

const OPENAI_PRIMARY_TEXT_TOOLS = new Set([
  'ai-math-solver',
  'ai-presentation',
  'ai-voice-report',
]);

const OPENAI_IMAGE_TOOLS = new Set([
  'ai-image-generator',
  'ai-logo-generator',
]);

const CODING_INTENT_RE =
  /(?:```|<!doctype|<html|<script|<style|\b(?:html|css|javascript|typescript|tsx|jsx|python|java|c\+\+|cpp|php|sql|react|vue|node\.js|tailwind|bootstrap|regex|algorithm|function|class|component|navbar|card|responsive|api|bug|debug|refactor|compile|syntax|code)\b|សរសេរកូដ|កូដ|កម្មវិធី|វេបសាយ|បង្កើតកាត|ហ្វាំងសិន)/i;

export function hasCodingIntent(messagesOrText: unknown, slug?: string): boolean {
  if (slug && CLAUDE_PRIMARY_TEXT_TOOLS.has(slug)) return true;
  if (typeof messagesOrText === 'string') {
    return CODING_INTENT_RE.test(messagesOrText);
  }
  if (!Array.isArray(messagesOrText)) return false;
  for (let i = messagesOrText.length - 1; i >= 0; i--) {
    const item = messagesOrText[i] as { role?: unknown; content?: unknown; attachments?: unknown } | null;
    if (item && item.role === 'user') {
      if (typeof item.content === 'string' && CODING_INTENT_RE.test(item.content)) {
        return true;
      }
      if (Array.isArray(item.attachments)) {
        for (const att of item.attachments) {
          if (att && typeof att === 'object' && (att as { kind?: unknown }).kind === 'text') {
            return true;
          }
        }
      }
      break;
    }
  }
  return false;
}

export function getEnginePreference(slug?: string, isCoding = false): AiEngine {
  if (slug && CLAUDE_PRIMARY_TEXT_TOOLS.has(slug)) {
    return 'anthropic';
  }
  if (slug && (OPENAI_PRIMARY_TEXT_TOOLS.has(slug) || OPENAI_IMAGE_TOOLS.has(slug))) {
    return 'openai';
  }
  if (isCoding && (!slug || slug === 'ai-chat')) {
    return 'anthropic';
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
  isCoding?: boolean;
}): AiEngine {
  const { slug, settings, hasPdf, isCoding } = params;
  const toolOverride = slug ? settings?.toolAiEngines?.[slug] : undefined;
  let preferred: AiEngine;

  if (toolOverride && toolOverride !== 'default') {
    preferred = toolOverride;
  } else if (settings?.defaultAiEngine && settings.defaultAiEngine !== 'auto') {
    preferred = settings.defaultAiEngine;
  } else {
    preferred = getEnginePreference(slug, isCoding);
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
  isCoding?: boolean;
  capableEngines?: AiEngine[];
}): AiEngine[] {
  const { slug, settings, configured, hasPdf, isCoding } = params;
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

  const preferred = resolvePreferredEngine({ slug, settings, hasPdf, isCoding });
  const codingRequest = Boolean(isCoding || (slug && CLAUDE_PRIMARY_TEXT_TOOLS.has(slug)));
  const fallbackPool: AiEngine[] =
    preferred === 'openai'
      ? codingRequest
        ? ['openai', 'anthropic', 'gemini']
        : ['openai', 'gemini', 'anthropic']
      : preferred === 'anthropic'
        ? ['anthropic', 'gemini', 'openai']
        : codingRequest
          ? ['gemini', 'anthropic', 'openai']
          : ['gemini', 'openai', 'anthropic'];

  const eligible = fallbackPool.filter(isEligible);
  if (!autoFailover) {
    if (isEligible(preferred)) return [preferred];
    // Even if autoFailover is off, if the preferred engine is disabled or unconfigured,
    // use the single available enabled engine instead of failing with NO_AI_ENGINE_ENABLED.
    return eligible.length > 0 ? [eligible[0]] : [];
  }

  return eligible;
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

  const eligible = ordered.filter(isEligible);
  if (!autoFailover) {
    if (isEligible(preferred)) return [preferred];
    return eligible.length > 0 ? [eligible[0]] : [];
  }
  return eligible;
}
