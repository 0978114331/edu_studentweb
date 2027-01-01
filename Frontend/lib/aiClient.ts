import { parseSseBuffer } from '@/lib/sseParser';
import { supabase } from '@/lib/supabase';

export interface WalletUpdateDetail {
  charged: number;
  credit: number;
  balance: number;
  creditPerUsd?: number;
  toolSlug?: string;
  trialUsed?: boolean;
  toolTrialUsage?: Record<string, number>;
}

export class AiClientError extends Error {
  code?: string;
  engine?: string;
  status?: number;
  required?: number;
  credit?: number;
  balance?: number;
  toolName?: string;
  toolSlug?: string;

  constructor(
    message: string,
    opts?: {
      code?: string;
      engine?: string;
      status?: number;
      required?: number;
      credit?: number;
      balance?: number;
      toolName?: string;
      toolSlug?: string;
    }
  ) {
    super(message);
    this.name = 'AiClientError';
    this.code = opts?.code;
    this.engine = opts?.engine;
    this.status = opts?.status;
    this.required = opts?.required;
    this.credit = opts?.credit;
    this.balance = opts?.balance;
    this.toolName = opts?.toolName;
    this.toolSlug = opts?.toolSlug;
  }
}

function emitWalletUpdated(wallet?: WalletUpdateDetail | null): void {
  if (typeof window === 'undefined' || !wallet || typeof wallet.credit !== 'number') return;
  window.dispatchEvent(new CustomEvent<WalletUpdateDetail>('edu-wallet-updated', { detail: wallet }));
}

async function buildAiRequestHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token) {
      headers.Authorization = `Bearer ${data.session.access_token}`;
    }
  } catch {
    // Continue anonymously if auth session cannot be read
  }
  return headers;
}

export interface AiAttachmentPayload {
  name: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'text';
  data: string;
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
  attachments?: AiAttachmentPayload[];
}

