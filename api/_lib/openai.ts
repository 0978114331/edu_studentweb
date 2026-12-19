import * as process from 'node:process';
import type { AttachmentInput } from './aiPrompts';

type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } };

export interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | OpenAiContentPart[];
}

export class OpenAiRequestError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 500, code = 'OPENAI_REQUEST_FAILED') {
    super(message);
    this.name = 'OpenAiRequestError';
    this.status = status;
    this.code = code;
  }
}

export function isOpenAiConfigured(): boolean {
  const key = process.env.OPENAI_API_KEY?.trim();
  return Boolean(key && key !== 'undefined' && key !== 'null');
}

function getOpenAiKey(): string {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key || key === 'undefined' || key === 'null') {
    throw new OpenAiRequestError(
      'OpenAI API key is not configured yet. Please add OPENAI_API_KEY in Settings > Secrets or Vercel Environment Variables.',
      503,
      'OPENAI_API_KEY_MISSING'
    );
  }
  return key;
}

export function buildOpenAiMessages(
  messages: unknown,
  systemInstruction: string
): OpenAiChatMessage[] {
  if (!Array.isArray(messages)) {
    throw new OpenAiRequestError('Messages must be an array.', 400, 'BAD_REQUEST');
  }

  const out: OpenAiChatMessage[] = [
    { role: 'system', content: systemInstruction },
  ];

  const recent = messages.slice(-16);
  for (const item of recent) {
    if (!item || typeof item !== 'object') continue;
    const rawRole = (item as { role?: unknown }).role;
    const rawContent = (item as { content?: unknown }).content;
    const rawAttachments = (item as { attachments?: unknown }).attachments;
    if (rawRole !== 'user' && rawRole !== 'assistant') continue;
    if (typeof rawContent !== 'string') continue;

    if (rawRole === 'assistant') {
      if (rawContent.trim()) {
        out.push({ role: 'assistant', content: rawContent.slice(0, 16000) });
      }
      continue;
    }

    const parts: OpenAiContentPart[] = [];
    const atts = Array.isArray(rawAttachments) ? rawAttachments.slice(0, 4) : [];
    for (const rawAtt of atts) {
      if (!rawAtt || typeof rawAtt !== 'object') continue;
      const att = rawAtt as Partial<AttachmentInput>;
      const name = typeof att.name === 'string' ? att.name.slice(0, 120) : 'file';
      const mimeType = typeof att.mimeType === 'string' ? att.mimeType.trim() : '';
      const data = typeof att.data === 'string' ? att.data : '';
      if (!data) continue;

      if (att.kind === 'text') {
        parts.push({
          type: 'text',
          text: `[Attached file: ${name}]\n\`\`\`\n${data.slice(0, 60000)}\n\`\`\``,
        });
      } else if (att.kind === 'image' && mimeType.startsWith('image/')) {
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${mimeType};base64,${data}`, detail: 'high' },
        });
      }
    }

    const trimmed = rawContent.trim().slice(0, 16000);
    const hasImages = parts.some((p) => p.type === 'image_url');
    if (!hasImages) {
      const textOnly = [
        ...parts.map((p) => (p.type === 'text' ? p.text : '')).filter(Boolean),
        trimmed,
      ]
        .filter(Boolean)
        .join('\n\n');
      if (textOnly) {
        out.push({ role: 'user', content: textOnly });
      }
      continue;
    }

    if (trimmed) {
      parts.push({ type: 'text', text: trimmed });
    } else if (parts.length > 0) {
      parts.push({ type: 'text', text: 'Please analyze the attached file(s) clearly.' });
    }

    if (parts.length > 0) {
      out.push({ role: 'user', content: parts });
    }
  }

  return out;
}

export function parseOpenAiErrorPayload(status: number, bodyText: string): OpenAiRequestError {
  let msg = bodyText || `OpenAI API error (${status})`;
  let apiCode = '';

  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: string; code?: string; type?: string };
    };
    if (parsed?.error?.message) msg = parsed.error.message;
    if (parsed?.error?.code) apiCode = parsed.error.code;
  } catch {
    // Keep raw text
  }

  const upper = `${msg} ${apiCode}`.toUpperCase();
  if (
    status === 402 ||
    upper.includes('INSUFFICIENT_QUOTA') ||
    upper.includes('EXCEEDED YOUR CURRENT QUOTA') ||
    upper.includes('BILLING') ||
    upper.includes('CREDIT')
  ) {
    return new OpenAiRequestError(
      'Your OpenAI API key needs billing credits on platform.openai.com/settings/organization/billing to run this request.',
      402,
      'OPENAI_BILLING_REQUIRED'
    );
  }
  if (status === 401 || upper.includes('INVALID_API_KEY')) {
    return new OpenAiRequestError(
      'The configured OPENAI_API_KEY appears invalid. Please verify it in Settings > Secrets or Vercel Environment Variables.',
      401,
      'OPENAI_KEY_INVALID'
    );
  }
  if (
    upper.includes('MUST BE VERIFIED') ||
    upper.includes('VERIFY YOUR ORGANIZATION') ||
    (upper.includes('GPT-IMAGE-1') &&
      (upper.includes('DOES NOT EXIST') ||
        upper.includes('MODEL_NOT_FOUND') ||
        upper.includes('DO NOT HAVE ACCESS')))
  ) {
    return new OpenAiRequestError(
      "OpenAI requires Organization Verification (ID check at platform.openai.com/settings/organization/general -> Verify Organization) before using gpt-image-1, even after adding billing credits.",
      403,
      'OPENAI_ORG_VERIFICATION_REQUIRED'
    );
  }
  if (
    status === 404 ||
    upper.includes('MODEL_NOT_FOUND') ||
    upper.includes('DOES NOT EXIST') ||
    upper.includes('DO NOT HAVE ACCESS')
  ) {
    return new OpenAiRequestError(msg, status >= 400 ? status : 404, 'OPENAI_MODEL_NOT_FOUND');
  }
  if (status === 429) {
    return new OpenAiRequestError(
      'OpenAI rate limit exceeded. Please wait a moment and try again.',
      429,
      'OPENAI_RATE_LIMIT'
    );
  }
  const normalizedCode =
    apiCode && apiCode.toUpperCase().startsWith('OPENAI_')
      ? apiCode.toUpperCase()
      : 'OPENAI_ERROR';
  return new OpenAiRequestError(msg, status >= 400 ? status : 500, normalizedCode);
}

function withReadTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new OpenAiRequestError(`${label} timed out.`, 504, 'OPENAI_TIMEOUT')), ms);
    }),
  ]);
}

function isRetryableOpenAiModelError(err: OpenAiRequestError): boolean {
  return (
    err.code === 'OPENAI_MODEL_NOT_FOUND' ||
    err.code === 'OPENAI_ORG_VERIFICATION_REQUIRED' ||
    err.code === 'OPENAI_RATE_LIMIT' ||
    err.code === 'OPENAI_EMPTY' ||
    err.code === 'OPENAI_TIMEOUT' ||
    err.status === 429 ||
    err.status >= 500
  );
}

export async function* streamOpenAiChat(params: {
  messages: unknown;
  systemInstruction: string;
  model?: string;
}): AsyncGenerator<string> {
  const apiKey = getOpenAiKey();
  const payloadMessages = buildOpenAiMessages(params.messages, params.systemInstruction);
  const candidateModels = params.model
    ? Array.from(new Set([params.model, 'gpt-4o-mini']))
    : ['gpt-4o', 'gpt-4o-mini'];

  let lastErr: unknown;
  for (const model of candidateModels) {
    let yieldedAny = false;
    let pendingWhitespace = '';
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const connectController = new AbortController();
      connectTimer = setTimeout(() => connectController.abort(), 22_000);
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: payloadMessages,
          stream: true,
          temperature: 0.3,
        }),
        signal: connectController.signal,
      });
      clearTimeout(connectTimer);
      connectTimer = undefined;

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const parsedErr = parseOpenAiErrorPayload(response.status, errText);
        lastErr = parsedErr;
        if (isRetryableOpenAiModelError(parsedErr)) {
          continue;
        }
        throw parsedErr;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new OpenAiRequestError('OpenAI stream unavailable', 502, 'OPENAI_STREAM_UNAVAILABLE');
      }

      const decoder = new TextDecoder();
      let buffer = '';
      let streamDone = false;

      const parseSseLine = (rawLine: string): { delta?: string; done?: boolean } => {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) return {};
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') return { done: true };
        try {
          const parsed = JSON.parse(dataStr) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            return { delta };
          }
        } catch {
          // Ignore partial chunk JSON
        }
        return {};
      };

      while (!streamDone) {
        const { done, value } = await withReadTimeout(
          reader.read(),
          25_000,
          `OpenAI stream (${model})`
        );
        if (done) {
          if (buffer.trim()) {
            const { delta } = parseSseLine(buffer);
            if (delta) {
              if (!yieldedAny) {
                if (delta.trim()) {
                  yieldedAny = true;
                  const firstChunk = pendingWhitespace + delta;
                  pendingWhitespace = '';
                  yield firstChunk;
                } else {
                  pendingWhitespace += delta;
                }
              } else {
                yield delta;
              }
            }
          }
          break;
        }
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const { delta, done: isDone } = parseSseLine(rawLine);
          if (isDone) {
            streamDone = true;
            break;
          }
          if (delta) {
            if (!yieldedAny) {
              if (!delta.trim()) {
                pendingWhitespace += delta;
                continue;
              }
              yieldedAny = true;
              const firstChunk = pendingWhitespace + delta;
              pendingWhitespace = '';
              yield firstChunk;
            } else {
              yield delta;
            }
          }
        }
      }

      if (yieldedAny) {
        return;
      }
      lastErr = new OpenAiRequestError(`OpenAI (${model}) returned an empty stream.`, 502, 'OPENAI_EMPTY');
    } catch (err) {
      if (connectTimer) clearTimeout(connectTimer);
      lastErr = err;
      if (yieldedAny) {
        throw err;
      }
      if (err instanceof OpenAiRequestError && !isRetryableOpenAiModelError(err)) {
        throw err;
      }
    }
  }

  throw lastErr ?? new OpenAiRequestError('OpenAI chat request failed.', 502, 'OPENAI_ERROR');
}

export async function runOpenAiPrompt(params: {
  input: string;
  attachments?: unknown;
  systemInstruction: string;
  model?: string;
}): Promise<string> {
  const apiKey = getOpenAiKey();
  const payloadMessages = buildOpenAiMessages(
    [{ role: 'user', content: params.input, attachments: params.attachments }],
    params.systemInstruction
  );
  const candidateModels = params.model
    ? Array.from(new Set([params.model, 'gpt-4o-mini']))
    : ['gpt-4o', 'gpt-4o-mini'];

  let lastErr: unknown;
  for (const model of candidateModels) {
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: payloadMessages,
          temperature: 0.3,
        }),
        signal: AbortSignal.timeout(45_000),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const parsedErr = parseOpenAiErrorPayload(response.status, errText);
        lastErr = parsedErr;
        if (isRetryableOpenAiModelError(parsedErr)) {
          continue;
        }
        throw parsedErr;
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = payload.choices?.[0]?.message?.content?.trim();
      if (!text) {
        lastErr = new OpenAiRequestError('OpenAI returned an empty response.', 502, 'OPENAI_EMPTY');
        continue;
      }
      return text;
    } catch (err) {
      lastErr = err;
      if (err instanceof OpenAiRequestError && !isRetryableOpenAiModelError(err)) {
        throw err;
      }
    }
  }

  throw lastErr ?? new OpenAiRequestError('OpenAI prompt request failed.', 502, 'OPENAI_ERROR');
}

export async function generateOpenAiImage(params: {
  prompt: string;
  size?: '1024x1024' | '1536x1024' | '1024x1536';
  styleHint?: string;
}): Promise<{ imageDataUrl: string; revisedPrompt?: string; model: string }> {
  const apiKey = getOpenAiKey();
  const fullPrompt = params.styleHint
    ? `${params.prompt.trim()}\n\nStyle direction: ${params.styleHint}`
    : params.prompt.trim();

  const tryModels: Array<{ model: string; size: string }> = [
    { model: 'gpt-image-2.5-flare', size: params.size ?? '1024x1024' },
    { model: 'gpt-image-2.5-sunburst', size: params.size ?? '1024x1024' },
    { model: 'gpt-image-1.5', size: params.size ?? '1024x1024' },
    { model: 'gpt-image-1', size: params.size ?? '1024x1024' },
    { model: 'gpt-image-1-mini', size: params.size ?? '1024x1024' },
    {
      model: 'dall-e-3',
      size:
        params.size === '1536x1024'
          ? '1792x1024'
          : params.size === '1024x1536'
            ? '1024x1792'
            : '1024x1024',
    },
    { model: 'dall-e-2', size: '1024x1024' },
  ];

  let firstErr: OpenAiRequestError | null = null;
  let orgVerificationErr: OpenAiRequestError | null = null;
  let lastErr: OpenAiRequestError | null = null;
  const failedModels: string[] = [];

  for (const cfg of tryModels) {
    const promptForModel = cfg.model === 'dall-e-2' ? fullPrompt.slice(0, 950) : fullPrompt;
    const body: Record<string, unknown> = {
      model: cfg.model,
      prompt: promptForModel,
      size: cfg.size,
      n: 1,
    };

    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (res.ok) {
      const json = (await res.json()) as {
        data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
      };
      const first = json.data?.[0];
      if (first?.b64_json) {
        return {
          imageDataUrl: `data:image/png;base64,${first.b64_json}`,
          revisedPrompt: first.revised_prompt,
          model: cfg.model,
        };
      }
      if (first?.url) {
        try {
          const imgRes = await fetch(first.url);
          if (imgRes.ok) {
            const ct = imgRes.headers.get('content-type') || 'image/png';
            const buf = Buffer.from(await imgRes.arrayBuffer());
            return {
              imageDataUrl: `data:${ct};base64,${buf.toString('base64')}`,
              revisedPrompt: first.revised_prompt,
              model: cfg.model,
            };
          }
        } catch {
          // Fall back to direct URL
        }
        return {
          imageDataUrl: first.url,
          revisedPrompt: first.revised_prompt,
          model: cfg.model,
        };
      }
    } else {
      const errText = await res.text().catch(() => '');
      const parsed = parseOpenAiErrorPayload(res.status, errText);
      lastErr = parsed;
      failedModels.push(`${cfg.model}:${res.status}(${parsed.code})`);
      if (!firstErr) firstErr = parsed;
      if (!orgVerificationErr && parsed.code === 'OPENAI_ORG_VERIFICATION_REQUIRED') {
        orgVerificationErr = parsed;
      }
      if (parsed.status === 401 || parsed.status === 402 || parsed.status === 429) {
        throw parsed;
      }
    }
  }

  throw (
    orgVerificationErr ??
    firstErr ??
    lastErr ??
    new OpenAiRequestError(
      `Failed to generate image via OpenAI (${failedModels.join(', ') || 'upstream rejected'}).`,
      502,
      'OPENAI_IMAGE_FAILED'
    )
  );
}

function decodeDataUrlToBlob(dataUrl: string): Blob {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    throw new OpenAiRequestError('Invalid image format provided for Virtual Try-On.', 400, 'BAD_IMAGE');
  }
  const mime = match[1];
  const bytes = Buffer.from(match[2], 'base64');
  return new Blob([bytes], { type: mime });
}

export async function virtualTryOnOpenAi(params: {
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
}): Promise<{ imageDataUrl: string; model: string }> {
  const apiKey = getOpenAiKey();
  const personBlob = decodeDataUrlToBlob(params.personDataUrl);
  const isRetouchOnly =
    params.mode === 'retouch' && !params.outfitDataUrl && !params.hairstyleDataUrl;
  const outfitBlob =
    params.outfitDataUrl && params.mode !== 'retouch'
      ? decodeDataUrlToBlob(params.outfitDataUrl)
      : null;
  const hairstyleBlob =
    params.hairstyleDataUrl && params.mode !== 'retouch'
      ? decodeDataUrlToBlob(params.hairstyleDataUrl)
      : null;

  const hairClause = params.hairstyleDescription
    ? hairstyleBlob
      ? `Also restyle the person's hair cleanly to match the neat realistic hairstyle reference (${params.hairstyleDescription}), preserving realistic hair strands and forehead proportions.`
      : `Also neatly restyle the person's hair into: ${params.hairstyleDescription} with realistic hair texture.`
    : 'Tidy stray hair flyaways cleanly around the edges.';

  const glassesClause = params.glassesDescription
    ? `Fit clean, anti-reflective ${params.glassesDescription} naturally across the bridge of the nose and eyes.`
    : '';

  const bodyFitClause = params.bodyShapeDescription
    ? `Fit the shoulders, collar, and garment silhouette naturally as a ${params.bodyShapeDescription}.`
    : '';

  const prompt = isRetouchOnly
    ? [
        `Transform and retouch the portrait into an authentic, ultra-crisp, balanced DSLR professional ${params.sizeLabel} studio ID photograph.`,
        'CRITICAL REALISM: 100% genuine studio DSLR photography with real skin texture — NEVER cartoon, illustration, CGI, or anime.',
        'Preserve the exact person facial identity, eyes, eyebrows, nose, mouth, glasses shape, hairstyle, and natural skin tone with 100% likeness.',
        'Fix imperfect lighting or phone selfie flaws: remove harsh reflections or screen glare on eyeglasses, gently even out shadows while keeping natural skin texture, straighten subtle head/shoulder posture symmetry, and ensure clothing looks neatly pressed.',
        bodyFitClause,
        hairClause,
        glassesClause,
        `Replace the background completely with a smooth, even studio portrait backdrop in exact hex color ${params.bgHex} with soft three-point studio front lighting and sharp photographic focus.`,
      ]
        .filter(Boolean)
        .join(' ')
    : outfitBlob
    ? [
        `Create an authentic, ultra-crisp, high-definition DSLR professional ${params.sizeLabel} studio ID portrait photo.`,
        'CRITICAL REALISM: 100% genuine studio DSLR photography with real natural skin texture — NEVER cartoon, CGI, or illustration.',
        'Preserve the exact face, facial features, natural skin tone, eyes, and expression of the person in the FIRST image with 100% likeness.',
        'Upgrade studio quality naturally: reduce harsh glasses glare or uneven phone shadows, balance flattering softbox front studio lighting, and align posture cleanly.',
        `Replace their original clothing completely with the exact formal outfit shown in the SECOND image (${params.outfitDescription}) so no original collar or shirt shows underneath, seamlessly fitting the neck, collar, and shoulders naturally.`,
        bodyFitClause,
        hairClause,
        glassesClause,
        `Set a completely smooth, even studio backdrop in exact color ${params.bgHex} with high-definition photographic sharpness.`,
      ]
        .filter(Boolean)
        .join(' ')
    : [
        `Create an authentic, ultra-crisp, high-definition DSLR professional ${params.sizeLabel} studio ID portrait photo.`,
        'CRITICAL REALISM: 100% genuine studio DSLR photography — NEVER cartoon or illustration.',
        'Preserve the exact face, facial features, skin tone, eyes, and expression of the person in the input image with 100% likeness.',
        'Enhance studio lighting and cleanliness: soften harsh shadows or glasses glare and balance natural skin tones cleanly.',
        params.outfitDescription
          ? `Replace their clothing completely with ${params.outfitDescription}, naturally fitting the neck, crisp shirt collar, and blazer shoulders with zero remnants of the old shirt.`
          : 'Keep attire clean and neatly pressed.',
        bodyFitClause,
        hairClause,
        glassesClause,
        `Set a smooth studio background in exact color ${params.bgHex} with clean soft front studio lighting.`,
      ]
        .filter(Boolean)
        .join(' ');

  const candidateModels = [
    'gpt-image-2.5-sunburst',
    'gpt-image-2.5-flare',
    'gpt-image-1.5',
    'gpt-image-1',
    'gpt-image-1-mini',
  ];
  let firstModelErr: OpenAiRequestError | null = null;
  const failedModels: string[] = [];

  for (const model of candidateModels) {
    const form = new FormData();
    form.append('model', model);
    form.append('size', '1024x1536');
    form.append('image[]', personBlob, 'person.png');
    if (outfitBlob) {
      form.append('image[]', outfitBlob, 'outfit.png');
    }
    if (hairstyleBlob) {
      form.append('image[]', hairstyleBlob, 'hairstyle.png');
    }
    form.append('prompt', prompt);

    const res = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
    });

    if (res.ok) {
      const json = (await res.json()) as {
        data?: Array<{ b64_json?: string; url?: string }>;
      };
      const first = json.data?.[0];
      if (first?.b64_json) {
        return {
          imageDataUrl: `data:image/png;base64,${first.b64_json}`,
          model,
        };
      }
      if (first?.url) {
        return {
          imageDataUrl: first.url,
          model,
        };
      }
      throw new OpenAiRequestError('OpenAI studio photo editor returned an empty image.', 502, 'OPENAI_TRYON_EMPTY');
    }

    const errText = await res.text().catch(() => '');
    const parsedErr = parseOpenAiErrorPayload(res.status, errText);
    failedModels.push(`${model}:${res.status}(${parsedErr.code})`);
    if (!firstModelErr) firstModelErr = parsedErr;

    if (parsedErr.status === 401 || parsedErr.status === 402 || parsedErr.status === 429) {
      throw parsedErr;
    }
  }

  throw (
    firstModelErr ??
    new OpenAiRequestError(
      `OpenAI studio photo editor failed (${failedModels.join(', ') || 'upstream rejected'}).`,
      502,
      'OPENAI_TRYON_FAILED'
    )
  );
}

export async function transcribeAudioWithOpenAi(params: {
  audioBase64: string;
  mimeType: string;
  lang?: string;
}): Promise<{ text: string; model: string }> {
  const apiKey = getOpenAiKey();
  const safeMime = params.mimeType.split(';')[0].trim() || 'audio/webm';
  const ext = safeMime.includes('mp4')
    ? 'mp4'
    : safeMime.includes('mpeg')
    ? 'mp3'
    : safeMime.includes('wav')
    ? 'wav'
    : safeMime.includes('ogg')
    ? 'ogg'
    : 'webm';

  const bytes = Buffer.from(params.audioBase64, 'base64');
  const blob = new Blob([bytes], { type: safeMime });
  const candidateModels = ['gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'whisper-1'] as const;
  const promptHint =
    'Focus on the loudest foreground primary speaker only; ignore faint background noise. Transcribe accurately in fluent connected Khmer (អក្សរខ្មែរច្បាស់លាស់ មិនដកឃ្លាពាក្យដាច់ៗ) or clear English with proper punctuation. Never output Thai script.';

  let lastErr: unknown;
  for (const model of candidateModels) {
    const form = new FormData();
    form.append('file', blob, `voice.${ext}`);
    form.append('model', model);
    form.append('prompt', promptHint);

    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
      signal: AbortSignal.timeout(8500),
    });

    if (res.ok) {
      const json = (await res.json()) as { text?: string };
      const text = json.text?.trim() ?? '';
      return { text, model };
    }

    const errText = await res.text().catch(() => '');
    const parsedErr = parseOpenAiErrorPayload(res.status, errText);
    lastErr = parsedErr;
    if (
      parsedErr.code === 'OPENAI_MODEL_NOT_FOUND' ||
      parsedErr.code === 'OPENAI_ORG_VERIFICATION_REQUIRED' ||
      res.status === 400
    ) {
      continue;
    }
    throw parsedErr;
  }

  throw lastErr ?? new OpenAiRequestError('OpenAI audio transcription failed.', 502, 'OPENAI_AUDIO_FAILED');
}
