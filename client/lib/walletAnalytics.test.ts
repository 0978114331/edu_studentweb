import test from 'node:test';
import assert from 'node:assert/strict';
import { computeUsageAnalysis, computeWalletAnalytics } from './walletAnalytics';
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

test('computeUsageAnalysis computes 7d daily buckets, tool breakdown, and payment issues cleanly', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const txs: WalletTransaction[] = [
    {
      id: 'old',
      userId: 'u1',
      type: 'tool_use',
      amountUsd: null,
      creditDelta: -50,
      description: 'AI Math Solver',
      createdAt: '2026-12-01T10:00:00Z',
    },
    {
      id: 'tx-topup',
      userId: 'u1',
      type: 'topup',
      amountUsd: 5,
      creditDelta: 500,
      description: 'KHQR Top-Up',
      createdAt: '2026-12-18T08:00:00Z',
    },
    {
      id: 'tx-tool-1',
      userId: 'u1',
      type: 'tool_use',
      amountUsd: null,
      creditDelta: -150,
      description: 'Pro tool: AI Image Generator (-150 credits)',
      createdAt: '2026-12-20T09:30:00Z',
    },
    {
      id: 'tx-tool-2',
      userId: 'u1',
      type: 'tool_use',
      amountUsd: null,
      creditDelta: -50,
      description: 'Used 4x6 AI Photo Studio',
      createdAt: '2026-12-21T10:00:00Z',
    },
  ];
  const pending = [
    { status: 'pending', createdAt: '2026-12-20T11:00:00Z' },
    { status: 'failed', createdAt: '2026-12-21T09:00:00Z' },
  ];

  const report = computeUsageAnalysis(txs, pending, 300, 100, {
    range: '7d',
    typeFilter: 'all',
    now,
  });

  assert.equal(report.buckets.length, 7);
  assert.equal(report.totalRequests, 3);
  assert.equal(report.totalCreditsUsed, 200);
  assert.equal(report.totalCreditsAdded, 500);
  assert.equal(report.totalSpendUsd, 2);
  assert.equal(report.totalTopUpUsd, 5);
  assert.equal(report.issueCount, 2);
  assert.equal(report.pendingCount, 1);
  assert.equal(report.failedCount, 1);
  assert.equal(report.utilizationPercent, 40);
  assert.equal(report.retentionPercent, 60);
  assert.equal(report.toolBreakdown[0].name, 'AI Image Generator');
  assert.equal(report.toolBreakdown[0].creditsSpent, 150);
  assert.equal(report.toolBreakdown[1].name, '4x6 AI Photo Studio');

  const toolOnly = computeUsageAnalysis(txs, pending, 300, 100, {
    range: 'all',
    typeFilter: 'tool_use',
    now,
  });
  assert.equal(toolOnly.totalRequests, 3);
  assert.equal(toolOnly.totalCreditsUsed, 250);
});
