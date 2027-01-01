import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PWA_RELOAD_COOLDOWN_MS,
  PWA_UPDATE_CHECK_MIN_INTERVAL_MS,
  isWorkboxPrecacheName,
  shouldAllowPwaReload,
  shouldCheckForPwaUpdate,
  shouldClearRuntimeCacheKey,
} from './pwaUpdatePolicy';

test('shouldCheckForPwaUpdate throttles repeated checks within cooldown window', () => {
  const start = 1_700_000_000_000;
  assert.equal(shouldCheckForPwaUpdate(start, null), true);
  assert.equal(shouldCheckForPwaUpdate(start + 1000, start), false);
  assert.equal(shouldCheckForPwaUpdate(start + PWA_UPDATE_CHECK_MIN_INTERVAL_MS - 1, start), false);
  assert.equal(shouldCheckForPwaUpdate(start + PWA_UPDATE_CHECK_MIN_INTERVAL_MS, start), true);
});

test('shouldClearRuntimeCacheKey preserves workbox precache and clears runtime caches', () => {
  assert.equal(isWorkboxPrecacheName('workbox-precache-v2-https://edu-student-8acd.vercel.app/'), true);
  assert.equal(shouldClearRuntimeCacheKey('workbox-precache-v2-https://edu-student-8acd.vercel.app/'), false);
  assert.equal(shouldClearRuntimeCacheKey('edu-static-images-v1'), true);
  assert.equal(shouldClearRuntimeCacheKey('hero-media-cache-v1'), true);
});

test('shouldAllowPwaReload prevents reload loops within cooldown', () => {
  const now = 1_700_000_050_000;
  assert.equal(shouldAllowPwaReload(now, null), true);
  assert.equal(shouldAllowPwaReload(now, ''), true);
  assert.equal(shouldAllowPwaReload(now, String(now - 2000)), false);
  assert.equal(shouldAllowPwaReload(now, String(now - PWA_RELOAD_COOLDOWN_MS + 1)), false);
  assert.equal(shouldAllowPwaReload(now, String(now - PWA_RELOAD_COOLDOWN_MS)), true);
});
