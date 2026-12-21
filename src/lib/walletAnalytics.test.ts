import test from 'node:test';
import assert from 'node:assert/strict';
import { computeWalletAnalytics } from './walletAnalytics';
import type { WalletTransaction } from './walletApi';

test('computeWalletAnalytics returns zero baseline for empty transactions and zero credit', () => {
  const result = computeWalletAnalytics([], 0);
  assert.equal(result.totalAddedCredits, 0);
  assert.equal(result.totalSpentCredits, 0);
  assert.equal(result.remainingPercent, 0);
  assert.equal(result.spentPercent, 0);
  assert.equal(result.points.length, 0);
  assert.equal(result.dateRangeLabel, null);
});

test('computeWalletAnalytics computes chronological series and pool percentages from live transactions', () => {
  const txs: WalletTransaction[] = [
    {
      id: 't2',
      userId: 'u1',
      type: 'tool_use',
      amountUsd: 0,
      creditDelta: -120,
      description: 'AI Generator',
      createdAt: '2026-12-12T10:00:00Z',
    },
    {
      id: 't1',
      userId: 'u1',
      type: 'topup',
      amountUsd: 5,
      creditDelta: 500,
      description: 'KHQR Top-Up',
      createdAt: '2026-12-10T09:00:00Z',
    },
  ];

  const result = computeWalletAnalytics(txs, 380);
  assert.equal(result.totalAddedCredits, 500);
  assert.equal(result.totalSpentCredits, 120);
  assert.equal(result.remainingPercent, 76);
  assert.equal(result.spentPercent, 24);
  assert.equal(result.dateRangeLabel, '2026-12-10 – 2026-12-12');
  assert.deepEqual(
    result.points.map((p) => ({ id: p.id, runningNet: p.runningNet })),
    [
      { id: 't1', runningNet: 500 },
      { id: 't2', runningNet: 380 },
    ]
  );
});
