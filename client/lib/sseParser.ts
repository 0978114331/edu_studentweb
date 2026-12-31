export interface SseEventPayload {
  text?: string;
  error?: string;
  code?: string;
  done?: boolean;
  engine?: string;
  model?: string;
  fallbackFrom?: string;
  enginesUsed?: string[];
  wallet?: {
    charged: number;
    credit: number;
    balance: number;
    creditPerUsd?: number;
    toolSlug?: string;
  };
  required?: number;
  credit?: number;
  balance?: number;
  toolName?: string;
  toolSlug?: string;
}

export function parseSseBuffer(buffer: string): {
  events: SseEventPayload[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const frames = normalized.split('\n\n');
  const remainder = frames.pop() ?? '';
  const events: SseEventPayload[] = [];

  for (const frame of frames) {
    const lines = frame.split('\n');
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const rawJson = dataLines.join('\n');
    try {
      const parsed = JSON.parse(rawJson) as SseEventPayload;
      if (parsed && typeof parsed === 'object') {
        events.push(parsed);
      }
    } catch {
      // Ignore malformed SSE JSON frames
    }
  }

  return { events, remainder };
}
