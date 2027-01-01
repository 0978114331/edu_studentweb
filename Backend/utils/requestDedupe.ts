interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
}

/**
 * Coalesces concurrent identical async reads (in-flight request deduplication)
 * and optionally caches resolved values for a short TTL with bounded memory.
 */
export class RequestDeduplicator {
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly maxCacheEntries: number;

  constructor(maxCacheEntries = 500) {
    this.maxCacheEntries = Math.max(10, maxCacheEntries);
  }

  async run<T>(
    key: string,
    factory: () => Promise<T>,
    options?: { ttlMs?: number; bypassCache?: boolean }
  ): Promise<T> {
    const ttlMs = options?.ttlMs ?? 0;
    const now = Date.now();

    if (!options?.bypassCache && ttlMs > 0) {
      const hit = this.cache.get(key) as CacheEntry<T> | undefined;
      if (hit && hit.expiresAtMs > now) {
        return hit.value;
      }
      if (hit) {
        this.cache.delete(key);
      }
    }

    const existingPromise = this.inFlight.get(key) as Promise<T> | undefined;
    if (existingPromise) {
      return existingPromise;
    }

    const promise = (async () => {
      try {
        const result = await factory();
        if (ttlMs > 0) {
          this.setCached(key, result, ttlMs);
        }
        return result;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }

  invalidate(keyOrPrefix?: string): void {
    if (!keyOrPrefix) {
      this.cache.clear();
      return;
    }
    for (const key of this.cache.keys()) {
      if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
        this.cache.delete(key);
      }
    }
  }

  private setCached<T>(key: string, value: T, ttlMs: number): void {
    if (this.cache.size >= this.maxCacheEntries) {
      const now = Date.now();
      for (const [k, entry] of this.cache.entries()) {
        if (entry.expiresAtMs <= now) {
          this.cache.delete(k);
        }
      }
      if (this.cache.size >= this.maxCacheEntries) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) {
          this.cache.delete(oldestKey);
        }
      }
    }
    this.cache.set(key, {
      value,
      expiresAtMs: Date.now() + ttlMs,
    });
  }
}

export const sharedServerDeduplicator = new RequestDeduplicator(500);
