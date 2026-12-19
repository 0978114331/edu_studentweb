import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  changeUserPasswordInStore,
  createPendingPayment,
  getAdminPaymentsAndAlerts,
  getPaymentStatusForOwner,
  getWalletSummary,
  isSandboxVerificationEnabled,
  markAdminAlertsRead,
  processVerifiedPaymentWebhook,
  resetWalletStoreForTests,
  signWebhookPayload,
  updateUserPreferences,
  consumeProToolAtomically,
  verifyAndSettlePayment,
  verifyWebhookSignature,
} from './walletStore.ts';
import {
  buildPayWayPurchasePayload,
  computeCrc16Ccitt,
  computePayWayHash,
  formatPayWayReqTime,
  generateDynamicKhqr,
  getGatewayReadiness,
  resolvePayWayReturnUrl,
} from './paymentGateway.ts';

describe('walletStore', () => {
  beforeEach(() => {
    resetWalletStoreForTests();
  });

  it('creates pending payment, does not credit on create, credits on verified webhook, and raises admin alert', async () => {
    const created = await createPendingPayment({
      userId: 'user-1',
      amountUsd: 10,
      method: 'KHQR',
      accountName: 'Dara',
      email: 'dara@example.com',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    assert.equal(created.payment.status, 'pending');
    assert.equal(created.payment.credits, 1000);
    assert.equal(created.credit, 0);

    const processed = await processVerifiedPaymentWebhook({
      unique_payment_id: created.payment.uniquePaymentId,
      status: 'paid',
      amount_usd: 10,
    });
    assert.equal(processed.ok, true);
    assert.equal(processed.code, 'CREDITED');
    assert.equal(processed.credit, 1000);
    assert.equal(processed.balance, 10);

    const summary = getWalletSummary({ userId: 'user-1' });
    assert.equal(summary.credit, 1000);
    assert.equal(summary.balance, 10);
    assert.equal(summary.totalTransactions, 1);
    assert.equal(summary.transactions[0]?.creditDelta, 1000);

    const admin = getAdminPaymentsAndAlerts();
    assert.equal(admin.summary.totalRevenueUsd, 10);
    assert.equal(admin.summary.totalCreditsIssued, 1000);
    assert.equal(admin.summary.unreadAlertsCount, 1);
    assert.equal(admin.alerts[0]?.type, 'payment_success');
  });

  it('blocks duplicate webhook for the same unique_payment_id without double-crediting', async () => {
    const created = await createPendingPayment({
      userId: 'user-dup',
      amountUsd: 5,
      method: 'ABA Pay',
      accountName: 'Sokha',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const first = await processVerifiedPaymentWebhook({
      unique_payment_id: created.payment.uniquePaymentId,
      status: 'paid',
      amount_usd: 5,
    });
    assert.equal(first.code, 'CREDITED');
    assert.equal(first.credit, 500);

    const second = await processVerifiedPaymentWebhook({
      unique_payment_id: created.payment.uniquePaymentId,
      status: 'paid',
      amount_usd: 5,
    });
    assert.equal(second.code, 'DUPLICATE_BLOCKED');
    assert.equal(second.credit, 500);
    assert.equal(second.creditsAdded, 0);

    const admin = getAdminPaymentsAndAlerts();
    assert.equal(admin.summary.duplicateBlockedCount, 1);
    assert.equal(admin.alerts[0]?.type, 'webhook_duplicate');
  });

  it('verifies HMAC-SHA256 webhook signatures strictly', () => {
    const raw = JSON.stringify({ unique_payment_id: 'EDU-PAY-TEST', status: 'paid' });
    const validSig = signWebhookPayload(raw);
    assert.equal(verifyWebhookSignature(raw, validSig), true);
    assert.equal(verifyWebhookSignature(raw, `sha256=${validSig}`), true);
    assert.equal(verifyWebhookSignature(raw, '0'.repeat(64)), false);
    assert.equal(verifyWebhookSignature(raw, undefined), false);
    assert.equal(verifyWebhookSignature(`${raw} `, validSig), false);
  });

  it('rejects Pro tool use when insufficient credit and leaves balance unchanged', async () => {
    const result = await consumeProToolAtomically({
      userId: 'user-low',
      toolSlug: 'ai-image-generator',
      accountName: 'Bora',
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, 'INSUFFICIENT_CREDIT');
    assert.equal(result.required, 20);
    assert.equal(result.credit, 0);

    const summary = getWalletSummary({ userId: 'user-low' });
    assert.equal(summary.credit, 0);
    assert.equal(summary.totalTransactions, 0);
  });

  it('atomically deducts exact server cost for Pro tool and prevents concurrent double-spend', async () => {
    const created = await createPendingPayment({
      userId: 'user-race',
      amountUsd: 1,
      method: 'Wing',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    await processVerifiedPaymentWebhook({
      unique_payment_id: created.payment.uniquePaymentId,
      status: 'paid',
      amount_usd: 1,
    });
    // Drain to 20 credits by running 4 x 20-credit image calls
    for (let i = 0; i < 4; i++) {
      const okCall = await consumeProToolAtomically({ userId: 'user-race', toolSlug: 'ai-image-generator' });
      assert.equal(okCall.ok, true);
    }

    // Now only 20 credits remain; fire two concurrent 20-credit requests.
    const [a, b] = await Promise.all([
      consumeProToolAtomically({ userId: 'user-race', toolSlug: 'ai-image-generator' }),
      consumeProToolAtomically({ userId: 'user-race', toolSlug: 'ai-image-generator' }),
    ]);

    const successes = [a, b].filter((r) => r.ok);
    const failures = [a, b].filter((r) => !r.ok);
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);

    const summary = getWalletSummary({ userId: 'user-race' });
    assert.equal(summary.credit, 0);
    assert.equal(summary.balance, 0);
  });

  it('persists preferences, marks admin alerts read, and validates password changes', async () => {
    const updated = await updateUserPreferences({
      userId: 'user-pref',
      accountName: 'Vannak',
      language: 'en',
      theme: 'light',
      notificationsEnabled: false,
    });
    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    assert.equal(updated.user.accountName, 'Vannak');
    assert.equal(updated.user.language, 'en');
    assert.equal(updated.user.theme, 'light');
    assert.equal(updated.user.notificationsEnabled, false);

    const badPw = await changeUserPasswordInStore({
      userId: 'user-pref',
      currentPassword: 'old',
      newPassword: '123',
      confirmPassword: '123',
    });
    assert.equal(badPw.ok, false);

    const goodPw = await changeUserPasswordInStore({
      userId: 'user-pref',
      currentPassword: 'old',
      newPassword: 'new-strong-password',
      confirmPassword: 'new-strong-password',
    });
    assert.equal(goodPw.ok, true);

    const wrongCurrent = await changeUserPasswordInStore({
      userId: 'user-pref',
      currentPassword: 'wrong-password',
      newPassword: 'another-password',
      confirmPassword: 'another-password',
    });
    assert.equal(wrongCurrent.ok, false);

    const created = await createPendingPayment({ userId: 'user-pref', amountUsd: 5, method: 'Visa' });
    if (created.ok) {
      await processVerifiedPaymentWebhook({
        unique_payment_id: created.payment.uniquePaymentId,
        status: 'paid',
        amount_usd: 5,
      });
    }
    const markRes = await markAdminAlertsRead();
    assert.equal(markRes.unreadAlertsCount, 0);
  });

  it('generates valid dynamic KHQR EMVCo string with CRC16/MD5 and PayWay HMAC-SHA512 hash', () => {
    const reqTime = formatPayWayReqTime(new Date('2026-12-19T10:15:30Z'));
    assert.equal(reqTime, '20261219101530');

    const hash = computePayWayHash(`${reqTime}merchant123EDU001`, 'test-secret-key');
    assert.equal(typeof hash, 'string');
    assert.ok(hash.length > 40);
    assert.match(hash, /^[A-Za-z0-9+/=]+$/);

    const { qrString, qrMd5 } = generateDynamicKhqr({
      tranId: 'EDU2026TEST01',
      amount: 12.5,
      currency: 'USD',
    });
    assert.ok(qrString.startsWith('000201'));
    assert.ok(qrString.includes('5303840'));
    assert.ok(qrString.includes('540512.50'));
    const bodyWithoutCrc = qrString.slice(0, -4);
    const embeddedCrc = qrString.slice(-4);
    assert.ok(bodyWithoutCrc.endsWith('6304'));
    assert.equal(embeddedCrc, computeCrc16Ccitt(bodyWithoutCrc));
    assert.match(qrMd5, /^[0-9a-f]{32}$/);
  });

  it('initiates payment with PayWay-safe tran_id, <=10m expiry, rejects mismatches, and enforces owner status checks', async () => {
    const created = await createPendingPayment({
      userId: 'user-owner',
      amountUsd: 15,
      currency: 'USD',
      method: 'KHQR',
      accountName: 'Nary',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    assert.ok(created.tran_id.length > 0 && created.tran_id.length <= 20);
    assert.ok(created.qr_string.startsWith('000201'));
    assert.match(created.qr_md5, /^[0-9a-f]{32}$/);
    const ttlMs = Date.parse(created.expires_at) - Date.now();
    assert.ok(ttlMs > 0 && ttlMs <= 10 * 60_000 + 5_000);

    // Non-owner cannot inspect payment status
    const forbidden = await getPaymentStatusForOwner({
      userId: 'user-intruder',
      tranId: created.tran_id,
    });
    assert.equal(forbidden.ok, false);
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.code, 'FORBIDDEN');

    // Owner sees PENDING status before settlement
    const pending = await getPaymentStatusForOwner({
      userId: 'user-owner',
      tranId: created.tran_id,
    });
    assert.equal(pending.ok, true);
    assert.equal(pending.paymentStatus, 'PENDING');
    assert.equal(pending.alreadyProcessed, false);

    // Amount mismatch must reject and mark FAILED without crediting
    const mismatch = await verifyAndSettlePayment({
      tranId: created.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 1,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(mismatch.code, 'FAILED_RECORDED');
    assert.equal(mismatch.paymentStatus, 'FAILED');
    assert.equal(mismatch.creditsAdded, 0);
    assert.equal(getWalletSummary({ userId: 'user-owner' }).credit, 0);

    // Currency mismatch on a fresh payment also rejects cleanly
    const khrCreated = await createPendingPayment({
      userId: 'user-owner',
      amountUsd: 4000,
      currency: 'KHR',
      method: 'KHQR',
    });
    assert.equal(khrCreated.ok, true);
    if (!khrCreated.ok) return;
    const currencyMismatch = await verifyAndSettlePayment({
      tranId: khrCreated.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 4000,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(currencyMismatch.code, 'FAILED_RECORDED');
    assert.equal(currencyMismatch.creditsAdded, 0);
  });

  it('returns alreadyProcessed=true on duplicate settlement and does not spam duplicate alerts on owner status poll', async () => {
    const created = await createPendingPayment({
      userId: 'user-idem',
      amountUsd: 10,
      currency: 'USD',
      method: 'KHQR',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const first = await processVerifiedPaymentWebhook({
      tran_id: created.tran_id,
      status: 'paid',
      amount: 10,
      currency: 'USD',
    });
    assert.equal(first.code, 'CREDITED');
    assert.equal(first.alreadyProcessed, false);
    assert.equal(first.creditsAdded, 1000);

    // Owner status poll returns PAID & alreadyProcessed=true without creating a duplicate alert
    const poll = await getPaymentStatusForOwner({
      userId: 'user-idem',
      tranId: created.tran_id,
    });
    assert.equal(poll.status, 200);
    assert.equal(poll.paymentStatus, 'PAID');
    assert.equal(poll.alreadyProcessed, true);
    assert.equal(poll.creditsAdded, 0);
    assert.equal(getAdminPaymentsAndAlerts().summary.duplicateBlockedCount, 0);

    // Duplicate webhook callback blocks and logs webhook_duplicate alert
    const dup = await processVerifiedPaymentWebhook({
      tran_id: created.tran_id,
      status: 'paid',
      amount: 10,
      currency: 'USD',
    });
    assert.equal(dup.status, 200);
    assert.equal(dup.alreadyProcessed, true);
    assert.equal(dup.creditsAdded, 0);
    assert.equal(getWalletSummary({ userId: 'user-idem' }).credit, 1000);
    assert.equal(getAdminPaymentsAndAlerts().summary.duplicateBlockedCount, 1);
  });

  it('guards missing BAKONG_* vars when PAYMENT_GATEWAY_PROVIDER=bakong without falling back to PayWay or mock settlement', async () => {
    const saved = {
      PAYMENT_GATEWAY_PROVIDER: process.env.PAYMENT_GATEWAY_PROVIDER,
      PAYWAY_BASE_URL: process.env.PAYWAY_BASE_URL,
      PAYWAY_MERCHANT_ID: process.env.PAYWAY_MERCHANT_ID,
      PAYWAY_API_KEY: process.env.PAYWAY_API_KEY,
      BAKONG_ACCOUNT_ID: process.env.BAKONG_ACCOUNT_ID,
      BAKONG_API_TOKEN: process.env.BAKONG_API_TOKEN,
    };

    try {
      process.env.PAYMENT_GATEWAY_PROVIDER = 'bakong';
      process.env.PAYWAY_BASE_URL = 'https://checkout-sandbox.payway.com.kh';
      process.env.PAYWAY_MERCHANT_ID = 'test_merchant';
      process.env.PAYWAY_API_KEY = 'test_key';
      delete process.env.BAKONG_ACCOUNT_ID;
      delete process.env.BAKONG_API_TOKEN;

      const readiness = getGatewayReadiness();
      assert.equal(readiness.provider, 'bakong');
      assert.equal(readiness.configured, false);
      assert.deepEqual(readiness.missingEnvVars, ['BAKONG_ACCOUNT_ID', 'BAKONG_API_TOKEN']);
      assert.equal(isSandboxVerificationEnabled(), false);

      const created = await createPendingPayment({
        userId: 'user-bakong-missing',
        amountUsd: 5,
        currency: 'USD',
        method: 'KHQR',
      });
      assert.equal(created.ok, true);
      if (!created.ok) return;

      assert.equal(created.provider, 'bakong');
      assert.equal(created.gatewayConfigured, false);
      assert.deepEqual(created.missingEnvVars, ['BAKONG_ACCOUNT_ID', 'BAKONG_API_TOKEN']);
      assert.equal(created.qr_string, null);
      assert.equal(created.sandboxAvailable, false);

      const poll = await getPaymentStatusForOwner({
        userId: 'user-bakong-missing',
        tranId: created.tran_id,
      });
      assert.equal(poll.status, 200);
      assert.equal(poll.code, 'GATEWAY_NOT_CONFIGURED');
      assert.equal(poll.paymentStatus, 'PENDING');
      assert.equal(poll.creditsAdded, 0);
      assert.equal(getWalletSummary({ userId: 'user-bakong-missing' }).credit, 0);

      // Switching explicit provider to payway keeps PayWay sandbox vars intact and ready
      process.env.PAYMENT_GATEWAY_PROVIDER = 'payway';
      const paywayReadiness = getGatewayReadiness();
      assert.equal(paywayReadiness.provider, 'payway');
      assert.equal(paywayReadiness.configured, true);
      assert.deepEqual(paywayReadiness.missingEnvVars, []);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('builds exact ABA PayWay v1 24-field HMAC-SHA512 Base64 hash, Base64 return_url, and guards against /payments/purchase return URL', () => {
    const savedAppUrl = process.env.APP_URL;
    try {
      process.env.APP_URL = 'https://edu.example.com';

      // Rejects mistakenly pointing return_url to PayWay's purchase endpoint
      assert.equal(
        resolvePayWayReturnUrl('https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/purchase'),
        'https://edu.example.com/api/payments/payway/callback'
      );
      // Preserves valid merchant backend callback URL
      assert.equal(
        resolvePayWayReturnUrl('https://edu.example.com/api/payments/payway/callback'),
        'https://edu.example.com/api/payments/payway/callback'
      );

      const itemsBase64 = Buffer.from(
        JSON.stringify([{ name: 'EDU Credit Top-Up', quantity: 1, price: 5 }]),
        'utf8'
      ).toString('base64');
      const returnUrlPlain = 'https://edu.example.com/api/payments/payway/callback';
      const expectedReturnUrlB64 = Buffer.from(returnUrlPlain, 'utf8').toString('base64');

      const built = buildPayWayPurchasePayload({
        reqTime: '20261219120000',
        merchantId: 'ec123456',
        apiKey: 'sandbox-api-key',
        tranId: 'EDU5TEST001',
        amount: '5.00',
        itemsBase64,
        firstname: 'Sopheak',
        email: 'sopheak@example.com',
        paymentOption: 'abapay_khqr',
        returnUrlPlain,
        currency: 'USD',
        lifetimeMinutes: 10,
      });

      assert.equal(built.fields.return_url, expectedReturnUrlB64);
      assert.equal(built.fields.type, 'purchase');
      assert.equal(built.fields.payment_option, 'abapay_khqr');
      assert.equal(built.fields.amount, '5.00');
      assert.equal(built.fields.currency, 'USD');

      const expectedHashInput =
        `20261219120000ec123456EDU5TEST0015.00${itemsBase64}Sopheaksopheak@example.compurchaseabapay_khqr${expectedReturnUrlB64}USD10`;
      assert.equal(built.hashInput, expectedHashInput);
      assert.equal(built.hash, computePayWayHash(expectedHashInput, 'sandbox-api-key'));
    } finally {
      if (savedAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = savedAppUrl;
    }
  });
});
