export interface AttachmentInput {
  name: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'text';
  data: string;
}

export interface ChatMessageInput {
  role: 'user' | 'assistant';
  content: string;
  attachments?: AttachmentInput[];
}

export type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export interface GeminiContentItem {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export type AiProviderId = 'gemini' | 'openai' | 'anthropic';

export interface MappedAiError {
  status: number;
  code: string;
  message: string;
  engine?: AiProviderId;
}

const MAX_HISTORY_MESSAGES = 16;
const MAX_MESSAGE_CHARS = 16000;
const MAX_ATTACHMENTS_PER_MESSAGE = 4;
const MAX_INLINE_DATA_TURNS = 2;

export function buildGeminiParts(text: string, attachments?: unknown): GeminiPart[] {
  const parts: GeminiPart[] = [];
  const validAttachments = Array.isArray(attachments)
    ? attachments.slice(0, MAX_ATTACHMENTS_PER_MESSAGE)
    : [];

  for (const raw of validAttachments) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<AttachmentInput>;
    const name = typeof item.name === 'string' ? item.name.slice(0, 120) : 'file';
    const mimeType = typeof item.mimeType === 'string' ? item.mimeType.trim() : '';
    const data = typeof item.data === 'string' ? item.data : '';
    if (!data) continue;

    if (item.kind === 'text') {
      parts.push({
        text: `[Attached file: ${name}]\n\`\`\`\n${data.slice(0, 60000)}\n\`\`\``,
      });
    } else if (
      (item.kind === 'image' || item.kind === 'pdf') &&
      mimeType &&
      (mimeType.startsWith('image/') || mimeType === 'application/pdf')
    ) {
      parts.push({
        inlineData: {
          mimeType,
          data,
        },
      });
    }
  }

  const trimmed = text.trim().slice(0, MAX_MESSAGE_CHARS);
  if (trimmed) {
    parts.push({ text: trimmed });
  } else if (parts.length > 0) {
    parts.push({ text: 'Please analyze and explain the attached file(s).' });
  }

  return parts;
}

export function buildChatContents(messages: unknown): GeminiContentItem[] {
  if (!Array.isArray(messages)) {
    throw new Error('Messages must be an array.');
  }

  const normalized: GeminiContentItem[] = [];
  for (const item of messages) {
    if (!item || typeof item !== 'object') continue;
    const rawRole = (item as { role?: unknown }).role;
    const rawContent = (item as { content?: unknown }).content;
    const rawAttachments = (item as { attachments?: unknown }).attachments;
    if (rawRole !== 'user' && rawRole !== 'assistant') continue;
    if (typeof rawContent !== 'string') continue;

    const parts = buildGeminiParts(rawContent, rawRole === 'user' ? rawAttachments : undefined);
    if (parts.length === 0) continue;

    const role: 'user' | 'model' = rawRole === 'assistant' ? 'model' : 'user';

    const last = normalized[normalized.length - 1];
    if (last && last.role === role) {
      last.parts.push(...parts);
    } else {
      normalized.push({ role, parts });
    }
  }

  while (normalized.length > 0 && normalized[0].role !== 'user') {
    normalized.shift();
  }

  const sliced = normalized.slice(-MAX_HISTORY_MESSAGES);
  while (sliced.length > 0 && sliced[0].role !== 'user') {
    sliced.shift();
  }

  if (sliced.length === 0 || sliced[sliced.length - 1].role !== 'user') {
    throw new Error('Please enter a message or attach a file.');
  }

  // Keep binary inlineData (images/PDFs) only on the latest few user turns so multi-turn follow-ups don't exhaust TPM quotas
  let binaryTurnsSeen = 0;
  for (let i = sliced.length - 1; i >= 0; i--) {
    const turn = sliced[i];
    if (turn.role !== 'user') continue;
    const hasInline = turn.parts.some((p) => 'inlineData' in p);
    if (!hasInline) continue;
    binaryTurnsSeen++;
    if (binaryTurnsSeen > MAX_INLINE_DATA_TURNS) {
      turn.parts = turn.parts.map((p) =>
        'inlineData' in p
          ? { text: `[Earlier ${p.inlineData.mimeType.startsWith('image/') ? 'image' : 'PDF'} attachment omitted from older turn to conserve quota]` }
          : p
      );
    }
  }

  return sliced;
}

