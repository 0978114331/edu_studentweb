import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeAdminPaymentRecord,
  removeAdminPaymentsInState,
  removeUserFromAdminPaymentsState,
  upsertSingleManualCase,
} from './adminPaymentIncremental';
import { buildSupabaseRealtimeBroadcastMessages } from '../../Backend/paymentEvents';
import type {
  AdminAlertRow,
  AdminManualCaseRow,
  AdminPaymentRow,
  AdminPaymentsResponse,
} from './walletApi';

function makePayment(overrides: Partial<AdminPaymentRow> = {}): AdminPaymentRow {
  return {
    id: 'pay-1',
    uniquePaymentId: 'KHQR-1',
    tran_id: 'KHQR-1',
    userId: 'user-1',
    userName: 'Sokha',
    userEmail: 'sokha@example.com',
    amountUsd: 5,
    currency: 'USD',
    provider: 'bakong',
    credits: 100,
    method: 'KHQR',
    status: 'pending',
    webhookStatus: 'awaiting_webhook',
    webhookVerifiedAt: null,
    createdAt: '2026-12-28T01:00:00.000Z',
    ...overrides,
  };
}

function makeCase(overrides: Partial<AdminManualCaseRow> = {}): AdminManualCaseRow {
  return {
    caseId: 'case-1',
    tranId: 'KHQR-1',
    userId: 'user-1',
    userName: 'Sokha',
    userEmail: 'sokha@example.com',
    amountUsd: 5,
    currency: 'USD',
    credits: 100,
    provider: 'bakong',
    referenceCode: 'REF-1',
    receiptUrl: null,
    receiptImageData: null,
    receiptFileName: null,
    receiptMime: null,
    receiptSize: null,
    hasReceiptImage: false,
    notes: null,
    status: 'open',
    reviewedBy: null,
    reviewedAt: null,
    rejectedReason: null,
    createdAt: '2026-12-28T01:01:00.000Z',
    updatedAt: '2026-12-28T01:01:00.000Z',
    ...overrides,
  };
}

test('mergeAdminPaymentRecord updates a single payment and recomputes summary totals accurately', () => {
  const initial: AdminPaymentsResponse = {
    payments: [makePayment({ id: 'pay-1', status: 'pending', amountUsd: 5, credits: 100 })],
    alerts: [],
    manualCases: [makeCase({ caseId: 'case-1', status: 'open' })],
    summary: {
      totalRevenueUsd: 0,
      totalCreditsIssued: 0,
      pendingCount: 1,
      verifyingManualCount: 0,
      openManualCasesCount: 1,
      actionableCount: 2,
      expiredCount: 0,
      paidCount: 0,
      failedCount: 0,
      duplicateBlockedCount: 0,
      unreadAlertsCount: 0,
    },
    creditPerUsd: 20,
  };

  const alert: AdminAlertRow = {
    id: 'alert-1',
    type: 'payment_success',
    paymentId: 'KHQR-1',
    userId: 'user-1',
    userName: 'Sokha',
    message: 'Confirmed payment KHQR-1',
    isRead: false,
    createdAt: '2026-12-28T01:02:00.000Z',
  };

  const afterPaid = mergeAdminPaymentRecord(initial, {
    payment: makePayment({ id: 'pay-1', status: 'paid', webhookVerifiedAt: '2026-12-28T01:02:00.000Z' }),
    manualCase: makeCase({ caseId: 'case-1', status: 'approved' }),
    alerts: [alert],
  });

  assert.equal(afterPaid.payments.length, 1);
  assert.equal(afterPaid.payments[0]?.status, 'paid');
  assert.equal(afterPaid.summary.paidCount, 1);
  assert.equal(afterPaid.summary.pendingCount, 0);
  assert.equal(afterPaid.summary.totalRevenueUsd, 5);
  assert.equal(afterPaid.summary.totalCreditsIssued, 100);
  assert.equal(afterPaid.summary.unreadAlertsCount, 1);
  assert.equal(afterPaid.summary.openManualCasesCount, 0);
});

