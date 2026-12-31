import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompositeRateLimitKey,
  createDistributedRateLimiter,
  createRateLimiter,
  extractCallerRateKeyHint,
  extractClientIp,
} from './rateLimit';

function makeJwtWithSub(sub: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub })).toString('base64url');
  return `${header}.${payload}.sig`;
}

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

test('extractClientIp parses x-forwarded-for and x-real-ip cleanly', () => {
  assert.equal(
    extractClientIp({ 'x-forwarded-for': '203.0.113.5, 10.0.0.1' }, '127.0.0.1'),
    '203.0.113.5'
  );
  assert.equal(extractClientIp({ 'x-real-ip': '198.51.100.9' }, '127.0.0.1'), '198.51.100.9');
  assert.equal(extractClientIp({}, '127.0.0.1'), '127.0.0.1');
});

test('extractCallerRateKeyHint reads JWT sub safely and hashes opaque tokens', () => {
  assert.equal(extractCallerRateKeyHint({}), null);
  assert.equal(extractCallerRateKeyHint({ authorization: 'Basic abc' }), null);

  const jwtHint = extractCallerRateKeyHint({
    authorization: `Bearer ${makeJwtWithSub('user_123-abc')}`,
  });
  assert.equal(jwtHint, 'u:user_123-abc');

  const opaqueHint = extractCallerRateKeyHint({
    authorization: 'Bearer opaque-token-value',
  });
  assert.ok(opaqueHint && opaqueHint.startsWith('tok:'));
  assert.equal(opaqueHint.length, 24);
});

test('buildCompositeRateLimitKey isolates user+IP vs IP-only buckets', () => {
  assert.equal(
    buildCompositeRateLimitKey({ scope: 'ai-chat', ip: '203.0.113.10', userHint: 'u:abc' }),
    'ai-chat:u:abc:ip:203.0.113.10'
  );
  assert.equal(
    buildCompositeRateLimitKey({ scope: 'ai-chat', ip: '203.0.113.10', userHint: null }),
    'ai-chat:ip:203.0.113.10'
  );
});

test('createDistributedRateLimiter enforces composite limits and IP burst ceiling against rotating tokens', async () => {
  const limiter = createDistributedRateLimiter({
    id: 'test-endpoint',
    windowMs: 60_000,
    maxRequests: 2,
    ipBurstMaxRequests: 4,
    useDistributedRpc: false,
  });
  const t0 = 2_000_000;

  // User A from IP 1: allowed up to maxRequests (2), then blocked on 3rd (IP count reaches 3)
  const a1 = await limiter.checkRequest({
    headers: { 'x-forwarded-for': '203.0.113.50', authorization: `Bearer ${makeJwtWithSub('user-a')}` },
    nowMs: t0,
  });
  assert.equal(a1.allowed, true);
  assert.equal(a1.remaining, 1);

  const a2 = await limiter.checkRequest({
    headers: { 'x-forwarded-for': '203.0.113.50', authorization: `Bearer ${makeJwtWithSub('user-a')}` },
    nowMs: t0 + 10,
  });
  assert.equal(a2.allowed, true);
  assert.equal(a2.remaining, 0);

  const a3 = await limiter.checkRequest({
    headers: { 'x-forwarded-for': '203.0.113.50', authorization: `Bearer ${makeJwtWithSub('user-a')}` },
    nowMs: t0 + 20,
  });
  assert.equal(a3.allowed, false);

  // User B on the same shared IP still gets allowed once (IP burst count reaches 4), then rotating to User C hits IP burst ceiling (4)
  const b1 = await limiter.checkRequest({
    headers: { 'x-forwarded-for': '203.0.113.50', authorization: `Bearer ${makeJwtWithSub('user-b')}` },
    nowMs: t0 + 30,
  });
  assert.equal(b1.allowed, true);

  const c1 = await limiter.checkRequest({
    headers: { 'x-forwarded-for': '203.0.113.50', authorization: `Bearer ${makeJwtWithSub('user-c')}` },
    nowMs: t0 + 40,
  });
  assert.equal(c1.allowed, false);

  // Different IP remains completely unaffected
  const otherIp = await limiter.checkRequest({
    headers: { 'x-forwarded-for': '198.51.100.77', authorization: `Bearer ${makeJwtWithSub('user-c')}` },
    nowMs: t0 + 50,
  });
  assert.equal(otherIp.allowed, true);
});
