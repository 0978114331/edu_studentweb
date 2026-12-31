import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_INVOICE_ORIGIN,
  buildInvoiceData,
  buildInvoiceHtmlDocument,
  classifyInvoicePayment,
  resolveInvoiceConfig,
  sanitizeSignatureDataUrl,
} from './invoiceModel';
import type { Purchase, SiteContentRow } from './supabase';

const samplePurchase: Purchase = {
  id: 'pur-abc12345',
  user_id: 'user-1',
  item_type: 'plan',
  item_id: null,
  amount: 19.99,
  currency: 'USD',
  payment_method: 'khqr',
  card_last4: null,
  status: 'completed',
  billing_cycle: '1y',
  plan_months: 12,
  invoice_number: 'INV-2026-EDU101',
  expires_at: '2027-12-14T00:00:00.000Z',
  created_at: '2026-12-14T00:00:00.000Z',
};

test('resolveInvoiceConfig falls back to live origin URL and picks up Admin CMS overrides', () => {
  const fallbackCfg = resolveInvoiceConfig(undefined, 'en', 'https://edu.example.com/');
  assert.equal(fallbackCfg.qrUrl, 'https://edu.example.com');

  const defaultCfg = resolveInvoiceConfig(undefined, 'en');
  assert.equal(defaultCfg.qrUrl, DEFAULT_INVOICE_ORIGIN);

  const customContent: Record<string, SiteContentRow> = {
    'invoice.qrUrl': {
      id: 'sc-inv-1',
      section: 'invoice',
      key: 'qrUrl',
      value_en: 'https://my-edu-portal.app',
      value_km: 'https://my-edu-portal.app',
      updated_at: '2026-12-14T00:00:00.000Z',
    },
    'invoice.bankInfo': {
      id: 'sc-inv-2',
      section: 'invoice',
      key: 'bankInfo',
      value_en: 'ABA 001 222 333',
      value_km: 'ABA 001 222 333 (ខ្មែរ)',
      updated_at: '2026-12-14T00:00:00.000Z',
    },
  };

  const resolvedKm = resolveInvoiceConfig(customContent, 'km', 'https://edu.example.com');
  assert.equal(resolvedKm.qrUrl, 'https://my-edu-portal.app');
  assert.equal(resolvedKm.bankInfo, 'ABA 001 222 333 (ខ្មែរ)');
});

test('buildInvoiceData computes itemized service details, features, validity, and HTML output', () => {
  const data = buildInvoiceData({
    purchase: samplePurchase,
    lang: 'en',
    customerName: 'Sokha Dara',
    customerEmail: 'sokha@edu.app',
    originUrl: 'https://edu.example.com',
  });

  assert.equal(data.invoiceNo, 'INV-2026-EDU101');
  assert.equal(data.customerName, 'Sokha Dara');
  assert.equal(data.paymentDisplay, 'Prepaid · KHQR');
  assert.equal(data.grandTotalFormatted, '$19.99 USD');
  assert.ok(data.unlockedFeatures.length >= 3);
  assert.ok(data.validityLabel.includes('→'));

  const html = buildInvoiceHtmlDocument(data, 'data:image/png;base64,FAKEQR', 'en');
  assert.ok(html.includes('INV-2026-EDU101'));
  assert.ok(html.includes('Sokha Dara'));
  assert.ok(html.includes('data:image/png;base64,FAKEQR'));
  assert.ok(html.includes('https://edu.example.com'));
  assert.ok(html.includes('Grand Total'));
});

test('classifyInvoicePayment recognizes KHQR as prepaid, ABA Pay as direct, and chat/manual payments', () => {
  const khqrEn = classifyInvoicePayment('khqr', null, 'en');
  assert.equal(khqrEn.kind, 'prepaid');
  assert.equal(khqrEn.display, 'Prepaid · KHQR');

  const khqrKm = classifyInvoicePayment('KHQR', null, 'km');
  assert.equal(khqrKm.kind, 'prepaid');
  assert.ok(khqrKm.display.includes('បង់ជាមុន'));

  const aba = classifyInvoicePayment('ABA Pay', null, 'en');
  assert.equal(aba.kind, 'aba');
  assert.equal(aba.display, 'ABA Pay (Direct)');

  const manual = classifyInvoicePayment('Direct / Chat', null, 'en');
  assert.equal(manual.kind, 'manual');
  assert.equal(manual.badgeLabel, 'Direct / Chat');
});

