import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildBoundedPollSchedule,
  DEFAULT_POLL_MAX_WINDOW_MS,
  getNextPollDelayMs,
  normalizePaymentUiState,
  validateReceiptUrlClient,
} from './paymentPolling.ts';

describe('paymentPolling', () => {
  it('builds a bounded progressive backoff schedule that sums to exactly 90 seconds', () => {
    const delays = buildBoundedPollSchedule();
    assert.ok(delays.length > 0);
    assert.ok(delays[0] <= delays[delays.length - 1]);
    const total = delays.reduce((sum, ms) => sum + ms, 0);
    assert.equal(total, DEFAULT_POLL_MAX_WINDOW_MS);
  });

  it('stops scheduling once elapsed time reaches max window', () => {
    assert.equal(getNextPollDelayMs(0, DEFAULT_POLL_MAX_WINDOW_MS), null);
    assert.equal(getNextPollDelayMs(3, DEFAULT_POLL_MAX_WINDOW_MS + 1), null);
    assert.equal(getNextPollDelayMs(0, Number.NaN), null);
    assert.equal(getNextPollDelayMs(0, DEFAULT_POLL_MAX_WINDOW_MS - 1200), 1200);
  });

  it('normalizes legacy and canonical payment statuses accurately', () => {
    assert.equal(normalizePaymentUiState('pending'), 'PENDING');
    assert.equal(normalizePaymentUiState('verifying_manual'), 'VERIFYING_MANUAL');
    assert.equal(normalizePaymentUiState('paid'), 'CREDITED');
    assert.equal(normalizePaymentUiState('credited'), 'CREDITED');
    assert.equal(normalizePaymentUiState('failed'), 'FAILED');
    assert.equal(normalizePaymentUiState('expired'), 'EXPIRED');
    assert.equal(normalizePaymentUiState(undefined), 'PENDING');
  });

  it('validates receipt URLs to allow http/https and reject unsafe schemes', () => {
    assert.deepEqual(validateReceiptUrlClient(''), { ok: true, value: '' });
    assert.equal(validateReceiptUrlClient('https://example.com/receipt.png').ok, true);
    assert.equal(validateReceiptUrlClient('http://example.com/receipt.pdf').ok, true);
    assert.equal(validateReceiptUrlClient('javascript:alert(1)').ok, false);
    assert.equal(validateReceiptUrlClient('data:image/png;base64,abc').ok, false);
    assert.equal(validateReceiptUrlClient('not-a-url').ok, false);
  });
});
