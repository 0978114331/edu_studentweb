import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendDeletionHistory,
  buildAllPaymentIds,
  buildAllPurchaseIds,
  collectPurchaseDeletionKeys,
  creditsToUsdInput,
  filterUserAccounts,
  resolvePurchaseDeletionTargets,
  resolveUserAccountPlanStatus,
  usdToCreditsInput,
} from './adminPurchaseControls';
import type { Profile } from './supabase';

test('resolvePurchaseDeletionTargets removes matching Supabase purchases and mirrored adminPayments', () => {
  const purchases = [
    { id: 'pur-1', invoice_number: 'INV-1001' },
    { id: 'pur-2', invoice_number: 'INV-1002' },
  ];
  const adminPayments = [
    { id: 'pay-1', uniquePaymentId: 'UP-1', tran_id: 'TR-1', invoiceNumber: 'INV-1001' },
    { id: 'pay-2', uniquePaymentId: 'UP-2', tran_id: 'TR-2', invoiceNumber: 'INV-2002' },
  ];

  // Deleting pur-1 also resolves pay-1 because of matching invoiceNumber INV-1001
  const single = resolvePurchaseDeletionTargets(['pur-1'], purchases, adminPayments);
  assert.deepEqual(single.purchaseIds, ['pur-1']);
  assert.deepEqual(single.paymentIds, ['pay-1']);

  // Deleting synthetic purchase pay-2 directly resolves pay-2 in paymentIds
  const synthetic = resolvePurchaseDeletionTargets(['pay-2'], purchases, adminPayments);
  assert.deepEqual(synthetic.paymentIds, ['pay-2']);

  // Delete All covers both lists cleanly without duplicates
  const allIds = buildAllPurchaseIds([
    { id: 'pur-1' },
    { id: 'pur-2' },
    { id: 'pay-2' },
    { id: 'pay-2' },
  ]);
  assert.deepEqual(allIds, ['pur-1', 'pur-2', 'pay-2']);
  const allTargets = resolvePurchaseDeletionTargets(allIds, purchases, adminPayments);
  assert.deepEqual(allTargets.paymentIds, ['pay-1', 'pay-2']);
  assert.deepEqual(buildAllPaymentIds(adminPayments), ['pay-1', 'pay-2']);
});

test('filterUserAccounts filters strictly by role and search query', () => {
  const sampleUsers: Profile[] = [
    {
      id: 'u-1',
      email: 'alice@school.edu',
      full_name: 'Alice Student',
      avatar_url: null,
      plan: 'free',
      role: 'user',
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'u-2',
      email: 'bob@school.edu',
      full_name: 'Bob Teacher',
      avatar_url: null,
      plan: 'pro',
      role: 'teacher',
      created_at: '2026-01-02T00:00:00Z',
    },
    {
      id: 'u-3',
      email: 'admin@school.edu',
      full_name: 'Chief Admin',
      avatar_url: null,
      plan: 'pro',
      role: 'admin',
      created_at: '2026-01-03T00:00:00Z',
    },
  ];

  assert.equal(filterUserAccounts(sampleUsers, 'all', '').length, 3);
  assert.deepEqual(
    filterUserAccounts(sampleUsers, 'teacher', '').map((u) => u.id),
    ['u-2']
  );
  assert.deepEqual(
    filterUserAccounts(sampleUsers, 'all', 'alice@').map((u) => u.id),
    ['u-1']
  );
  assert.deepEqual(
    filterUserAccounts(sampleUsers, 'admin', 'alice').map((u) => u.id),
    []
  );
});

