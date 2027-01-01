import process from 'node:process';
import type { AttachmentInput } from './aiPrompts.ts';

export class AnthropicRequestError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 500, code = 'ANTHROPIC_REQUEST_FAILED') {
    super(message);
    this.name = 'AnthropicRequestError';
    this.status = status;
    this.code = code;
  }
}

export function isAnthropicConfigured(): boolean {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  return Boolean(key && key !== 'undefined' && key !== 'null');
}

export const DEFAULT_CLAUDE_MODELS = [
  'claude-sonnet-4-5-20250929',
  'claude-sonnet-4-20250514',
  'claude-3-7-sonnet-20250219',
  'claude-haiku-4-5-20251001',
  'claude-3-5-haiku-20241022',
] as const;

type AnthropicContentBlock =
  | { type: 'text'; text: string }
  | {
      type: 'image';
      source: {
        type: 'base64';
        media_type: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
        data: string;
      };
    }
  | {
      type: 'document';
      source: {
        type: 'base64';
        media_type: 'application/pdf';
        data: string;
      };
    };

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
}

function withReadTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((_, reject) => {
      timer = setTimeout(
        () => reject(new AnthropicRequestError(`${label} timed out.`, 504, 'ANTHROPIC_TIMEOUT')),
        ms
      );
    }),
  ]);
}

function getAnthropicKey(): string {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey || apiKey === 'undefined' || apiKey === 'null') {
    throw new AnthropicRequestError(
      'Anthropic API key is not configured.',
      503,
      'ANTHROPIC_API_KEY_MISSING'
    );
  }
  return apiKey;
}

function normalizeImageMediaType(
  raw: string
): 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | null {
  const clean = raw.split(';')[0].trim().toLowerCase();
  if (clean === 'image/jpg' || clean === 'image/jpeg') return 'image/jpeg';
  if (clean === 'image/png') return 'image/png';
  if (clean === 'image/gif') return 'image/gif';
  if (clean === 'image/webp') return 'image/webp';
  return null;
}

function buildAnthropicBlocks(text: string, attachments?: unknown): AnthropicContentBlock[] {
  const blocks: AnthropicContentBlock[] = [];
  const validAttachments = Array.isArray(attachments) ? attachments.slice(0, 4) : [];

  for (const rawAtt of validAttachments) {
    if (!rawAtt || typeof rawAtt !== 'object') continue;
    const att = rawAtt as Partial<AttachmentInput>;
    const name = typeof att.name === 'string' ? att.name.slice(0, 120) : 'file';
    const mimeType = typeof att.mimeType === 'string' ? att.mimeType.trim() : '';
    const data = typeof att.data === 'string' ? att.data : '';
    if (!data) continue;

    if (att.kind === 'text') {
      blocks.push({
        type: 'text',
        text: `[Attached file: ${name}]\n\`\`\`\n${data.slice(0, 60000)}\n\`\`\``,
      });
    } else if (att.kind === 'image') {
      const safeMedia = normalizeImageMediaType(mimeType);
      if (safeMedia) {
        blocks.push({
          type: 'image',
          source: { type: 'base64', media_type: safeMedia, data },
        });
      }
    } else if (att.kind === 'pdf' && mimeType === 'application/pdf') {
      blocks.push({
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data },
      });
    }
  }

  const trimmed = text.trim().slice(0, 24000);
  if (trimmed) {
    blocks.push({ type: 'text', text: trimmed });
  } else if (blocks.length > 0) {
    blocks.push({ type: 'text', text: 'Please analyze and explain the attached file(s).' });
  }

  return blocks;
}

export function buildAnthropicMessages(messages: unknown): AnthropicMessage[] {
  if (!Array.isArray(messages)) {
    throw new AnthropicRequestError('Messages must be an array.', 400, 'BAD_REQUEST');
  }

  const normalized: Array<{ role: 'user' | 'assistant'; blocks: AnthropicContentBlock[] }> = [];
  for (const item of messages.slice(-16)) {
    if (!item || typeof item !== 'object') continue;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    const attachments = (item as { attachments?: unknown }).attachments;
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') continue;

    const blocks = buildAnthropicBlocks(content, role === 'user' ? attachments : undefined);
    if (blocks.length === 0) continue;

    const last = normalized[normalized.length - 1];
    if (last && last.role === role) {
      last.blocks.push(...blocks);
    } else {
      normalized.push({ role, blocks });
    }
  }

  while (normalized.length > 0 && normalized[0].role !== 'user') {
    normalized.shift();
  }

  if (normalized.length === 0) {
    return [{ role: 'user', content: 'Please respond cleanly.' }];
  }

  // Keep binary image/PDF blocks only on the most recent 2 user turns
  let binaryTurnsSeen = 0;
  for (let i = normalized.length - 1; i >= 0; i--) {
    const turn = normalized[i];
    if (turn.role !== 'user') continue;
    const hasBinary = turn.blocks.some((b) => b.type === 'image' || b.type === 'document');
    if (!hasBinary) continue;
    binaryTurnsSeen++;
    if (binaryTurnsSeen > 2) {
      turn.blocks = turn.blocks.map((b) =>
        b.type === 'image' || b.type === 'document'
          ? { type: 'text', text: `[Earlier ${b.type === 'image' ? 'image' : 'PDF'} attachment omitted from older turn]` }
          : b
      );
    }
  }

  return normalized.map((turn) => {
    const allText = turn.blocks.every((b) => b.type === 'text');
    if (allText) {
      const joined = turn.blocks.map((b) => (b.type === 'text' ? b.text : '')).filter(Boolean).join('\n\n');
      return { role: turn.role, content: joined };
    }
    return { role: turn.role, content: turn.blocks };
  });
}

