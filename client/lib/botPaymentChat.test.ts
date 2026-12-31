import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdminBotPaymentRequestMessages,
  countPendingAdminBotRequests,
  formatBotPaymentAmount,
  sanitizeSafeHttpUrl,
  sortUserNotificationsChronological,
} from './botPaymentChat';
import type {
  AdminManualCaseRow,
  AdminPaymentRow,
  UserNotificationItem,
} from './walletApi';

test('formatBotPaymentAmount formats USD and KHR accurately', () => {
  assert.equal(formatBotPaymentAmount(5, 'USD'), '$5.00');
  assert.equal(formatBotPaymentAmount(20500, 'KHR'), '20,500 KHR');
  assert.equal(formatBotPaymentAmount(0, 'USD'), null);
  assert.equal(formatBotPaymentAmount(null, 'USD'), null);
});

test('sanitizeSafeHttpUrl blocks unsafe schemes and preserves safe urls', () => {
  assert.equal(sanitizeSafeHttpUrl('https://example.com/receipt.png'), 'https://example.com/receipt.png');
  assert.equal(sanitizeSafeHttpUrl('/uploads/r.png'), '/uploads/r.png');
  assert.equal(sanitizeSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeHttpUrl('data:text/html,<script>'), null);
  assert.equal(sanitizeSafeHttpUrl('//evil.example/x'), null);
});

test('buildAdminBotPaymentRequestMessages deduplicates manual cases against payments and sorts chronologically', () => {
  const manualCases: AdminManualCaseRow[] = [
    {
      caseId: 'MC-1',
      tranId: 'EDU-100',
      userId: 'u1',
      userName: 'Dara',
      userEmail: 'dara@example.com',
      amountUsd: 5,
      currency: 'USD',
      credits: 100,
      provider: 'bakong',
      referenceCode: 'REF-1',
      receiptUrl: 'https://example.com/r1.png',
      receiptImageData: null,
      receiptFileName: null,
      receiptMime: null,
      receiptSize: null,
      hasReceiptImage: true,
      notes: 'ABA transfer',
      status: 'open',
      reviewedBy: null,
      reviewedAt: null,
      rejectedReason: null,
      createdAt: '2026-12-24T10:00:00.000Z',
      updatedAt: '2026-12-24T10:00:00.000Z',
    },
  ];

  const payments: AdminPaymentRow[] = [
    {
      id: 'p1',
      uniquePaymentId: 'EDU-100',
      tran_id: 'EDU-100',
      userId: 'u1',
      userName: 'Dara',
      userEmail: 'dara@example.com',
      amountUsd: 5,
      currency: 'USD',
      credits: 100,
      method: 'KHQR',
      status: 'verifying_manual',
      webhookStatus: 'verifying_manual',
      webhookVerifiedAt: null,
      createdAt: '2026-12-24T09:59:00.000Z',
    },
    {
      id: 'p2',
      uniquePaymentId: 'EDU-200',
      tran_id: 'EDU-200',
      userId: 'u2',
      userName: 'Sokha',
      userEmail: 'sokha@example.com',
      amountUsd: 9,
      currency: 'USD',
      credits: 180,
      method: 'ABA Pay',
      status: 'credited',
      webhookStatus: 'paid',
      webhookVerifiedAt: '2026-12-24T09:30:00.000Z',
      createdAt: '2026-12-24T09:00:00.000Z',
    },
  ];

  const all = buildAdminBotPaymentRequestMessages({ manualCases, payments, filter: 'all' });
  assert.equal(all.length, 2);
  // Oldest first so newest sits at bottom of chat thread
  assert.equal(all[0].tranId, 'EDU-200');
  assert.equal(all[0].status, 'approved');
  assert.equal(all[1].tranId, 'EDU-100');
  assert.equal(all[1].kind, 'manual_case');
  assert.equal(all[1].status, 'pending');

  const pendingOnly = buildAdminBotPaymentRequestMessages({ manualCases, payments, filter: 'pending' });
  assert.equal(pendingOnly.length, 1);
  assert.equal(pendingOnly[0].tranId, 'EDU-100');

  const doneOnly = buildAdminBotPaymentRequestMessages({ manualCases, payments, filter: 'done' });
  assert.equal(doneOnly.length, 1);
  assert.equal(doneOnly[0].tranId, 'EDU-200');

  assert.equal(countPendingAdminBotRequests({ manualCases, payments }), 1);
});

test('sortUserNotificationsChronological orders oldest to newest for chat feed', () => {
  const list: UserNotificationItem[] = [
    {
      id: 'n2',
      userId: 'u1',
      userEmail: 'u1@example.com',
      userName: 'User',
      tranId: 'EDU-1',
      status: 'success',
      amountUsd: 5,
      currency: 'USD',
      credits: 100,
      title: 'Approved',
      message: 'Credit added',
      verifiedBy: 'admin',
      senderEmail: 'admin@example.com',
      isRead: false,
      createdAt: '2026-12-24T12:05:00.000Z',
    },
    {
      id: 'n1',
      userId: 'u1',
      userEmail: 'u1@example.com',
      userName: 'User',
      tranId: 'EDU-1',
      status: 'info',
      amountUsd: 5,
      currency: 'USD',
      credits: 100,
      title: 'Pending',
      message: 'Waiting admin',
      verifiedBy: null,
      senderEmail: null,
      isRead: true,
      createdAt: '2026-12-24T12:00:00.000Z',
    },
  ];
  const sorted = sortUserNotificationsChronological(list);
  assert.equal(sorted[0].id, 'n1');
  assert.equal(sorted[1].id, 'n2');
});

test('buildAdminBotPaymentRequestMessages keeps expired orders in pending filter and filters by searchQuery', () => {
  const payments: AdminPaymentRow[] = [
    {
      id: 'p-exp',
      uniquePaymentId: 'EDU-EXP-901',
      tran_id: 'EDU-EXP-901',
      userId: 'u-exp',
      userName: 'Vanna HoursAgo',
      userEmail: 'vanna.old@example.com',
      amountUsd: 9,
      currency: 'USD',
      credits: 180,
      method: 'KHQR',
      status: 'expired',
      isExpired: true,
      webhookStatus: 'expired',
      webhookVerifiedAt: null,
      createdAt: '2026-12-24T04:00:00.000Z',
    },
    {
      id: 'p-paid',
      uniquePaymentId: 'EDU-PAID-902',
      tran_id: 'EDU-PAID-902',
      userId: 'u-paid',
      userName: 'Bora Done',
      userEmail: 'bora@example.com',
      amountUsd: 5,
      currency: 'USD',
      credits: 100,
      method: 'ABA Pay',
      status: 'credited',
      webhookStatus: 'paid',
      webhookVerifiedAt: '2026-12-24T06:00:00.000Z',
      createdAt: '2026-12-24T05:00:00.000Z',
    },
  ];

  const pending = buildAdminBotPaymentRequestMessages({ payments, filter: 'pending' });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].tranId, 'EDU-EXP-901');
  assert.equal(pending[0].status, 'expired');
  assert.equal(countPendingAdminBotRequests({ payments }), 1);

  const byEmail = buildAdminBotPaymentRequestMessages({
    payments,
    filter: 'all',
    searchQuery: 'vanna.old',
  });
  assert.equal(byEmail.length, 1);
  assert.equal(byEmail[0].tranId, 'EDU-EXP-901');

  const byTran = buildAdminBotPaymentRequestMessages({
    payments,
    filter: 'all',
    searchQuery: 'EDU-PAID-902',
  });
  assert.equal(byTran.length, 1);
  assert.equal(byTran[0].status, 'approved');
});

