import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter, extractClientIp } from './rateLimit';

test('allows requests under limit and blocks once exceeded within window', () => {
  const limiter = createRateLimiter({ windowMs: 60_000, maxRequests: 3 });
  const t0 = 1_000_000;

  assert.equal(limiter.check('1.2.3.4', t0).allowed, true);
  assert.equal(limiter.check('1.2.3.4', t0 + 100).remaining, 1);
  assert.equal(limiter.check('1.2.3.4', t0 + 200).allowed, true);

  const blocked = limiter.check('1.2.3.4', t0 + 300);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.resetAfterSec > 0);

  // Different IP gets its own independent bucket
  assert.equal(limiter.check('5.6.7.8', t0 + 300).allowed, true);

  // Window slides forward cleanly
  const afterWindow = limiter.check('1.2.3.4', t0 + 60_001);
  assert.equal(afterWindow.allowed, true);
});

test('extractClientIp parses x-forwarded-for cleanly', () => {
  assert.equal(
    extractClientIp({ 'x-forwarded-for': '203.0.113.5, 10.0.0.1' }, '127.0.0.1'),
    '203.0.113.5'
  );
  assert.equal(extractClientIp({}, '127.0.0.1'), '127.0.0.1');
});