function parseAnthropicError(status: number, bodyText: string): AnthropicRequestError {
  let msg = bodyText || `Anthropic API error (${status})`;
  let apiType = '';
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string; type?: string } };
    if (parsed?.error?.message) msg = parsed.error.message;
    if (parsed?.error?.type) apiType = parsed.error.type;
  } catch {
    // Keep raw text
  }

  const upper = `${msg} ${apiType}`.toUpperCase();
  if (status === 401 || upper.includes('AUTHENTICATION_ERROR') || upper.includes('INVALID X-API-KEY')) {
    return new AnthropicRequestError(
      'The configured ANTHROPIC_API_KEY appears invalid.',
      401,
      'ANTHROPIC_KEY_INVALID'
    );
  }
  if (status === 402 || upper.includes('CREDIT BALANCE') || upper.includes('BILLING')) {
    return new AnthropicRequestError(
      'Your Anthropic API account needs billing credits to run this request.',
      402,
      'ANTHROPIC_BILLING_REQUIRED'
    );
  }
  if (status === 404 || upper.includes('NOT_FOUND')) {
    return new AnthropicRequestError(msg, 404, 'ANTHROPIC_MODEL_NOT_FOUND');
  }
  if (status === 429 || upper.includes('RATE_LIMIT')) {
    return new AnthropicRequestError(
      'Anthropic rate limit exceeded. Please wait a moment and try again.',
      429,
      'ANTHROPIC_RATE_LIMIT'
    );
  }
  if (status === 529 || upper.includes('OVERLOADED')) {
    return new AnthropicRequestError(
      'Claude API is temporarily busy. Please try again in a moment.',
      503,
      'ANTHROPIC_OVERLOADED'
    );
  }
  if (status === 400 && (upper.includes('MODEL') || upper.includes('MAX_TOKENS'))) {
    return new AnthropicRequestError(msg, 400, 'ANTHROPIC_MODEL_NOT_FOUND');
  }
  return new AnthropicRequestError(msg, status >= 400 ? status : 500, 'ANTHROPIC_ERROR');
}

function isRetryableClaudeError(err: AnthropicRequestError): boolean {
  return (
    err.code === 'ANTHROPIC_MODEL_NOT_FOUND' ||
    err.code === 'ANTHROPIC_RATE_LIMIT' ||
    err.code === 'ANTHROPIC_OVERLOADED' ||
    err.code === 'ANTHROPIC_EMPTY' ||
    err.code === 'ANTHROPIC_TIMEOUT' ||
    err.status === 429 ||
    err.status >= 500
  );
}

export async function runAnthropicPrompt(params: {
  input: string;
  attachments?: unknown;
  systemInstruction: string;
  model?: string;
  maxTokens?: number;
}): Promise<{ text: string; model: string }> {
  const apiKey = getAnthropicKey();
  const blocks = buildAnthropicBlocks(params.input, params.attachments);
  const content: string | AnthropicContentBlock[] = blocks.every((b) => b.type === 'text')
    ? blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n\n')
    : blocks;

  const candidateModels = params.model
    ? Array.from(new Set([params.model, ...DEFAULT_CLAUDE_MODELS]))
    : [...DEFAULT_CLAUDE_MODELS];

  let lastErr: unknown;
  for (const model of candidateModels) {
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: params.maxTokens ?? 8192,
          temperature: 0.2,
          system: params.systemInstruction,
          messages: [{ role: 'user', content }],
        }),
        signal: AbortSignal.timeout(45_000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const parsedErr = parseAnthropicError(res.status, errText);
        lastErr = parsedErr;
        if (isRetryableClaudeError(parsedErr)) {
          continue;
        }
        throw parsedErr;
      }

      const payload = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = (payload.content ?? [])
        .filter((part) => part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n')
        .trim();

      if (!text) {
        lastErr = new AnthropicRequestError('Anthropic returned an empty response.', 502, 'ANTHROPIC_EMPTY');
        continue;
      }

      return { text, model };
    } catch (err) {
      lastErr = err;
      if (err instanceof AnthropicRequestError && !isRetryableClaudeError(err)) {
        throw err;
      }
    }
  }

  throw lastErr ?? new AnthropicRequestError('Anthropic prompt failed.', 502, 'ANTHROPIC_ERROR');
}

