import process from 'node:process';
import {
  GoogleGenAI,
  Modality,
  type GenerateContentResponse,
  type LiveServerMessage,
} from '@google/genai';
import {
  buildChatContents,
  buildGeminiParts,
  detectGroundingMode,
  extractGroundingLinksMarkdown,
  extractResponseText,
  getAssistantSystemInstruction,
  getToolSystemInstruction,
  isRateLimitOrTransientError,
  type GroundingChunkLike,
} from './aiPrompts.ts';

const MODEL_CANDIDATES = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
] as const;
const TRANSCRIBE_MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
] as const;

const NON_SPEECH_NOISE_RE =
  /^(?:<noise>|\[noise\]|\(noise\)|<silence>|\[silence\]|\(silence\)|\[music\]|\(music\)|\[no speech\]|\(no speech\)|no speech detected\.?)$/i;

function sanitizeTranscribedSpeech(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || NON_SPEECH_NOISE_RE.test(trimmed)) return '';
  if (/^there is no speech in the audio/i.test(trimmed)) return '';
  return trimmed;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]);
}

function isAuthOrConfigError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toUpperCase();
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined;
  return (
    msg.includes('GEMINI_API_KEY_MISSING') ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('PERMISSION_DENIED') ||
    status === 403
  );
}

export interface ToolChatContext {
  slug: string;
  name?: string;
  description?: string;
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'undefined' || apiKey === 'null') {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let cachedLiveAi: { key: string; client: GoogleGenAI } | null = null;

// Live API (BidiGenerateContent) requires v1beta; @google/genai 3.x defaults to v1.
function getLiveClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'undefined' || apiKey === 'null') {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  if (!cachedLiveAi || cachedLiveAi.key !== apiKey) {
    cachedLiveAi = {
      key: apiKey,
      client: new GoogleGenAI({
        apiKey,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      }),
    };
  }
  return cachedLiveAi.client;
}

export async function createLiveTranscribeSession(params: {
  languageCodes?: string[];
  onOpen?: () => void;
  onMessage: (message: LiveServerMessage) => void;
  onError?: (err: unknown) => void;
  onClose?: (event?: { code?: number; reason?: string }) => void;
}) {
  const liveAi = getLiveClient();
  const codes =
    Array.isArray(params.languageCodes) && params.languageCodes.length > 0
      ? params.languageCodes
      : ['km-KH', 'en-US'];

  return liveAi.live.connect({
    model: 'gemini-3.5-transcribe-live',
    config: {
      responseModalities: [Modality.TEXT],
      inputAudioTranscription: {
        languageCodes: codes,
      },
    },
    callbacks: {
      onopen: params.onOpen,
      onmessage: params.onMessage,
      onerror: params.onError,
      onclose: params.onClose,
    },
  });
}

async function runWithModelFallback<T>(
  runner: (model: string) => Promise<T>,
  models: readonly string[] = MODEL_CANDIDATES
): Promise<{ result: T; model: string }> {
  let lastError: unknown;
  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const model = models[mIdx];
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const result = await runner(model);
        return { result, model };
      } catch (err) {
        lastError = err;
        if (isAuthOrConfigError(err)) {
          throw err;
        }
        if (!isRateLimitOrTransientError(err)) {
          break;
        }
        const status =
          typeof err === 'object' && err !== null && 'status' in err
            ? (err as { status?: unknown }).status
            : undefined;
        // Move immediately to the next fallback model on explicit 429 quota errors
        if (status === 429) {
          break;
        }
        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        }
      }
    }
  }
  throw lastError;
}