test('resolveUserAccountPlanStatus and filterUserAccounts separate Pro, Expired Pro, Free, and Credits cleanly', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  const users: Profile[] = [
    {
      id: 'u-free',
      email: 'free@school.edu',
      full_name: 'Free User',
      avatar_url: null,
      plan: 'free',
      role: 'user',
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'u-pro-active',
      email: 'pro@school.edu',
      full_name: 'Pro User',
      avatar_url: null,
      plan: 'pro',
      role: 'user',
      pro_expires_at: '2026-07-15T00:00:00Z',
      created_at: '2026-01-02T00:00:00Z',
    },
    {
      id: 'u-pro-expired',
      email: 'expired@school.edu',
      full_name: 'Expired Pro',
      avatar_url: null,
      plan: 'pro',
      role: 'teacher',
      pro_expires_at: '2026-05-01T00:00:00Z',
      created_at: '2026-01-03T00:00:00Z',
    },
  ];
  const wallets: Record<string, { credit: number }> = {
    'u-free': { credit: 5 },
    'u-pro-active': { credit: 0 },
    'u-pro-expired': { credit: 12 },
  };

  assert.equal(resolveUserAccountPlanStatus(users[0], now), 'free');
  assert.equal(resolveUserAccountPlanStatus(users[1], now), 'pro_active');
  assert.equal(resolveUserAccountPlanStatus(users[2], now), 'pro_expired');

  assert.deepEqual(
    filterUserAccounts(users, 'all', '', 'pro_active', (u) => wallets[u.id], now).map((u) => u.id),
    ['u-pro-active']
  );
  assert.deepEqual(
    filterUserAccounts(users, 'all', '', 'free', (u) => wallets[u.id], now).map((u) => u.id),
    ['u-free']
  );
  assert.deepEqual(
    filterUserAccounts(users, 'all', '', 'pro_expired', (u) => wallets[u.id], now).map((u) => u.id),
    ['u-pro-expired']
  );
  assert.deepEqual(
    filterUserAccounts(users, 'all', '', 'has_credits', (u) => wallets[u.id], now).map((u) => u.id),
    ['u-free', 'u-pro-expired']
  );
});

test('creditsToUsdInput and usdToCreditsInput synchronize Credit and Money amounts bidirectionally', () => {
  // Rate $1 = 20 credits
  assert.equal(creditsToUsdInput('20', 20), '1.00');
  assert.equal(creditsToUsdInput('100', 20), '5.00');
  assert.equal(creditsToUsdInput('10', 20), '0.50');
  assert.equal(creditsToUsdInput('', 20), '');

  assert.equal(usdToCreditsInput('1', 20), '20');
  assert.equal(usdToCreditsInput('5.00', 20), '100');
  assert.equal(usdToCreditsInput('0.5', 20), '10');
  assert.equal(usdToCreditsInput('', 20), '');

  // Custom rate $1 = 40 credits
  assert.equal(creditsToUsdInput('40', 40), '1.00');
  assert.equal(usdToCreditsInput('2.50', 40), '100');
});

test('collectPurchaseDeletionKeys gathers all linked purchase and payment identifiers', () => {
  const keys = collectPurchaseDeletionKeys(
    ['pur-1'],
    [{ id: 'pur-1', invoice_number: 'INV-1001' }],
    [{ id: 'pay-1', uniquePaymentId: 'UP-1', tran_id: 'TR-1', invoiceNumber: 'INV-1001' }]
  );
  assert.deepEqual(new Set(keys), new Set(['pur-1', 'INV-1001', 'pay-1', 'UP-1', 'TR-1']));
});

test('appendDeletionHistory deduplicates and keeps newest deletions first', () => {
  const older = {
    id: 'del-1',
    recordType: 'purchase' as const,
    label: 'INV-1',
    userEmail: 'a@example.com',
    userName: 'A',
    amountUsd: 5,
    creditDelta: null,
    deletedAt: '2026-01-01T10:00:00Z',
  };
  const newer = {
    id: 'del-2',
    recordType: 'credit_grant' as const,
    label: 'Grant',
    userEmail: 'b@example.com',
    userName: 'B',
    amountUsd: 1,
    creditDelta: 20,
    deletedAt: '2026-01-02T10:00:00Z',
  };
  const merged = appendDeletionHistory([older], [newer, older]);
  assert.deepEqual(
    merged.map((m) => m.id),
    ['del-2', 'del-1']
  );
});