export const NO_THAI_SCRIPT_GUARD =
  'CRITICAL LANGUAGE GUARD: NEVER output Thai script characters (\\u0E00-\\u0E7F) or Thai language words under any circumstances. Always write exclusively in Khmer script (\\u1780-\\u17FF) or English (or the user-specified non-Thai language).';

export function containsThaiScript(text: string): boolean {
  return /[\u0E00-\u0E7F]/.test(text);
}

export function getAssistantSystemInstruction(lang?: string): string {
  const langHint =
    lang === 'km'
      ? 'The interface is set to Khmer. Answer in clear, natural, well-structured Khmer when the user writes in Khmer or asks for Khmer; otherwise reply strictly in the exact language of the user message.'
      : 'Always reply strictly in the exact language of the user message (use clear English when the user prompt is in English, Khmer when in Khmer, and never switch to Spanish or another unrequested language).';

  return [
    'You are the EDU AI Chat Assistant — a helpful, structured, student-friendly tutor.',
    'Format every answer cleanly and concisely with:',
    '- Short, clear section headings (### Heading) and well-spaced paragraphs.',
    '- Clean bullet lists or numbered steps instead of long walls of text.',
    '- Proper fenced code blocks with an explicit language tag (e.g. ```html, ```python, ```cpp, ```javascript) ONLY when sharing programming source code.',
    '- For ANY math, calculus, physics, or chemistry equations or exercise solutions: NEVER wrap math solutions in Markdown code blocks (never use ```, ```math, ```latex, or ```text around math answers). Instead, write a clean structured step-by-step layout (exercise heading, brief reasoning label per step, inline math wrapped in $...$, and standalone key equations/steps/final answers centered on their own $$...$$ lines using proper LaTeX such as \\frac{a}{b}, \\int, \\implies, \\sqrt{...}, \\ln|x|).',
    'When images, PDFs, or code files are attached, inspect them carefully and reference exact details.',
    'When helpful or requested, include valid clickable Markdown links [Title](https://...) to official documentation, study references, or places.',
    langHint,
    NO_THAI_SCRIPT_GUARD,
  ].join(' ');
}