export async function* streamChatReply(
  messages: unknown,
  lang?: string,
  toolContext?: ToolChatContext
): AsyncGenerator<string> {
  const ai = getClient();
  const contents = buildChatContents(messages);
  const systemInstruction = toolContext?.slug
    ? getToolSystemInstruction(
        toolContext.slug,
        toolContext.name,
        toolContext.description,
        lang
      )
    : getAssistantSystemInstruction(lang);

  const groundingMode = detectGroundingMode(messages, toolContext?.slug);
  const toolsConfig =
    groundingMode === 'maps'
      ? [{ googleMaps: {} }]
      : groundingMode === 'search'
        ? [{ googleSearch: {} }]
        : undefined;

  const toolVariants: Array<typeof toolsConfig> = toolsConfig ? [toolsConfig, undefined] : [undefined];

  let yieldedAny = false;
  let pendingWhitespace = '';
  let accumulatedText = '';
  let latestChunks: GroundingChunkLike[] | undefined;
  let blockReason: string | undefined;
  let lastStreamError: unknown;
  let resolvedToolsConfig: typeof toolsConfig = undefined;

  for (const activeTools of toolVariants) {
    lastStreamError = undefined;
    for (let mIdx = 0; mIdx < MODEL_CANDIDATES.length; mIdx++) {
      const model = MODEL_CANDIDATES[mIdx];
      try {
        const stream = await withTimeout(
          ai.models.generateContentStream({
            model,
            contents,
            config: {
              systemInstruction,
              ...(activeTools ? { tools: activeTools } : {}),
            },
          }),
          15_000,
          `Gemini stream init (${model})`
        );

        const iterator = stream[Symbol.asyncIterator]();
        while (true) {
          const step = await withTimeout(
            iterator.next(),
            18_000,
            `Gemini stream chunk (${model})`
          );
          if (step.done) break;
          const c = step.value as GenerateContentResponse;
          if (c.promptFeedback?.blockReason) {
            blockReason = String(c.promptFeedback.blockReason);
          }
          const chunks = c.candidates?.[0]?.groundingMetadata?.groundingChunks as
            | GroundingChunkLike[]
            | undefined;
          if (Array.isArray(chunks) && chunks.length > 0) {
            latestChunks = chunks;
          }
          const text = extractResponseText(c);
          if (!text) continue;

          if (!yieldedAny) {
            if (!text.trim()) {
              pendingWhitespace += text;
              continue;
            }
            yieldedAny = true;
            const firstChunk = pendingWhitespace + text;
            pendingWhitespace = '';
            accumulatedText += firstChunk;
            yield firstChunk;
          } else {
            accumulatedText += text;
            yield text;
          }
        }

        if (yieldedAny) {
          lastStreamError = undefined;
          resolvedToolsConfig = activeTools;
          break;
        }
        pendingWhitespace = '';
        lastStreamError = new Error(`Gemini stream (${model}) completed without text.`);
      } catch (err) {
        lastStreamError = err;
        pendingWhitespace = '';
        if (yieldedAny || isAuthOrConfigError(err)) {
          throw err;
        }
      }
    }

    if (yieldedAny) {
      break;
    }
  }

  if (yieldedAny && latestChunks) {
    const linksBlock = extractGroundingLinksMarkdown(latestChunks, accumulatedText, lang);
    if (linksBlock) {
      yield linksBlock;
    }
    return;
  }

  if (!yieldedAny) {
    if (blockReason) {
      throw new Error(`The request could not be answered (${blockReason}). Please rephrase your message.`);
    }
    try {
      const { result: fallback } = await runWithModelFallback((model) =>
        withTimeout(
          ai.models.generateContent({
            model,
            contents,
            config: {
              systemInstruction,
              ...(resolvedToolsConfig ? { tools: resolvedToolsConfig } : {}),
            },
          }),
          18_000,
          `Gemini fallback (${model})`
        )
      );
      const fallbackText = extractResponseText(fallback).trim();
      const fallbackChunks = fallback.candidates?.[0]?.groundingMetadata?.groundingChunks as
        | GroundingChunkLike[]
        | undefined;
      if (fallbackText) {
        const linksBlock = extractGroundingLinksMarkdown(fallbackChunks, fallbackText, lang);
        yield `${fallbackText}${linksBlock}`;
        return;
      }
    } catch (fallbackErr) {
      throw lastStreamError ?? fallbackErr;
    }

    throw lastStreamError ?? new Error('GEMINI_EMPTY_RESPONSE');
  }
}

export async function runToolPrompt(params: {
  slug: string;
  name?: string;
  description?: string;
  input: string;
  attachments?: unknown;
  lang?: string;
}): Promise<string> {
  const parts = buildGeminiParts(params.input ?? '', params.attachments);
  if (parts.length === 0) {
    throw new Error('Please enter your input or attach a file before running the tool.');
  }

  const ai = getClient();
  const systemInstruction = getToolSystemInstruction(
    params.slug,
    params.name,
    params.description,
    params.lang
  );

  const { result: response } = await runWithModelFallback(async (model) => {
    const res = await withTimeout(
      ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          systemInstruction,
        },
      }),
      20_000,
      `Gemini prompt (${model})`
    );
    const extracted = extractResponseText(res).trim();
    if (!extracted) {
      throw new Error(`GEMINI_EMPTY_RESPONSE (${model})`);
    }
    return res;
  });

  const text = extractResponseText(response).trim();
  if (!text) {
    throw new Error('The AI model returned an empty response. Please try again.');
  }
  return text;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function normalizeAudioMimeType(rawMime: string): string {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (!base || base === 'audio/x-m4a' || base === 'audio/m4a' || base === 'video/mp4') {
    return base ? 'audio/mp4' : 'audio/webm';
  }
  if (base === 'audio/mp3') return 'audio/mpeg';
  return base;
}