export async function streamAssistantChat(params: {
  messages: AiChatMessage[];
  lang?: string;
  toolContext?: {
    slug: string;
    name?: string;
    description?: string | null;
  };
  signal?: AbortSignal;
  onChunk: (text: string) => void;
  onMeta?: (meta: { engine?: string; model?: string; fallbackFrom?: string; enginesUsed?: string[] }) => void;
}): Promise<void> {
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const headers = await buildAiRequestHeaders();
    const response = await fetch('/api/ai/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        messages: params.messages.map((m) => ({
          role: m.role,
          content: m.content,
          attachments: m.attachments?.map(({ name, mimeType, kind, data }) => ({
            name,
            mimeType,
            kind,
            data,
          })),
        })),
        lang: params.lang,
        toolContext: params.toolContext
          ? {
              slug: params.toolContext.slug,
              name: params.toolContext.name,
              description: params.toolContext.description ?? undefined,
            }
          : undefined,
      }),
      signal: params.signal,
    });

    if (!response.ok) {
      let message = `Request failed (${response.status})`;
      let code: string | undefined;
      let engine: string | undefined;
      let required: number | undefined;
      let credit: number | undefined;
      let balance: number | undefined;
      let toolName: string | undefined;
      let toolSlug: string | undefined;
      try {
        const errBody = (await response.json()) as {
          error?: string;
          code?: string;
          engine?: string;
          required?: number;
          credit?: number;
          balance?: number;
          toolName?: string;
          toolSlug?: string;
        };
        if (errBody?.error) message = errBody.error;
        if (errBody?.code) code = errBody.code;
        if (errBody?.engine) engine = errBody.engine;
        if (typeof errBody?.required === 'number') required = errBody.required;
        if (typeof errBody?.credit === 'number') credit = errBody.credit;
        if (typeof errBody?.balance === 'number') balance = errBody.balance;
        if (errBody?.toolName) toolName = errBody.toolName;
        if (errBody?.toolSlug) toolSlug = errBody.toolSlug;
      } catch {
        // Keep status-based message
      }
      if (attempt < maxAttempts && !params.signal?.aborted && response.status >= 500) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw new AiClientError(message, {
        code,
        engine,
        status: response.status,
        required,
        credit,
        balance,
        toolName,
        toolSlug,
      });
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('text/event-stream')) {
      if (contentType.includes('application/json')) {
        const jsonBody = (await response.json().catch(() => ({}))) as {
          error?: string;
          code?: string;
          engine?: string;
          required?: number;
          credit?: number;
          balance?: number;
          toolName?: string;
          toolSlug?: string;
        };
        throw new AiClientError(
          jsonBody.error || 'AI service returned an unexpected JSON response.',
          {
            code: jsonBody.code,
            engine: jsonBody.engine,
            status: response.status,
            required: jsonBody.required,
            credit: jsonBody.credit,
            balance: jsonBody.balance,
            toolName: jsonBody.toolName,
            toolSlug: jsonBody.toolSlug,
          }
        );
      }
      throw new Error('AI API endpoint is unavailable on this preview. Please refresh or check that the app server is running.');
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error('Streaming is not supported by this browser.');
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let receivedRealText = false;
    let streamEngine: string | undefined;

    const processEvents = (events: ReturnType<typeof parseSseBuffer>['events']) => {
      for (const evt of events) {
        if (evt.engine) {
          streamEngine = evt.engine;
        }
        if (evt.error) {
          throw new AiClientError(evt.error, {
            code: evt.code,
            engine: evt.engine ?? streamEngine,
            required: evt.required,
            credit: evt.credit,
            balance: evt.balance,
            toolName: evt.toolName,
            toolSlug: evt.toolSlug,
          });
        }
        if (evt.engine || evt.model || evt.enginesUsed) {
          params.onMeta?.({
            engine: evt.engine,
            model: evt.model,
            fallbackFrom: evt.fallbackFrom,
            enginesUsed: Array.isArray(evt.enginesUsed) ? evt.enginesUsed : undefined,
          });
        }
        if (evt.wallet) {
          emitWalletUpdated(evt.wallet);
        }
        if (evt.text) {
          if (evt.text.trim()) receivedRealText = true;
          params.onChunk(evt.text);
        }
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { events, remainder } = parseSseBuffer(buffer);
        buffer = remainder;
        processEvents(events);
      }

      if (buffer.trim()) {
        const { events } = parseSseBuffer(buffer + '\n\n');
        processEvents(events);
      }
    } catch (err) {
      if (!receivedRealText && attempt < maxAttempts && !params.signal?.aborted) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw err;
    }

    if (receivedRealText) {
      return;
    }

    if (attempt < maxAttempts && !params.signal?.aborted) {
      await new Promise((r) => setTimeout(r, 350));
      continue;
    }

    throw new AiClientError('The AI service returned an empty stream. Please try again.', {
      engine: streamEngine,
    });
  }
}

export interface AiHealthStatus {
  aiConfigured: boolean;
  geminiConfigured: boolean;
  openAiConfigured: boolean;
  anthropicConfigured: boolean;
}

export async function fetchAiHealth(): Promise<AiHealthStatus> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) {
      return {
        aiConfigured: false,
        geminiConfigured: false,
        openAiConfigured: false,
        anthropicConfigured: false,
      };
    }
    const data = (await res.json().catch(() => ({}))) as Partial<AiHealthStatus>;
    return {
      aiConfigured: Boolean(data.aiConfigured),
      geminiConfigured: Boolean(data.geminiConfigured),
      openAiConfigured: Boolean(data.openAiConfigured),
      anthropicConfigured: Boolean(data.anthropicConfigured),
    };
  } catch {
    return {
      aiConfigured: false,
      geminiConfigured: false,
      openAiConfigured: false,
      anthropicConfigured: false,
    };
  }
}