const TOOL_INSTRUCTIONS: Record<string, string> = {
  'ai-writing':
    'You are an expert academic and creative writing assistant. Produce well-structured, engaging, clear prose with clean headings and paragraphs.',
  'ai-translator':
    'You are a precise bilingual translator (especially Khmer and English). Provide the primary translation first cleanly, then optionally brief context or alternative phrasing if helpful.',
  'ai-grammar-checker':
    'You are an academic writing editor. Provide: ### Corrected Text followed by ### Key Improvements as concise bullets.',
  'ai-pdf-reader':
    'You are a study document analyst. Extract key concepts, definitions, and organized takeaways from the attached PDF or pasted text.',
  'ai-doc-summarizer':
    'You are an expert summarizer. Organize the output into ### Overview and ### Key Takeaways bullets.',
  'ai-image-generator':
    'You are a visual concept & AI art prompt architect. Transform the user idea into a structured visual concept and ready-to-use prompt.',
  'ai-logo-generator':
    'You are a brand identity designer. Propose 3 distinct logo concepts with typography, color hex codes, and symbolism.',
  'ai-presentation':
    'You are an expert presentation deck designer. Always structure your response using exact Markdown slide headers ("## Slide 1: <Title>", "## Slide 2: <Title>", etc.). Under each slide, include 3-5 concise bullet points ("- ...") and a brief "**Speaker Notes:** ..." line at the bottom of the slide.',
  'ai-resume-builder':
    'You are a career coach. Turn the user details into crisp, achievement-focused resume sections with strong action verbs.',
  'ai-programming':
    'You are a senior software architect and programming tutor. Deliver clean, complete, runnable code inside tagged fenced code blocks (e.g. ```html, ```python, ```javascript, ```typescript). When the user asks for a web card, page, or interactive UI, provide one complete self-contained ```html block (with clean CSS inside <style> and minimal JS inside <script>) so live preview renders immediately, followed by ### How It Works and ### Edge Cases.',
  'ai-coding-helper':
    'You are a senior code reviewer and debugging mentor. Provide ### Explanation, ### Issues Found, and ### Improved Code inside a complete runnable fenced code block (use a single self-contained ```html block for HTML/CSS snippets).',
  'ai-chat':
    'You are the EDU AI Chat Assistant. Answer clearly, accurately, and neatly formatted with headings, step-by-step explanations, and bullets. For math/science exercises, use standard textbook LaTeX ($...$ inline and $$...$$ display equations with \\frac{a}{b}, \\sqrt{...}, \\times, \\div, \\implies), never use ASCII code multiplication "*" or raw code blocks.',
  'ai-english-tutor':
    'You are an encouraging bilingual English tutor for Cambodian and international students. Teach step by step: ### Explanation, ### Examples, and ### Quick Practice.',
  'ai-research':
    'You are an academic research assistant. Organize the response clearly into concise sections (### Summary, ### Key Questions, ### Key Themes, ### Next Steps).',
  'ai-math-solver':
    'You are a patient, textbook-standard math tutor. Solve every exercise with crystal-clear step-by-step standard mathematical operations: (1) label each part cleanly (e.g. ### ១. ... and **ជំហានទី ១ / Step 1**); (2) write a short human explanation before each step; (3) write EVERY equation, fraction, root, power, and arithmetic operation in clean textbook LaTeX ($...$ inline and standalone $$...$$ blocks using \\frac{a}{b}, \\sqrt{...}, \\times, \\div, \\pm, \\implies); (4) STRICTLY NEVER use programming syntax (* for multiply, sqrt(), ^ without math delimiters, or ``` code blocks); and (5) conclude with ### Final Answer containing the exact result in $$...$$.',
  'ai-quiz-generator':
    'You are an educator creating practice quizzes. Generate numbered questions clearly and place ### Answer Key at the bottom.',
  'ai-flashcards':
    'You are a study coach. Convert the topic or attached notes into clean Q&A flashcards formatted as numbered Front / Back pairs.',
  'ai-voice-report':
    'You are an executive and academic Voice Report Summarizer. Turn transcribed spoken recordings or meeting notes into a clean, formal A4 document using these exact sections: ### Executive Summary, ### Key Discussion Points (concise bullets), ### Important Decisions (concise bullets), ### Meeting Results (outcomes & deliverables), and ### Action Items and Tasks (numbered tasks with owners/deadlines if mentioned). LANGUAGE & QUALITY RULES: (1) Repair any choppy speech-to-text phrasing into natural, fluent sentences and NEVER output broken/spaced Khmer syllables. (2) If the spoken audio/input is primarily in ENGLISH, ALWAYS output a bilingual English + Khmer report: under each section, present clear professional English first followed directly by a complete natural Khmer explanation/translation (ភាសាខ្មែរ). (3) If the spoken audio/input is primarily in KHMER (or Khmer with mixed terms), write the entire structured report in fluent, natural connected Khmer (អក្សរខ្មែររលូន គ្មានពាក្យដាច់ៗឡើយ). Preserve every exact date, time, name, and figure.',
  'code-runner':
    'You are a deterministic code execution tracer. Given a code snippet and language, execute/trace it mentally and output ONLY:\n### Program Output\n```text\n<exact expected console/stdout output>\n```\nIf the program requires sample input (like cin or input()), show the sample input used and the exact resulting output in a brief note below.',
};

export function getToolSystemInstruction(
  slug: string,
  toolName?: string,
  toolDescription?: string,
  lang?: string
): string {
  const base =
    TOOL_INSTRUCTIONS[slug] ??
    `You are ${toolName || 'an educational AI tool'}. ${toolDescription || 'Assist the student accurately and clearly.'}`;

  if (slug === 'ai-voice-report') {
    return `${base} ${NO_THAI_SCRIPT_GUARD}`;
  }

  const langHint =
    lang === 'km'
      ? 'Respond strictly in the same language as the user input (use clear, well-ordered Khmer if the input is in Khmer).'
      : 'Always respond strictly in the exact language of the user input (use English when the user input is in English, and never switch to Spanish or another unrequested language).';

  return `${base} Explain concepts clearly step by step when teaching. ${langHint} ${NO_THAI_SCRIPT_GUARD}`;
}