export async function transcribeAudioWithGemini(params: {
  audioBase64: string;
  mimeType: string;
  lang?: string;
  fast?: boolean;
}): Promise<{ text: string; model: string }> {
  const ai = getClient();
  const safeMime = normalizeAudioMimeType(params.mimeType);
  const hint =
    'Listen carefully and transcribe ONLY the clearest, loudest foreground primary speaker verbatim; ignore faint distant background voices and room noise. The speaker may speak Khmer, English, or switch between Khmer and English in the same sentence. Write Khmer words accurately in connected native Khmer script (អក្សរខ្មែរ) and English words in English. NEVER output Thai script (ภาษาไทย) or misread Khmer speech as Thai. Preserve technical terms, numbers, and mixed phrases naturally without translating or romanizing. If the clip contains only silence or faint non-speech noise, return empty text. Return ONLY the exact spoken words with no explanation or quotes.';

  const candidates = params.fast
    ? (['gemini-3.5-flash-lite'] as const)
    : TRANSCRIBE_MODEL_CANDIDATES;
  const perAttemptMs = params.fast ? 5500 : 8500;

  let lastError: unknown;
  for (const candidateModel of candidates) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: candidateModel,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: safeMime,
                  data: params.audioBase64,
                },
              },
              { text: hint },
            ],
          },
        }),
        perAttemptMs,
        `Gemini transcribe (${candidateModel})`
      );
      const rawText = extractResponseText(response);
      const text = sanitizeTranscribedSpeech(rawText);
      return { text, model: candidateModel };
    } catch (err) {
      lastError = err;
      if (isAuthOrConfigError(err)) {
        throw err;
      }
    }
  }

  throw lastError ?? new Error('Audio transcription failed.');
}

const IMAGE_MODEL_CANDIDATES = ['gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image'] as const;

function parseDataUrlParts(dataUrl: string): { mimeType: string; data: string } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function extractGeminiImageOutput(response: GenerateContentResponse): {
  imageDataUrl: string;
  revisedPrompt?: string;
} | null {
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  let imageDataUrl = '';
  let revisedPrompt = '';
  for (const part of parts) {
    if (part.thought) continue;
    if (part.inlineData?.data && !imageDataUrl) {
      const mime = part.inlineData.mimeType ?? 'image/png';
      imageDataUrl = `data:${mime};base64,${part.inlineData.data}`;
    } else if (part.text) {
      revisedPrompt += part.text;
    }
  }
  if (!imageDataUrl) return null;
  return {
    imageDataUrl,
    revisedPrompt: revisedPrompt.trim() || undefined,
  };
}

export async function generateGeminiImage(params: {
  prompt: string;
  size?: '1024x1024' | '1536x1024' | '1024x1536';
  styleHint?: string;
}): Promise<{ imageDataUrl: string; revisedPrompt?: string; model: string }> {
  const ai = getClient();
  const fullPrompt = params.styleHint
    ? `${params.prompt.trim()}\n\nStyle direction: ${params.styleHint}`
    : params.prompt.trim();

  const aspectRatio =
    params.size === '1536x1024' ? '3:2' : params.size === '1024x1536' ? '2:3' : '1:1';

  let lastError: unknown;
  for (const model of IMAGE_MODEL_CANDIDATES) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: { parts: [{ text: fullPrompt }] },
        config: {
          imageConfig: { aspectRatio },
        },
      });
      const extracted = extractGeminiImageOutput(response);
      if (extracted) {
        return { ...extracted, model };
      }
      lastError = new Error('Studio image model returned no image.');
    } catch (err) {
      lastError = err;
      if (isAuthOrConfigError(err)) throw err;
    }
  }
  throw lastError ?? new Error('Image generation failed.');
}

