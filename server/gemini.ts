import process from 'node:process';
import { GoogleGenAI, type GenerateContentResponse } from '@google/genai';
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

const MODEL_CANDIDATES = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
const TRANSCRIBE_MODEL_CANDIDATES = ['gemini-3.5-transcribe', 'gemini-4-hydrogen'] as const;

export interface ToolChatContext {
  slug: string;
  name?: string;
  description?: string;
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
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
        if (!isRateLimitOrTransientError(err)) {
          throw err;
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
        const stream = await ai.models.generateContentStream({
          model,
          contents,
          config: {
            systemInstruction,
            ...(activeTools ? { tools: activeTools } : {}),
          },
        });

        for await (const chunk of stream) {
          const c = chunk as GenerateContentResponse;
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
          if (text) {
            yieldedAny = true;
            accumulatedText += text;
            yield text;
          }
        }
        lastStreamError = undefined;
        resolvedToolsConfig = activeTools;
        break;
      } catch (err) {
        lastStreamError = err;
        if (yieldedAny) {
          throw err;
        }
        if (!isRateLimitOrTransientError(err) && !activeTools) {
          throw err;
        }
      }
    }

    if (!lastStreamError) {
      break;
    }
  }

  if (lastStreamError) {
    throw lastStreamError;
  }

  if (yieldedAny && latestChunks) {
    const linksBlock = extractGroundingLinksMarkdown(latestChunks, accumulatedText, lang);
    if (linksBlock) {
      yield linksBlock;
    }
  }

  if (!yieldedAny) {
    if (blockReason) {
      throw new Error(`The request could not be answered (${blockReason}). Please rephrase your message.`);
    }
    const { result: fallback } = await runWithModelFallback((model) =>
      ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          ...(resolvedToolsConfig ? { tools: resolvedToolsConfig } : {}),
        },
      })
    );
    const fallbackText = extractResponseText(fallback).trim();
    const fallbackChunks = fallback.candidates?.[0]?.groundingMetadata?.groundingChunks as
      | GroundingChunkLike[]
      | undefined;
    if (fallbackText) {
      const linksBlock = extractGroundingLinksMarkdown(fallbackChunks, fallbackText, lang);
      yield `${fallbackText}${linksBlock}`;
    }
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

  const { result: response } = await runWithModelFallback((model) =>
    ai.models.generateContent({
      model,
      contents: { parts },
      config: {
        systemInstruction,
      },
    })
  );

  const text = extractResponseText(response).trim();
  if (!text) {
    throw new Error('The AI model returned an empty response. Please try again.');
  }
  return text;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export async function transcribeAudioWithGemini(params: {
  audioBase64: string;
  mimeType: string;
  lang?: string;
}): Promise<{ text: string; model: string }> {
  const ai = getClient();
  const safeMime = params.mimeType.split(';')[0].trim() || 'audio/webm';
  const hint =
    params.lang === 'km' || params.lang === 'km-KH'
      ? 'Transcribe the spoken audio accurately in Khmer (or English if spoken in English). Return ONLY the exact transcribed text with no explanation or quotes.'
      : 'Transcribe the spoken audio accurately in its spoken language (English or Khmer). Return ONLY the exact transcribed text with no explanation or quotes.';

  const { result: response, model } = await runWithModelFallback(
    (candidateModel) =>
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
    TRANSCRIBE_MODEL_CANDIDATES
  );

  return {
    text: extractResponseText(response).trim(),
    model,
  };
}
