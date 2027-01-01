import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkBakongTransactionByMd5,
  getBakongUnavailableStatus,
  isBakongTemporaryUnavailableError,
  resetBakongRateLimitCacheForTests,
} from './paymentGateway.ts';

const TEST_MD5 = '130c0c3cabcdef0123456789abcdef01';

describe('Bakong Open API 503/errorCode 20 circuit breaker', () => {
  const savedEnv = {
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    BAKONG_ACCOUNT_ID: process.env.BAKONG_ACCOUNT_ID,
    BAKONG_API_TOKEN: process.env.BAKONG_API_TOKEN,
    BAKONG_BASE_URL: process.env.BAKONG_BASE_URL,
  };
  const origFetch = globalThis.fetch;
  const origWarn = console.warn;
  const origError = console.error;
  const origInfo = console.info;

  beforeEach(() => {
    resetBakongRateLimitCacheForTests();
    process.env.PAYMENT_PROVIDER = 'bakong';
    process.env.BAKONG_ACCOUNT_ID = 'abaakhppxxx@abaa';
    process.env.BAKONG_API_TOKEN = 'test-bakong-token-503';
    process.env.BAKONG_BASE_URL = 'https://api-bakong.nbc.gov.kh';
  });

  afterEach(() => {
    resetBakongRateLimitCacheForTests();
    globalThis.fetch = origFetch;
    console.warn = origWarn;
    console.error = origError;
    console.info = origInfo;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('identifies temporary unavailability errors accurately', () => {
    assert.equal(isBakongTemporaryUnavailableError(503, 20, 'Service is currently unavailable.'), true);
    assert.equal(isBakongTemporaryUnavailableError(502, null, null), true);
    assert.equal(isBakongTemporaryUnavailableError(504, null, null), true);
    assert.equal(isBakongTemporaryUnavailableError(200, 20, 'Something else'), true);
    assert.equal(isBakongTemporaryUnavailableError(200, '20', null), true);
    assert.equal(isBakongTemporaryUnavailableError(200, 1, 'Service is currently unavailable. Please try again later.'), true);

    assert.equal(isBakongTemporaryUnavailableError(200, 1, 'Transaction could not be found.'), false);
    assert.equal(isBakongTemporaryUnavailableError(500, null, 'Internal server error'), false);
    assert.equal(isBakongTemporaryUnavailableError(429, null, 'Too Many Requests'), false);
  });

  it('pauses Bakong polling for 60s on HTTP 503 errorCode 20 without spamming console.warn', async () => {
    let fetchCalls = 0;
    let warnCalls = 0;
    let errorCalls = 0;
    let infoCalls = 0;

    console.warn = () => {
      warnCalls += 1;
    };
    console.error = () => {
      errorCalls += 1;
    };
    console.info = () => {
      infoCalls += 1;
    };

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          responseCode: 1,
          errorCode: 20,
          responseMessage: 'Service is currently unavailable. Please try again later.',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const first = await checkBakongTransactionByMd5(TEST_MD5);
    assert.equal(first.verified, false);
    assert.equal(first.status, 'PENDING');
    assert.equal(first.unavailable, true);
    assert.equal(first.errorCode, 20);
    assert.ok(typeof first.retryAfterMs === 'number' && first.retryAfterMs >= 50_000);
    assert.match(String(first.error || ''), /503/);
    assert.equal(fetchCalls, 1);
    assert.equal(warnCalls, 0);
    assert.equal(errorCalls, 0);
    assert.equal(infoCalls, 0);

    assert.equal(getBakongUnavailableStatus().paused, true);

    // Second call during cooldown returns immediately without hitting fetch or logging again
    const second = await checkBakongTransactionByMd5(TEST_MD5);
    assert.equal(second.verified, false);
    assert.equal(second.unavailable, true);
    assert.equal(fetchCalls, 1);
    assert.equal(warnCalls, 0);
    assert.equal(errorCalls, 0);
    assert.equal(infoCalls, 0);
    assert.ok(typeof second.retryAfterMs === 'number' && second.retryAfterMs > 0);
  });

  it('activates cooldown on non-JSON 503 HTML gateway responses too', async () => {
    let fetchCalls = 0;
    let errorCalls = 0;
    console.error = () => {
      errorCalls += 1;
    };
    console.info = () => {};

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response('<html>503 Service Unavailable</html>', {
        status: 503,
        headers: { 'Content-Type': 'text/html' },
      });
    }) as typeof fetch;

    const first = await checkBakongTransactionByMd5(TEST_MD5);
    assert.equal(first.verified, false);
    assert.equal(first.unavailable, true);
    assert.equal(errorCalls, 0);

    const second = await checkBakongTransactionByMd5(TEST_MD5);
    assert.equal(second.unavailable, true);
    assert.equal(fetchCalls, 1);
  });

  it('returns retryAfterMs on HTTP 429 and resets cooldown cleanly on success', async () => {
    console.warn = () => {};
    console.info = () => {};

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ responseMessage: 'Too Many Requests' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const rateLimited = await checkBakongTransactionByMd5(TEST_MD5);
    assert.equal(rateLimited.verified, false);
    assert.equal(rateLimited.retryAfterMs, 30_000);
    assert.match(String(rateLimited.error || ''), /429/);

    // Trigger 503 cooldown then reset cache and confirm recovery on next healthy call
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ responseCode: 1, errorCode: 20, responseMessage: 'Service is currently unavailable.' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    await checkBakongTransactionByMd5(TEST_MD5);
    assert.equal(getBakongUnavailableStatus().paused, true);

    resetBakongRateLimitCacheForTests();
    assert.equal(getBakongUnavailableStatus().paused, false);

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          responseCode: 0,
          data: {
            hash: 'abc123',
            amount: 5,
            currency: 'USD',
            toAccountId: 'abaakhppxxx@abaa',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;
    const ok = await checkBakongTransactionByMd5(TEST_MD5);
    assert.equal(ok.verified, true);
    assert.equal(ok.status, 'PAID');
    assert.equal(getBakongUnavailableStatus().paused, false);
  });
});
