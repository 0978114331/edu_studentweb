import test from 'node:test';
import assert from 'node:assert/strict';
import { mergePurchasesAndWalletPaymentsForRevenue } from './adminRevenue.ts';
import type { Purchase } from './supabase.ts';
import type { AdminPaymentRow } from './walletApi.ts';

function makePurchase(overrides: Partial<Purchase>): Purchase {
  return {
    id: 'pur-1',
    user_id: 'user-1',
    item_type: 'plan',
    item_id: null,
    amount: 9,
    currency: 'USD',
    status: 'completed',
    payment_method: 'KHQR',
    card_last4: null,
    invoice_number: 'INV-1',
    created_at: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

function makePayment(overrides: Partial<AdminPaymentRow>): AdminPaymentRow {
  return {
    id: 'pay-1',
    uniquePaymentId: 'TRAN-1',
    tran_id: 'TRAN-1',
    userId: 'user-1',
    userName: 'Student One',
    userEmail: 'student1@example.com',
    amountUsd: 9,
    currency: 'USD',
    credits: 900,
    method: 'KHQR',
    status: 'credited',
    webhookStatus: 'paid',
    webhookVerifiedAt: '2026-12-20T10:00:35.000Z',
    createdAt: '2026-12-20T10:00:30.000Z',
    ...overrides,
  };
}

test('mergePurchasesAndWalletPaymentsForRevenue deduplicates mirrored Pro purchases and includes standalone payments', () => {
  const purchases = [
    makePurchase({
      id: 'pur-pro-1',
      user_id: 'user-a',
      amount: 9,
      status: 'completed',
      created_at: '2026-12-20T10:00:00.000Z',
    }),
  ];
  const adminPayments = [
    // Mirrored wallet payment from the same Pro purchase (within 10m window, same user & amount)
    makePayment({
      id: 'pay-mirror',
      tran_id: 'EDU-PRO-1',
      userId: 'user-a',
      amountUsd: 9,
      status: 'credited',
      createdAt: '2026-12-20T10:00:20.000Z',
    }),
    // Standalone KHQR top-up not mirrored in purchases table
    makePayment({
      id: 'pay-topup-2',
      tran_id: 'EDU-TOPUP-2',
      userId: 'user-b',
      amountUsd: 25,
      status: 'paid',
      createdAt: '2026-12-20T11:00:00.000Z',
    }),
  ];

  const merged = mergePurchasesAndWalletPaymentsForRevenue({ purchases, adminPayments });
  assert.equal(merged.length, 2);
  const completedUsd = merged.filter((m) => m.status === 'completed').reduce((s, m) => s + m.amount, 0);
  assert.equal(completedUsd, 34);
});

test('mergePurchasesAndWalletPaymentsForRevenue applies invoice overrides and converts KHR to USD', () => {
  const purchases = [
    makePurchase({
      id: 'pur-khr',
      user_id: 'user-khr',
      amount: 40000,
      currency: 'KHR',
      status: 'pending',
    }),
  ];

  const merged = mergePurchasesAndWalletPaymentsForRevenue({
    purchases,
    adminPayments: [],
    invoiceOverrides: {
      'pur-khr': {
        status: 'completed',
        amount: 80000,
        currency: 'KHR',
        created_at: '2026-12-20T12:00:00.000Z',
      },
    },
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.status, 'completed');
  assert.equal(merged[0]?.amount, 20);
});
