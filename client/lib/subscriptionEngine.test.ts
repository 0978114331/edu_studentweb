import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeUserCohorts,
  buildInvoiceViewModel,
  computeProExpiryIso,
  generateInvoiceNumber,
  getEffectiveDailyQuota,
  isProActive,
  isSubscriptionExpired,
} from './subscriptionEngine';
import type { Profile, Purchase, UsageLog } from './supabase';

test('computeProExpiryIso adds 1 month or 12 months and stacks on future active expiry', () => {
  const now = new Date('2026-12-01T10:00:00.000Z');
  const oneMonth = new Date(computeProExpiryIso('1m', now));
  assert.equal(oneMonth.getUTCFullYear(), 2027);
  assert.equal(oneMonth.getUTCMonth(), 0); // January 2027

  const oneYear = new Date(computeProExpiryIso('1y', now));
  assert.equal(oneYear.getUTCFullYear(), 2027);
  assert.equal(oneYear.getUTCMonth(), 11); // December 2027

  // Extending an existing future expiry extends from that expiry date
  const stacked = new Date(computeProExpiryIso('1m', now, oneMonth.toISOString()));
  assert.equal(stacked.getUTCMonth(), 1); // February 2027
});

test('isProActive and isSubscriptionExpired detect expired Pro accounts even without tool usage', () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const expiredPro: Profile = {
    id: 'u1',
    full_name: 'Expired User',
    avatar_url: null,
    plan: 'pro',
    role: 'user',
    pro_expires_at: '2026-12-10T00:00:00.000Z',
    created_at: '2026-11-01T00:00:00.000Z',
  };
  assert.equal(isProActive(expiredPro, now), false);
  assert.equal(isSubscriptionExpired(expiredPro, now), true);

  const activePro: Profile = {
    ...expiredPro,
    pro_expires_at: '2026-12-25T00:00:00.000Z',
  };
  assert.equal(isProActive(activePro, now), true);
  assert.equal(isSubscriptionExpired(activePro, now), false);

  const adminProfile: Profile = {
    ...expiredPro,
    role: 'admin',
  };
  assert.equal(isProActive(adminProfile, now), true);
  assert.equal(isSubscriptionExpired(adminProfile, now), false);
});

test('getEffectiveDailyQuota respects Admin daily Pro cap, unlimited Pro, and Free limit', () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const cappedPro: Profile = {
    id: 'u2',
    full_name: 'Capped Pro',
    avatar_url: null,
    plan: 'pro',
    role: 'user',
    pro_expires_at: '2027-01-14T12:00:00.000Z',
    pro_daily_limit: 20,
    created_at: '2026-12-01T00:00:00.000Z',
  };

  const q1 = getEffectiveDailyQuota({ profile: cappedPro, toolLimitFree: 5, usedToday: 19, now });
  assert.equal(q1.isUnlimited, false);
  assert.equal(q1.limit, 20);
  assert.equal(q1.remaining, 1);
  assert.equal(q1.reachedLimit, false);
  assert.equal(q1.isAdminCappedPro, true);

  const q2 = getEffectiveDailyQuota({ profile: cappedPro, toolLimitFree: 5, usedToday: 20, now });
  assert.equal(q2.reachedLimit, true);
  assert.equal(q2.remaining, 0);

  const unlimitedPro: Profile = { ...cappedPro, pro_daily_limit: null };
  const q3 = getEffectiveDailyQuota({ profile: unlimitedPro, toolLimitFree: 5, usedToday: 120, now });
  assert.equal(q3.isUnlimited, true);
  assert.equal(q3.hasConfiguredLimit, false);
  assert.equal(q3.reachedLimit, false);

  const freeNewUser: Profile = { ...cappedPro, plan: 'free', pro_expires_at: null, pro_daily_limit: null };
  const qUnconfigured = getEffectiveDailyQuota({ profile: freeNewUser, toolLimitFree: null, usedToday: 0, now });
  assert.equal(qUnconfigured.hasConfiguredLimit, false);
  assert.equal(qUnconfigured.limit, null);
  assert.equal(qUnconfigured.reachedLimit, false);

  const qAdminConfigured = getEffectiveDailyQuota({
    profile: freeNewUser,
    toolLimitFree: null,
    adminToolLimit: 8,
    usedToday: 3,
    now,
  });
  assert.equal(qAdminConfigured.hasConfiguredLimit, true);
  assert.equal(qAdminConfigured.limit, 8);
  assert.equal(qAdminConfigured.remaining, 5);
  assert.equal(qAdminConfigured.reachedLimit, false);

  const qZeroToolFree = getEffectiveDailyQuota({
    profile: freeNewUser,
    toolLimitFree: 10,
    adminUserLimit: 5,
    adminToolLimit: 0,
    usedToday: 0,
    now,
  });
  assert.equal(qZeroToolFree.hasConfiguredLimit, true);
  assert.equal(qZeroToolFree.limit, 0);
  assert.equal(qZeroToolFree.remaining, 0);
  assert.equal(qZeroToolFree.reachedLimit, true);

  const qZeroToolPro = getEffectiveDailyQuota({
    profile: unlimitedPro,
    adminToolLimit: 0,
    usedToday: 0,
    now,
  });
  assert.equal(qZeroToolPro.hasConfiguredLimit, true);
  assert.equal(qZeroToolPro.limit, 0);
  assert.equal(qZeroToolPro.reachedLimit, true);

  const qZeroUserCap = getEffectiveDailyQuota({
    profile: freeNewUser,
    adminDefaultLimit: 10,
    adminUserLimit: 0,
    usedToday: 0,
    now,
  });
  assert.equal(qZeroUserCap.hasConfiguredLimit, true);
  assert.equal(qZeroUserCap.limit, 0);
  assert.equal(qZeroUserCap.reachedLimit, true);
});

