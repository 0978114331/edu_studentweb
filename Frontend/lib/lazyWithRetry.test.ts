import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRetryDelayMs, importWithRetry } from './lazyWithRetry';

test('calculateRetryDelayMs scales linearly with cap', () => {
  assert.equal(calculateRetryDelayMs(1, 450), 450);
  assert.equal(calculateRetryDelayMs(2, 450), 900);
  assert.equal(calculateRetryDelayMs(10, 450), 3000);
});

test('importWithRetry retries transient failures and resolves when a later attempt succeeds', async () => {
  let calls = 0;
  const result = await importWithRetry(
    async () => {
      calls += 1;
      if (calls < 3) {
        throw new Error('HTTP 429');
      }
      return { ok: true };
    },
    3,
    1
  );
  assert.equal(calls, 3);
  assert.deepEqual(result, { ok: true });
});

test('importWithRetry throws after exhausting retries', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      importWithRetry(
        async () => {
          calls += 1;
          throw new Error('persistent failure');
        },
        2,
        1
      ),
    /persistent failure/
  );
  assert.equal(calls, 3);
});
