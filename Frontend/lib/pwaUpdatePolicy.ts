export const PWA_UPDATE_CHECK_MIN_INTERVAL_MS = 10 * 60 * 1000;
export const PWA_UPDATE_POLL_INTERVAL_MS = 15 * 60 * 1000;
export const PWA_RELOAD_COOLDOWN_MS = 15_000;
export const PWA_RELOAD_STORAGE_KEY = 'edu_pwa_last_reload_at';

export function shouldCheckForPwaUpdate(
  nowMs: number,
  lastCheckAtMs: number | null | undefined,
  minIntervalMs = PWA_UPDATE_CHECK_MIN_INTERVAL_MS
): boolean {
  if (lastCheckAtMs === null || lastCheckAtMs === undefined || !Number.isFinite(lastCheckAtMs)) {
    return true;
  }
  return nowMs - lastCheckAtMs >= Math.max(0, minIntervalMs);
}

export function isWorkboxPrecacheName(cacheKey: string): boolean {
  return cacheKey.startsWith('workbox-precache-');
}

export function shouldClearRuntimeCacheKey(cacheKey: string): boolean {
  return !isWorkboxPrecacheName(cacheKey);
}

export function shouldAllowPwaReload(
  nowMs: number,
  lastReloadRaw: string | number | null | undefined,
  cooldownMs = PWA_RELOAD_COOLDOWN_MS
): boolean {
  if (lastReloadRaw === null || lastReloadRaw === undefined || lastReloadRaw === '') {
    return true;
  }
  const parsed = typeof lastReloadRaw === 'number' ? lastReloadRaw : Number(lastReloadRaw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return true;
  }
  if (nowMs < parsed) {
    return true;
  }
  return nowMs - parsed >= Math.max(0, cooldownMs);
}
