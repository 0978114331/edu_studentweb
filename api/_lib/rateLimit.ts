export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAfterSec: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
}

export function createRateLimiter({ windowMs, maxRequests }: RateLimiterOptions) {
  const buckets = new Map<string, number[]>();

  function prune(timestamps: number[], nowMs: number): number[] {
    const cutoff = nowMs - windowMs;
    return timestamps.filter((ts) => ts > cutoff);
  }

  function check(key: string, nowMs = Date.now()): RateLimitResult {
    const safeKey = key || 'unknown';
    const existing = prune(buckets.get(safeKey) ?? [], nowMs);

    if (existing.length >= maxRequests) {
      buckets.set(safeKey, existing);
      const oldest = existing[0] ?? nowMs;
      const resetAfterMs = Math.max(1000, oldest + windowMs - nowMs);
      return {
        allowed: false,
        remaining: 0,
        resetAfterSec: Math.ceil(resetAfterMs / 1000),
      };
    }

    existing.push(nowMs);
    buckets.set(safeKey, existing);

    // Prevent unbounded map growth over long-lived processes
    if (buckets.size > 2000) {
      for (const [k, list] of buckets.entries()) {
        const fresh = prune(list, nowMs);
        if (fresh.length === 0) buckets.delete(k);
        else buckets.set(k, fresh);
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - existing.length),
      resetAfterSec: Math.ceil(windowMs / 1000),
    };
  }

  function reset() {
    buckets.clear();
  }

  return { check, reset };
}

export function extractClientIp(
  headers: Record<string, string | string[] | undefined>,
  remoteAddress?: string
): string {
  const forwarded = headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0 && forwarded[0]) {
    return forwarded[0].split(',')[0].trim();
  }
  return remoteAddress || 'local';
}
