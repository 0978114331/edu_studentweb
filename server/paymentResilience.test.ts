import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  approveManualVerificationCase,
  confirmPendingPaymentByAdmin,
  createPendingPayment,
  creditOnce,
  deleteAdminPayments,
  getAdminPaymentsAndAlerts,
  getManualCaseReceiptImage,
  getUserNotificationsForCaller,
  getWalletSummary,
  listManualVerificationCases,
  markUserNotificationsRead,
  processVerifiedPaymentWebhook,
  reconcilePendingBakongPayments,
  rejectManualVerificationCase,
  rejectPendingPaymentByAdmin,
  resetWalletStoreForTests,
  sendAdminUserNotification,
  submitManualVerificationForOwner,
  validateManualReceiptInput,
  verifyPaymentActiveForOwner,
} from './walletStore.ts';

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

  it('confirms and rejects pending payments directly as Admin with USD validation, calm alerts, and email-matched user notifications', async () => {
    const pConfirm = await createPendingPayment({
      userId: 'res-admin-confirm-u',
      amountUsd: 5,
      method: 'KHQR',
      accountName: 'Bora',
      email: 'Bora@Example.COM',
    });
    const pReject = await createPendingPayment({
      userId: 'res-admin-reject-u',
      amountUsd: 10,
      method: 'ABA Pay',
      accountName: 'Nary',
      email: 'nary@example.com',
    });
    assert.equal(pConfirm.ok && pReject.ok, true);
    if (!pConfirm.ok || !pReject.ok) return;

    const confirmTranId = pConfirm.payment.tranId || pConfirm.payment.uniquePaymentId;
    const rejectTranId = pReject.payment.tranId || pReject.payment.uniquePaymentId;

    // USD mismatch must fail cleanly without crediting
    const mismatch = await confirmPendingPaymentByAdmin({
      tranId: confirmTranId,
      actor: 'admin@edukh.app',
      expectedAmountUsd: 2,
    });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.status, 400);
    assert.equal(getWalletSummary({ userId: 'res-admin-confirm-u' }).credit, 0);

    // Valid USD confirm credits account, calms alerts, and sends Telegram Bot inbox message
    const confirmed = await confirmPendingPaymentByAdmin({
      tranId: confirmTranId,
      actor: 'admin@edukh.app',
      expectedAmountUsd: 5,
      adminMessage: 'បានបញ្ជាក់ការទូទាត់ $5.00 រួចរាល់!',
      sendMessageToUser: true,
    });
    assert.equal(confirmed.ok, true);
    if (!confirmed.ok) return;
    assert.equal(confirmed.creditsAdded, pConfirm.payment.credits);
    assert.equal(confirmed.notification?.status, 'success');
    assert.equal(getWalletSummary({ userId: 'res-admin-confirm-u' }).credit, pConfirm.payment.credits);

    // Duplicate webhook replay without explicit logDuplicateAlert stays calm (does not add unread flood)
    const auditBeforeReplay = getAdminPaymentsAndAlerts();
    const unreadBeforeReplay = auditBeforeReplay.summary.unreadAlertsCount;
    await processVerifiedPaymentWebhook({
      uniquePaymentId: confirmTranId,
      status: 'paid',
      paidAmountUsd: 5,
      paidCurrency: 'USD',
      eventId: 'evt_quiet_dup_1',
      verifiedBy: 'WEBHOOK',
      trustedSignature: true,
    });
    assert.equal(getAdminPaymentsAndAlerts().summary.unreadAlertsCount, unreadBeforeReplay);

    // Email-based lookup (different userId in mock/oauth preview, same lowercase email) matches notification
    const inboxByEmail = getUserNotificationsForCaller({
      userId: 'different-session-id',
      email: 'bora@example.com',
    });
    assert.equal(inboxByEmail.unreadCount, 1);
    assert.equal(inboxByEmail.notifications[0]?.amountUsd, 5);
    assert.equal(inboxByEmail.notifications[0]?.message, 'បានបញ្ជាក់ការទូទាត់ $5.00 រួចរាល់!');

    const readRes = await markUserNotificationsRead({
      userId: 'different-session-id',
      email: 'bora@example.com',
    });
    assert.equal(readRes.unreadCount, 0);

    // Reject pending payment + direct Admin message
    const rejected = await rejectPendingPaymentByAdmin({
      tranId: rejectTranId,
      actor: 'admin@edukh.app',
      reason: 'មិនឃើញទឹកប្រាក់ចូលធនាគារ',
      sendMessageToUser: true,
    });
    assert.equal(rejected.ok, true);
    const directMsg = await sendAdminUserNotification({
      userEmail: 'NARY@example.com',
      tranId: rejectTranId,
      status: 'info',
      amountUsd: 10,
      message: 'សូមផ្ញើវិក្កយបត្រម្តងទៀត',
      actor: 'admin@edukh.app',
    });
    assert.equal(directMsg.ok, true);
    if (directMsg.ok) {
      assert.equal(directMsg.notification.status, 'info');
    }

    const naryInbox = getUserNotificationsForCaller({
      userId: 'res-admin-reject-u',
      email: 'nary@example.com',
    });
    assert.equal(naryInbox.unreadCount, 2);

    // Delete single record cleanly
    const delRes = await deleteAdminPayments([rejectTranId]);
    assert.equal(delRes.deletedCount, 1);
  });
});
