import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTopUpCheckoutUrl,
  parseFeatureLines,
  parseTopUpCheckoutParams,
  resolvePricingConfig,
  sanitizeInternalRedirect,
} from './pricingConfig';

test('resolvePricingConfig provides default prices and credit allocations in both languages', () => {
  const en1m = resolvePricingConfig(undefined, 'en', '1m', 100);
  assert.equal(en1m.proPrice1m, 9);
  assert.equal(en1m.proPrice1y, 79);
  assert.equal(en1m.proCredits1m, 900);
  assert.equal(en1m.proCredits1y, 7900);
  assert.equal(en1m.plans.length, 3);
  assert.equal(en1m.plans[2].credits, 900);
  assert.match(en1m.plans[2].creditLabel, /900 Credits/);

  const km1y = resolvePricingConfig(undefined, 'km', '1y', 100);
  assert.equal(km1y.plans[2].priceLabel, '$79');
  assert.equal(km1y.plans[2].credits, 7900);
  assert.match(km1y.plans[2].creditLabel, /7,900 Credits/);
  assert.equal(km1y.saveLabel, 'សន្សំ 27%');
});

test('resolvePricingConfig respects Admin CMS overrides for prices, credits, and features', () => {
  const resolved = resolvePricingConfig(
    {
      'pricing.pro.price1m': { value_en: '12', value_km: '12' },
      'pricing.pro.credits1m': { value_en: '1500', value_km: '1500' },
      'pricing.free.credits': { value_en: '120', value_km: '120' },
      'pricing.pro.features': {
        value_en: '1500 instant Credits\nAll Pro AI tools',
        value_km: '1500 Credits ភ្លាមៗ\nឧបករណ៍ AI Pro ទាំងអស់',
      },
    },
    'km',
    '1m',
    100
  );

  assert.equal(resolved.proPrice1m, 12);
  assert.equal(resolved.proCredits1m, 1500);
  assert.equal(resolved.freeCredits, 120);
  assert.equal(resolved.plans[1].credits, 120);
  assert.equal(resolved.plans[2].priceLabel, '$12');
  assert.deepEqual(resolved.plans[2].features, [
    '1500 Credits ភ្លាមៗ',
    'ឧបករណ៍ AI Pro ទាំងអស់',
  ]);
});

test('parseFeatureLines supports comma-separated and newline-separated items cleanly', () => {
  assert.deepEqual(parseFeatureLines('One, Two, Three'), ['One', 'Two', 'Three']);
  assert.deepEqual(parseFeatureLines('Alpha\nBeta\r\nGamma'), ['Alpha', 'Beta', 'Gamma']);
});

test('buildTopUpCheckoutUrl and parseTopUpCheckoutParams round-trip cleanly', () => {
  const url = buildTopUpCheckoutUrl({
    amountUsd: 79,
    billingCycle: '1y',
    credits: 7900,
    planName: 'Pro Plan (1 Year)',
  });
  assert.equal(url.startsWith('/dashboard?'), true);
  const query = new URLSearchParams(url.split('?')[1]);
  assert.equal(query.get('tab'), 'topup');
  const parsed = parseTopUpCheckoutParams(query);
  assert.equal(parsed.amountUsd, 79);
  assert.equal(parsed.billingCycle, '1y');
  assert.equal(parsed.credits, 7900);
  assert.equal(parsed.planName, 'Pro Plan (1 Year)');
});

test('sanitizeInternalRedirect blocks external URLs and loops', () => {
  assert.equal(sanitizeInternalRedirect('/dashboard?tab=topup&amount=9'), '/dashboard?tab=topup&amount=9');
  assert.equal(sanitizeInternalRedirect('https://evil.example.com'), null);
  assert.equal(sanitizeInternalRedirect('//evil.example.com/path'), null);
  assert.equal(sanitizeInternalRedirect('/login?redirect=/dashboard'), null);
  assert.equal(sanitizeInternalRedirect('/signup'), null);
  assert.equal(sanitizeInternalRedirect(''), null);
});

test('resolvePricingConfig defaults to $1.00 = 20 Credits (Pro 1M = 180, 1Y = 1,580, Free = 10)', () => {
  const def1m = resolvePricingConfig(undefined, 'en', '1m');
  assert.equal(def1m.creditPerUsd, 20);
  assert.equal(def1m.proPrice1m, 9);
  assert.equal(def1m.proCredits1m, 180);
  assert.equal(def1m.freeCredits, 10);

  const def1y = resolvePricingConfig(undefined, 'km', '1y');
  assert.equal(def1y.proPrice1y, 79);
  assert.equal(def1y.proCredits1y, 1580);
});