export async function virtualTryOnGemini(params: {
  personDataUrl: string;
  outfitDataUrl?: string;
  outfitDescription?: string;
  hairstyleDataUrl?: string;
  hairstyleDescription?: string;
  glassesDescription?: string;
  bodyShapeDescription?: string;
  bgHex: string;
  sizeLabel: string;
  mode?: 'tryon' | 'retouch';
}): Promise<{ imageDataUrl: string; model: string }> {
  const ai = getClient();
  const personPart = parseDataUrlParts(params.personDataUrl);
  if (!personPart) {
    throw new Error('Invalid portrait image provided for Photo Studio.');
  }

  const outfitPart = params.outfitDataUrl ? parseDataUrlParts(params.outfitDataUrl) : null;
  const hairPart = params.hairstyleDataUrl ? parseDataUrlParts(params.hairstyleDataUrl) : null;

  const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [
    { inlineData: personPart },
  ];
  let refIdx = 2;
  let outfitRefLabel = '';
  let hairRefLabel = '';

  if (outfitPart) {
    parts.push({ inlineData: outfitPart });
    outfitRefLabel = `Image #${refIdx}`;
    refIdx++;
  }
  if (hairPart) {
    parts.push({ inlineData: hairPart });
    hairRefLabel = `Image #${refIdx}`;
    refIdx++;
  }

  const instructions: string[] = [
    `Create an authentic, ultra-crisp, natural DSLR studio ID photograph sized for ${params.sizeLabel}.`,
    'CRITICAL REALISM RULE: 100% genuine studio DSLR photography with real natural skin texture, natural lighting, and authentic cloth texture. NEVER render cartoon, anime, CGI, illustration, or plastic airbrushed faces.',
    'IDENTITY PRESERVATION: Keep the exact face geometry, eyes, eyebrows, nose, mouth, skin tone, and likeness of the person in Image #1 with 100% accuracy.',
    'STUDIO ENHANCEMENT: Fix phone-camera glare or uneven shadows with balanced softbox front lighting, clean posture symmetry, and sharp focus.',
  ];

  if (params.bodyShapeDescription) {
    instructions.push(`BODY FIT: Fit the torso, shoulders, and collar proportion cleanly as a ${params.bodyShapeDescription}.`);
  }

  if (params.outfitDescription && params.mode !== 'retouch') {
    if (outfitRefLabel) {
      instructions.push(
        `ATTIRE CHANGE: Completely replace the person's original shirt/clothing with the formal outfit shown in ${outfitRefLabel} (${params.outfitDescription}), fitting the neck, collar, and shoulders seamlessly with zero trace of the original shirt underneath.`
      );
    } else {
      instructions.push(
        `ATTIRE CHANGE: Replace the person's original clothing with ${params.outfitDescription}, tailored naturally at the neck and shoulders.`
      );
    }
  } else {
    instructions.push('Ensure clothing appears neat, pressed, and studio-ready.');
  }

  if (params.hairstyleDescription) {
    if (hairRefLabel) {
      instructions.push(
        `HAIRSTYLE CHANGE: Restyle the person's hair cleanly to match the neat realistic hairstyle shown in ${hairRefLabel} (${params.hairstyleDescription}) while keeping the person's exact forehead, ears, and facial likeness natural.`
      );
    } else {
      instructions.push(
        `HAIRSTYLE CHANGE: Style the person's hair neatly as: ${params.hairstyleDescription}, with crisp realistic hair strands.`
      );
    }
  } else {
    instructions.push('Keep the person natural hairstyle tidy and remove stray flyaway hairs.');
  }

  if (params.glassesDescription) {
    instructions.push(
      `EYEGLASSES: Fit clean, anti-reflective ${params.glassesDescription} naturally centered across the bridge of the nose and eyes with zero harsh glare.`
    );
  }

  instructions.push(
    `BACKGROUND: Replace the entire background cleanly with an even, smooth solid studio backdrop in exact hex color ${params.bgHex} with clean hair-edge separation.`
  );

  parts.push({ text: instructions.join(' ') });

  let lastError: unknown;
  for (const model of IMAGE_MODEL_CANDIDATES) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          imageConfig: { aspectRatio: '3:4' },
        },
      });
      const extracted = extractGeminiImageOutput(response);
      if (extracted) {
        return { imageDataUrl: extracted.imageDataUrl, model };
      }
      lastError = new Error('Studio image editor returned an empty image.');
    } catch (err) {
      lastError = err;
      if (isAuthOrConfigError(err)) throw err;
    }
  }

  throw lastError ?? new Error('Photo studio image processing failed.');
}

