import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  changeUserPasswordInStore,
  createPendingPayment,
  getAdminPaymentsAndAlerts,
  getWalletSummary,
  markAdminAlertsRead,
  processVerifiedPaymentWebhook,
  resetWalletStoreForTests,
  signWebhookPayload,
  updateUserPreferences,
  consumeProToolAtomically,
  verifyWebhookSignature,
} from './walletStore.ts';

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
});
