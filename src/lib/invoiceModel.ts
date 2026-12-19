import type { Purchase, SiteContentRow } from './supabase';

export interface InvoiceConfig {
  qrUrl: string;
  bankInfo: string;
  supportContact: string;
  terms: string;
}

export interface InvoiceLineView {
  invoiceNo: string;
  issuedDate: string;
  expiresDate: string | null;
  statusLabel: string;
  customerName: string;
  customerEmail: string | null;
  paymentDisplay: string;
  serviceTitle: string;
  unlockedFeatures: string[];
  cycleLabel: string;
  validityLabel: string;
  unitPriceFormatted: string;
  subtotalFormatted: string;
  grandTotalFormatted: string;
  currency: string;
  config: InvoiceConfig;
}

export const DEFAULT_INVOICE_ORIGIN =
  'https://ais-pre-zafk3wtbe5ddlzptioku3n-886495721821.asia-southeast1.run.app';

export function escapeInvoiceHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function readContentValue(
  content: Record<string, SiteContentRow> | undefined,
  section: string,
  key: string,
  lang: 'en' | 'km',
  fallback: string
): string {
  if (!content) return fallback;
  const row = content[`${section}.${key}`];
  if (!row) return fallback;
  const picked = lang === 'km' ? row.value_km || row.value_en : row.value_en || row.value_km;
  return picked && picked.trim() ? picked.trim() : fallback;
}

export function resolveInvoiceConfig(
  content: Record<string, SiteContentRow> | undefined,
  lang: 'en' | 'km',
  originUrl?: string
): InvoiceConfig {
  const safeOrigin =
    originUrl && originUrl.startsWith('http') ? originUrl.replace(/\/$/, '') : DEFAULT_INVOICE_ORIGIN;

  const configuredQr = readContentValue(content, 'invoice', 'qrUrl', lang, '').trim();
  const qrUrl = configuredQr.startsWith('http') ? configuredQr : safeOrigin;

  const bankInfo = readContentValue(
    content,
    'invoice',
    'bankInfo',
    lang,
    lang === 'km'
      ? 'ABA Bank / KHQR · គណនី EDU Digital'
      : 'ABA Bank / KHQR · EDU Digital Account'
  );

  const supportContact = readContentValue(
    content,
    'invoice',
    'supportContact',
    lang,
    'Khouvchvea123@gmail.com · +855 97 8114 331'
  );

  const terms = readContentValue(
    content,
    'invoice',
    'terms',
    lang,
    lang === 'km'
      ? 'បើកដំណើរការភ្លាមៗបន្ទាប់ពីបង់ប្រាក់ និងមានសុពលភាពដល់ថ្ងៃផុតកំណត់ខាងលើ។'
      : 'Instant digital activation upon payment. Valid through the expiry date stated.'
  );

  return { qrUrl, bankInfo, supportContact, terms };
}

export function buildUnlockedFeaturesList(
  purchase: Purchase,
  lang: 'en' | 'km'
): string[] {
  const isKm = lang === 'km';
  if (purchase.item_type === 'plan') {
    return isKm
      ? [
          'ប្រើប្រាស់ឧបករណ៍ AI ទាំងអស់ឥតដែនកំណត់',
          'ស្ទូឌីយោរូបថត 4x6 HD (ឈុត & វែនតា)',
          'របាយការណ៍ប្រជុំសំឡេង + Word & PDF',
          'រក្សាទុកប្រវត្តិសិក្សាលើ Cloud ឆ្លងឧបករណ៍',
        ]
      : [
          'Unlimited access to all AI study & work tools',
          '4x6 AI Photo Studio (Real Suits, Glasses & Print Sheet)',
          'Meeting Voice Report with Word (.doc) & PDF Export',
          'Cross-device Cloud Study History & Priority Access',
        ];
  }

  return isKm
    ? [
        'ដោះសោឧបករណ៍ AI ពិសេសពេញលេញ',
        'ទាញយកឯកសារ Word / PDF / រូបភាព HD',
        'រក្សាទុកប្រវត្តិលើគណនី Cloud ផ្ទាល់ខ្លួន',
      ]
    : [
        'Full Premium AI Tool Access',
        'High-Resolution Word / PDF / Image Downloads',
        'Saved Cloud History Linked to Your Account',
      ];
}

