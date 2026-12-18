import * as process from 'node:process';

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

export async function runAnthropicPrompt(params: {
  input: string;
  systemInstruction: string;
  model?: string;
  maxTokens?: number;
}): Promise<{ text: string; model: string }> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey || apiKey === 'undefined' || apiKey === 'null') {
    throw new AnthropicRequestError(
      'Anthropic API key is not configured.',
      503,
      'ANTHROPIC_API_KEY_MISSING'
    );
  }

  const candidateModels = params.model
    ? Array.from(new Set([params.model, 'claude-sonnet-4-20250514', 'claude-3-5-sonnet-latest']))
    : ['claude-sonnet-4-20250514', 'claude-3-5-sonnet-latest'];

  let lastErr: unknown;
  for (const model of candidateModels) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: params.maxTokens ?? 4096,
        temperature: 0.25,
        system: params.systemInstruction,
        messages: [
          {
            role: 'user',
            content: params.input.slice(0, 40000),
          },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      lastErr = new AnthropicRequestError(
        errText || `Anthropic API error (${res.status})`,
        res.status,
        res.status === 401 ? 'ANTHROPIC_KEY_INVALID' : 'ANTHROPIC_ERROR'
      );
      if (res.status === 401 || res.status === 402 || res.status === 429) {
        throw lastErr;
      }
      continue;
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
  }

  throw lastErr ?? new AnthropicRequestError('Anthropic prompt failed.', 502, 'ANTHROPIC_ERROR');
}

export async function runAnthropicConversation(params: {
  messages: unknown;
  systemInstruction: string;
  model?: string;
  maxTokens?: number;
}): Promise<{ text: string; model: string }> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey || apiKey === 'undefined' || apiKey === 'null') {
    throw new AnthropicRequestError(
      'Anthropic API key is not configured.',
      503,
      'ANTHROPIC_API_KEY_MISSING'
    );
  }

  const formatted: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  if (Array.isArray(params.messages)) {
    for (const m of params.messages.slice(-14)) {
      if (!m || typeof m !== 'object') continue;
      const role = (m as { role?: unknown }).role;
      const content = (m as { content?: unknown }).content;
      if ((role === 'user' || role === 'assistant') && typeof content === 'string' && content.trim()) {
        formatted.push({ role, content: content.trim().slice(0, 24000) });
      }
    }
  }
  if (formatted.length === 0) {
    formatted.push({ role: 'user', content: 'Please respond cleanly.' });
  }

  const candidateModels = params.model
    ? Array.from(new Set([params.model, 'claude-sonnet-4-20250514', 'claude-3-5-sonnet-latest']))
    : ['claude-sonnet-4-20250514', 'claude-3-5-sonnet-latest'];

  let lastErr: unknown;
  for (const model of candidateModels) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: params.maxTokens ?? 4096,
        temperature: 0.25,
        system: params.systemInstruction,
        messages: formatted,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      lastErr = new AnthropicRequestError(
        errText || `Anthropic API error (${res.status})`,
        res.status,
        res.status === 401 ? 'ANTHROPIC_KEY_INVALID' : 'ANTHROPIC_ERROR'
      );
      if (res.status === 401 || res.status === 402 || res.status === 429) {
        throw lastErr;
      }
      continue;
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
  }

  throw lastErr ?? new AnthropicRequestError('Anthropic conversation failed.', 502, 'ANTHROPIC_ERROR');
}