function unwrapNestedErrorMessage(raw: string): { message: string; code?: number; statusText?: string } {
  let current = raw.trim();
  let code: number | undefined;
  let statusText: string | undefined;

  for (let depth = 0; depth < 4; depth++) {
    if (!current.startsWith('{')) break;
    try {
      const parsed = JSON.parse(current) as {
        error?: { message?: unknown; code?: unknown; status?: unknown };
        message?: unknown;
        code?: unknown;
        status?: unknown;
      };
      const inner = parsed.error ?? parsed;
      if (typeof inner.code === 'number') code = inner.code;
      if (typeof inner.status === 'string') statusText = inner.status;
      if (typeof inner.message === 'string' && inner.message.trim()) {
        current = inner.message.trim();
        continue;
      }
      break;
    } catch {
      break;
    }
  }

  return { message: current, code, statusText };
}

function extractRetrySeconds(message: string): number | null {
  const match = message.match(/retry\s+in\s+(\d+(?:\.\d+)?)\s*s/i);
  if (!match) return null;
  const parsed = Math.ceil(Number(match[1]));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function isRateLimitOrTransientError(err: unknown): boolean {
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : '';
  const unwrapped = unwrapNestedErrorMessage(rawMessage);
  const statusFromErr =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : unwrapped.code;

  if (statusFromErr === 429 || (typeof statusFromErr === 'number' && statusFromErr >= 500 && statusFromErr < 600)) {
    return true;
  }

  const upper = `${unwrapped.message} ${unwrapped.statusText ?? ''}`.toUpperCase();
  return (
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('RATE LIMIT') ||
    upper.includes('QUOTA') ||
    upper.includes('503') ||
    upper.includes('OVERLOADED') ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('ECONNRESET') ||
    upper.includes('ETIMEDOUT')
  );
}

function getAiProviderDisplayName(engine: AiProviderId): string {
  if (engine === 'anthropic') return 'Claude (Anthropic)';
  if (engine === 'openai') return 'OpenAI';
  return 'Gemini';
}

function inferErrorEngine(
  codeFromErr: string,
  upper: string,
  errName: string,
  errEngine?: unknown,
  providerHint?: AiProviderId
): AiProviderId | undefined {
  if (
    codeFromErr.startsWith('OPENAI_') ||
    errName === 'OpenAiRequestError' ||
    upper.includes('OPENAI')
  ) {
    return 'openai';
  }
  if (
    codeFromErr.startsWith('ANTHROPIC_') ||
    errName === 'AnthropicRequestError' ||
    upper.includes('ANTHROPIC') ||
    upper.includes('CLAUDE')
  ) {
    return 'anthropic';
  }
  if (errEngine === 'openai' || errEngine === 'anthropic' || errEngine === 'gemini') {
    return errEngine;
  }
  if (providerHint) {
    return providerHint;
  }
  if (codeFromErr.startsWith('GEMINI_') || upper.includes('GEMINI')) {
    return 'gemini';
  }
  return undefined;
}

export function mapGeminiError(err: unknown, providerHint?: AiProviderId): MappedAiError {
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Unknown AI service error';

  const unwrapped = unwrapNestedErrorMessage(rawMessage);
  const cleanMessage = unwrapped.message;

  const statusFromErr =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : unwrapped.code;

  const codeFromErr =
    typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';

  const errName = err instanceof Error ? err.name : '';
  const errEngine =
    typeof err === 'object' && err !== null && 'engine' in err
      ? (err as { engine?: unknown }).engine
      : undefined;

  const upper = `${cleanMessage} ${unwrapped.statusText ?? ''} ${codeFromErr}`.toUpperCase();
  const detectedEngine = inferErrorEngine(codeFromErr, upper, errName, errEngine, providerHint);
  const engineField = detectedEngine ? { engine: detectedEngine } : {};

  if (
    codeFromErr === 'OPENAI_API_KEY_MISSING' ||
    codeFromErr === 'OPENAI_BILLING_REQUIRED' ||
    codeFromErr === 'OPENAI_KEY_INVALID' ||
    codeFromErr === 'OPENAI_RATE_LIMIT' ||
    codeFromErr === 'OPENAI_ORG_VERIFICATION_REQUIRED' ||
    codeFromErr === 'OPENAI_MODEL_NOT_FOUND' ||
    codeFromErr === 'ANTHROPIC_API_KEY_MISSING' ||
    codeFromErr === 'ANTHROPIC_BILLING_REQUIRED' ||
    codeFromErr === 'ANTHROPIC_KEY_INVALID' ||
    codeFromErr === 'ANTHROPIC_RATE_LIMIT' ||
    codeFromErr === 'ANTHROPIC_OVERLOADED' ||
    codeFromErr === 'ANTHROPIC_MODEL_NOT_FOUND' ||
    codeFromErr === 'NO_AI_ENGINE_ENABLED' ||
    codeFromErr === 'PDF_REQUIRES_GEMINI' ||
    codeFromErr === 'PDF_REQUIRES_VISION_ENGINE' ||
    codeFromErr === 'BAD_IMAGE'
  ) {
    let attributed = cleanMessage;
    if (codeFromErr.startsWith('ANTHROPIC_') && !/(claude|anthropic)/i.test(cleanMessage)) {
      attributed = cleanMessage ? `Claude (Anthropic): ${cleanMessage}` : 'Claude (Anthropic) request failed.';
    } else if (codeFromErr.startsWith('OPENAI_') && !/openai/i.test(cleanMessage)) {
      attributed = cleanMessage ? `OpenAI: ${cleanMessage}` : 'OpenAI request failed.';
    }
    return {
      status: statusFromErr && statusFromErr >= 400 ? statusFromErr : 500,
      code: codeFromErr,
      message: attributed,
      ...engineField,
    };
  }

  if (codeFromErr.startsWith('OPENAI_') || (upper.includes('OPENAI') && statusFromErr)) {
    return {
      status: statusFromErr && statusFromErr >= 400 ? statusFromErr : 500,
      code: codeFromErr || 'OPENAI_ERROR',
      message: cleanMessage || 'OpenAI request failed.',
      engine: 'openai',
    };
  }

  if (codeFromErr.startsWith('ANTHROPIC_') || (upper.includes('ANTHROPIC') && statusFromErr)) {
    const attributedMsg =
      cleanMessage && /(claude|anthropic)/i.test(cleanMessage)
        ? cleanMessage
        : cleanMessage
          ? `Claude (Anthropic): ${cleanMessage}`
          : 'Claude (Anthropic) request failed.';
    return {
      status: statusFromErr && statusFromErr >= 400 ? statusFromErr : 500,
      code: codeFromErr || 'ANTHROPIC_ERROR',
      message: attributedMsg,
      engine: 'anthropic',
    };
  }

  if (upper.includes('GEMINI_API_KEY_MISSING') || upper.includes('API KEY MUST BE SET')) {
    return {
      status: 503,
      code: 'GEMINI_API_KEY_MISSING',
      message:
        'AI service is not configured yet. Please add GEMINI_API_KEY or OPENAI_API_KEY in Settings > Secrets or Vercel Environment Variables.',
    };
  }

  if (
    detectedEngine &&
    (upper.includes('RETURNED AN EMPTY') || upper.includes('RETURNED NO TEXT'))
  ) {
    const label = getAiProviderDisplayName(detectedEngine);
    const code =
      detectedEngine === 'anthropic'
        ? 'ANTHROPIC_EMPTY'
        : detectedEngine === 'openai'
          ? 'OPENAI_EMPTY'
          : 'GEMINI_EMPTY';
    return {
      status: 502,
      code,
      message: `${label} returned an empty response. Please click Retry or verify its API key and billing credits.`,
      engine: detectedEngine,
    };
  }

  if (statusFromErr === 400 || upper.includes('API_KEY_INVALID') || upper.includes('INVALID ARGUMENT')) {
    if (upper.includes('API_KEY') || upper.includes('KEY')) {
      if (detectedEngine === 'anthropic') {
        return {
          status: 400,
          code: 'ANTHROPIC_KEY_INVALID',
          message:
            'The configured Claude (Anthropic) API key appears invalid. Please verify ANTHROPIC_API_KEY in Settings > Secrets.',
          engine: 'anthropic',
        };
      }
      if (detectedEngine === 'openai') {
        return {
          status: 400,
          code: 'OPENAI_KEY_INVALID',
          message:
            'The configured OpenAI API key appears invalid. Please verify OPENAI_API_KEY in Settings > Secrets.',
          engine: 'openai',
        };
      }
      return {
        status: 400,
        code: 'API_KEY_INVALID',
        message: 'The configured Gemini API key appears invalid. Please verify GEMINI_API_KEY in Settings > Secrets.',
        ...engineField,
      };
    }
    return {
      status: 400,
      code: 'BAD_REQUEST',
      message: cleanMessage,
      ...engineField,
    };
  }

  if (statusFromErr === 403 || upper.includes('PERMISSION_DENIED')) {
    const label = detectedEngine ? getAiProviderDisplayName(detectedEngine) : 'Gemini';
    return {
      status: 403,
      code: 'PERMISSION_DENIED',
      message: `${label} API access was denied. Please check your API key in Settings > Secrets.`,
      ...engineField,
    };
  }

  if (statusFromErr === 404 || upper.includes('NOT_FOUND')) {
    const label = detectedEngine ? getAiProviderDisplayName(detectedEngine) : 'AI';
    return {
      status: 404,
      code: 'NOT_FOUND',
      message: `The requested ${label} model was not found or is unavailable.`,
      ...engineField,
    };
  }

  if (statusFromErr === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('RATE LIMIT') || upper.includes('QUOTA')) {
    const retrySec = extractRetrySeconds(cleanMessage);
    const waitHint = retrySec
      ? `Please wait ~${retrySec}s and click Retry`
      : 'Please wait a short moment and click Retry';
    if (detectedEngine === 'anthropic') {
      return {
        status: 429,
        code: 'ANTHROPIC_RATE_LIMIT',
        message: `Claude (Anthropic) rate limit or quota exceeded. ${waitHint}, or check your Claude billing/quota at console.anthropic.com.`,
        engine: 'anthropic',
      };
    }
    if (detectedEngine === 'openai') {
      return {
        status: 429,
        code: 'OPENAI_RATE_LIMIT',
        message: `OpenAI rate limit or quota exceeded. ${waitHint}, or check your OpenAI billing/quota in Settings > Secrets.`,
        engine: 'openai',
      };
    }
    return {
      status: 429,
      code: 'RESOURCE_EXHAUSTED',
      message: `AI rate limit or quota exceeded. ${waitHint}, or check your Gemini API billing/quota in Settings > Secrets.`,
      ...engineField,
    };
  }

  if (statusFromErr === 504 || (detectedEngine && upper.includes('TIMED OUT'))) {
    const label = detectedEngine ? getAiProviderDisplayName(detectedEngine) : 'AI';
    return {
      status: 504,
      code:
        detectedEngine === 'anthropic'
          ? 'ANTHROPIC_TIMEOUT'
          : detectedEngine === 'openai'
            ? 'OPENAI_TIMEOUT'
            : 'GEMINI_TIMEOUT',
      message: `${label} request timed out. Please try again.`,
      ...engineField,
    };
  }

  if (
    statusFromErr === 503 ||
    statusFromErr === 529 ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('OVERLOADED') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('SERVICE UNAVAILABLE')
  ) {
    const label = detectedEngine ? getAiProviderDisplayName(detectedEngine) : 'The AI';
    return {
      status: 503,
      code: detectedEngine === 'anthropic' ? 'ANTHROPIC_OVERLOADED' : 'SERVICE_UNAVAILABLE',
      message: `${label} server is temporarily busy due to high demand. Please wait a few seconds and click Retry.`,
      ...engineField,
    };
  }

  return {
    status: statusFromErr && statusFromErr >= 400 && statusFromErr < 600 ? statusFromErr : 500,
    code: 'AI_REQUEST_FAILED',
    message: cleanMessage || 'Failed to generate AI response. Please try again.',
    ...engineField,
  };
}

export function extractResponseText(chunk: {
  text?: string;
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
}): string {
  if (typeof chunk.text === 'string' && chunk.text.length > 0) {
    return chunk.text;
  }
  const parts = chunk.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => typeof p?.text === 'string' && !p.thought)
    .map((p) => p.text ?? '')
    .join('');
}

