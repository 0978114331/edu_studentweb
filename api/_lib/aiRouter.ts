export type AiEngine = 'openai' | 'gemini';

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
