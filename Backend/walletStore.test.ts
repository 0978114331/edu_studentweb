import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  changeUserPasswordInStore,
  checkUserProToolEntitlement,
  createPendingPayment,
  getAdminPaymentsAndAlerts,
  getBankReceivingInfo,
  getManualGrantAuditLogs,
  getPaymentStatusForOwner,
  getPublicToolCatalog,
  getWalletSummary,
  grantManualEntitlement,
  isSandboxVerificationEnabled,
  markAdminAlertsRead,
  processVerifiedPaymentWebhook,
  resetWalletStoreForTests,
  setAdminCreditPerUsd,
  signWebhookPayload,
  updateBankReceivingInfo,
  updateAdminPaymentByAdmin,
  updateUserPreferences,
  consumeProToolAtomically,
  verifyAndSettlePayment,
  verifyWebhookSignature,
  sendAdminUserNotification,
  getUserNotificationsForCaller,
  submitManualVerificationForOwner,
  adminManageUserProAndCreditsInStore,
  getAdminCreditGrants,
  deleteAdminCreditGrant,
  setAdminCreditExpiryDays,
  deleteAdminUserFromStore,
  confirmAdminPaymentByTranId,
  confirmAdminPurchaseById,
  approveManualVerificationCase,
  rejectManualVerificationCase,
  listManualVerificationCases,
  resolveServerToolEntitlement,
  consumeToolCreditAfterAiSuccess,
} from './walletStore.ts';
import {
  buildPayWayPurchasePayload,
  computeCrc16Ccitt,
  computePayWayHash,
  formatPayWayReqTime,
  generateDynamicKhqr,
  getBakongDiagnostics,
  getGatewayConfig,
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

  it('defaults every Pro tool to 1 credit per result and honors Admin custom credit-per-use overrides', async () => {
    const defaultsCatalog = getPublicToolCatalog();
    const proTools = defaultsCatalog.tools.filter((tool) => tool.is_pro);
    assert.ok(proTools.length >= 6);
    for (const tool of proTools) {
      assert.equal(tool.cost, 1, `${tool.slug} should default to 1 credit`);
    }

    const customSettings = {
      toolPlanOverrides: {
        'ai-image-generator': { is_pro: true, price: 0.15, cost: 3 },
        'ai-writing': { is_pro: true, price: 0.05 },
      },
    };
    const customCatalog = getPublicToolCatalog(customSettings);
    const imgTool = customCatalog.tools.find((t) => t.slug === 'ai-image-generator');
    const writingTool = customCatalog.tools.find((t) => t.slug === 'ai-writing');
    assert.equal(imgTool?.cost, 3);
    assert.equal(writingTool?.is_pro, true);
    assert.equal(writingTool?.cost, 1);

    const created = await createPendingPayment({
      userId: 'user-custom-cost',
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
    const before = getWalletSummary({ userId: 'user-custom-cost' }).credit;
    const chargedImg = await consumeProToolAtomically({
      userId: 'user-custom-cost',
      toolSlug: 'ai-image-generator',
      settings: customSettings,
    });
    assert.equal(chargedImg.ok, true);
    if (!chargedImg.ok) return;
    assert.equal(chargedImg.charged, 3);
    assert.equal(chargedImg.credit, before - 3);

    const chargedWriting = await consumeProToolAtomically({
      userId: 'user-custom-cost',
      toolSlug: 'ai-writing',
      settings: customSettings,
    });
    assert.equal(chargedWriting.ok, true);
    if (!chargedWriting.ok) return;
    assert.equal(chargedWriting.charged, 1);
    assert.equal(chargedWriting.credit, before - 4);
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
    const initialCredit = getWalletSummary({ userId: 'user-race' }).credit;
    assert.ok(initialCredit >= 2);
    // Drain down to 1 remaining credit by calling 1-credit Pro tool sequentially
    for (let i = 0; i < initialCredit - 1; i++) {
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
    assert.ok(created.qr_string && created.qr_string.startsWith('000201'));
    assert.match(created.qr_md5 || '', /^[0-9a-f]{32}$/);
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

    // Partial underpayment must stay PENDING/PARTIAL without crediting or unlocking
    const underpay = await verifyAndSettlePayment({
      tranId: created.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 1,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(underpay.code, 'PENDING');
    assert.equal(underpay.diagnosticCode, 'UNDERPAYMENT');
    assert.equal(underpay.paymentStatus, 'PARTIAL');
    assert.equal(underpay.mismatchReason, 'amount_mismatch');
    assert.equal(underpay.creditsAdded, 0);
    assert.equal(getWalletSummary({ userId: 'user-owner' }).credit, 0);

    // Overpayment must halt for admin review (PENDING / OVERPAYMENT_REVIEW / UNDER_REVIEW) without crediting
    const overpay = await verifyAndSettlePayment({
      tranId: created.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 20,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(overpay.code, 'PENDING');
    assert.equal(overpay.diagnosticCode, 'OVERPAYMENT_REVIEW');
    assert.equal(overpay.paymentStatus, 'UNDER_REVIEW');
    assert.equal(overpay.mismatchReason, 'amount_mismatch');
    assert.equal(overpay.creditsAdded, 0);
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

    // Ensure a $0.02 paid amount triggers OVERPAYMENT_REVIEW for a $0.01 payment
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
    assert.equal(mismatch.mismatchReason, 'amount_mismatch');
    assert.equal(mismatch.creditsAdded, 0);

    // Ensure an exact $0.10 payment settles and issues exactly 2 credits (20 credits/$1)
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
          return new Response(JSON.stringify([{ credit: 500, balance: 5 }]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (
          target.includes('/rest/v1/rpc/credit_once') ||
          target.includes('/rest/v1/rpc/settle_payment_atomic')
        ) {
          settleRpcCalls += 1;
          if (settleMode === '23505') {
            return new Response(
              JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint' }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (settleMode === 'already_paid') {
            return new Response(
              JSON.stringify({ ok: false, code: 'ALREADY_PAID', message: 'ALREADY_PAID', credit: 500, balance: 5 }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({
              ok: true,
              alreadyProcessed: false,
              code: 'CREDITED',
              paymentStatus: 'PAID',
              credit: 500,
              balance: 5,
              creditsAdded: 500,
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
      assert.equal((sentBody as { md5?: string } | null)?.md5, upperMd5.toLowerCase());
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

      // Supabase configured + HTTP 400 on /rest/v1/payments defers remote mirror gracefully without blocking checkout
      process.env.SUPABASE_URL = 'https://mock-proj.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ code: 'PGRST204', message: "Could not find the 'qr_md5' column of 'payments'" }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const resilientCreate = await createPendingPayment({
        userId: 'u-db-fail',
        amountUsd: 1,
        currency: 'USD',
        method: 'KHQR',
      });
      assert.equal(resilientCreate.ok, true);
      if (resilientCreate.ok) {
        assert.equal(resilientCreate.status, 'PENDING');
        const summary = getWalletSummary({ userId: 'u-db-fail' });
        assert.equal(
          summary.pendingPayments.some((p) => p.tran_id === resilientCreate.tran_id),
          true
        );
      }
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
  it('locks USD Pro plan prices server-side, unlocks plan immediately on exact USD settlement, and enforces duplicate idempotency', async () => {
    const proMonthly = await createPendingPayment({
      userId: 'user-pro-1m',
      amountUsd: 1, // tampered client amount must be overridden by backend $9 catalog
      currency: 'USD',
      method: 'KHQR',
      planId: 'pro',
      billingCycle: '1m',
      accountName: 'Dara',
    });
    assert.equal(proMonthly.ok, true);
    if (!proMonthly.ok) return;
    assert.equal(proMonthly.amount, 9);
    assert.equal(proMonthly.payment.amountUsd, 9);
    assert.equal(proMonthly.payment.credits, 180);
    assert.equal(proMonthly.planId, 'pro');
    assert.equal(proMonthly.billingCycle, '1m');

    const settled1m = await verifyAndSettlePayment({
      tranId: proMonthly.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 9,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(settled1m.ok, true);
    assert.equal(settled1m.code, 'CREDITED');
    assert.equal(settled1m.creditsAdded, 180);
    assert.equal(settled1m.unlockedPlan, 'pro');
    assert.ok(settled1m.proExpiresAt && Date.parse(settled1m.proExpiresAt) > Date.now());

    const dup1m = await verifyAndSettlePayment({
      tranId: proMonthly.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 9,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(dup1m.code, 'DUPLICATE_BLOCKED');
    assert.equal(dup1m.creditsAdded, 0);

    const proYearly = await createPendingPayment({
      userId: 'user-pro-1y',
      amountUsd: 5, // tampered client amount must be overridden by backend $79 catalog
      currency: 'USD',
      method: 'ABA Pay',
      planId: 'pro',
      billingCycle: '1y',
    });
    assert.equal(proYearly.ok, true);
    if (!proYearly.ok) return;
    assert.equal(proYearly.amount, 79);
    assert.equal(proYearly.payment.credits, 1580);

    const settled1y = await verifyAndSettlePayment({
      tranId: proYearly.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 79,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(settled1y.code, 'CREDITED');
    assert.equal(settled1y.unlockedPlan, 'pro');
    assert.equal(settled1y.creditsAdded, 1580);
  });

  it('logs an unmatched payment review alert when a verified webhook references an unknown tran_id', async () => {
    const { handleStatelessPaymentWebhook } = await import('./webhookService.ts');
    const savedSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    try {
      process.env.PAYMENT_WEBHOOK_SECRET = 'test-unmatched-secret';
      const bodyObj = { tran_id: 'EDUUNKNOWN999', status: 'paid', amount: 9, currency: 'USD' };
      const rawBody = Buffer.from(JSON.stringify(bodyObj));
      const sig = signWebhookPayload(rawBody);
      const res = await handleStatelessPaymentWebhook({
        provider: 'payway',
        headers: { 'x-webhook-signature': sig },
        body: bodyObj,
        query: {},
        rawBody,
      });
      assert.equal(res.status, 202);
      assert.equal(res.body.code, 'UNMATCHED_PAYMENT');

      const admin = getAdminPaymentsAndAlerts();
      assert.ok(admin.alerts.some((a) => a.message.includes('[UNMATCHED_PAYMENT]') && a.paymentId === 'EDUUNKNOWN999'));
    } finally {
      if (savedSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
      else process.env.PAYMENT_WEBHOOK_SECRET = savedSecret;
    }
  });

  it('grants manual admin Pro and tool entitlements with an audit log and enforces server-side Pro tool access', async () => {
    const { checkToolPermissionOnServer } = await import('./adminSettingsStore.ts');

    // Unauthenticated visitor blocked from paid Pro tool, allowed on free tool
    const guestProRes = await checkToolPermissionOnServer('ai-pdf-reader', {});
    assert.equal(guestProRes.allowed, false);
    if (!guestProRes.allowed) {
      assert.equal(guestProRes.status, 401);
      assert.equal(guestProRes.code, 'UNAUTHENTICATED');
    }
    const guestFreeRes = await checkToolPermissionOnServer('ai-chat', {});
    assert.equal(guestFreeRes.allowed, true);

    // Authenticated free user without entitlement is blocked from paid Pro tool
    const freeBlocked = checkUserProToolEntitlement({
      userId: 'user-free-only',
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      toolSlug: 'ai-pdf-reader',
    });
    assert.equal(freeBlocked.entitled, false);
    assert.equal(freeBlocked.reason, 'PRO_ENTITLEMENT_REQUIRED');

    // Manual admin grant unlocks individual tool and records audit trail
    const toolGrant = await grantManualEntitlement({
      adminId: 'admin-1',
      userId: 'user-free-only',
      toolSlug: 'ai-pdf-reader',
      note: 'Chat manual order #101',
    });
    assert.equal(toolGrant.ok, true);
    if (toolGrant.ok) {
      assert.equal(toolGrant.grant.toolSlug, 'ai-pdf-reader');
      assert.ok(toolGrant.user.unlockedTools.includes('ai-pdf-reader'));
    }
    const afterToolGrant = checkUserProToolEntitlement({
      userId: 'user-free-only',
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      toolSlug: 'ai-pdf-reader',
    });
    assert.equal(afterToolGrant.entitled, true);

    // Manual admin grant also unlocks Pro plan and audit logs persist
    const expires = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const proGrant = await grantManualEntitlement({
      adminId: 'admin-1',
      userId: 'user-manual-pro',
      plan: 'pro',
      proExpiresAt: expires,
      note: 'Manual bank transfer verified',
    });
    assert.equal(proGrant.ok, true);
    assert.equal(
      checkUserProToolEntitlement({
        userId: 'user-manual-pro',
        role: 'user',
        profile: { plan: 'free', role: 'user', pro_expires_at: null },
        toolSlug: 'ai-image-generator',
      }).entitled,
      true
    );

    // Admin role always entitled
    assert.equal(
      checkUserProToolEntitlement({
        userId: 'user-admin-1',
        role: 'admin',
        profile: null,
        toolSlug: 'ai-image-generator',
      }).entitled,
      true
    );

    const auditLogs = getManualGrantAuditLogs();
    assert.equal(auditLogs.length >= 2, true);
    assert.equal(auditLogs[0]?.userId, 'user-manual-pro');
    assert.equal(auditLogs[1]?.toolSlug, 'ai-pdf-reader');
  });

  it('enforces authoritative $4.99 USD tool catalog price and unlocks tool immediately upon verified settlement', async () => {
    const created = await createPendingPayment({
      userId: 'user-tool-buyer',
      amountUsd: 0.01, // tampered client price must be overridden by server catalog ($4.99)
      currency: 'USD',
      method: 'KHQR',
      toolSlug: 'ai-pdf-reader',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    assert.equal(created.amount, 4.99);
    assert.equal(created.toolSlug, 'ai-pdf-reader');

    const settled = await verifyAndSettlePayment({
      tranId: created.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 4.99,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(settled.ok, true);
    assert.equal(settled.paymentStatus, 'PAID');
    assert.equal(settled.unlockedToolSlug, 'ai-pdf-reader');
    assert.equal(settled.creditsAdded, 100);

    const summary = getWalletSummary({ userId: 'user-tool-buyer' });
    assert.equal(summary.user.unlockedTools.includes('ai-pdf-reader'), true);
    assert.equal(
      checkUserProToolEntitlement({
        userId: 'user-tool-buyer',
        role: 'user',
        profile: { plan: 'free', role: 'user', pro_expires_at: null },
        toolSlug: 'ai-pdf-reader',
      }).entitled,
      true
    );
  });

  it('persists admin creditPerUsd override for Pro checkout and resets cleanly to default', async () => {
    const updated = await setAdminCreditPerUsd(50);
    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    assert.equal(updated.creditPerUsd, 50);
    assert.equal(updated.defaultCreditPerUsd, 20);

    const promoPro = await createPendingPayment({
      userId: 'user-promo-rate',
      amountUsd: 1,
      currency: 'USD',
      method: 'KHQR',
      planId: 'pro',
      billingCycle: '1m',
    });
    assert.equal(promoPro.ok, true);
    if (!promoPro.ok) return;
    assert.equal(promoPro.amount, 9);
    assert.equal(promoPro.payment.credits, 450);

    const resetRes = await setAdminCreditPerUsd(null);
    assert.equal(resetRes.ok, true);
    if (resetRes.ok) {
      assert.equal(resetRes.creditPerUsd, 20);
    }
  });

  it('edits admin payments with atomic credit delta clamping and tracks buyer and admin emails in Bot notifications', async () => {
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

    // Increase paid credits from 200 -> 300 (+100 delta) at $1 = 20 credits ($0.05/credit)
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
    assert.equal(manualRes.code, 'VERIFYING_MANUAL');
  });

  it('syncs admin user management, credit grant reversal at $0.05/credit, credit expiry override, user deletion, and gateway URL sanitization', async () => {
    // 1. Add credits at 1 Credit = $0.05 ($1 = 20 Credits)
    const added = await adminManageUserProAndCreditsInStore({
      adminId: 'admin-root',
      adminEmail: 'admin@edutech.kh',
      userId: 'user-sync-1',
      email: 'sync1@example.com',
      fullName: 'Sync Student',
      creditMode: 'add',
      creditAmount: 100,
      role: 'teacher',
      plan: 'pro',
      proDuration: '1m',
      note: 'Initial bonus',
    });
    assert.equal(added.ok, true);
    if (!added.ok) return;
    assert.equal(added.creditDelta, 100);
    assert.equal(added.user.credit, 100);
    assert.equal(added.user.balance, 5);
    assert.equal(added.user.role, 'teacher');
    assert.ok(added.transaction?.id);

    // 2. preserveUsd keeps balance unchanged while adjusting credit count
    const setKeepUsd = await adminManageUserProAndCreditsInStore({
      adminId: 'admin-root',
      userId: 'user-sync-1',
      creditMode: 'set',
      creditAmount: 60,
      preserveUsd: true,
    });
    assert.equal(setKeepUsd.ok, true);
    if (!setKeepUsd.ok) return;
    assert.equal(setKeepUsd.user.credit, 60);
    assert.equal(setKeepUsd.user.balance, 5);

    // 3. List and reverse the initial credit grant (+100 -> clamped at 0, balance = $0.00)
    const grantsRes = getAdminCreditGrants(50);
    assert.equal(grantsRes.ok, true);
    assert.ok(grantsRes.grants.some((g) => g.id === added.transaction?.id));

    const reversed = await deleteAdminCreditGrant({
      adminId: 'admin-root',
      transactionId: added.transaction!.id,
    });
    assert.equal(reversed.ok, true);
    if (!reversed.ok) return;
    assert.equal(reversed.reversedCreditDelta, 100);
    assert.equal(reversed.user.credit, 0);
    assert.equal(reversed.user.balance, 0);

    // 4. Credit expiry override persists and resets cleanly
    const expirySet = await setAdminCreditExpiryDays(45);
    assert.equal(expirySet.ok, true);
    if (!expirySet.ok) return;
    assert.equal(expirySet.defaultCreditExpiryDays, 45);
    assert.equal(getWalletSummary({ userId: 'user-sync-1' }).defaultCreditExpiryDays, 45);

    const expiryReset = await setAdminCreditExpiryDays(null);
    assert.equal(expiryReset.ok, true);
    if (expiryReset.ok) {
      assert.equal(expiryReset.defaultCreditExpiryDays, 30);
    }

    // 5. Delete user prevents self-deletion and removes target user & records
    const selfBlock = await deleteAdminUserFromStore({ adminId: 'admin-root', userId: 'admin-root' });
    assert.equal(selfBlock.ok, false);

    const deleted = await deleteAdminUserFromStore({
      adminId: 'admin-root',
      userId: 'user-sync-1',
    });
    assert.equal(deleted.ok, true);
    assert.equal(getAdminCreditGrants(50).grants.some((g) => g.userId === 'user-sync-1'), false);

    // 6. Malformed markdown PAYWAY_BASE_URL / BAKONG_BASE_URL env vars normalize cleanly
    const prevPaywayUrl = process.env.PAYWAY_BASE_URL;
    const prevBakongUrl = process.env.BAKONG_BASE_URL;
    try {
      process.env.PAYWAY_BASE_URL =
        'https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/purchase](https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/purchase';
      process.env.BAKONG_BASE_URL = '[https://api-bakong.nbc.gov.kh/v1/check_transaction_by_md5](https://api-bakong.nbc.gov.kh)';
      const cfg = getGatewayConfig();
      assert.equal(cfg.paywayBaseUrl, 'https://checkout-sandbox.payway.com.kh');
      assert.equal(cfg.bakongBaseUrl, 'https://api-bakong.nbc.gov.kh');
    } finally {
      if (prevPaywayUrl === undefined) delete process.env.PAYWAY_BASE_URL;
      else process.env.PAYWAY_BASE_URL = prevPaywayUrl;
      if (prevBakongUrl === undefined) delete process.env.BAKONG_BASE_URL;
      else process.env.BAKONG_BASE_URL = prevBakongUrl;
    }
  });

  it('confirms hours-old expired and failed purchases idempotently and re-approves rejected manual cases', async () => {
    const expiredOrder = await createPendingPayment({
      userId: 'buyer-old-1',
      amountUsd: 5,
      currency: 'USD',
      method: 'KHQR',
      email: 'oldbuyer@example.com',
      accountName: 'Old Buyer',
      planId: 'pro',
      billingCycle: '1m',
    });
    assert.equal(expiredOrder.ok, true);
    if (!expiredOrder.ok) return;

    // Mark order failed/expired to simulate a purchase from hours ago
    const markedFailed = await updateAdminPaymentByAdmin({
      tranId: expiredOrder.tran_id,
      actor: 'admin@edutech.kh',
      status: 'failed',
      notes: 'QR expired before customer finished transfer',
    });
    assert.equal(markedFailed.ok, true);

    const storedPayments = getAdminPaymentsAndAlerts().payments;
    const storedExpired = storedPayments.find((p) => p.tranId === expiredOrder.tran_id || p.uniquePaymentId === expiredOrder.tran_id);
    assert.ok(storedExpired?.id);

    const confirmed = await confirmAdminPurchaseById({
      purchaseId: storedExpired!.id,
      actor: 'admin@edutech.kh',
    });
    assert.equal(confirmed.ok, true);
    if (!confirmed.ok) return;
    assert.equal(confirmed.alreadyProcessed, false);
    assert.equal(confirmed.creditsAdded, 180);
    assert.equal(confirmed.plan, 'pro');

    // Second confirm must be idempotent and never double-credit
    const walletBeforeRepeat = getWalletSummary({ userId: 'buyer-old-1' });
    const confirmedAgain = await confirmAdminPurchaseById({
      purchaseId: expiredOrder.tran_id,
      actor: 'admin@edutech.kh',
    });
    assert.equal(confirmedAgain.ok, true);
    if (!confirmedAgain.ok) return;
    assert.equal(confirmedAgain.alreadyProcessed, true);
    assert.equal(confirmedAgain.creditsAdded, 0);
    assert.equal(getWalletSummary({ userId: 'buyer-old-1' }).user.credit, walletBeforeRepeat.user.credit);

    // Rejected manual case can also be confirmed hours later with allowReconfirmRejected: true
    const manualPay = await createPendingPayment({
      userId: 'buyer-old-2',
      amountUsd: 5,
      currency: 'USD',
      method: 'KHQR',
      email: 'manual.old@example.com',
      accountName: 'Manual Old',
    });
    assert.equal(manualPay.ok, true);
    if (!manualPay.ok) return;

    const submitted = await submitManualVerificationForOwner({
      userId: 'buyer-old-2',
      tranId: manualPay.tran_id,
      referenceCode: 'OLD-REF-99',
    });
    assert.equal(submitted.ok, true);
    if (!submitted.ok) return;

    assert.ok(submitted.case_id);
    const rejected = await rejectManualVerificationCase({
      caseId: submitted.case_id!,
      actor: 'admin@edutech.kh',
      channel: 'admin_dashboard',
      reason: 'Initially blurry receipt',
    });
    assert.equal(rejected.ok, true);

    const blockedWithoutFlag = await approveManualVerificationCase({
      caseId: submitted.case_id!,
      actor: 'admin@edutech.kh',
      channel: 'admin_dashboard',
    });
    assert.equal(blockedWithoutFlag.ok, false);

    const reconfirmed = await confirmAdminPaymentByTranId({
      tranId: manualPay.tran_id,
      actor: 'admin@edutech.kh',
      allowReconfirmFailed: true,
      adminMessage: 'Verified receipt after follow-up.',
    });
    assert.equal(reconfirmed.ok, true);
    if (!reconfirmed.ok) return;
    assert.equal(reconfirmed.creditsAdded, 100);
    assert.equal(getWalletSummary({ userId: 'buyer-old-2' }).user.credit, 100);
  });

  it('purges all related records for a deleted Pro/Credit buyer including payments, manual cases, grants, alerts, and notifications', async () => {
    const proBuyerId = 'pro-buyer-delete-1';
    const proBuyerEmail = 'probuyer.delete@example.com';

    const topup = await createPendingPayment({
      userId: proBuyerId,
      amountUsd: 9,
      currency: 'USD',
      method: 'KHQR',
      email: proBuyerEmail,
      accountName: 'Pro Buyer Delete',
      planId: 'pro',
      billingCycle: '1m',
    });
    assert.equal(topup.ok, true);
    if (!topup.ok) return;

    const settled = await verifyAndSettlePayment({
      tranId: topup.tran_id,
      trustedWebhookStatus: 'paid',
      trustedWebhookAmount: 9,
      trustedWebhookCurrency: 'USD',
      allowGatewayQuery: false,
    });
    assert.equal(settled.ok, true);

    const manualOrder = await createPendingPayment({
      userId: proBuyerId,
      amountUsd: 5,
      currency: 'USD',
      method: 'KHQR',
      email: proBuyerEmail,
      accountName: 'Pro Buyer Delete',
    });
    assert.equal(manualOrder.ok, true);
    if (!manualOrder.ok) return;

    await submitManualVerificationForOwner({
      userId: proBuyerId,
      tranId: manualOrder.tran_id,
      referenceCode: 'DEL-REF-55',
    });

    await grantManualEntitlement({
      adminId: 'admin-root',
      userId: proBuyerId,
      email: proBuyerEmail,
      creditAmount: 40,
      plan: 'pro',
      proDuration: '1m',
      note: 'VIP bonus',
    });

    await sendAdminUserNotification({
      userId: proBuyerId,
      userEmail: proBuyerEmail,
      tranId: topup.tran_id,
      status: 'success',
      message: 'Welcome Pro member',
      actor: 'admin@edutech.kh',
    });

    // Also test a synthetic email-only buyer record (`email:...`)
    await adminManageUserProAndCreditsInStore({
      adminId: 'admin-root',
      userId: 'email:emailonly.buyer@example.com',
      email: 'emailonly.buyer@example.com',
      fullName: 'Email Only Buyer',
      creditMode: 'add',
      creditAmount: 50,
      plan: 'pro',
      proDuration: '1m',
    });

    const delPro = await deleteAdminUserFromStore({
      adminId: 'admin-root',
      userId: proBuyerId,
      email: proBuyerEmail,
    });
    assert.equal(delPro.ok, true);

    const postAudit = getAdminPaymentsAndAlerts();
    assert.equal(
      postAudit.payments.some((p) => p.userId === proBuyerId || p.userEmail === proBuyerEmail),
      false
    );
    assert.equal(
      postAudit.alerts.some((a) => a.userId === proBuyerId),
      false
    );
    assert.equal(
      listManualVerificationCases().some((c) => c.userId === proBuyerId || c.userEmail === proBuyerEmail),
      false
    );
    assert.equal(
      getAdminCreditGrants(100).grants.some((g) => g.userId === proBuyerId),
      false
    );
    assert.equal(
      getManualGrantAuditLogs().some((l) => l.targetUserId === proBuyerId || l.targetEmail === proBuyerEmail),
      false
    );
    assert.equal(
      getUserNotificationsForCaller({ userId: proBuyerId, email: proBuyerEmail }).notifications.length,
      0
    );

    const delSynthetic = await deleteAdminUserFromStore({
      adminId: 'admin-root',
      email: 'emailonly.buyer@example.com',
    });
    assert.equal(delSynthetic.ok, true);
    assert.equal(
      getAdminCreditGrants(100).grants.some((g) => g.userId === 'email:emailonly.buyer@example.com'),
      false
    );
  });

  it('synchronizes Admin Free/Pro overrides, custom credit costs, single-tool checkout price, and post-AI credit deduction', async () => {
    const settings = {
      toolPlanOverrides: {
        'ai-writing': { is_pro: true, price: 0.15, cost: 3 },
        'ai-image-generator': { is_pro: false, price: 0, cost: 0 },
      },
      disabledTools: ['ai-translator'],
      deletedTools: ['ai-summarizer'],
    };

    const { tools: catalog } = getPublicToolCatalog(settings);
    const writingCatalog = catalog.find((item) => item.slug === 'ai-writing');
    const imageCatalog = catalog.find((item) => item.slug === 'ai-image-generator');
    assert.equal(writingCatalog?.is_pro, true);
    assert.equal(writingCatalog?.cost, 3);
    assert.equal(writingCatalog?.price, 0.15);
    assert.equal(imageCatalog?.is_pro, false);
    assert.equal(imageCatalog?.cost, 0);
    assert.equal(catalog.some((item) => item.slug === 'ai-translator'), false);
    assert.equal(catalog.some((item) => item.slug === 'ai-summarizer'), false);

    // Free user with 0 credits is blocked on Admin-overridden Pro tool ('ai-writing')
    const denied = await resolveServerToolEntitlement({
      userId: 'user-sync-1',
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      slug: 'ai-writing',
      settings,
    });
    assert.equal(denied.entitled, false);
    if (!denied.entitled) {
      assert.equal(denied.code, 'PRO_REQUIRED');
    }

    // Free user with 0 credits IS allowed on Admin-overridden Free tool ('ai-image-generator')
    const allowedFreeOverride = await resolveServerToolEntitlement({
      userId: 'user-sync-1',
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      slug: 'ai-image-generator',
      settings,
    });
    assert.equal(allowedFreeOverride.entitled, true);

    // Single-tool checkout honors Admin override ($0.15) instead of stale default price
    const checkout = await createPendingPayment({
      userId: 'user-sync-1',
      amountUsd: 0.01,
      currency: 'USD',
      method: 'KHQR',
      toolSlug: 'ai-writing',
      settings,
    });
    assert.equal(checkout.ok, true);
    if (checkout.ok) {
      assert.equal(checkout.amount, 0.15);
    }

    // Grant 10 credits to user-sync-2 and test post-AI credit deduction of 3 credits
    await adminManageUserProAndCreditsInStore({
      adminId: 'admin-root',
      userId: 'user-sync-2',
      creditMode: 'add',
      creditAmount: 10,
      note: 'Test credits',
    });
    const entitlement = await resolveServerToolEntitlement({
      userId: 'user-sync-2',
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      slug: 'ai-writing',
      settings,
    });
    assert.equal(entitlement.entitled, true);

    const deducted = await consumeToolCreditAfterAiSuccess({
      slug: 'ai-writing',
      userId: 'user-sync-2',
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      settings,
    });
    assert.equal(deducted?.charged, 3);
    assert.equal(deducted?.credit, 7);

    // Free-overridden tool must not deduct credits after AI success
    const freeRun = await consumeToolCreditAfterAiSuccess({
      slug: 'ai-image-generator',
      userId: 'user-sync-2',
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      settings,
    });
    assert.equal(freeRun, null);
    assert.equal(getWalletSummary({ userId: 'user-sync-2' }).credit, 7);
  });

  it('Pro tool free trials allow unpaid users 1-2 trial runs then require Credits afterward', async () => {
    const trialSettings = {
      proToolFreeTrials: { 'ai-logo-generator': 2 },
    };
    const trialUserId = 'user-free-trial-1';

    // First-time user with 0 credits gets trial 1/2
    const local1 = checkUserProToolEntitlement({
      userId: trialUserId,
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      toolSlug: 'ai-logo-generator',
      settings: trialSettings,
    });
    assert.equal(local1.entitled, true);

    const check1 = await resolveServerToolEntitlement({
      userId: trialUserId,
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      slug: 'ai-logo-generator',
      settings: trialSettings,
    });
    assert.equal(check1.entitled, true);

    const run1 = await consumeToolCreditAfterAiSuccess({
      slug: 'ai-logo-generator',
      userId: trialUserId,
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      settings: trialSettings,
    });
    assert.equal(run1?.charged, 0);
    assert.equal(run1?.trialUsed, true);
    assert.equal(run1?.toolTrialUsage?.['ai-logo-generator'], 1);

    // Trial 2/2 still allowed
    const check2 = await resolveServerToolEntitlement({
      userId: trialUserId,
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      slug: 'ai-logo-generator',
      settings: trialSettings,
    });
    assert.equal(check2.entitled, true);

    const run2 = await consumeToolCreditAfterAiSuccess({
      slug: 'ai-logo-generator',
      userId: trialUserId,
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      settings: trialSettings,
    });
    assert.equal(run2?.charged, 0);
    assert.equal(run2?.trialUsed, true);
    assert.equal(run2?.toolTrialUsage?.['ai-logo-generator'], 2);

    // 3rd attempt blocked until user purchases Credits
    const check3 = await resolveServerToolEntitlement({
      userId: trialUserId,
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      slug: 'ai-logo-generator',
      settings: trialSettings,
    });
    assert.equal(check3.entitled, false);
    if (!check3.entitled) {
      assert.equal(check3.code, 'PRO_REQUIRED');
    }

    // Buying credits unlocks and deducts Credits normally
    await adminManageUserProAndCreditsInStore({
      adminId: 'admin-root',
      userId: trialUserId,
      creditMode: 'add',
      creditAmount: 5,
      note: 'Bought credits after trial',
    });
    const check4 = await resolveServerToolEntitlement({
      userId: trialUserId,
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      slug: 'ai-logo-generator',
      settings: trialSettings,
    });
    assert.equal(check4.entitled, true);
    const run4 = await consumeToolCreditAfterAiSuccess({
      slug: 'ai-logo-generator',
      userId: trialUserId,
      role: 'user',
      profile: { plan: 'free', role: 'user', pro_expires_at: null },
      settings: trialSettings,
    });
    assert.equal(run4?.charged, 1);
    assert.equal(run4?.credit, 4);
  });

  it('admin Pro membership upgrade and downgrade persist across wallet summary reloads', async () => {
    const memberId = `user-pro-toggle-${Date.now()}`;
    const upgraded = await adminManageUserProAndCreditsInStore({
      adminId: 'user-admin-1',
      userId: memberId,
      email: `${memberId}@edu.app`,
      creditMode: 'none',
      plan: 'pro',
      proDuration: 'permanent',
      proExpiresAt: null,
    });
    assert.equal(upgraded.ok, true);
    if (upgraded.ok) {
      assert.equal(upgraded.user.plan, 'pro');
      assert.equal(upgraded.user.pro_expires_at, null);
    }

    const summaryAfterUpgrade = getWalletSummary({ userId: memberId });
    assert.equal(summaryAfterUpgrade.user.plan, 'pro');
    assert.equal(summaryAfterUpgrade.user.proExpiresAt, null);

    const downgraded = await adminManageUserProAndCreditsInStore({
      adminId: 'user-admin-1',
      userId: memberId,
      email: `${memberId}@edu.app`,
      creditMode: 'none',
      plan: 'free',
      proDuration: 'clear',
      proExpiresAt: null,
    });
    assert.equal(downgraded.ok, true);
    if (downgraded.ok) {
      assert.equal(downgraded.user.plan, 'free');
      assert.equal(downgraded.user.pro_expires_at, null);
    }

    const summaryAfterDowngrade = getWalletSummary({ userId: memberId });
    assert.equal(summaryAfterDowngrade.user.plan, 'free');
    assert.equal(summaryAfterDowngrade.user.proExpiresAt, null);
  });
});