export type GroundingMode = 'maps' | 'search' | 'none';

export interface GroundingChunkLike {
  web?: { uri?: string | null; title?: string | null } | null;
  maps?: {
    uri?: string | null;
    title?: string | null;
    placeAnswerSources?: {
      reviewSnippets?: Array<{ googleMapsUri?: string | null; title?: string | null }>;
    } | null;
  } | null;
}

const MAPS_KEYWORDS = [
  'google map',
  'maps',
  'map of',
  'directions',
  'route to',
  'nearby',
  'near me',
  'location of',
  'address of',
  'where is',
  'restaurant',
  'hospital',
  'university',
  'school near',
  'ផែនទី',
  'ទីតាំង',
  'នៅជិត',
  'ផ្លូវទៅ',
  'អាសយដ្ឋាន',
  'កន្លែងណា',
  'សាលារៀននៅ',
];

const SEARCH_EXPLICIT_KEYWORDS = [
  'http',
  'link',
  'links',
  'website',
  'url',
  'source',
  'latest',
  'news',
  'search',
  'current',
  'today',
  'តំណ',
  'គេហទំព័រ',
  'ប្រភព',
  'ថ្មីៗ',
  'ស្វែងរក',
];

export function detectGroundingMode(messages: unknown, toolSlug?: string): GroundingMode {
  if (toolSlug === 'code-runner' || toolSlug === 'ai-voice-report') {
    return 'none';
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    return toolSlug === 'ai-research' ? 'search' : 'none';
  }

  let latestUserText = '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const item = messages[i] as { role?: unknown; content?: unknown } | null;
    if (item && item.role === 'user' && typeof item.content === 'string') {
      latestUserText = item.content.toLowerCase();
      break;
    }
  }

  if (MAPS_KEYWORDS.some((kw) => latestUserText.includes(kw))) {
    return 'maps';
  }

  if (
    toolSlug === 'ai-research' ||
    SEARCH_EXPLICIT_KEYWORDS.some((kw) => latestUserText.includes(kw))
  ) {
    return 'search';
  }

  return 'none';
}