test('sanitizeSignatureDataUrl allows PNG/WebP base64 only and rejects unsafe or oversized payloads', () => {
  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jW0AAAAASUVORK5CYII=';
  const validWebp = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
  assert.equal(sanitizeSignatureDataUrl(validPng), validPng);
  assert.equal(sanitizeSignatureDataUrl(validWebp), validWebp);
  assert.equal(sanitizeSignatureDataUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSignatureDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), null);
  assert.equal(sanitizeSignatureDataUrl(`data:image/png;base64,${'A'.repeat(260_000)}`), null);
});

test('buildInvoiceData applies defaultCreditExpiryDays fallback and embeds escaped signature in HTML', () => {
  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jW0AAAAASUVORK5CYII=';
  const purchaseNoExpiry: Purchase = {
    ...samplePurchase,
    id: 'pur-no-exp',
    billing_cycle: '1m',
    plan_months: 1,
    expires_at: null,
    created_at: '2026-12-01T00:00:00.000Z',
    payment_method: 'Direct / Chat',
    note: 'Paid via Telegram <verified>',
  };

  const siteContent: Record<string, SiteContentRow> = {
    'invoice.signatureDataUrl': {
      id: 'sc-sig-1',
      section: 'invoice',
      key: 'signatureDataUrl',
      value_en: validPng,
      value_km: validPng,
      updated_at: '2026-12-01T00:00:00.000Z',
    },
    'invoice.signerName': {
      id: 'sc-sig-2',
      section: 'invoice',
      key: 'signerName',
      value_en: 'Admin <EDU>',
      value_km: 'Admin <EDU>',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
    'invoice.signerRole': {
      id: 'sc-sig-3',
      section: 'invoice',
      key: 'signerRole',
      value_en: 'Founder',
      value_km: 'ស្ថាបនិក',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
  };

  const data = buildInvoiceData({
    purchase: purchaseNoExpiry,
    siteContent,
    lang: 'en',
    customerName: 'Chanthy',
    customerEmail: 'chanthy@edu.app',
    defaultCreditExpiryDays: 45,
  });

  assert.equal(data.expiresDate, 'Jan 15, 2027');
  assert.equal(data.config.signatureDataUrl, validPng);
  assert.equal(data.config.signerName, 'Admin <EDU>');

  const html = buildInvoiceHtmlDocument(data, null, 'en');
  assert.ok(html.includes(validPng));
  assert.ok(html.includes('Admin &lt;EDU&gt;'));
  assert.ok(html.includes('Paid via Telegram &lt;verified&gt;'));
  assert.ok(!html.includes('<verified>'));
});

test('buildInvoiceData includes both USD money amount and explicit or rate-computed Credit amount in A4 HTML', () => {
  const explicit = buildInvoiceData({
    purchase: { ...samplePurchase, amount: 5 },
    lang: 'en',
    customerName: 'Sophea',
    customerEmail: 'sophea@edu.app',
    credits: 120,
    creditPerUsd: 20,
  });

  assert.equal(explicit.creditsAmount, 120);
  assert.equal(explicit.creditsFormatted, '120 CR');
  assert.equal(explicit.moneyAmountFormatted, '$5.00 USD');
  assert.equal(explicit.unitPriceFormatted, '$5.00');
  assert.equal(explicit.grandTotalFormatted, '$5.00 USD');

  const computed = buildInvoiceData({
    purchase: { ...samplePurchase, amount: 10 },
    lang: 'km',
    customerName: 'Sophea',
    customerEmail: 'sophea@edu.app',
    creditPerUsd: 25,
  });

  assert.equal(computed.creditsAmount, 250);
  assert.equal(computed.creditsFormatted, '250 CR');

  const html = buildInvoiceHtmlDocument(explicit, null, 'en');
  assert.ok(html.includes('@page { size: A4 portrait;'));
  assert.ok(html.includes('Credit Amount'));
  assert.ok(html.includes('Money Amount'));
  assert.ok(html.includes('120 CR'));
  assert.ok(html.includes('$5.00 USD'));
});