test('mergeAdminPaymentRecord inserts a new KHR payment and normalizes revenue USD', () => {
  const initial: AdminPaymentsResponse = {
    payments: [makePayment({ id: 'pay-1', status: 'paid', amountUsd: 5, credits: 100 })],
    alerts: [],
    manualCases: [],
    summary: {
      totalRevenueUsd: 5,
      totalCreditsIssued: 100,
      pendingCount: 0,
      paidCount: 1,
      failedCount: 0,
      duplicateBlockedCount: 0,
      unreadAlertsCount: 0,
    },
    creditPerUsd: 20,
  };

  const updated = mergeAdminPaymentRecord(initial, {
    payment: makePayment({
      id: 'pay-2',
      uniquePaymentId: 'KHQR-2',
      tran_id: 'KHQR-2',
      amountUsd: 4000,
      currency: 'KHR',
      credits: 20,
      status: 'paid',
      createdAt: '2026-12-28T02:00:00.000Z',
    }),
  });

  assert.equal(updated.payments.length, 2);
  assert.equal(updated.payments[0]?.id, 'pay-2');
  assert.equal(updated.summary.totalRevenueUsd, 6);
  assert.equal(updated.summary.totalCreditsIssued, 120);
  assert.equal(updated.summary.paidCount, 2);
});

test('removeAdminPaymentsInState & removeUserFromAdminPaymentsState remove matching records cleanly', () => {
  const initial: AdminPaymentsResponse = {
    payments: [
      makePayment({ id: 'pay-1', uniquePaymentId: 'KHQR-1', tran_id: 'KHQR-1', userId: 'user-1', status: 'paid' }),
      makePayment({ id: 'pay-2', uniquePaymentId: 'KHQR-2', tran_id: 'KHQR-2', userId: 'user-2', status: 'pending' }),
    ],
    alerts: [
      {
        id: 'a-1',
        type: 'payment_success',
        paymentId: 'KHQR-1',
        userId: 'user-1',
        userName: 'Sokha',
        message: 'ok',
        isRead: false,
        createdAt: '2026-12-28T01:02:00.000Z',
      },
    ],
    manualCases: [makeCase({ caseId: 'case-1', tranId: 'KHQR-1', userId: 'user-1' })],
    summary: {
      totalRevenueUsd: 5,
      totalCreditsIssued: 100,
      pendingCount: 1,
      paidCount: 1,
      failedCount: 0,
      duplicateBlockedCount: 0,
      unreadAlertsCount: 1,
    },
    creditPerUsd: 20,
  };

  const afterRemove = removeAdminPaymentsInState(initial, ['KHQR-1']);
  assert.equal(afterRemove.payments.length, 1);
  assert.equal(afterRemove.payments[0]?.id, 'pay-2');
  assert.equal(afterRemove.alerts.length, 0);
  assert.equal(afterRemove.manualCases?.length, 0);
  assert.equal(afterRemove.summary.totalRevenueUsd, 0);
  assert.equal(afterRemove.summary.pendingCount, 1);

  const afterUserDelete = removeUserFromAdminPaymentsState(afterRemove, 'user-2');
  assert.equal(afterUserDelete.payments.length, 0);
  assert.equal(afterUserDelete.summary.pendingCount, 0);
});

test('upsertSingleManualCase replaces existing case without duplicates', () => {
  const list = [makeCase({ caseId: 'case-1', status: 'open' })];
  const updated = upsertSingleManualCase(list, makeCase({ caseId: 'case-1', status: 'approved' }));
  assert.equal(updated.length, 1);
  assert.equal(updated[0]?.status, 'approved');
});

test('buildSupabaseRealtimeBroadcastMessages emits zero-PII signals scoped to admin and user channels', () => {
  const msgs = buildSupabaseRealtimeBroadcastMessages({
    type: 'payment_approved',
    userId: 'user-abc',
    tranId: 'KHQR-99',
    caseId: 'case-99',
    amountUsd: 10,
    currency: 'USD',
    credits: 200,
    creditsAdded: 200,
    newBalance: 10,
    newCredit: 200,
    verifiedBy: 'TELEGRAM_BOT',
    updatedAt: '2026-12-28T03:00:00.000Z',
  });

  assert.equal(msgs.length, 2);
  assert.equal(msgs[0]?.topic, 'edu-admin-signals');
  assert.equal(msgs[1]?.topic, 'edu-user-signal:user-abc');
  const serialized = JSON.stringify(msgs);
  assert.equal(serialized.includes('userEmail'), false);
  assert.equal(serialized.includes('receiptImageData'), false);
});