export async function runAiToolDetailed(params: {
  slug: string;
  name?: string;
  description?: string | null;
  input: string;
  attachments?: AiAttachmentPayload[];
  lang?: string;
  signal?: AbortSignal;
}): Promise<{
  output: string;
  engine?: string;
  model?: string;
  enginesUsed?: string[];
  wallet?: WalletUpdateDetail;
}> {
  const headers = await buildAiRequestHeaders();
  const response = await fetch('/api/ai/tool', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      slug: params.slug,
      name: params.name,
      description: params.description ?? undefined,
      input: params.input,
      attachments: params.attachments?.map(({ name, mimeType, kind, data }) => ({
        name,
        mimeType,
        kind,
        data,
      })),
      lang: params.lang,
    }),
    signal: params.signal,
  });

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new Error('AI API endpoint is unavailable on this preview. Please refresh or check that the app server is running.');
  }

  const payload = (await response.json().catch(() => ({}))) as {
    output?: string;
    engine?: string;
    model?: string;
    enginesUsed?: string[];
    wallet?: WalletUpdateDetail;
    error?: string;
    code?: string;
    required?: number;
    credit?: number;
    balance?: number;
    toolName?: string;
    toolSlug?: string;
  };

  if (!response.ok) {
    throw new AiClientError(payload.error || `Request failed (${response.status})`, {
      code: payload.code,
      engine: payload.engine,
      status: response.status,
      required: payload.required,
      credit: payload.credit,
      balance: payload.balance,
      toolName: payload.toolName,
      toolSlug: payload.toolSlug,
    });
  }

  if (!payload.output) {
    throw new AiClientError('The AI service returned an empty response.', {
      engine: payload.engine,
    });
  }

  emitWalletUpdated(payload.wallet);

  return {
    output: payload.output,
    engine: payload.engine,
    model: payload.model,
    enginesUsed: Array.isArray(payload.enginesUsed) ? payload.enginesUsed : undefined,
    wallet: payload.wallet,
  };
}

export async function runAiTool(params: {
  slug: string;
  name?: string;
  description?: string | null;
  input: string;
  attachments?: AiAttachmentPayload[];
  lang?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const detailed = await runAiToolDetailed(params);
  return detailed.output;
}

export async function generateAiImage(params: {
  prompt: string;
  size?: '1024x1024' | '1536x1024' | '1024x1536';
  styleHint?: string;
  slug?: string;
  signal?: AbortSignal;
}): Promise<{
  imageDataUrl: string;
  revisedPrompt?: string;
  model: string;
  engine: string;
  wallet?: WalletUpdateDetail;
}> {
  const headers = await buildAiRequestHeaders();
  const response = await fetch('/api/ai/image', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      mode: 'generate',
      slug: params.slug,
      prompt: params.prompt,
      size: params.size ?? '1024x1024',
      styleHint: params.styleHint,
    }),
    signal: params.signal,
  });

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new Error('Image API endpoint is unavailable on this preview. Please refresh or check that the app server is running.');
  }

  const payload = (await response.json().catch(() => ({}))) as {
    imageDataUrl?: string;
    revisedPrompt?: string;
    model?: string;
    engine?: string;
    wallet?: WalletUpdateDetail;
    error?: string;
    code?: string;
    required?: number;
    credit?: number;
    balance?: number;
    toolName?: string;
    toolSlug?: string;
  };

  if (!response.ok) {
    throw new AiClientError(payload.error || `Request failed (${response.status})`, {
      code: payload.code,
      engine: payload.engine,
      status: response.status,
      required: payload.required,
      credit: payload.credit,
      balance: payload.balance,
      toolName: payload.toolName,
      toolSlug: payload.toolSlug,
    });
  }

  if (!payload.imageDataUrl) {
    throw new AiClientError('The image generation service did not return an image.', {
      engine: payload.engine,
    });
  }

  emitWalletUpdated(payload.wallet);

  return {
    imageDataUrl: payload.imageDataUrl,
    revisedPrompt: payload.revisedPrompt,
    model: payload.model ?? 'studio-image',
    engine: payload.engine ?? 'cloud',
    wallet: payload.wallet,
  };
}

