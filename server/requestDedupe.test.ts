import test from 'node:test';
import assert from 'node:assert/strict';
import { RequestDeduplicator } from './utils/requestDedupe';

test('RequestDeduplicator coalesces concurrent identical reads into one factory call', async () => {
  const deduper = new RequestDeduplicator(20);
  let calls = 0;

  const factory = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 25));
    return { count: calls };
  };

  const results = await Promise.all([
    deduper.run('catalog', factory, { ttlMs: 1000 }),
    deduper.run('catalog', factory, { ttlMs: 1000 }),
    deduper.run('catalog', factory, { ttlMs: 1000 }),
  ]);

  assert.equal(calls, 1);
  assert.deepEqual(results, [{ count: 1 }, { count: 1 }, { count: 1 }]);
});

test('RequestDeduplicator serves cached TTL values, expires properly, and invalidates by prefix', async () => {
  const deduper = new RequestDeduplicator(20);
  let calls = 0;

  const first = await deduper.run('settings:main', async () => ++calls, { ttlMs: 40 });
  const cached = await deduper.run('settings:main', async () => ++calls, { ttlMs: 40 });
  assert.equal(first, 1);
  assert.equal(cached, 1);

  deduper.invalidate('settings:');
  const afterInvalidate = await deduper.run('settings:main', async () => ++calls, { ttlMs: 40 });
  assert.equal(afterInvalidate, 2);

  await new Promise((resolve) => setTimeout(resolve, 55));
  const afterExpiry = await deduper.run('settings:main', async () => ++calls, { ttlMs: 40 });
  assert.equal(afterExpiry, 3);
});

test('RequestDeduplicator bounds cache memory with maxCacheEntries eviction', async () => {
  const deduper = new RequestDeduplicator(10);
  for (let i = 0; i < 15; i += 1) {
    await deduper.run(`k:${i}`, async () => i, { ttlMs: 5000 });
  }

  // Earliest key k:0 should have been evicted once cache hit cap of 10
  let recomputed = false;
  const val = await deduper.run(
    'k:0',
    async () => {
      recomputed = true;
      return 999;
    },
    { ttlMs: 5000 }
  );
  assert.equal(recomputed, true);
  assert.equal(val, 999);
});
