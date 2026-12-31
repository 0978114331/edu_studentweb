export const DEFAULT_POLL_MAX_WINDOW_MS = 90_000;
export const DEFAULT_POLL_BACKOFF_MS: readonly number[] = [
  15_000,
  15_000,
  20_000,
  20_000,
  20_000,
];

export type CanonicalPaymentUiState =
  | 'PENDING'
  | 'VERIFYING_MANUAL'
  | 'CREDITED'
  | 'FAILED'
  | 'EXPIRED';

export function normalizePaymentUiState(rawStatus: string | null | undefined): CanonicalPaymentUiState {
  const s = String(rawStatus || '').trim().toUpperCase();
  if (s === 'PAID' || s === 'CREDITED') return 'CREDITED';
  if (s === 'VERIFYING_MANUAL') return 'VERIFYING_MANUAL';
  if (s === 'FAILED') return 'FAILED';
  if (s === 'EXPIRED') return 'EXPIRED';
  return 'PENDING';
}

export function getNextPollDelayMs(
  attemptIndex: number,
  elapsedMs: number,
  options?: {
    maxWindowMs?: number;
    scheduleMs?: readonly number[];
  }
): number | null {
  const maxWindowMs = options?.maxWindowMs ?? DEFAULT_POLL_MAX_WINDOW_MS;
  const schedule = options?.scheduleMs ?? DEFAULT_POLL_BACKOFF_MS;
  if (!Number.isFinite(elapsedMs) || elapsedMs >= maxWindowMs) {
    return null;
  }
  const safeIndex = Math.max(0, Math.floor(attemptIndex));
  const desired = schedule[Math.min(safeIndex, schedule.length - 1)] ?? 10_000;
  const remaining = maxWindowMs - elapsedMs;
  if (remaining <= 0) return null;
  return Math.min(desired, remaining);
}

export function buildBoundedPollSchedule(options?: {
  maxWindowMs?: number;
  scheduleMs?: readonly number[];
}): number[] {
  const maxWindowMs = options?.maxWindowMs ?? DEFAULT_POLL_MAX_WINDOW_MS;
  const delays: number[] = [];
  let elapsed = 0;
  let attempt = 0;
  while (attempt < 50) {
    const nextDelay = getNextPollDelayMs(attempt, elapsed, {
      maxWindowMs,
      scheduleMs: options?.scheduleMs,
    });
    if (nextDelay === null || nextDelay <= 0) break;
    delays.push(nextDelay);
    elapsed += nextDelay;
    attempt += 1;
  }
  return delays;
}

export function validateReceiptUrlClient(rawUrl: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: true, value: '' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Please enter a valid http:// or https:// receipt URL.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only http:// and https:// receipt links are allowed.' };
  }
  return { ok: true, value: parsed.toString() };
}

export const ALLOWED_RECEIPT_MIME_TYPES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
];

export const MAX_RECEIPT_FILE_BYTES = 5 * 1024 * 1024;
