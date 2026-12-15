import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_INVOICE_ORIGIN,
  buildInvoiceData,
  buildInvoiceHtmlDocument,
  resolveInvoiceConfig,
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
  assert.equal(data.paymentDisplay, 'KHQR');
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
