import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  adminManageUserProAndCredits,
  changeUserPasswordInStore,
  consumeProToolAtomically,
  createPendingPayment,
  getAdminPaymentsAndAlerts,
  getAuthoritativeProPlanPriceUsd,
  getBankReceivingInfo,
  getPaymentStatusForOwner,
  getWalletSummary,
  isSandboxVerificationEnabled,
  listAdminUserWallets,
  markAdminAlertsRead,
  processVerifiedPaymentWebhook,
  recordUnmatchedPaymentReview,
  resetWalletStoreForTests,
  resolveServerToolEntitlement,
  setAdminCreditPerUsd,
  signWebhookPayload,
  updateBankReceivingInfo,
  updateAdminPaymentByAdmin,
  updateUserPreferences,
  verifyAndSettlePayment,
  verifyWebhookSignature,
  sendAdminUserNotification,
  getUserNotificationsForCaller,
  submitManualVerificationForOwner,
} from './walletStore.ts';
import {
  isWebhookBypassPath,
  resolveAllowedCorsOrigin,
  sanitizeClientError,
} from './security.ts';
import { handleStatelessPayWayWebhook } from './webhookService.ts';
import {
  buildPayWayPurchasePayload,
  computeCrc16Ccitt,
  computePayWayHash,
  formatPayWayReqTime,
  generateDynamicKhqr,
  getBakongDiagnostics,
  getGatewayReadiness,
  isValidBakongAccountId,
  normalizeBakongCurrency,
  parseEmvTlv,
  resolvePayWayReturnUrl,
} from './paymentGateway.ts';