export async function runAnthropicConversation(params: {
  messages: unknown;
  systemInstruction: string;
  model?: string;
  maxTokens?: number;
}): Promise<{ text: string; model: string }> {
  const apiKey = getAnthropicKey();
  const formatted = buildAnthropicMessages(params.messages);

  const candidateModels = params.model
    ? Array.from(new Set([params.model, ...DEFAULT_CLAUDE_MODELS]))
    : [...DEFAULT_CLAUDE_MODELS];

  let lastErr: unknown;
  for (const model of candidateModels) {
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: params.maxTokens ?? 8192,
          temperature: 0.2,
          system: params.systemInstruction,
          messages: formatted,
        }),
        signal: AbortSignal.timeout(45_000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const parsedErr = parseAnthropicError(res.status, errText);
        lastErr = parsedErr;
        if (isRetryableClaudeError(parsedErr)) {
          continue;
        }
        throw parsedErr;
      }

      const payload = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = (payload.content ?? [])
        .filter((part) => part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n')
        .trim();

      if (!text) {
        lastErr = new AnthropicRequestError('Anthropic returned an empty response.', 502, 'ANTHROPIC_EMPTY');
        continue;
      }

      return { text, model };
    } catch (err) {
      lastErr = err;
      if (err instanceof AnthropicRequestError && !isRetryableClaudeError(err)) {
        throw err;
      }
    }
  }

  throw lastErr ?? new AnthropicRequestError('Anthropic conversation failed.', 502, 'ANTHROPIC_ERROR');
}

export async function* streamAnthropicConversation(params: {
  messages: unknown;
  systemInstruction: string;
  model?: string;
  maxTokens?: number;
}): AsyncGenerator<string> {
  const apiKey = getAnthropicKey();
  const formatted = buildAnthropicMessages(params.messages);

  const candidateModels = params.model
    ? Array.from(new Set([params.model, ...DEFAULT_CLAUDE_MODELS]))
    : [...DEFAULT_CLAUDE_MODELS];

  let lastErr: unknown;
  for (const model of candidateModels) {
    let yieldedAny = false;
    let pendingWhitespace = '';
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const connectController = new AbortController();
      connectTimer = setTimeout(() => connectController.abort(), 22_000);
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: params.maxTokens ?? 8192,
          temperature: 0.2,
          system: params.systemInstruction,
          messages: formatted,
          stream: true,
        }),
        signal: connectController.signal,
      });
      clearTimeout(connectTimer);
      connectTimer = undefined;

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const parsedErr = parseAnthropicError(res.status, errText);
        lastErr = parsedErr;
        if (isRetryableClaudeError(parsedErr)) {
          continue;
        }
        throw parsedErr;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        throw new AnthropicRequestError('Anthropic stream unavailable.', 502, 'ANTHROPIC_STREAM_UNAVAILABLE');
      }

      const decoder = new TextDecoder();
      let buffer = '';
      let streamDone = false;

      const parseSseLine = (rawLine: string): { delta?: string; done?: boolean } => {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) return {};
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') return {};

        try {
          const parsed = JSON.parse(dataStr) as {
            type?: string;
            delta?: { type?: string; text?: string };
            error?: { message?: string; type?: string };
          };
          if (parsed.type === 'message_stop') {
            return { done: true };
          }
          if (parsed.type === 'error' && parsed.error?.message) {
            throw new AnthropicRequestError(
              parsed.error.message,
              502,
              parsed.error.type === 'overloaded_error' ? 'ANTHROPIC_OVERLOADED' : 'ANTHROPIC_ERROR'
            );
          }
          if (
            parsed.type === 'content_block_delta' &&
            parsed.delta?.type === 'text_delta' &&
            typeof parsed.delta.text === 'string' &&
            parsed.delta.text.length > 0
          ) {
            return { delta: parsed.delta.text };
          }
        } catch (innerErr) {
          if (innerErr instanceof AnthropicRequestError) {
            throw innerErr;
          }
        }
        return {};
      };

      while (!streamDone) {
        const { done, value } = await withReadTimeout(
          reader.read(),
          25_000,
          `Anthropic stream (${model})`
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
          const { delta, done: isStop } = parseSseLine(rawLine);
          if (isStop) {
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
      lastErr = new AnthropicRequestError(`Anthropic (${model}) returned an empty stream.`, 502, 'ANTHROPIC_EMPTY');
    } catch (err) {
      if (connectTimer) clearTimeout(connectTimer);
      lastErr = err;
      if (yieldedAny) {
        throw err;
      }
      if (err instanceof AnthropicRequestError && !isRetryableClaudeError(err)) {
        throw err;
      }
    }
  }

  throw lastErr ?? new AnthropicRequestError('Anthropic conversation failed.', 502, 'ANTHROPIC_ERROR');
}
