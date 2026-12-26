import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  adminManageUserProAndCredits,
  approveManualVerificationCase,
  attachTelegramMessageMetaToCase,
  confirmAdminPaymentByTranId,
  createPendingPayment,
  creditOnce,
  getAdminPaymentsAndAlerts,
  getManualCaseReceiptImage,
  getManualCaseReceiptImageAsync,
  getWalletSummary,
  listAdminUserWallets,
  listManualVerificationCases,
  listUserNotificationsForOwner,
  processVerifiedPaymentWebhook,
  reconcilePendingBakongPayments,
  rejectAdminPaymentByTranId,
  rejectManualVerificationCase,
  resetWalletStoreForTests,
  submitManualVerificationForOwner,
  updateAdminPaymentOverride,
  validateManualReceiptInput,
  verifyPaymentActiveForOwner,
} from './walletStore.ts';
import { subscribePaymentEvents, type PaymentRealtimeEvent } from './paymentEvents.ts';

describe('payment resilience & fallback flow', () => {
  beforeEach(() => {
    resetWalletStoreForTests();
  });

  afterEach(() => {
    resetWalletStoreForTests();
  });

  it('deduplicates repeated webhooks by event_id and tran_id so user is credited exactly once', async () => {
    const created = await createPendingPayment({
      userId: 'res-user-1',
      amountUsd: 5,
      method: 'KHQR',
      accountName: 'Sokha',
      email: 'sokha@example.com',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const tranId = created.payment.tranId || created.payment.uniquePaymentId;
    const expectedCredits = created.payment.credits;

    const first = await processVerifiedPaymentWebhook({
      uniquePaymentId: tranId,
      status: 'paid',
      paidAmountUsd: 5,
      paidCurrency: 'USD',
      eventId: 'evt_abc_001',
      referenceCode: 'BAKONG-REF-001',
      verifiedBy: 'WEBHOOK',
      trustedSignature: true,
    });
    assert.equal(first.ok, true);
    assert.equal(first.status, 200);
    assert.equal(first.canonicalStatus, 'CREDITED');
    assert.equal(first.verifiedBy, 'WEBHOOK');
    assert.equal(first.creditsAdded, expectedCredits);

    // Same event_id replay
    const replaySameEvent = await processVerifiedPaymentWebhook({
      uniquePaymentId: tranId,
      status: 'paid',
      paidAmountUsd: 5,
      paidCurrency: 'USD',
      eventId: 'evt_abc_001',
      referenceCode: 'BAKONG-REF-001',
      verifiedBy: 'WEBHOOK',
      trustedSignature: true,
    });
    assert.equal(replaySameEvent.ok, true);
    assert.equal(replaySameEvent.status, 200);
    assert.equal(replaySameEvent.alreadyProcessed, true);
    assert.equal(replaySameEvent.creditsAdded, 0);

    // Different event_id, same tran_id
    const replaySameTran = await processVerifiedPaymentWebhook({
      uniquePaymentId: tranId,
      status: 'paid',
      paidAmountUsd: 5,
      paidCurrency: 'USD',
      eventId: 'evt_abc_002',
      referenceCode: 'BAKONG-REF-001',
      verifiedBy: 'WEBHOOK',
      trustedSignature: true,
    });
    assert.equal(replaySameTran.ok, true);
    assert.equal(replaySameTran.status, 200);
    assert.equal(replaySameTran.alreadyProcessed, true);
    assert.equal(replaySameTran.creditsAdded, 0);

    const summary = getWalletSummary({ userId: 'res-user-1' });
    assert.equal(summary.credit, expectedCredits);
    assert.equal(summary.transactions.filter((t) => t.type === 'topup').length, 1);
  });

  it('prevents double-credit when webhook and active verify race concurrently', async () => {
    const created = await createPendingPayment({
      userId: 'res-user-race',
      amountUsd: 10,
      method: 'KHQR',
      accountName: 'Vanna',
      email: 'vanna@example.com',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const tranId = created.payment.tranId || created.payment.uniquePaymentId;
    const expectedCredits = created.payment.credits;

    const [webhookRes, activeRes] = await Promise.all([
      creditOnce({
        tranId,
        paidAmount: 10,
        paidCurrency: 'USD',
        referenceCode: 'RACE-REF-99',
        eventId: 'evt_race_1',
        verifiedBy: 'WEBHOOK',
      }),
      verifyPaymentActiveForOwner({
        userId: 'res-user-race',
        tranId,
        providerChecker: async () => ({
          verified: true,
          status: 'PAID',
          amount: 10,
          currency: 'USD',
          gatewayRef: 'RACE-REF-99',
        }),
      }),
    ]);

    assert.equal(webhookRes.ok, true);
    assert.equal(activeRes.ok, true);

    const totalAdded = (webhookRes.creditsAdded ?? 0) + (activeRes.creditsAdded ?? 0);
    assert.equal(totalAdded, expectedCredits);

    const summary = getWalletSummary({ userId: 'res-user-race' });
    assert.equal(summary.credit, expectedCredits);
    assert.equal(summary.transactions.filter((t) => t.type === 'topup').length, 1);
  });

  it('reconciles both pending and verifying_manual payments within 24h after missed webhook and invokes onSettled', async () => {
    const p1 = await createPendingPayment({
      userId: 'res-cron-1',
      amountUsd: 2,
      method: 'KHQR',
      accountName: 'P1',
      email: 'p1@example.com',
    });
    const p2 = await createPendingPayment({
      userId: 'res-cron-2',
      amountUsd: 3,
      method: 'KHQR',
      accountName: 'P2',
      email: 'p2@example.com',
    });
    assert.equal(p1.ok, true);
    assert.equal(p2.ok, true);
    if (!p1.ok || !p2.ok) return;

    const t1 = p1.payment.tranId || p1.payment.uniquePaymentId;
    const t2 = p2.payment.tranId || p2.payment.uniquePaymentId;

    // Move p2 into verifying_manual first
    const manualRes = await submitManualVerificationForOwner({
      userId: 'res-cron-2',
      tranId: t2,
      referenceCode: 'MANUAL-CRON-REF-2',
      providerChecker: async () => ({ verified: false, status: 'PENDING' }),
    });
    assert.equal(manualRes.ok, true);
    assert.equal(manualRes.canonicalStatus, 'VERIFYING_MANUAL');
    assert.ok(manualRes.case_id);

    const settledEvents: string[] = [];
    const reconcileRes = await reconcilePendingBakongPayments({
      windowHours: 24,
      maxChecks: 10,
      providerChecker: async () => ({
        verified: true,
        status: 'PAID',
        currency: 'USD',
      }),
      onSettled: async (res) => {
        if (res.tran_id) settledEvents.push(res.tran_id);
      },
    });

    assert.equal(reconcileRes.checked, 2);
    assert.equal(reconcileRes.settled, 2);
    assert.equal(settledEvents.length, 2);
    assert.ok(settledEvents.includes(t1));
    assert.ok(settledEvents.includes(t2));

    assert.equal(getWalletSummary({ userId: 'res-cron-1' }).credit, p1.payment.credits);
    assert.equal(getWalletSummary({ userId: 'res-cron-2' }).credit, p2.payment.credits);

    // Second cron run should find nothing left to settle
    const secondRun = await reconcilePendingBakongPayments({
      windowHours: 24,
      maxChecks: 10,
      providerChecker: async () => ({ verified: true, status: 'PAID', currency: 'USD' }),
    });
    assert.equal(secondRun.settled, 0);

    // Admin audit records verifiedBy = CRON_RECONCILE
    const audit = getAdminPaymentsAndAlerts();
    const row1 = audit.payments.find((p) => p.uniquePaymentId === t1);
    const row2 = audit.payments.find((p) => p.uniquePaymentId === t2);
    assert.equal(row1?.verifiedBy, 'CRON_RECONCILE');
    assert.equal(row2?.verifiedBy, 'CRON_RECONCILE');

    // Open manual case auto-approved after reconciliation
    const caseForT2 = listManualVerificationCases().find((c) => c.tranId === t2);
    assert.equal(caseForT2?.status, 'approved');
  });

  it('skips payments older than the reconciliation window', async () => {
    const created = await createPendingPayment({
      userId: 'res-cron-old',
      amountUsd: 4,
      method: 'KHQR',
      accountName: 'Old',
      email: 'old@example.com',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const futureMs = Date.now() + 26 * 60 * 60 * 1000;
    const res = await reconcilePendingBakongPayments({
      windowHours: 24,
      nowMs: futureMs,
      providerChecker: async () => ({ verified: true, status: 'PAID', currency: 'USD' }),
    });
    assert.equal(res.checked, 0);
    assert.equal(res.settled, 0);
  });

  it('returns retry guidance on pending active verify and blocks non-owners with 403', async () => {
    const created = await createPendingPayment({
      userId: 'res-owner',
      amountUsd: 5,
      method: 'KHQR',
      accountName: 'Owner',
      email: 'owner@example.com',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const tranId = created.payment.tranId || created.payment.uniquePaymentId;

    const forbidden = await verifyPaymentActiveForOwner({
      userId: 'other-user',
      tranId,
      providerChecker: async () => ({ verified: true, status: 'PAID' }),
    });
    assert.equal(forbidden.ok, false);
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.code, 'FORBIDDEN');

    const pendingRes = await verifyPaymentActiveForOwner({
      userId: 'res-owner',
      tranId,
      providerChecker: async () => ({ verified: false, status: 'PENDING' }),
    });
    assert.equal(pendingRes.ok, true);
    assert.equal(pendingRes.canonicalStatus, 'PENDING');
    assert.equal(pendingRes.retryOrManual, true);
    assert.ok(pendingRes.guidance);
  });

  it('validates manual receipt input and blocks unsafe URLs, bad MIME types, and oversized files', () => {
    assert.equal(validateManualReceiptInput({}).ok, false);
    assert.equal(validateManualReceiptInput({ receiptUrl: 'javascript:alert(1)' }).ok, false);
    assert.equal(validateManualReceiptInput({ receiptUrl: 'http://localhost:3000/a.png' }).ok, false);
    assert.equal(validateManualReceiptInput({ receiptUrl: 'http://127.0.0.1/a.png' }).ok, false);
    assert.equal(validateManualReceiptInput({ receiptUrl: 'http://169.254.169.254/latest/meta-data/' }).ok, false);
    assert.equal(validateManualReceiptInput({ receiptUrl: 'http://10.0.0.5/r.png' }).ok, false);
    assert.equal(
      validateManualReceiptInput({
        receiptUrl: 'https://cdn.example.com/r.exe',
        receiptMimeType: 'application/x-msdownload',
      }).ok,
      false
    );
    assert.equal(
      validateManualReceiptInput({
        receiptUrl: 'https://cdn.example.com/r.png',
        receiptMimeType: 'image/png',
        receiptSizeBytes: 6 * 1024 * 1024,
      }).ok,
      false
    );

    const valid = validateManualReceiptInput({
      referenceCode: 'ABA-2026-888111',
      receiptUrl: 'https://cdn.example.com/receipts/888111.png',
      receiptMimeType: 'image/png',
      receiptSizeBytes: 250_000,
      notes: 'Paid at 10:15am',
    });
    assert.equal(valid.ok, true);
  });

  it('handles manual verification immediate credit, case creation, alert callback, and duplicate reference rejection', async () => {
    const pA = await createPendingPayment({
      userId: 'res-manual-a',
      amountUsd: 5,
      method: 'KHQR',
      accountName: 'A',
      email: 'a@example.com',
    });
    const pB = await createPendingPayment({
      userId: 'res-manual-b',
      amountUsd: 5,
      method: 'KHQR',
      accountName: 'B',
      email: 'b@example.com',
    });
    const pC = await createPendingPayment({
      userId: 'res-manual-c',
      amountUsd: 5,
      method: 'KHQR',
      accountName: 'C',
      email: 'c@example.com',
    });
    assert.equal(pA.ok && pB.ok && pC.ok, true);
    if (!pA.ok || !pB.ok || !pC.ok) return;

    const tA = pA.payment.tranId || pA.payment.uniquePaymentId;
    const tB = pB.payment.tranId || pB.payment.uniquePaymentId;
    const tC = pC.payment.tranId || pC.payment.uniquePaymentId;

    // Case 1: Provider confirms PAID immediately -> credits right away, no manual case opened
    const immediateCredit = await submitManualVerificationForOwner({
      userId: 'res-manual-a',
      tranId: tA,
      referenceCode: 'REF-IMMEDIATE-A',
      providerChecker: async () => ({
        verified: true,
        status: 'PAID',
        amount: 5,
        currency: 'USD',
        gatewayRef: 'REF-IMMEDIATE-A',
      }),
    });
    assert.equal(immediateCredit.ok, true);
    assert.equal(immediateCredit.canonicalStatus, 'CREDITED');
    assert.equal(getWalletSummary({ userId: 'res-manual-a' }).credit, pA.payment.credits);

    // Case 2: Provider still PENDING -> opens manual review case, emits alert, sets verifying_manual
    let alertedCaseId: string | null = null;
    const opened = await submitManualVerificationForOwner({
      userId: 'res-manual-b',
      tranId: tB,
      referenceCode: 'REF-PENDING-SHARED',
      receiptUrl: 'https://cdn.example.com/receipt-b.jpg',
      receiptMimeType: 'image/jpeg',
      receiptSizeBytes: 120_000,
      providerChecker: async () => ({ verified: false, status: 'PENDING' }),
      onCaseCreated: async (record) => {
        alertedCaseId = record.caseId;
      },
    });
    assert.equal(opened.ok, true);
    assert.equal(opened.canonicalStatus, 'VERIFYING_MANUAL');
    assert.ok(opened.case_id);
    assert.equal(alertedCaseId, opened.case_id);

    const summaryB = getWalletSummary({ userId: 'res-manual-b' });
    assert.equal(summaryB.pendingPayments.some((p) => p.tran_id === tB && p.status === 'verifying_manual' && p.case_id === opened.case_id), true);

    // Case 3: Another payment reuses the same reference_code -> 409 DUPLICATE_REFERENCE
    const duplicateRef = await submitManualVerificationForOwner({
      userId: 'res-manual-c',
      tranId: tC,
      referenceCode: 'REF-PENDING-SHARED',
      providerChecker: async () => ({ verified: false, status: 'PENDING' }),
    });
    assert.equal(duplicateRef.ok, false);
    assert.equal(duplicateRef.status, 409);
    assert.equal(duplicateRef.code, 'DUPLICATE_REFERENCE');

    // Admin sees manual_verification alert and verifyingManualCount
    const audit = getAdminPaymentsAndAlerts();
    assert.ok(audit.alerts.some((a) => a.type === 'manual_verification' && a.paymentId === tB));
    assert.equal(audit.summary.verifyingManualCount, 1);
  });

  it('validates uploaded receipt photo magic bytes, rejects disguised SVGs and >5MB files, and never auto-credits', async () => {
    // 1x1 valid PNG magic bytes
    const validPngBuffer = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const validPngDataUrl = `data:image/png;base64,${validPngBuffer.toString('base64')}`;
    const fakeSvgAsPng = `data:image/png;base64,${Buffer.from('<svg onload="alert(1)"></svg>').toString('base64')}`;
    const oversizedBuf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(5 * 1024 * 1024 + 10),
    ]);
    const oversizedDataUrl = `data:image/png;base64,${oversizedBuf.toString('base64')}`;

    assert.equal(validateManualReceiptInput({ receiptImageData: fakeSvgAsPng }).ok, false);
    assert.equal(validateManualReceiptInput({ receiptImageData: 'data:image/svg+xml;base64,PHN2Zz4=' }).ok, false);
    assert.equal(validateManualReceiptInput({ receiptImageData: oversizedDataUrl }).ok, false);
    assert.equal(validateManualReceiptInput({ receiptImageData: validPngDataUrl }).ok, true);

    const created = await createPendingPayment({
      userId: 'res-photo-user',
      amountUsd: 5,
      method: 'KHQR',
      accountName: 'Dara',
      email: 'dara@example.com',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const tranId = created.payment.tranId || created.payment.uniquePaymentId;

    let callbackPhotoBytes = 0;
    const submitted = await submitManualVerificationForOwner({
      userId: 'res-photo-user',
      tranId,
      receiptImageData: validPngDataUrl,
      receiptFileName: '../evil/receipt.png',
      notes: 'ABA screenshot',
      providerChecker: async () => ({ verified: false, status: 'PENDING' }),
      onCaseCreated: async (_record, _pay, receiptImage) => {
        callbackPhotoBytes = receiptImage?.buffer.length ?? 0;
      },
    });

    assert.equal(submitted.ok, true);
    assert.equal(submitted.canonicalStatus, 'VERIFYING_MANUAL');
    assert.equal(submitted.has_receipt_image, true);
    assert.equal(callbackPhotoBytes, validPngBuffer.length);
    assert.equal(getWalletSummary({ userId: 'res-photo-user' }).credit, 0);

    const caseId = submitted.case_id!;
    const fetched = getManualCaseReceiptImage(caseId);
    assert.ok(fetched);
    assert.equal(fetched.mime, 'image/png');
    assert.equal(fetched.buffer.length, validPngBuffer.length);
    assert.equal(fetched.fileName.includes('..'), false);
  });

  it('approves manual cases idempotently and enforces rejection rules with immutable action logs', async () => {
    const validJpegBuffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
    const validJpegDataUrl = `data:image/jpeg;base64,${validJpegBuffer.toString('base64')}`;

    const pApprove = await createPendingPayment({
      userId: 'res-approve-user',
      amountUsd: 5,
      method: 'KHQR',
      accountName: 'Approve User',
      email: 'approve@example.com',
    });
    const pReject = await createPendingPayment({
      userId: 'res-reject-user',
      amountUsd: 5,
      method: 'KHQR',
      accountName: 'Reject User',
      email: 'reject@example.com',
    });
    assert.equal(pApprove.ok && pReject.ok, true);
    if (!pApprove.ok || !pReject.ok) return;

    const subA = await submitManualVerificationForOwner({
      userId: 'res-approve-user',
      tranId: pApprove.payment.tranId || pApprove.payment.uniquePaymentId,
      receiptImageData: validJpegDataUrl,
      providerChecker: async () => ({ verified: false, status: 'PENDING' }),
    });
    const subR = await submitManualVerificationForOwner({
      userId: 'res-reject-user',
      tranId: pReject.payment.tranId || pReject.payment.uniquePaymentId,
      receiptImageData: validJpegDataUrl,
      providerChecker: async () => ({ verified: false, status: 'PENDING' }),
    });
    assert.ok(subA.case_id && subR.case_id);

    // Double approve never double-credits
    const app1 = await approveManualVerificationCase({
      caseId: subA.case_id!,
      actor: 'admin@example.com',
      channel: 'admin_dashboard',
    });
    const app2 = await approveManualVerificationCase({
      caseId: subA.case_id!,
      actor: '@admin_bot',
      channel: 'telegram_bot',
    });
    assert.equal(app1.ok, true);
    assert.equal(app2.ok, true);
    if (app1.ok && app2.ok) {
      assert.equal(app1.creditsAdded, pApprove.payment.credits);
      assert.equal(app2.creditsAdded, 0);
      assert.equal(app2.alreadyProcessed, true);
    }
    assert.equal(getWalletSummary({ userId: 'res-approve-user' }).credit, pApprove.payment.credits);

    // Cannot reject already-approved case
    const badReject = await rejectManualVerificationCase({
      caseId: subA.case_id!,
      actor: 'admin@example.com',
      channel: 'admin_dashboard',
      reason: 'Too late',
    });
    assert.equal(badReject.ok, false);
    assert.equal(badReject.status, 409);

    // Reject requires a real reason
    const noReason = await rejectManualVerificationCase({
      caseId: subR.case_id!,
      actor: 'admin@example.com',
      channel: 'admin_dashboard',
      reason: ' ',
    });
    assert.equal(noReason.ok, false);
    assert.equal(noReason.status, 400);

    // Valid reject sets failed status and reason
    const rej = await rejectManualVerificationCase({
      caseId: subR.case_id!,
      actor: '@admin_bot',
      channel: 'telegram_bot',
      reason: 'Receipt image is unclear',
    });
    assert.equal(rej.ok, true);
    assert.equal(getWalletSummary({ userId: 'res-reject-user' }).credit, 0);

    const audit = getAdminPaymentsAndAlerts();
    const rejPayment = audit.payments.find(
      (p) => p.uniquePaymentId === (pReject.payment.tranId || pReject.payment.uniquePaymentId)
    );
    assert.equal(rejPayment?.status, 'failed');
    assert.equal(rejPayment?.rejectedReason, 'Receipt image is unclear');
    assert.ok((audit.adminActionLogs ?? []).length >= 2);
  });

  it('attaches Telegram metadata and emits SSE payment events with updated wallet balances', async () => {
    const adminEvents: PaymentRealtimeEvent[] = [];
    const userEvents: PaymentRealtimeEvent[] = [];
    const unsubAdmin = subscribePaymentEvents({
      userId: 'admin-sse',
      isAdmin: true,
      send: (ev) => adminEvents.push(ev),
    });
    const unsubUser = subscribePaymentEvents({
      userId: 'res-sse-user',
      isAdmin: false,
      send: (ev) => userEvents.push(ev),
    });

    try {
      const p1 = await createPendingPayment({
        userId: 'res-sse-user',
        amountUsd: 5,
        method: 'KHQR',
        accountName: 'SSE User',
        email: 'sse@example.com',
      });
      const p2 = await createPendingPayment({
        userId: 'res-sse-user',
        amountUsd: 5,
        method: 'KHQR',
        accountName: 'SSE User',
        email: 'sse@example.com',
      });
      assert.equal(p1.ok && p2.ok, true);
      if (!p1.ok || !p2.ok) return;

      const sub1 = await submitManualVerificationForOwner({
        userId: 'res-sse-user',
        tranId: p1.payment.tranId || p1.payment.uniquePaymentId,
        referenceCode: 'REF-SSE-1',
        providerChecker: async () => ({ verified: false, status: 'PENDING' }),
      });
      const sub2 = await submitManualVerificationForOwner({
        userId: 'res-sse-user',
        tranId: p2.payment.tranId || p2.payment.uniquePaymentId,
        referenceCode: 'REF-SSE-2',
        providerChecker: async () => ({ verified: false, status: 'PENDING' }),
      });
      assert.ok(sub1.case_id && sub2.case_id);

      const attached1 = await attachTelegramMessageMetaToCase(sub1.case_id!, {
        chatId: '-100999',
        messageId: 42,
        hasPhoto: true,
        caption: 'Receipt caption 1',
      });
      const attachedMissing = await attachTelegramMessageMetaToCase('NONEXISTENT', {
        chatId: '-100999',
        messageId: 99,
        hasPhoto: false,
      });
      assert.equal(attached1, true);
      assert.equal(attachedMissing, false);

      const appRes = await approveManualVerificationCase({
        caseId: sub1.case_id!,
        actor: 'admin@example.com',
        channel: 'admin_dashboard',
      });
      assert.equal(appRes.ok, true);
      if (appRes.ok) {
        assert.equal(appRes.caseId, sub1.case_id);
        assert.equal(appRes.telegramMeta?.chatId, '-100999');
        assert.equal(appRes.telegramMeta?.messageId, 42);
        assert.equal(appRes.telegramMeta?.hasPhoto, true);
      }

      const rejRes = await rejectManualVerificationCase({
        caseId: sub2.case_id!,
        actor: 'admin@example.com',
        channel: 'admin_dashboard',
        reason: 'Blurry screenshot',
      });
      assert.equal(rejRes.ok, true);
      if (rejRes.ok) {
        assert.equal(rejRes.caseId, sub2.case_id);
      }

      const summary = getWalletSummary({ userId: 'res-sse-user' });
      const latestApproved = summary.recentPaymentUpdates?.find(
        (u) => u.tranId === (p1.payment.tranId || p1.payment.uniquePaymentId)
      );
      assert.equal(latestApproved?.newCredit, p1.payment.credits);
      assert.equal(typeof latestApproved?.newBalance, 'number');
      assert.ok(latestApproved?.updatedAt);

      assert.equal(adminEvents.filter((e) => e.type === 'manual_case_created').length, 2);
      assert.equal(adminEvents.filter((e) => e.type === 'manual_case_resolved').length, 2);
      assert.equal(userEvents.filter((e) => e.type === 'payment_approved').length, 1);
      assert.equal(userEvents.filter((e) => e.type === 'payment_rejected').length, 1);
    } finally {
      unsubAdmin();
      unsubUser();
    }
  });

  it('supports admin confirm/reject by tranId idempotently, invoice overrides, purchase totals, and automated Bot alerts', async () => {
    const p1 = await createPendingPayment({
      userId: 'admin-flow-user',
      amountUsd: 9,
      method: 'KHQR',
      billingCycle: '1m',
      accountName: 'Dara',
      email: 'dara@example.com',
    });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;
    const tran1 = p1.payment.tran_id || p1.payment.uniquePaymentId;

    // Confirm payment by tranId
    const confirm1 = await confirmAdminPaymentByTranId({
      tranId: tran1,
      actor: 'admin@example.com',
      channel: 'admin_dashboard',
    });
    assert.equal(confirm1.ok, true);
    if (!confirm1.ok) return;
    assert.equal(confirm1.alreadyProcessed, false);
    assert.equal(confirm1.plan, 'pro');
    assert.ok(confirm1.proExpiresAt);

    // Replay confirm must be idempotent and add 0 credits
    const confirmReplay = await confirmAdminPaymentByTranId({
      tranId: tran1,
      actor: 'admin@example.com',
      channel: 'admin_dashboard',
    });
    assert.equal(confirmReplay.ok, true);
    if (confirmReplay.ok) {
      assert.equal(confirmReplay.alreadyProcessed, true);
      assert.equal(confirmReplay.creditsAdded, 0);
    }

    // Pending second payment rejected by tranId with reason validation
    const p2 = await createPendingPayment({
      userId: 'admin-flow-user',
      amountUsd: 5,
      method: 'ABA Pay',
      accountName: 'Dara',
      email: 'dara@example.com',
    });
    assert.equal(p2.ok, true);
    if (!p2.ok) return;
    const tran2 = p2.payment.tran_id || p2.payment.uniquePaymentId;

    const missingReason = await rejectAdminPaymentByTranId({
      tranId: tran2,
      actor: 'admin@example.com',
      reason: '   ',
    });
    assert.equal(missingReason.ok, false);

    const rejected = await rejectAdminPaymentByTranId({
      tranId: tran2,
      actor: 'admin@example.com',
      reason: 'Invalid receipt',
    });
    assert.equal(rejected.ok, true);

    // Override payment invoice metadata
    const overrideRes = await updateAdminPaymentOverride({
      id: tran1,
      amount: 12.5,
      invoice_number: 'INV-CUSTOM-001',
      note: 'VIP adjusted invoice',
    });
    assert.equal(overrideRes.ok, true);
    if (overrideRes.ok) {
      assert.equal(overrideRes.updatedLocal, true);
    }

    // Aggregated user purchase totals reflect updated $12.50 paid order only (not rejected p2)
    const walletsRes = await listAdminUserWallets();
    const daraWallet = walletsRes.users.find((u) => u.userId === 'admin-flow-user');
    assert.ok(daraWallet);
    assert.equal(daraWallet.totalPurchasedUsd, 12.5);
    assert.equal(daraWallet.purchasesCount, 1);

    // Admin drops credits to <= 10 CR and sets Pro expiry within 2 days -> triggers automatic Bot alerts
    const soonIso = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const manageRes = await adminManageUserProAndCredits({
      adminId: 'admin@example.com',
      userId: 'admin-flow-user',
      email: 'dara@example.com',
      creditMode: 'set',
      creditAmount: 5,
      plan: 'pro',
      proDuration: 'custom',
      proExpiresAt: soonIso,
      note: 'Testing auto alerts',
    });
    assert.equal(manageRes.ok, true);

    // Calling getWalletSummary also evaluates auto low-credit & expiring-pro alerts
    getWalletSummary({ userId: 'admin-flow-user' });
    const inbox = listUserNotificationsForOwner({
      userId: 'admin-flow-user',
      userEmail: 'dara@example.com',
    });
    assert.ok(inbox.notifications.length >= 3);
    assert.ok(inbox.notifications.some((n) => n.tranId === 'auto:low-credit' && n.status === 'info'));
    assert.ok(
      inbox.notifications.some(
        (n) => typeof n.tranId === 'string' && n.tranId.startsWith('auto:expiring-pro:') && n.status === 'info'
      )
    );
  });

  it('persists manualCase snapshot inside payment webhookPayload without auto-crediting on submit or inspect', async () => {
    const validPngBuffer = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const validPngDataUrl = `data:image/png;base64,${validPngBuffer.toString('base64')}`;

    const created = await createPendingPayment({
      userId: 'durable-manual-user',
      amountUsd: 10,
      method: 'KHQR',
      accountName: 'Sophea',
      email: 'sophea@example.com',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const tranId = created.payment.tranId || created.payment.uniquePaymentId;
    const sub = await submitManualVerificationForOwner({
      userId: 'durable-manual-user',
      tranId,
      referenceCode: 'ABA-DURABLE-777',
      receiptImageData: validPngDataUrl,
      receiptFileName: 'aba-slip.png',
      notes: 'Large payment awaiting manual inspection',
      providerChecker: async () => ({ verified: false, status: 'PENDING' }),
    });
    assert.equal(sub.ok, true);
    assert.equal(sub.creditsAdded, 0);
    assert.equal(getWalletSummary({ userId: 'durable-manual-user' }).credit, 0);

    // Snapshot is embedded inside payment webhookPayload for durable recovery across restarts
    const snapshotPayload = sub.payment?.webhookPayload as { manualCase?: Record<string, unknown> } | undefined;
    assert.ok(snapshotPayload?.manualCase);
    assert.equal(snapshotPayload?.manualCase?.caseId, sub.case_id);
    assert.equal(snapshotPayload?.manualCase?.referenceCode, 'ABA-DURABLE-777');
    assert.equal(snapshotPayload?.manualCase?.status, 'open');

    // Inspecting audit queue, cases, and receipt image NEVER auto-credits or approves
    const auditBefore = getAdminPaymentsAndAlerts();
    const casesBefore = listManualVerificationCases();
    const imgBefore = await getManualCaseReceiptImageAsync(sub.case_id!);
    assert.ok(imgBefore);
    assert.equal(imgBefore.buffer.length, validPngBuffer.length);
    assert.equal(auditBefore.payments.find((p) => p.uniquePaymentId === tranId)?.status, 'verifying_manual');
    assert.equal(casesBefore.find((c) => c.caseId === sub.case_id)?.status, 'open');
    assert.equal(getWalletSummary({ userId: 'durable-manual-user' }).credit, 0);

    // Explicit Admin confirmation credits exactly once
    const approved = await approveManualVerificationCase({
      caseId: sub.case_id!,
      actor: 'admin@example.com',
      channel: 'admin_dashboard',
    });
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.equal(approved.creditsAdded, created.payment.credits);
    assert.equal(getWalletSummary({ userId: 'durable-manual-user' }).credit, created.payment.credits);
  });

  it('updates credits on add/set/deduct (never negative) and broadcasts wallet_updated SSE immediately', async () => {
    const userEvents: PaymentRealtimeEvent[] = [];
    const adminEvents: PaymentRealtimeEvent[] = [];
    const unsubUser = subscribePaymentEvents({
      userId: 'live-sync-user',
      userEmail: 'livesync@example.com',
      isAdmin: false,
      send: (ev) => userEvents.push(ev),
    });
    const unsubAdmin = subscribePaymentEvents({
      userId: 'admin-watcher',
      isAdmin: true,
      send: (ev) => adminEvents.push(ev),
    });

    try {
      const added = await adminManageUserProAndCredits({
        adminId: 'admin@example.com',
        userId: 'live-sync-user',
        email: 'livesync@example.com',
        fullName: 'Live Sync Student',
        creditMode: 'add',
        creditAmount: 50,
      });
      assert.equal(added.ok, true);
      if (!added.ok) return;
      assert.equal(added.user.credit, 50);
      assert.equal(added.creditDelta, 50);

      const deducted = await adminManageUserProAndCredits({
        adminId: 'admin@example.com',
        userId: 'live-sync-user',
        email: 'livesync@example.com',
        creditMode: 'add',
        creditAmount: -80, // Exceeds current 50 -> clamped at 0
      });
      assert.equal(deducted.ok, true);
      if (!deducted.ok) return;
      assert.equal(deducted.user.credit, 0);
      assert.equal(deducted.creditDelta, -50);

      const setExact = await adminManageUserProAndCredits({
        adminId: 'admin@example.com',
        userId: 'live-sync-user',
        email: 'livesync@example.com',
        creditMode: 'set',
        creditAmount: 120,
      });
      assert.equal(setExact.ok, true);
      if (!setExact.ok) return;
      assert.equal(setExact.user.credit, 120);

      const walletUserEvents = userEvents.filter((e) => e.type === 'wallet_updated');
      const walletAdminEvents = adminEvents.filter((e) => e.type === 'wallet_updated');
      assert.equal(walletUserEvents.length, 3);
      assert.equal(walletAdminEvents.length, 3);
      const lastEvent = walletUserEvents[walletUserEvents.length - 1];
      if (lastEvent?.type === 'wallet_updated') {
        assert.equal(lastEvent.credit, 120);
        assert.equal(lastEvent.userId, 'live-sync-user');
      }
    } finally {
      unsubUser();
      unsubAdmin();
    }
  });
});