test('buildInvoiceViewModel and generateInvoiceNumber produce clean formatted receipt fields', () => {
  const purchase: Purchase = {
    id: 'pur-abc12345',
    user_id: 'u1',
    item_type: 'plan',
    item_id: null,
    amount: 79,
    currency: 'USD',
    payment_method: 'aba',
    status: 'completed',
    card_last4: '4242',
    billing_cycle: '1y',
    plan_months: 12,
    expires_at: '2027-12-14T00:00:00.000Z',
    created_at: '2026-12-14T08:00:00.000Z',
  };

  const invNo = generateInvoiceNumber(purchase.id, new Date(purchase.created_at));
  assert.match(invNo, /^EDU-20261214-12345$/);

  const vm = buildInvoiceViewModel({
    purchase,
    customerName: 'Dara Sok',
    customerEmail: 'dara@edu.app',
  });
  assert.equal(vm.billingCycle, '1y');
  assert.equal(vm.amount, 79);
  assert.equal(vm.customerEmail, 'dara@edu.app');
});

test('analyzeUserCohorts segments new buyers, active pro, expiring soon, inactive, heavy, and expired', () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const profiles: Profile[] = [
    {
      id: 'u-expiring',
      full_name: 'Expiring Pro',
      avatar_url: null,
      plan: 'pro',
      role: 'user',
      pro_expires_at: '2026-12-18T00:00:00.000Z',
      created_at: '2026-11-18T00:00:00.000Z',
    },
    {
      id: 'u-inactive',
      full_name: 'Unused Buyer',
      avatar_url: null,
      plan: 'pro',
      role: 'user',
      pro_expires_at: '2027-12-14T00:00:00.000Z',
      created_at: '2026-12-12T00:00:00.000Z',
    },
    {
      id: 'u-expired',
      full_name: 'Expired User',
      avatar_url: null,
      plan: 'free',
      role: 'user',
      pro_expires_at: '2026-12-01T00:00:00.000Z',
      created_at: '2026-10-01T00:00:00.000Z',
    },
  ];
  const logs: UsageLog[] = Array.from({ length: 6 }, (_, i) => ({
    id: `l-${i}`,
    user_id: 'u-expiring',
    tool_id: 't1',
    created_at: '2026-12-14T08:00:00.000Z',
  }));
  const purchases: Purchase[] = [
    {
      id: 'p1',
      user_id: 'u-inactive',
      item_type: 'plan',
      item_id: null,
      amount: 79,
      currency: 'USD',
      payment_method: 'khqr',
      status: 'completed',
      card_last4: null,
      billing_cycle: '1y',
      plan_months: 12,
      created_at: '2026-12-12T09:00:00.000Z',
    },
  ];

  const summary = analyzeUserCohorts({ profiles, usageLogs: logs, purchases, now });
  assert.equal(summary.cohorts.all, 3);
  assert.equal(summary.cohorts.new_buyers, 1);
  assert.equal(summary.cohorts.active_pro, 2);
  assert.equal(summary.cohorts.expiring_soon, 1);
  assert.equal(summary.cohorts.inactive, 2);
  assert.equal(summary.cohorts.heavy, 1);
  assert.equal(summary.cohorts.expired, 1);
});
