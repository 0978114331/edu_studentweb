import crypto from 'node:crypto';
import process from 'node:process';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAfterSec: number;
  source?: 'memory' | 'rpc';
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
}

export interface DistributedRateLimiterOptions extends RateLimiterOptions {
  id: string;
  ipBurstMaxRequests?: number;
  rpcTimeoutMs?: number;
  useDistributedRpc?: boolean;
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
        limit: maxRequests,
        remaining: 0,
        resetAfterSec: Math.ceil(resetAfterMs / 1000),
        source: 'memory',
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
      // Hard upper bound eviction in flood conditions
      if (buckets.size > 5000) {
        let removeCount = buckets.size - 3000;
        for (const k of buckets.keys()) {
          if (removeCount <= 0) break;
          buckets.delete(k);
          removeCount -= 1;
        }
      }
    }

    return {
      allowed: true,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - existing.length),
      resetAfterSec: Math.ceil(windowMs / 1000),
      source: 'memory',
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
  const realIp = headers['x-real-ip'];
  const forwarded = headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0 && forwarded[0]) {
    return forwarded[0].split(',')[0].trim();
  }
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return remoteAddress || 'local';
}

/**
 * Extracts a safe, bounded JWT subject hint (`sub`) or hashed token identifier from Authorization header
 * strictly for composite rate-limit bucketing (never used for authorization decisions).
 */
export function extractCallerRateKeyHint(
  headers: Record<string, string | string[] | undefined>
): string | null {
  const rawAuth = headers.authorization;
  const auth = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (typeof auth !== 'string') return null;
  const trimmed = auth.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice(7).trim();
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length === 3 && parts[1]) {
    try {
      const json = Buffer.from(parts[1], 'base64url').toString('utf8');
      const parsed = JSON.parse(json) as { sub?: unknown };
      if (typeof parsed.sub === 'string' && parsed.sub.trim()) {
        const cleanSub = parsed.sub.trim().replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 64);
        if (cleanSub) return `u:${cleanSub}`;
      }
    } catch {
      // Ignore malformed JWT segment and fall back to hashed bearer hint
    }
  }
  const digest = crypto.createHash('sha256').update(token).digest('hex').slice(0, 20);
  return `tok:${digest}`;
}

export function buildCompositeRateLimitKey(options: {
  scope: string;
  ip: string;
  userHint?: string | null;
}): string {
  const safeScope = options.scope.replace(/[^a-zA-Z0-9:_-]/g, '_').slice(0, 40) || 'api';
  const safeIp = (options.ip || 'local').replace(/[^a-zA-Z0-9.:_-]/g, '_').slice(0, 64);
  if (options.userHint) {
    return `${safeScope}:${options.userHint}:ip:${safeIp}`;
  }
  return `${safeScope}:ip:${safeIp}`;
}

let rpcUnavailableUntilMs = 0;

function getSupabaseRpcConfig(): { url: string; serviceKey: string } | null {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
}

async function querySupabaseRateLimitRpc(options: {
  bucketKey: string;
  windowMs: number;
  maxRequests: number;
  timeoutMs: number;
}): Promise<RateLimitResult | null> {
  if (Date.now() < rpcUnavailableUntilMs) return null;
  const cfg = getSupabaseRpcConfig();
  if (!cfg) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const resp = await fetch(`${cfg.url}/rest/v1/rpc/check_api_rate_limit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
      },
      body: JSON.stringify({
        p_bucket_key: options.bucketKey,
        p_window_ms: options.windowMs,
        p_max_requests: options.maxRequests,
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      // Cache RPC unavailability (e.g., migration not yet applied: 404/PGRST202) for 5 minutes
      if (resp.status === 404 || resp.status === 400) {
        rpcUnavailableUntilMs = Date.now() + 5 * 60_000;
      }
      return null;
    }

    const data = (await resp.json()) as {
      allowed?: boolean;
      remaining?: number;
      reset_after_sec?: number;
    } | null;

    if (!data || typeof data.allowed !== 'boolean') {
      return null;
    }

    return {
      allowed: data.allowed,
      limit: options.maxRequests,
      remaining: Math.max(0, Number(data.remaining ?? 0)),
      resetAfterSec: Math.max(1, Number(data.reset_after_sec ?? Math.ceil(options.windowMs / 1000))),
      source: 'rpc',
    };
  } catch {
    // Graceful fallback to L1 in-memory rate limiter on transient network failure/timeout
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function createDistributedRateLimiter(options: DistributedRateLimiterOptions) {
  const {
    id,
    windowMs,
    maxRequests,
    ipBurstMaxRequests = maxRequests * 2,
    rpcTimeoutMs = 1200,
    useDistributedRpc = true,
  } = options;

  const primaryMemory = createRateLimiter({ windowMs, maxRequests });
  const ipBurstMemory = createRateLimiter({ windowMs, maxRequests: ipBurstMaxRequests });

  async function checkRequest(params: {
    headers: Record<string, string | string[] | undefined>;
    remoteAddress?: string;
    userId?: string | null;
    nowMs?: number;
  }): Promise<RateLimitResult> {
    const nowMs = params.nowMs ?? Date.now();
    const ip = extractClientIp(params.headers, params.remoteAddress);
    const userHint = params.userId
      ? `u:${params.userId.replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 64)}`
      : extractCallerRateKeyHint(params.headers);

    const compositeKey = buildCompositeRateLimitKey({
      scope: id,
      ip,
      userHint,
    });

    // Enforce outer per-IP safety ceiling first so forged tokens cannot bypass IP limits
    const ipBurstVerdict = ipBurstMemory.check(`${id}:ip:${ip}`, nowMs);
    if (!ipBurstVerdict.allowed) {
      return ipBurstVerdict;
    }

    // L1 memory burst check catches same-isolate floods in <1ms without hitting DB
    const l1Verdict = primaryMemory.check(compositeKey, nowMs);
    if (!l1Verdict.allowed) {
      return l1Verdict;
    }

    if (useDistributedRpc && process.env.NODE_ENV !== 'test') {
      const rpcVerdict = await querySupabaseRateLimitRpc({
        bucketKey: compositeKey,
        windowMs,
        maxRequests,
        timeoutMs: rpcTimeoutMs,
      });
      if (rpcVerdict) {
        return {
          ...rpcVerdict,
          remaining: Math.min(rpcVerdict.remaining, l1Verdict.remaining),
        };
      }
    }

    return l1Verdict;
  }

  function reset(): void {
    primaryMemory.reset();
    ipBurstMemory.reset();
  }

  return { checkRequest, checkMemory: primaryMemory.check, reset };
}