export function buildInvoiceData(params: {
  purchase: Purchase;
  lang: 'en' | 'km';
  customerName?: string | null;
  customerEmail?: string | null;
  itemName?: string;
  siteContent?: Record<string, SiteContentRow>;
  originUrl?: string;
}): InvoiceLineView {
  const { purchase, lang, customerName, customerEmail, itemName, siteContent, originUrl } = params;
  const isKm = lang === 'km';
  const locale = isKm ? 'km-KH' : 'en-US';

  const invoiceNo =
    purchase.invoice_number ||
    `INV-${new Date(purchase.created_at).getFullYear()}-${purchase.id.slice(0, 6).toUpperCase()}`;

  const issuedDate = new Date(purchase.created_at).toLocaleDateString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const expiresDate = purchase.expires_at
    ? new Date(purchase.expires_at).toLocaleDateString(locale, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  const isAnnual = purchase.billing_cycle === '1y' || purchase.plan_months === 12;
  const cycleLabel = isAnnual
    ? isKm
      ? 'ប្រចាំឆ្នាំ (១២ ខែ)'
      : 'Annual (12 Months)'
    : purchase.item_type === 'plan'
      ? isKm
        ? 'ប្រចាំខែ (១ ខែ)'
        : 'Monthly (1 Month)'
      : isKm
        ? 'ទិញម្តង (អចិន្ត្រៃយ៍)'
        : 'One-Time Unlock';

  const validityLabel = expiresDate
    ? isKm
      ? `សុពលភាព៖ ${issuedDate} → ${expiresDate}`
      : `Valid: ${issuedDate} → ${expiresDate}`
    : isKm
      ? `ចេញថ្ងៃទី ${issuedDate}`
      : `Issued ${issuedDate}`;

  const serviceTitle =
    itemName ||
    (purchase.item_type === 'plan'
      ? isKm
        ? 'សមាជិកភាព EDU Pro'
        : 'EDU Pro Membership'
      : isKm
        ? 'ឧបករណ៍ AI ពិសេស EDU'
        : 'EDU Premium AI Tool');

  const paymentMethod = (purchase.payment_method || 'card').toUpperCase();
  const paymentDisplay = purchase.card_last4
    ? `${paymentMethod} (•••• ${purchase.card_last4})`
    : paymentMethod;

  const currency = purchase.currency || 'USD';
  const formattedAmount = `$${Number(purchase.amount).toFixed(2)}`;
  const config = resolveInvoiceConfig(siteContent, lang, originUrl);

  return {
    invoiceNo,
    issuedDate,
    expiresDate,
    statusLabel: isKm ? 'បានទូទាត់រួច (PAID)' : 'PAID',
    customerName: customerName || (isKm ? 'សមាជិក EDU' : 'EDU Member'),
    customerEmail: customerEmail || null,
    paymentDisplay,
    serviceTitle,
    unlockedFeatures: buildUnlockedFeaturesList(purchase, lang),
    cycleLabel,
    validityLabel,
    unitPriceFormatted: formattedAmount,
    subtotalFormatted: `${formattedAmount} ${currency}`,
    grandTotalFormatted: `${formattedAmount} ${currency}`,
    currency,
    config,
  };
}

export function buildInvoiceHtmlDocument(
  data: InvoiceLineView,
  qrDataUrl: string | null,
  lang: 'en' | 'km'
): string {
  const isKm = lang === 'km';
  const featuresHtml = data.unlockedFeatures
    .map((f) => `<li style="margin:2px 0;color:#475569;font-size:12px;">• ${escapeInvoiceHtml(f)}</li>`)
    .join('');

  const qrBlock = qrDataUrl
    ? `<div style="display:flex;align-items:center;gap:12px;">
        <img src="${qrDataUrl}" alt="Invoice QR Code" style="width:88px;height:88px;border:1px solid #e2e8f0;border-radius:10px;padding:4px;background:#fff;" />
        <div>
          <div style="font-size:11px;font-weight:700;color:#1e3a5f;text-transform:uppercase;letter-spacing:0.04em;">${isKm ? 'ស្កេន QR បើកគេហទំព័រ EDU' : 'Scan QR to Visit EDU'}</div>
          <div style="font-size:11px;color:#0284c7;word-break:break-all;margin-top:3px;max-width:210px;">${escapeInvoiceHtml(data.config.qrUrl)}</div>
        </div>
      </div>`
    : `<div style="font-size:11px;color:#0284c7;">${escapeInvoiceHtml(data.config.qrUrl)}</div>`;

  return `<!DOCTYPE html>
<html lang="${isKm ? 'km' : 'en'}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeInvoiceHtml(data.invoiceNo)}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: 'Kantumruy Pro', 'Plus Jakarta Sans', Arial, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 28px 14px; }
  .sheet { max-width: 780px; margin: 0 auto; background: #ffffff; border-radius: 14px; overflow: hidden; box-shadow: 0 20px 50px rgba(15, 23, 42, 0.12); display: grid; grid-template-columns: 12px 1fr; }
  .edge { background: linear-gradient(180deg, #0ea5e9 0%, #2563eb 100%); }
  .inner { display: flex; flex-direction: column; min-width: 0; }
  .top { padding: 28px 32px 20px; display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; flex-wrap: wrap; }
  .brand { font-size: 22px; font-weight: 800; color: #0f172a; letter-spacing: -0.02em; }
  .inv-title { font-size: 30px; font-weight: 900; color: #0f172a; letter-spacing: 0.04em; text-align: right; }
  .billed { padding: 0 32px 20px; display: flex; justify-content: space-between; gap: 20px; font-size: 13px; flex-wrap: wrap; }
  .table-wrap { padding: 0 32px; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  thead th { background: #1e3a5f; color: #ffffff; padding: 12px 16px; font-size: 12px; font-weight: 700; text-align: left; }
  thead th.right { text-align: right; }
  tbody td { padding: 16px; border-bottom: 1px solid #e2e8f0; vertical-align: top; font-size: 13px; }
  .summary { padding: 22px 32px; display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; flex-wrap: wrap; }
  .totals { min-width: 250px; }
  .status-pill { background: #0ea5e9; color: #ffffff; padding: 8px 14px; border-radius: 8px; display: flex; justify-content: space-between; font-size: 13px; font-weight: 700; margin: 8px 0; }
  .grand { display: flex; justify-content: space-between; font-size: 18px; font-weight: 900; color: #1e3a5f; padding-top: 6px; border-top: 2px solid #cbd5e1; }
  .footer { background: #1e3a5f; color: #e2e8f0; padding: 20px 32px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; font-size: 11px; line-height: 1.5; }
  .footer h4 { margin: 0 0 6px; color: #ffffff; font-size: 12px; font-weight: 800; }
  @media (max-width: 600px) {
    body { padding: 12px 8px; }
    .sheet { grid-template-columns: 8px 1fr; border-radius: 12px; }
    .top, .billed, .table-wrap, .summary, .footer { padding-left: 16px; padding-right: 16px; }
    .inv-title { text-align: left; font-size: 24px; }
    .totals { width: 100%; min-width: 0; }
    .footer { grid-template-columns: 1fr; gap: 12px; }
  }
  @media print {
    body { background: #ffffff; padding: 0; }
    .sheet { box-shadow: none; max-width: 100%; }
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="edge"></div>
    <div class="inner">
      <div class="top">
        <div>
          <div class="brand">EDU AI Platform</div>
          <div style="font-size:12px;color:#64748b;margin-top:4px;">Smart Education &amp; AI Studio · Cambodia</div>
        </div>
        <div>
          <div class="inv-title">INVOICE</div>
          <div style="font-size:12px;color:#475569;text-align:right;margin-top:6px;">
            <div><strong>${isKm ? 'កាលបរិច្ឆេទ' : 'Date'}:</strong> ${escapeInvoiceHtml(data.issuedDate)}</div>
            <div><strong>${isKm ? 'លេខវិក្កយបត្រ' : 'Invoice No.'}:</strong> ${escapeInvoiceHtml(data.invoiceNo)}</div>
          </div>
        </div>
      </div>

      <div class="billed">
        <div>
          <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;">${isKm ? 'វិក្កយបត្រជូន (Invoice To)' : 'Invoice To'}</div>
          <div style="font-size:16px;font-weight:800;color:#0f172a;margin-top:4px;">${escapeInvoiceHtml(data.customerName)}</div>
          ${data.customerEmail ? `<div style="color:#475569;margin-top:2px;">${escapeInvoiceHtml(data.customerEmail)}</div>` : ''}
        </div>
        <div style="text-align:right;">
          <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;">${isKm ? 'វិធីបង់ប្រាក់' : 'Payment'}</div>
          <div style="font-weight:700;color:#0f172a;margin-top:4px;">${escapeInvoiceHtml(data.paymentDisplay)}</div>
        </div>
      </div>

      <div style="padding:0 32px;">
        <table>
          <thead>
            <tr>
              <th>${isKm ? 'សេវាកម្ម និងមុខងារ' : 'Service Description'}</th>
              <th>${isKm ? 'រយៈពេល &amp; សុពលភាព' : 'Cycle &amp; Validity'}</th>
              <th class="right">${isKm ? 'តម្លៃ' : 'Price'}</th>
              <th class="right">${isKm ? 'សរុប' : 'Total'}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <div style="font-weight:800;color:#0f172a;font-size:14px;">${escapeInvoiceHtml(data.serviceTitle)}</div>
                <ul style="list-style:none;padding:0;margin:6px 0 0;">${featuresHtml}</ul>
              </td>
              <td>
                <div style="font-weight:700;color:#0f172a;">${escapeInvoiceHtml(data.cycleLabel)}</div>
                <div style="font-size:12px;color:#0284c7;margin-top:4px;">${escapeInvoiceHtml(data.validityLabel)}</div>
              </td>
              <td style="text-align:right;font-weight:600;white-space:nowrap;">${escapeInvoiceHtml(data.unitPriceFormatted)}</td>
              <td style="text-align:right;font-weight:800;color:#0f172a;white-space:nowrap;">${escapeInvoiceHtml(data.unitPriceFormatted)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="summary">
        ${qrBlock}
        <div class="totals">
          <div style="display:flex;justify-content:space-between;font-size:12px;color:#475569;">
            <span>${isKm ? 'សរុបរង (Subtotal)' : 'Subtotal'}</span>
            <strong>${escapeInvoiceHtml(data.subtotalFormatted)}</strong>
          </div>
          <div class="status-pill">
            <span>${escapeInvoiceHtml(data.statusLabel)}</span>
            <span>${escapeInvoiceHtml(data.unitPriceFormatted)}</span>
          </div>
          <div class="grand">
            <span>${isKm ? 'សរុបរួម (Grand Total)' : 'Grand Total'}</span>
            <span>${escapeInvoiceHtml(data.grandTotalFormatted)}</span>
          </div>
        </div>
      </div>

      <div class="footer">
        <div>
          <h4>${isKm ? 'ព័ត៌មានបង់ប្រាក់' : 'Payment Info'}</h4>
          <div>${escapeInvoiceHtml(data.config.bankInfo)}</div>
        </div>
        <div>
          <h4>${isKm ? 'សំណួរ និងជំនួយ' : 'Question ?'}</h4>
          <div>${escapeInvoiceHtml(data.config.supportContact)}</div>
        </div>
        <div>
          <h4>${isKm ? 'លក្ខខណ្ឌសេវាកម្ម' : 'Terms &amp; Conditions'}</h4>
          <div>${escapeInvoiceHtml(data.config.terms)}</div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}