describe('walletStore', () => {
  beforeEach(() => {
    resetWalletStoreForTests();
  });

  afterEach(() => {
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
    assert.equal(created.payment.credits, 200);
    assert.equal(created.credit, 0);

    const processed = await processVerifiedPaymentWebhook({
      unique_payment_id: created.payment.uniquePaymentId,
      status: 'paid',
      amount_usd: 10,
    });
    assert.equal(processed.ok, true);
    assert.equal(processed.code, 'CREDITED');
    assert.equal(processed.credit, 200);
    assert.equal(processed.balance, 10);

    const summary = getWalletSummary({ userId: 'user-1' });
    assert.equal(summary.credit, 200);
    assert.equal(summary.balance, 10);
    assert.equal(summary.totalTransactions, 1);
    assert.equal(summary.transactions[0]?.creditDelta, 200);

    const admin = getAdminPaymentsAndAlerts();
    assert.equal(admin.summary.totalRevenueUsd, 10);
    assert.equal(admin.summary.totalCreditsIssued, 200);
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
    assert.equal(first.credit, 100);

    const second = await processVerifiedPaymentWebhook({
      unique_payment_id: created.payment.uniquePaymentId,
      status: 'paid',
      amount_usd: 5,
    });
    assert.equal(second.code, 'DUPLICATE_BLOCKED');
    assert.equal(second.credit, 100);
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
    assert.equal(result.required, 1);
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
    // Drain from 20 credits to 1 credit by running 19 x 1-credit ($0.05) image calls
    for (let i = 0; i < 19; i++) {
      const okCall = await consumeProToolAtomically({ userId: 'user-race', toolSlug: 'ai-image-generator' });
      assert.equal(okCall.ok, true);
    }

    // Now only 1 credit remains; fire two concurrent 1-credit requests.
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

    const createdMs = 1797767000000;
    const expiresMs = createdMs + 10 * 60_000;
    const { qrString, qrMd5 } = generateDynamicKhqr({
      tranId: 'EDU2026TEST01',
      amount: 12.5,
      currency: 'USD',
      bakongAccountId: 'abaakhppxxx@abaa',
      accountInformation: '017958107',
      acquiringBank: 'ABA Bank',
      merchantName: 'SOPHEAK PHY',
      merchantCity: 'Phnom Penh',
      createdAtMs: createdMs,
      expiresAtMs: expiresMs,
    });
    assert.ok(qrString.startsWith('000201010212'));
    const top = parseEmvTlv(qrString);
    const tag29 = parseEmvTlv(top['29']);
    assert.equal(tag29['00'], 'abaakhppxxx@abaa');
    assert.equal(tag29['01'], '017958107');
    assert.equal(tag29['02'], 'ABA Bank');
    assert.equal(top['53'], '840');
    assert.equal(top['54'], '12.50');
    assert.equal(top['58'], 'KH');
    assert.equal(top['59'], 'SOPHEAK PHY');
    assert.equal(top['60'], 'Phnom Penh');
    const tag99 = parseEmvTlv(top['99']);
    assert.equal(tag99['00'], String(createdMs));
    assert.equal(tag99['01'], String(expiresMs));
    const bodyWithoutCrc = qrString.slice(0, -4);
    const embeddedCrc = qrString.slice(-4);
    assert.ok(bodyWithoutCrc.endsWith('6304'));
    assert.equal(embeddedCrc, computeCrc16Ccitt(bodyWithoutCrc));
    assert.match(qrMd5, /^[0-9a-f]{32}$/);

    // Verify KHR uses numeric currency code 116 and integer amount
    const khrQr = generateDynamicKhqr({
      tranId: 'EDU2026KHR01',
      amount: 4000,
      currency: 'KHR',
      bakongAccountId: 'abaakhppxxx@abaa',
    });
    const khrTop = parseEmvTlv(khrQr.qrString);
    assert.equal(khrTop['53'], '116');
    assert.equal(khrTop['54'], '4000');

    // Verify ASCII sanitization preserves clean prefix
    const nonAscii = generateDynamicKhqr({
      tranId: 'EDU2026TEST02',
      amount: 1,
      currency: 'USD',
      merchantName: 'EDUCATION ខ្មែរ',
    });
    assert.equal(parseEmvTlv(nonAscii.qrString)['59'], 'EDUCATION');

    // Verify currency code normalization (numeric & ISO)
    assert.equal(normalizeBakongCurrency('840'), 'USD');
    assert.equal(normalizeBakongCurrency('usd'), 'USD');
    assert.equal(normalizeBakongCurrency('116'), 'KHR');
    assert.equal(normalizeBakongCurrency('KHR'), 'KHR');

    // Verify production Bakong URL default and TLV-verified Tag 29/99 diagnostics
    const savedBase = process.env.BAKONG_BASE_URL;
    const savedSit = process.env.BAKONG_USE_SIT;
    try {
      delete process.env.BAKONG_BASE_URL;
      delete process.env.BAKONG_USE_SIT;
      const diag = getBakongDiagnostics();
      assert.equal(diag.environment, 'production');
      assert.equal(diag.baseUrlHost, 'api-bakong.nbc.gov.kh');
      assert.equal(diag.currency, 'USD');
      assert.equal(diag.currencyCode, '840');
      assert.equal(diag.sampleQrHasTag29Sub01, true);
      assert.equal(diag.sampleQrHasTag29Sub02, true);
      assert.equal(diag.sampleQrHasTag99, true);
    } finally {
      if (savedBase !== undefined) process.env.BAKONG_BASE_URL = savedBase;
      if (savedSit !== undefined) process.env.BAKONG_USE_SIT = savedSit;
    }

    // Rejects raw phone/bank account numbers without @bank suffix
    assert.equal(isValidBakongAccountId('017958107').valid, false);
    assert.equal(isValidBakongAccountId('bad id@abaa').valid, false);
    assert.equal(isValidBakongAccountId('abaakhppxxx@abaa').valid, true);
    assert.equal(isValidBakongAccountId('017958107@abaa').valid, true);
    assert.throws(() =>
      generateDynamicKhqr({
        tranId: 'EDU2026BAD',
        amount: 0.01,
        currency: 'USD',
        bakongAccountId: '017958107',
      })
    );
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

    // Underpayment keeps order pending/PARTIAL without crediting or unlocking
    const mismatch = await verifyAndSettlePayment({
      tranId: created.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 1,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(mismatch.code, 'PENDING');
    assert.equal(mismatch.diagnosticCode, 'UNDERPAYMENT');
    assert.equal(mismatch.paymentStatus, 'PARTIAL');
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
    assert.equal(first.creditsAdded, 200);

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
    assert.equal(getWalletSummary({ userId: 'user-idem' }).credit, 200);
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

  it('defaults receiving bank account number to 017958107, validates updates, and persists changes', async () => {
    const initial = getBankReceivingInfo();
    assert.equal(initial.accountNumber, '017958107');

    const bad = await updateBankReceivingInfo({ bankName: '', accountNumber: '12' });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.status, 400);

    const saved = await updateBankReceivingInfo({
      bankName: 'ABA Bank',
      accountNumber: '017958107',
      accountHolder: 'EDU Admin',
      bakongAccountId: 'edu@abaa',
      note: 'Include transaction ID',
    });
    assert.equal(saved.ok, true);
    if (!saved.ok) return;
    assert.equal(saved.bankInfo.accountNumber, '017958107');
    assert.equal(saved.bankInfo.accountHolder, 'EDU Admin');
    assert.equal(getBankReceivingInfo().bakongAccountId, 'edu@abaa');
  });

  it('allows creating QR payments for micro USD amounts like 0.01 and 0.1 while rejecting below 0.01 and exact cent mismatches', async () => {
    const tooSmall = await createPendingPayment({
      userId: 'user-micro',
      amountUsd: 0.009,
      method: 'KHQR',
    });
    assert.equal(tooSmall.ok, false);
    if (!tooSmall.ok) {
      assert.equal(tooSmall.status, 400);
      assert.equal(tooSmall.code, 'INVALID_AMOUNT');
    }

    const oneCent = await createPendingPayment({
      userId: 'user-micro',
      amountUsd: 0.01,
      method: 'KHQR',
    });
    assert.equal(oneCent.ok, true);
    if (!oneCent.ok) return;
    assert.equal(oneCent.payment.amountUsd, 0.01);
    assert.equal(oneCent.payment.credits, 1);

    const tenCents = await createPendingPayment({
      userId: 'user-micro',
      amountUsd: 0.1,
      method: 'KHQR',
    });
    assert.equal(tenCents.ok, true);
    if (!tenCents.ok) return;
    assert.equal(tenCents.payment.amountUsd, 0.1);
    assert.equal(tenCents.payment.credits, 2);

    // Ensure a $0.02 paid amount on a $0.01 order flags OVERPAYMENT_REVIEW without crediting
    const mismatch = await verifyAndSettlePayment({
      tranId: oneCent.payment.uniquePaymentId,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 0.02,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(mismatch.code, 'PENDING');
    assert.equal(mismatch.diagnosticCode, 'OVERPAYMENT_REVIEW');
    assert.equal(mismatch.paymentStatus, 'UNDER_REVIEW');
    assert.equal(mismatch.requiresAdminReview, true);
    assert.equal(mismatch.creditsAdded, 0);

    // Ensure an exact $0.10 payment settles and issues exactly 2 credits ($0.10 * 20 Credits/$1)
    const settled = await verifyAndSettlePayment({
      tranId: tenCents.payment.uniquePaymentId,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 0.1,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(settled.ok, true);
    assert.equal(settled.paymentStatus, 'PAID');
    assert.equal(settled.creditsAdded, 2);
  });

  it('routes PayWay confirmations through signature check + checkPayWayTransaction, Bakong through checkBakongTransactionByMd5, and logs webhook_duplicate on 23505/ALREADY_PAID', async () => {
    const { handleStatelessPayWayWebhook, handleStatelessBakongWebhook } = await import('./webhookService.ts');
    const savedEnv = {
      PAYMENT_GATEWAY_PROVIDER: process.env.PAYMENT_GATEWAY_PROVIDER,
      PAYWAY_MERCHANT_ID: process.env.PAYWAY_MERCHANT_ID,
      PAYWAY_API_KEY: process.env.PAYWAY_API_KEY,
      PAYWAY_BASE_URL: process.env.PAYWAY_BASE_URL,
      BAKONG_ACCOUNT_ID: process.env.BAKONG_ACCOUNT_ID,
      BAKONG_API_TOKEN: process.env.BAKONG_API_TOKEN,
      BAKONG_BASE_URL: process.env.BAKONG_BASE_URL,
      PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
      SUPABASE_URL: process.env.SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    };
    const origFetch = globalThis.fetch;

    try {
      const savedPayments: Array<Record<string, unknown>> = [];
      const webhookLogs: Array<Record<string, unknown>> = [];
      let paywayCheckCalls = 0;
      let bakongCheckCalls = 0;
      let settleRpcCalls = 0;
      let settleMode: 'credit' | 'already_paid' | '23505' = 'credit';

      process.env.PAYMENT_WEBHOOK_SECRET = 'test-webhook-secret-123456';
      process.env.SUPABASE_URL = 'https://mock-supabase.local';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';

      globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
        const target = String(url);
        if (target.includes('/rest/v1/payments?on_conflict=')) {
          const rows = JSON.parse(String(init?.body || '[]')) as Array<Record<string, unknown>>;
          savedPayments.push(...rows);
          return new Response('', { status: 201 });
        }
        if (target.includes('/rest/v1/payment_webhook_logs')) {
          webhookLogs.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
          return new Response('', { status: 201 });
        }
        if (target.includes('/rest/v1/admin_alerts')) {
          return new Response('', { status: 201 });
        }
        if (target.includes('/rest/v1/profiles?')) {
          return new Response(JSON.stringify([{ credit: 100, balance: 5 }]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (target.includes('/rest/v1/rpc/credit_once')) {
          return new Response(
            JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.credit_once' }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (target.includes('/rest/v1/rpc/settle_payment_atomic')) {
          settleRpcCalls += 1;
          if (settleMode === '23505') {
            return new Response(
              JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint' }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (settleMode === 'already_paid') {
            return new Response(
              JSON.stringify({ ok: false, code: 'ALREADY_PAID', message: 'ALREADY_PAID', credit: 100, balance: 5 }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({
              ok: true,
              alreadyProcessed: false,
              code: 'CREDITED',
              paymentStatus: 'PAID',
              credit: 100,
              balance: 5,
              creditsAdded: 100,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (target.includes('/api/payment-gateway/v1/payments/purchase')) {
          return new Response(JSON.stringify({ status: { code: '00' }, qrString: '000201010212PAYWAYQR' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (target.includes('/api/payment-gateway/v1/payments/check-transaction-2')) {
          paywayCheckCalls += 1;
          return new Response(
            JSON.stringify({
              data: {
                payment_status: 'APPROVED',
                payment_status_code: 0,
                total_amount: 5,
                payment_currency: 'USD',
                apv: 'APV12345',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (target.includes('/v1/check_transaction_by_md5')) {
          bakongCheckCalls += 1;
          return new Response(
            JSON.stringify({
              responseCode: 0,
              data: {
                hash: 'bakong_tx_hash_001',
                amount: 5,
                currency: 'USD',
                toAccountId: 'edu_merchant@abaa',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (target.includes('/rest/v1/payments?')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      // 1. PayWay flow: pending save + bad signature blocked + valid sig still verifies via checkPayWayTransaction
      process.env.PAYMENT_GATEWAY_PROVIDER = 'payway';
      process.env.PAYWAY_MERCHANT_ID = 'test_merchant';
      process.env.PAYWAY_API_KEY = 'test_api_key';
      process.env.PAYWAY_BASE_URL = 'https://checkout-sandbox.payway.com.kh';
      delete process.env.BAKONG_ACCOUNT_ID;
      delete process.env.BAKONG_API_TOKEN;

      const pwCreated = await createPendingPayment({ userId: 'u-pw', amountUsd: 5, currency: 'USD', method: 'ABA Pay' });
      assert.equal(pwCreated.ok, true);
      if (!pwCreated.ok) return;
      assert.equal(savedPayments[0]?.provider, 'payway');
      assert.equal(savedPayments[0]?.tran_id, pwCreated.tran_id);
      assert.equal(savedPayments[0]?.amount_usd, 5);
      assert.equal(savedPayments[0]?.credits, 100);

      const pwBody = JSON.stringify({ tran_id: pwCreated.tran_id, status: 'paid' });
      const badSigRes = await handleStatelessPayWayWebhook({
        headers: { 'x-webhook-signature': '0'.repeat(64) },
        body: { tran_id: pwCreated.tran_id, status: 'paid' },
        query: {},
        rawBody: Buffer.from(pwBody),
      });
      assert.equal(badSigRes.status, 401);
      assert.equal(paywayCheckCalls, 0);

      const goodSig = signWebhookPayload(pwBody);
      settleMode = '23505';
      const pwDupRes = await handleStatelessPayWayWebhook({
        headers: { 'x-webhook-signature': goodSig },
        body: { tran_id: pwCreated.tran_id, status: 'paid' },
        query: {},
        rawBody: Buffer.from(pwBody),
      });
      assert.equal(paywayCheckCalls, 1);
      assert.equal(settleRpcCalls, 1);
      assert.equal(pwDupRes.status, 200);
      assert.equal(pwDupRes.body.creditsAdded, 0);
      assert.equal(pwDupRes.body.alreadyProcessed, true);
      assert.equal(webhookLogs.at(-1)?.outcome, 'webhook_duplicate');

      // 2. Bakong flow: pending save includes qr_md5, rejects mismatched qr_md5, checks by md5, handles ALREADY_PAID
      process.env.PAYMENT_GATEWAY_PROVIDER = 'bakong';
      process.env.BAKONG_ACCOUNT_ID = 'edu_merchant@abaa';
      process.env.BAKONG_API_TOKEN = 'bakong-test-token';
      process.env.BAKONG_BASE_URL = 'https://api-bakong.nbc.gov.kh';
      delete process.env.PAYWAY_MERCHANT_ID;
      delete process.env.PAYWAY_API_KEY;

      const bkCreated = await createPendingPayment({ userId: 'u-bk', amountUsd: 5, currency: 'USD', method: 'KHQR' });
      assert.equal(bkCreated.ok, true);
      if (!bkCreated.ok) return;
      assert.equal(savedPayments.at(-1)?.provider, 'bakong');
      assert.equal(savedPayments.at(-1)?.tran_id, bkCreated.tran_id);
      assert.match(String(savedPayments.at(-1)?.qr_md5 || ''), /^[0-9a-f]{32}$/);
      assert.equal(savedPayments.at(-1)?.amount_usd, 5);
      assert.equal(savedPayments.at(-1)?.credits, 100);

      const mismatchMd5Res = await handleStatelessBakongWebhook({
        headers: {},
        body: { tran_id: bkCreated.tran_id, qr_md5: 'f'.repeat(32) },
        query: {},
      });
      assert.equal(mismatchMd5Res.status, 400);
      assert.equal(bakongCheckCalls, 0);

      settleMode = 'already_paid';
      const bkDupRes = await handleStatelessBakongWebhook({
        headers: {},
        body: { tran_id: bkCreated.tran_id, qr_md5: bkCreated.qr_md5 },
        query: {},
      });
      assert.equal(bakongCheckCalls, 1);
      assert.equal(settleRpcCalls, 2);
      assert.equal(bkDupRes.status, 200);
      assert.equal(bkDupRes.body.creditsAdded, 0);
      assert.equal(bkDupRes.body.alreadyProcessed, true);
      assert.equal(webhookLogs.at(-1)?.outcome, 'webhook_duplicate');
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('prevents false PayWay PAID on null/empty status codes, rejects non-2xx gateway responses, and extracts nested webhook fields', async () => {
    const { checkPayWayTransaction } = await import('./paymentGateway.ts');
    const { extractQrMd5FromWebhookPayload, extractTranIdFromWebhookPayload } = await import('./webhookService.ts');
    const savedEnv = {
      PAYWAY_MERCHANT_ID: process.env.PAYWAY_MERCHANT_ID,
      PAYWAY_API_KEY: process.env.PAYWAY_API_KEY,
      PAYWAY_BASE_URL: process.env.PAYWAY_BASE_URL,
    };
    const origFetch = globalThis.fetch;

    try {
      process.env.PAYWAY_MERCHANT_ID = 'test_merchant';
      process.env.PAYWAY_API_KEY = 'test_api_key';
      process.env.PAYWAY_BASE_URL = 'https://checkout-sandbox.payway.com.kh';

      // null or "" payment_status_code must NOT coerce to 0 (PAID)
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ data: { payment_status: 'PENDING', payment_status_code: null, total_amount: '' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      const pendingRes = await checkPayWayTransaction('EDUTESTNULLCODE');
      assert.equal(pendingRes.verified, true);
      assert.equal(pendingRes.status, 'PENDING');
      assert.equal(pendingRes.amount, null);

      // non-2xx JSON response must return verified: false
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ status: { code: '01', message: 'Invalid hash' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      const errorRes = await checkPayWayTransaction('EDUTESTHTTP401');
      assert.equal(errorRes.verified, false);
      assert.equal(errorRes.status, 'PENDING');
      assert.match(String(errorRes.error || ''), /Invalid hash/i);

      // alternate PAID status with amount/currency fallback should verify as PAID
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ data: { payment_status: 'PAID', amount: '10.00', currency: '840', apv: 'APV999' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      const paidRes = await checkPayWayTransaction('EDUTESTPAIDALT');
      assert.equal(paidRes.verified, true);
      assert.equal(paidRes.status, 'PAID');
      assert.equal(paidRes.amount, 10);
      assert.equal(paidRes.currency, 'USD');

      // nested webhook field extraction
      assert.equal(
        extractTranIdFromWebhookPayload({ data: { transaction_id: 'EDUNESTED123' } }, {}),
        'EDUNESTED123'
      );
      assert.equal(
        extractQrMd5FromWebhookPayload({ data: { md5_hash: 'a'.repeat(32) } }, {}),
        'a'.repeat(32)
      );
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('normalizes Bakong MD5, handles 429/500 errors, distinguishes BAKONG_NOT_FOUND vs RECORD_NOT_FOUND, and fails fast when Supabase refuses payment save', async () => {
    const { checkBakongTransactionByMd5 } = await import('./paymentGateway.ts');
    const savedEnv = {
      PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
      BAKONG_ACCOUNT_ID: process.env.BAKONG_ACCOUNT_ID,
      BAKONG_API_TOKEN: process.env.BAKONG_API_TOKEN,
      BAKONG_BASE_URL: process.env.BAKONG_BASE_URL,
      SUPABASE_URL: process.env.SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    };
    const origFetch = globalThis.fetch;

    try {
      process.env.PAYMENT_PROVIDER = 'bakong';
      process.env.BAKONG_ACCOUNT_ID = 'abaakhppxxx@abaa';
      process.env.BAKONG_API_TOKEN = 'test-bakong-token';
      process.env.BAKONG_BASE_URL = 'https://api-bakong.nbc.gov.kh';
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;

      // Invalid MD5 rejected before calling Bakong
      const badMd5 = await checkBakongTransactionByMd5('not-an-md5');
      assert.equal(badMd5.verified, false);
      assert.match(String(badMd5.error || ''), /32 hex/i);

      // Uppercase MD5 is lowercased before sending, and responseCode 1 preserves errorCode/gatewayMessage
      let sentBody: { md5?: string } | null = null;
      const upperMd5 = 'ABCDEF0123456789ABCDEF0123456789';
      globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        sentBody = init?.body ? JSON.parse(String(init.body)) : null;
        return new Response(
          JSON.stringify({
            responseCode: 1,
            errorCode: 1,
            responseMessage: 'Transaction could not be found. Please check and try again.',
            data: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const nf = await checkBakongTransactionByMd5(upperMd5);
      assert.equal(sentBody?.md5, upperMd5.toLowerCase());
      assert.equal(nf.verified, true);
      assert.equal(nf.status, 'PENDING');
      assert.equal(nf.notFound, true);
      assert.equal(nf.errorCode, 1);
      assert.match(String(nf.gatewayMessage || ''), /could not be found/i);

      // HTTP 429 JSON response returns verified: false with rate limit message
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ responseMessage: 'Too Many Requests' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const limited = await checkBakongTransactionByMd5(upperMd5);
      assert.equal(limited.verified, false);
      assert.match(String(limited.error || ''), /429/i);

      // HTTP 500 JSON response returns verified: false
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ responseMessage: 'Upstream error' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const srvErr = await checkBakongTransactionByMd5(upperMd5);
      assert.equal(srvErr.verified, false);
      assert.match(String(srvErr.error || ''), /500/i);

      // Missing DB record returns RECORD_NOT_FOUND
      const missingRec = await verifyAndSettlePayment({ tranId: 'EDUMISSING99999' });
      assert.equal(missingRec.code, 'PAYMENT_NOT_FOUND');
      assert.equal(missingRec.diagnosticCode, 'RECORD_NOT_FOUND');

      // Bakong errorCode 1 on a stored payment returns BAKONG_NOT_FOUND with message + generic ABA handle hint
      const created = await createPendingPayment({
        userId: 'u-bk-diag',
        amountUsd: 1,
        currency: 'USD',
        method: 'KHQR',
      });
      assert.equal(created.ok, true);
      if (!created.ok) return;

      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            responseCode: 1,
            errorCode: 1,
            responseMessage: 'Transaction could not be found.',
            data: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const bkStatus = await verifyAndSettlePayment({
        tranId: created.tran_id,
        md5: created.qr_md5?.toUpperCase(),
      });
      assert.equal(bkStatus.diagnosticCode, 'BAKONG_NOT_FOUND');
      assert.match(bkStatus.message, /errorCode 1/i);
      assert.match(bkStatus.message, /abaakhppxxx@abaa/i);

      // Supabase configured + HTTP 400 on /rest/v1/payments retries minimal payload and degrades gracefully locally (never blocks checkout with 500/503)
      process.env.SUPABASE_URL = 'https://mock-proj.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
      let paymentMirrorCalls = 0;
      globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes('/rest/v1/payments')) {
          paymentMirrorCalls += 1;
        }
        return new Response(
          JSON.stringify({ code: 'PGRST204', message: "Could not find the 'qr_md5' column of 'payments'" }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const resilientCreate = await createPendingPayment({
        userId: 'u-db-fail',
        amountUsd: 1,
        currency: 'USD',
        method: 'KHQR',
      });
      assert.equal(paymentMirrorCalls, 2); // Full schema attempt + minimal schema retry
      assert.equal(resilientCreate.ok, true);
      if (resilientCreate.ok) {
        assert.equal(resilientCreate.status, 'PENDING');
      }
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('allows admin to manage Pro & credits by email, merges email pre-credits on sign-in, and records KHQR billingCycle', async () => {
    // 1. Pre-credit by email before user record exists in wallet ledger
    const preGrant = await adminManageUserProAndCredits({
      email: 'ProStudent@Example.com',
      creditMode: 'add',
      creditAmount: 180,
      proDuration: '1m',
      note: 'KHQR $9 Pro top-up',
    });
    assert.equal(preGrant.ok, true);
    if (!preGrant.ok) return;
    assert.equal(preGrant.creditPerUsd, 20);
    assert.equal(preGrant.creditDelta, 180);
    assert.equal(preGrant.user.credit, 180);
    assert.equal(preGrant.user.balance, 9);
    assert.equal(preGrant.user.plan, 'pro');
    assert.equal(preGrant.transaction?.type, 'admin_adjust');

    // 2. When that email authenticates with a real userId, pre-seeded credits and Pro plan merge cleanly
    const mergedSummary = getWalletSummary({
      userId: 'user-real-99',
      email: 'prostudent@example.com',
      accountName: 'Pro Student',
    });
    assert.equal(mergedSummary.credit, 180);
    assert.equal(mergedSummary.balance, 9);
    assert.equal(mergedSummary.user.plan, 'pro');
    assert.ok(mergedSummary.user.proExpiresAt);
    assert.equal(mergedSummary.transactions.length, 1);

    // 3. Admin sets exact credits and deducts without going negative, preserving Pro plan
    const setRes = await adminManageUserProAndCredits({
      email: 'prostudent@example.com',
      creditMode: 'set',
      creditAmount: 20,
    });
    assert.equal(setRes.ok, true);
    if (!setRes.ok) return;
    assert.equal(setRes.user.credit, 20);
    assert.equal(setRes.user.balance, 1);
    assert.equal(setRes.user.plan, 'pro');

    const deductRes = await adminManageUserProAndCredits({
      email: 'prostudent@example.com',
      creditMode: 'add',
      creditAmount: -999,
    });
    assert.equal(deductRes.ok, true);
    if (!deductRes.ok) return;
    assert.equal(deductRes.user.credit, 0);
    assert.equal(deductRes.user.balance, 0);
    assert.equal(deductRes.user.plan, 'pro');

    const listed = await listAdminUserWallets();
    assert.equal(listed.ok, true);
    assert.equal(listed.creditPerUsd, 20);
    assert.ok(
      listed.users.some(
        (u) => u.userId === 'user-real-99' && u.email === 'prostudent@example.com' && u.plan === 'pro'
      )
    );

    // 4. Pro checkout KHQR payment preserves planBillingCycle and sets Pro on a fresh user
    const proPay = await createPendingPayment({
      userId: 'user-khqr-pro-1',
      amountUsd: 9,
      method: 'KHQR',
      billingCycle: '1m',
      email: 'khqrpro@example.com',
    });
    assert.equal(proPay.ok, true);
    if (!proPay.ok) return;
    assert.equal(proPay.payment.credits, 180);

    const settled = await verifyAndSettlePayment({
      tranId: proPay.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 9,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(settled.ok, true);
    assert.equal(settled.paymentStatus, 'PAID');
    assert.equal(settled.creditsAdded, 180);

    const khqrProSummary = getWalletSummary({
      userId: 'user-khqr-pro-1',
      email: 'khqrpro@example.com',
    });
    assert.equal(khqrProSummary.user.plan, 'pro');
    assert.ok(khqrProSummary.user.proExpiresAt);
  });

  it('supports promo/VIP credits via preserveUsd without raising USD balance and editable credit rate with default 20', async () => {
    const {
      getCreditPerUsd,
      getDefaultCreditPerUsd,
      setAdminCreditPerUsd,
      consumeProToolAtomically,
    } = await import('./walletStore.ts');

    // System baseline stays 20 Credits per $1
    assert.equal(getDefaultCreditPerUsd(), 20);
    assert.equal(getCreditPerUsd(), 20);

    // Grant $1.00 = 20 Credits normally, then grant +20 VIP bonus credits WITHOUT raising USD balance
    await adminManageUserProAndCredits({
      userId: 'user-vip-promo',
      email: 'vip@example.com',
      creditMode: 'set',
      creditAmount: 20,
    });
    const bonusGrant = await adminManageUserProAndCredits({
      userId: 'user-vip-promo',
      email: 'vip@example.com',
      creditMode: 'add',
      creditAmount: 20,
      preserveUsd: true,
    });
    assert.equal(bonusGrant.ok, true);
    if (!bonusGrant.ok) return;
    assert.equal(bonusGrant.user.credit, 40);
    assert.equal(bonusGrant.user.balance, 1);
    assert.equal(bonusGrant.transaction?.amountUsd, 0);

    // Spending 1 Credit (39 remaining) must NOT jump USD balance from $1.00 to $1.95
    const afterOneUse = await consumeProToolAtomically({
      userId: 'user-vip-promo',
      toolSlug: 'ai-image-generator',
    });
    assert.equal(afterOneUse.ok, true);
    if (!afterOneUse.ok) return;
    assert.equal(afterOneUse.credit, 39);
    assert.equal(afterOneUse.balance, 1);

    // Admin temporarily switches promo rate to 30 Credits per $1, then 40, then resets to system default 20
    const rate30 = await setAdminCreditPerUsd(30);
    assert.equal(rate30.ok, true);
    if (!rate30.ok) return;
    assert.equal(rate30.creditPerUsd, 30);
    assert.equal(rate30.defaultCreditPerUsd, 20);
    assert.equal(rate30.isCustomRate, true);

    const promoPay = await createPendingPayment({
      userId: 'user-promo-rate-30',
      amountUsd: 1,
      method: 'KHQR',
      email: 'promo30@example.com',
    });
    assert.equal(promoPay.ok, true);
    if (!promoPay.ok) return;
    assert.equal(promoPay.payment.credits, 30);

    const promoSettled = await verifyAndSettlePayment({
      tranId: promoPay.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 1,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(promoSettled.ok, true);
    assert.equal(promoSettled.credit, 30);
    assert.equal(promoSettled.balance, 1);

    const resetRes = await setAdminCreditPerUsd(null);
    assert.equal(resetRes.ok, true);
    if (!resetRes.ok) return;
    assert.equal(resetRes.creditPerUsd, 20);
    assert.equal(resetRes.isCustomRate, false);
  });

  it('validates USD plan catalog amounts and handles underpayment, overpayment, and unmatched payments safely', async () => {
    assert.equal(await getAuthoritativeProPlanPriceUsd('1m'), 9);
    assert.equal(await getAuthoritativeProPlanPriceUsd('1y'), 79);

    // 1. Reject tampered low amount for Pro 1m plan
    const tampered = await createPendingPayment({
      userId: 'user-tamper-1',
      amountUsd: 1,
      method: 'KHQR',
      billingCycle: '1m',
    });
    assert.equal(tampered.ok, false);
    if (!tampered.ok) {
      assert.equal(tampered.status, 400);
      assert.equal(tampered.code, 'INVALID_PLAN_AMOUNT');
    }

    // 2. Underpayment keeps order pending, does not unlock Pro or credit wallet, and creates admin alert
    const proOrder = await createPendingPayment({
      userId: 'user-edge-1',
      amountUsd: 9,
      method: 'KHQR',
      billingCycle: '1m',
      email: 'edge@example.com',
    });
    assert.equal(proOrder.ok, true);
    if (!proOrder.ok) return;

    const under = await verifyAndSettlePayment({
      tranId: proOrder.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 5,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(under.ok, true);
    assert.equal(under.paymentStatus, 'PARTIAL');
    assert.equal(under.diagnosticCode, 'UNDERPAYMENT');
    assert.equal(under.isPartial, true);
    assert.equal(under.paidAmountUsd, 5);
    assert.equal(under.expectedAmountUsd, 9);
    assert.equal(under.remainingAmountUsd, 4);
    assert.equal(under.creditsAdded, 0);

    const summaryAfterUnder = getWalletSummary({ userId: 'user-edge-1' });
    assert.equal(summaryAfterUnder.credit, 0);
    assert.notEqual(summaryAfterUnder.user.plan, 'pro');

    // 3. Overpayment flags payment UNDER_REVIEW without auto-unlocking or dropping payment
    const proYearOrder = await createPendingPayment({
      userId: 'user-edge-2',
      amountUsd: 79,
      method: 'ABA Pay',
      billingCycle: '1y',
      email: 'over@example.com',
    });
    assert.equal(proYearOrder.ok, true);
    if (!proYearOrder.ok) return;

    const over = await verifyAndSettlePayment({
      tranId: proYearOrder.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 95,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(over.ok, true);
    assert.equal(over.paymentStatus, 'UNDER_REVIEW');
    assert.equal(over.diagnosticCode, 'OVERPAYMENT_REVIEW');
    assert.equal(over.requiresAdminReview, true);
    assert.equal(over.paidAmountUsd, 95);
    assert.equal(over.expectedAmountUsd, 79);
    assert.equal(over.excessAmountUsd, 16);
    assert.equal(over.creditsAdded, 0);

    // 4. Unmatched verified webhook returns 202 UNMATCHED_PAYMENT and logs an admin review alert
    const prevWebhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = 'test-webhook-secret-unmatched-99';
    try {
      const unmatchedPayload = {
        orderId: 'ORD-UNMATCHED-777',
        status: 'paid',
        amount_usd: 9,
        currency: 'USD',
      };
      const rawUnmatched = JSON.stringify(unmatchedPayload);
      const sig = signWebhookPayload(rawUnmatched);
      const unmatchedRes = await handleStatelessPayWayWebhook({
        provider: 'payway',
        headers: { 'x-webhook-signature': sig },
        body: unmatchedPayload,
        query: {},
        rawBody: Buffer.from(rawUnmatched, 'utf8'),
      });
      assert.equal(unmatchedRes.status, 202);
      assert.equal(unmatchedRes.body.code, 'UNMATCHED_PAYMENT');
      assert.equal(unmatchedRes.body.paymentStatus, 'UNDER_REVIEW');
      assert.equal(unmatchedRes.body.requiresAdminReview, true);
    } finally {
      if (prevWebhookSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
      else process.env.PAYMENT_WEBHOOK_SECRET = prevWebhookSecret;
    }

    const manualUnmatchedAlert = await recordUnmatchedPaymentReview({
      provider: 'wing',
      tranId: 'WING-UNMATCHED-101',
      amount: 12,
      currency: 'USD',
      gatewayRef: 'WG-REF-101',
    });
    assert.ok(manualUnmatchedAlert.message.includes('[UNMATCHED_PAYMENT]'));

    const adminState = getAdminPaymentsAndAlerts();
    assert.ok(adminState.alerts.some((a) => a.message.includes('[UNDERPAYMENT]')));
    assert.ok(adminState.alerts.some((a) => a.message.includes('[OVERPAYMENT_REVIEW]')));
    assert.ok(adminState.alerts.some((a) => a.message.includes('[UNMATCHED_PAYMENT]')));
  });

  it('records adminId audit logs, enforces Pro tool entitlement, and hardens CORS/webhook bypass/errors', async () => {
    const grant = await adminManageUserProAndCredits({
      adminId: 'admin-super-1',
      email: 'audituser@example.com',
      creditMode: 'add',
      creditAmount: 180,
      proDuration: '1m',
      note: 'Manual KHQR bank slip verified',
    });
    assert.equal(grant.ok, true);
    if (!grant.ok) return;
    assert.equal(grant.auditLog?.adminId, 'admin-super-1');
    assert.equal(grant.auditLog?.plan, 'pro');
    assert.equal(grant.auditLog?.creditDelta, 180);

    // Free tools remain accessible without login; Pro tools require auth + Pro/credits/admin
    const freeChat = await resolveServerToolEntitlement({
      slug: 'ai-chat',
      userId: null,
      role: null,
      profile: null,
    });
    assert.equal(freeChat.entitled, true);

    const anonImage = await resolveServerToolEntitlement({
      slug: 'ai-image-generator',
      userId: null,
      role: null,
      profile: null,
    });
    assert.equal(anonImage.entitled, false);
    if (!anonImage.entitled) assert.equal(anonImage.status, 401);

    const freeUserImage = await resolveServerToolEntitlement({
      slug: 'ai-image-generator',
      userId: 'free-user-no-credits',
      role: 'user',
      profile: { plan: 'free' },
    });
    assert.equal(freeUserImage.entitled, false);
    if (!freeUserImage.entitled) assert.equal(freeUserImage.status, 403);

    const proUserImage = await resolveServerToolEntitlement({
      slug: 'ai-image-generator',
      userId: 'pro-user-1',
      role: 'user',
      profile: { plan: 'pro', pro_expires_at: null },
    });
    assert.equal(proUserImage.entitled, true);

    // CORS allowlist & webhook rate-limit bypass & error sanitization
    assert.equal(resolveAllowedCorsOrigin('https://edusup.vercel.app'), 'https://edusup.vercel.app');
    assert.equal(
      resolveAllowedCorsOrigin('https://edu-student-8acd.vercel.app'),
      'https://edu-student-8acd.vercel.app'
    );
    assert.equal(resolveAllowedCorsOrigin('https://evil.example.com'), null);

    assert.equal(isWebhookBypassPath('/api/payments/webhook'), true);
    assert.equal(isWebhookBypassPath('/api/payments/payway/callback'), true);
    assert.equal(isWebhookBypassPath('/api/wallet/balance'), false);

    assert.equal(
      sanitizeClientError(new Error('SQLSTATE 42P01 relation "profiles" failed at /app/server/x.ts')),
      'An unexpected server error occurred.'
    );
    assert.equal(
      sanitizeClientError(new Error('Please wait before retrying.')),
      'Please wait before retrying.'
    );
  });

  it('edits admin payments with atomic credit delta clamping and tracks buyer and admin emails in Bot notifications', async () => {
    await setAdminCreditPerUsd(null);
    try {
      const created = await createPendingPayment({
        userId: 'user-edit-1',
        amountUsd: 10,
        currency: 'USD',
        method: 'KHQR',
        email: 'student.edit@example.com',
        accountName: 'Student Edit',
      });
      assert.equal(created.ok, true);
      if (!created.ok) return;

      const settled = await verifyAndSettlePayment({
        tranId: created.tran_id,
        trustedWebhookStatus: 'paid',
        trustedWebhookAmount: 10,
        trustedWebhookCurrency: 'USD',
        allowGatewayQuery: false,
      });
      assert.equal(settled.ok, true);
      assert.equal(getWalletSummary({ userId: 'user-edit-1' }).user.credit, 200);

      // Increase paid credits from 200 -> 300 (+100 delta)
      const editedUp = await updateAdminPaymentByAdmin({
        tranId: created.tran_id,
        actor: 'admin@edutech.kh',
        amountUsd: 15,
        credits: 300,
        notes: 'Bonus topup adjustment',
      });
      assert.equal(editedUp.ok, true);
      if (!editedUp.ok) return;
      assert.equal(editedUp.creditDeltaApplied, 100);
      assert.equal(editedUp.userCredit, 300);

      // Marking paid -> pending reverses credited balance cleanly, clamped at >= 0
      const editedDown = await updateAdminPaymentByAdmin({
        tranId: created.tran_id,
        actor: 'admin@edutech.kh',
        status: 'pending',
      });
      assert.equal(editedDown.ok, true);
      if (!editedDown.ok) return;
      assert.equal(editedDown.creditDeltaApplied, -300);
      assert.equal(editedDown.userCredit, 0);

      // Admin Bot notification attaches both buyer userEmail and admin senderEmail
      const sent = await sendAdminUserNotification({
        userId: 'user-edit-1',
        userEmail: 'student.edit@example.com',
        tranId: created.tran_id,
        status: 'info',
        amountUsd: 15,
        credits: 300,
        message: 'Please recheck your KHQR receipt.',
        actor: 'admin@edutech.kh',
      });
      assert.equal(sent.ok, true);
      if (!sent.ok) return;
      assert.equal(sent.notification.userEmail, 'student.edit@example.com');
      assert.equal(sent.notification.senderEmail, 'admin@edutech.kh');

      const inbox = getUserNotificationsForCaller({
        userId: 'user-edit-1',
        email: 'student.edit@example.com',
      });
      assert.equal(inbox.notifications.some((n) => n.id === sent.notification.id), true);

      // Manual verification submission succeeds cleanly even if onCaseCreated throws
      const created2 = await createPendingPayment({
        userId: 'user-edit-1',
        amountUsd: 5,
        currency: 'USD',
        method: 'KHQR',
        email: 'student.edit@example.com',
      });
      assert.equal(created2.ok, true);
      if (!created2.ok) return;

      const manualRes = await submitManualVerificationForOwner({
        userId: 'user-edit-1',
        tranId: created2.tran_id,
        referenceCode: 'ABA-REF-777',
        onCaseCreated: () => {
          throw new Error('Telegram network down');
        },
      });
      assert.equal(manualRes.ok, true);
      assert.equal(manualRes.canonicalStatus, 'VERIFYING_MANUAL');
    } finally {
      await setAdminCreditPerUsd(null);
    }
  });
});