export async function runVirtualTryOn(params: {
  personDataUrl: string;
  outfitDataUrl?: string;
  outfitDescription: string;
  hairstyleDataUrl?: string;
  hairstyleDescription?: string;
  glassesDescription?: string;
  bodyShapeDescription?: string;
  bgHex: string;
  sizeLabel: string;
  mode?: 'tryon' | 'retouch';
  signal?: AbortSignal;
}): Promise<{
  imageDataUrl: string;
  model: string;
  engine: string;
  fallbackFrom?: string;
  wallet?: WalletUpdateDetail;
}> {
  const headers = await buildAiRequestHeaders();
  const response = await fetch('/api/ai/image', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      mode: params.mode ?? 'tryon',
      slug: 'photo-studio',
      personDataUrl: params.personDataUrl,
      outfitDataUrl: params.outfitDataUrl,
      outfitDescription: params.outfitDescription,
      hairstyleDataUrl: params.hairstyleDataUrl,
      hairstyleDescription: params.hairstyleDescription,
      glassesDescription: params.glassesDescription,
      bodyShapeDescription: params.bodyShapeDescription,
      bgHex: params.bgHex,
      sizeLabel: params.sizeLabel,
    }),
    signal: params.signal,
  });

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new Error('Studio enhancement API endpoint is unavailable on this preview.');
  }

  const payload = (await response.json().catch(() => ({}))) as {
    imageDataUrl?: string;
    model?: string;
    engine?: string;
    fallbackFrom?: string;
    wallet?: WalletUpdateDetail;
    error?: string;
    code?: string;
    required?: number;
    credit?: number;
    balance?: number;
    toolName?: string;
    toolSlug?: string;
  };

  if (!response.ok) {
    throw new AiClientError(payload.error || `Request failed (${response.status})`, {
      code: payload.code,
      engine: payload.engine,
      status: response.status,
      required: payload.required,
      credit: payload.credit,
      balance: payload.balance,
      toolName: payload.toolName,
      toolSlug: payload.toolSlug,
    });
  }

  if (!payload.imageDataUrl) {
    throw new AiClientError('Studio AI editor returned an empty image.', {
      engine: payload.engine,
    });
  }

  emitWalletUpdated(payload.wallet);

  return {
    imageDataUrl: payload.imageDataUrl,
    model: payload.model ?? 'studio-ai',
    engine: payload.engine ?? 'cloud',
    fallbackFrom: payload.fallbackFrom,
    wallet: payload.wallet,
  };
}

export async function transcribeVoiceAudio(params: {
  audioBase64: string;
  mimeType: string;
  lang?: string;
  collaborative?: boolean;
  mode?: 'dictation' | 'meeting';
  toolSlug?: string;
  signal?: AbortSignal;
}): Promise<{
  text: string;
  engine: string;
  enginesUsed?: string[];
  detectedLang?: 'en' | 'km' | 'bilingual';
}> {
  const { signal: externalSignal, ...requestBody } = params;
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timeoutId = globalThis.setTimeout(() => controller.abort(), 22_000);
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const headers = await buildAiRequestHeaders();
      const response = await fetch('/api/ai/transcribe', {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (
        attempt < maxAttempts &&
        (response.status === 502 || response.status === 503 || response.status === 504)
      ) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        if (response.status === 413) {
          throw new Error('Audio clip is too large for a single upload. Please record a shorter clip or split the audio.');
        }
        throw new Error(`Voice transcription endpoint returned status ${response.status}.`);
      }

      const payload = (await response.json().catch(() => ({}))) as {
        text?: string;
        engine?: string;
        enginesUsed?: string[];
        detectedLang?: 'en' | 'km' | 'bilingual';
        error?: string;
        code?: string;
      };

      if (!response.ok) {
        throw new AiClientError(
          payload.error || `Voice transcription failed (${response.status})`,
          { code: payload.code, engine: payload.engine }
        );
      }

      return {
        text: payload.text ?? '',
        engine: payload.engine ?? 'gemini',
        enginesUsed: Array.isArray(payload.enginesUsed) ? payload.enginesUsed : undefined,
        detectedLang: payload.detectedLang,
      };
    } catch (err) {
      if (externalSignal?.aborted) {
        throw err;
      }
      if (attempt < maxAttempts && err instanceof Error && err.name === 'AbortError') {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Voice transcription timed out. Please try a shorter audio clip.');
      }
      throw err;
    } finally {
      globalThis.clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  throw new Error('Voice transcription failed.');
}