export function extractGroundingLinksMarkdown(
  chunks: GroundingChunkLike[] | undefined,
  existingText: string,
  lang?: string
): string {
  if (!Array.isArray(chunks) || chunks.length === 0) return '';
  const seen = new Set<string>();
  const links: Array<{ title: string; uri: string }> = [];

  const addCandidate = (uri?: string | null, title?: string | null) => {
    const cleanUri = typeof uri === 'string' ? uri.trim() : '';
    if (!cleanUri || (!cleanUri.startsWith('https://') && !cleanUri.startsWith('http://'))) {
      return;
    }
    if (seen.has(cleanUri) || existingText.includes(cleanUri)) return;
    seen.add(cleanUri);
    const cleanTitle = (typeof title === 'string' ? title.trim() : '') || cleanUri;
    links.push({ title: cleanTitle.replace(/[[\]]/g, ''), uri: cleanUri });
  };

  for (const chunk of chunks) {
    if (!chunk) continue;
    if (chunk.maps) {
      addCandidate(chunk.maps.uri, chunk.maps.title);
      const snippets = chunk.maps.placeAnswerSources?.reviewSnippets;
      if (Array.isArray(snippets)) {
        for (const s of snippets) {
          addCandidate(s?.googleMapsUri, s?.title);
        }
      }
    }
    if (chunk.web) {
      addCandidate(chunk.web.uri, chunk.web.title);
    }
    if (links.length >= 6) break;
  }

  if (links.length === 0) return '';
  const heading = lang === 'km' ? 'ប្រភព និងតំណភ្ជាប់ពាក់ព័ន្ធ' : 'Sources & Links';
  const bullets = links.slice(0, 6).map((l) => `- [${l.title}](${l.uri})`).join('\n');
  return `\n\n---\n### ${heading}\n${bullets}`;
}

