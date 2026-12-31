import type { Purchase, SiteContentRow } from './supabase';

export interface InvoiceConfig {
  qrUrl: string;
  bankInfo: string;
  supportContact: string;
  terms: string;
  signatureDataUrl: string | null;
  signerName: string;
  signerRole: string;
}

export type InvoicePaymentKind = 'prepaid' | 'aba' | 'manual' | 'wing' | 'card';

export interface InvoiceLineView {
  invoiceNo: string;
  issuedDate: string;
  expiresDate: string | null;
  statusLabel: string;
  statusTone: 'paid' | 'pending' | 'failed';
  customerName: string;
  customerEmail: string | null;
  paymentKind: InvoicePaymentKind;
  paymentBadgeLabel: string;
  paymentDisplay: string;
  purchaseNote: string | null;
  serviceTitle: string;
  unlockedFeatures: string[];
  cycleLabel: string;
  validityLabel: string;
  autoExpiryApplied: boolean;
  unitPriceFormatted: string;
  subtotalFormatted: string;
  grandTotalFormatted: string;
  moneyAmountFormatted: string;
  creditsAmount: number;
  creditsFormatted: string;
  currency: string;
  config: InvoiceConfig;
}

export const MAX_SIGNATURE_DATA_URL_LENGTH = 250_000;

const SAFE_SIGNATURE_RE = /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * Strictly accepts only base64 PNG/WebP data URLs within a safe size cap
 * so Admin-drawn signatures can be rendered and exported safely without XSS/SVG risk.
 */
export function sanitizeSignatureDataUrl(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SIGNATURE_DATA_URL_LENGTH) return null;
  return SAFE_SIGNATURE_RE.test(trimmed) ? trimmed : null;
}

export function classifyInvoicePayment(
  rawMethod: string | null | undefined,
  cardLast4: string | null | undefined,
  lang: 'en' | 'km'
): { kind: InvoicePaymentKind; badgeLabel: string; display: string } {
  const isKm = lang === 'km';
  const cleaned = (rawMethod || '').trim();
  const lower = cleaned.toLowerCase();

  if (lower.includes('aba') || lower.includes('payway')) {
    return {
      kind: 'aba',
      badgeLabel: 'ABA Pay',
      display: isKm ? 'ABA Pay (ទូទាត់ផ្ទាល់)' : 'ABA Pay (Direct)',
    };
  }
  if (lower.includes('khqr') || lower.includes('bakong') || lower === 'qr' || lower.includes('qr ')) {
    return {
      kind: 'prepaid',
      badgeLabel: isKm ? 'Prepaid (បង់ជាមុន)' : 'Prepaid',
      display: isKm ? 'Prepaid · KHQR (បង់ជាមុន)' : 'Prepaid · KHQR',
    };
  }
  if (
    lower.includes('chat') ||
    lower.includes('manual') ||
    lower.includes('direct') ||
    lower.includes('admin') ||
    lower.includes('telegram') ||
    lower.includes('messenger') ||
    lower.includes('cash') ||
    lower.includes('transfer')
  ) {
    return {
      kind: 'manual',
      badgeLabel: isKm ? 'បង់ផ្ទាល់ / ឆាត' : 'Direct / Chat',
      display: cleaned || (isKm ? 'បង់ផ្ទាល់តាមឆាត (Admin បញ្ជាក់)' : 'Direct / Chat (Admin Verified)'),
    };
  }
  if (lower.includes('wing')) {
    return {
      kind: 'wing',
      badgeLabel: 'Wing Bank',
      display: 'Wing Bank',
    };
  }
  const upper = (cleaned || 'card').toUpperCase();
  return {
    kind: 'card',
    badgeLabel: cardLast4 ? `${upper} · ${cardLast4}` : upper,
    display: cardLast4 ? `${upper} (•••• ${cardLast4})` : upper,
  };
}

export interface InvoicePurchaseOverride {
  payment_method?: string;
  status?: 'pending' | 'completed' | 'failed';
  amount?: number;
  currency?: string;
  created_at?: string;
  expires_at?: string | null;
  note?: string | null;
  invoice_number?: string | null;
}

const INVOICE_OVERRIDES_STORAGE_KEY = 'edu-invoice-overrides-v1';

export function loadLocalInvoiceOverrides(): Record<string, InvoicePurchaseOverride> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(INVOICE_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, InvoicePurchaseOverride>)
      : {};
  } catch {
    return {};
  }
}

export function saveLocalInvoiceOverride(
  purchaseId: string,
  override: InvoicePurchaseOverride
): void {
  if (typeof window === 'undefined' || !purchaseId) return;
  try {
    const current = loadLocalInvoiceOverrides();
    current[purchaseId] = override;
    window.localStorage.setItem(INVOICE_OVERRIDES_STORAGE_KEY, JSON.stringify(current));
    window.dispatchEvent(new Event('edu-invoice-overrides-updated'));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function applyInvoicePurchaseOverride(
  purchase: Purchase,
  override?: InvoicePurchaseOverride | null
): Purchase {
  if (!override) return purchase;
  return {
    ...purchase,
    ...(typeof override.payment_method === 'string' && override.payment_method.trim()
      ? { payment_method: override.payment_method.trim() }
      : {}),
    ...(override.status === 'pending' || override.status === 'completed' || override.status === 'failed'
      ? { status: override.status }
      : {}),
    ...(typeof override.amount === 'number' && Number.isFinite(override.amount) && override.amount >= 0
      ? { amount: override.amount }
      : {}),
    ...(typeof override.currency === 'string' && override.currency.trim()
      ? { currency: override.currency.trim() }
      : {}),
    ...(typeof override.created_at === 'string' && override.created_at.trim()
      ? { created_at: override.created_at.trim() }
      : {}),
    ...(override.expires_at !== undefined ? { expires_at: override.expires_at } : {}),
    ...(override.note !== undefined ? { note: override.note } : {}),
    ...(typeof override.invoice_number === 'string' && override.invoice_number.trim()
      ? { invoice_number: override.invoice_number.trim() }
      : {}),
  };
}

export const DEFAULT_INVOICE_ORIGIN =
  'https://ais-pre-zafk3wtbe5ddlzptioku3n-886495721821.asia-southeast1.run.app';

export const EDU_OFFICIAL_LOGO_PATH =
  '/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png';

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

  const rawSignature = readContentValue(content, 'invoice', 'signatureDataUrl', lang, '');
  const signatureDataUrl = sanitizeSignatureDataUrl(rawSignature);

  const signerName = readContentValue(
    content,
    'invoice',
    'signerName',
    lang,
    lang === 'km' ? 'អ្នកគ្រប់គ្រង EDU Platform' : 'EDU Platform Admin'
  );

  const signerRole = readContentValue(
    content,
    'invoice',
    'signerRole',
    lang,
    lang === 'km' ? 'ហត្ថលេខាអនុញ្ញាត' : 'Authorized Signature'
  );

  return { qrUrl, bankInfo, supportContact, terms, signatureDataUrl, signerName, signerRole };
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
  defaultCreditExpiryDays?: number;
  purchaseOverride?: InvoicePurchaseOverride | null;
  credits?: number | null;
  creditPerUsd?: number;
}): InvoiceLineView {
  const {
    purchase: rawPurchase,
    lang,
    customerName,
    customerEmail,
    itemName,
    siteContent,
    originUrl,
    defaultCreditExpiryDays,
    purchaseOverride,
    credits,
    creditPerUsd,
  } = params;
  const purchase = applyInvoicePurchaseOverride(rawPurchase, purchaseOverride);
  const isKm = lang === 'km';
  const locale = isKm ? 'km-KH' : 'en-US';

  const issuedDateObj = new Date(purchase.created_at || Date.now());
  const safeIssuedObj = Number.isFinite(issuedDateObj.getTime()) ? issuedDateObj : new Date();

  const invoiceNo =
    purchase.invoice_number ||
    `INV-${safeIssuedObj.getFullYear()}-${purchase.id.slice(0, 6).toUpperCase()}`;

  const issuedDate = safeIssuedObj.toLocaleDateString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const isAnnual = purchase.billing_cycle === '1y' || purchase.plan_months === 12;
  let autoExpiryApplied = false;
  let effectiveExpiryIso: string | null = purchase.expires_at ?? null;
  if (!effectiveExpiryIso) {
    const fallbackDays =
      isAnnual
        ? 365
        : typeof defaultCreditExpiryDays === 'number' && defaultCreditExpiryDays > 0
          ? Math.round(defaultCreditExpiryDays)
          : 0;
    if (fallbackDays > 0) {
      effectiveExpiryIso = new Date(
        safeIssuedObj.getTime() + fallbackDays * 24 * 60 * 60 * 1000
      ).toISOString();
      autoExpiryApplied = true;
    }
  }

  const expiresDateObj = effectiveExpiryIso ? new Date(effectiveExpiryIso) : null;
  const expiresDate =
    expiresDateObj && Number.isFinite(expiresDateObj.getTime())
      ? expiresDateObj.toLocaleDateString(locale, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        })
      : null;

  const cycleLabel = isAnnual
    ? isKm
      ? 'ប្រចាំឆ្នាំ (១២ ខែ)'
      : 'Annual (12 Months)'
    : purchase.item_type === 'plan'
      ? isKm
        ? 'ប្រចាំខែ (១ ខែ)'
        : 'Monthly (1 Month)'
      : isKm
        ? 'កញ្ចប់ Credit / Tool'
        : 'Credit / Tool Purchase';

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

  const classifiedPayment = classifyInvoicePayment(
    purchase.payment_method,
    purchase.card_last4,
    lang
  );

  const rawStatus = String(purchase.status || 'completed').toLowerCase();
  const statusTone: 'paid' | 'pending' | 'failed' =
    rawStatus === 'pending' ? 'pending' : rawStatus === 'failed' ? 'failed' : 'paid';
  const statusLabel =
    statusTone === 'pending'
      ? isKm
        ? 'កំពុងរង់ចាំ (PENDING)'
        : 'PENDING'
      : statusTone === 'failed'
        ? isKm
          ? 'បរាជ័យ (FAILED)'
          : 'FAILED'
        : classifiedPayment.kind === 'prepaid'
          ? isKm
            ? 'បានបង់ជាមុន (PREPAID)'
            : 'PREPAID'
          : isKm
            ? 'បានទូទាត់រួច (PAID)'
            : 'PAID';

  const currency = purchase.currency || 'USD';
  const numericAmount = Math.max(0, Number(purchase.amount) || 0);
  const formattedAmount = `$${numericAmount.toFixed(2)}`;
  const safeRate =
    typeof creditPerUsd === 'number' && Number.isFinite(creditPerUsd) && creditPerUsd > 0
      ? creditPerUsd
      : 20;
  const creditsAmount =
    typeof credits === 'number' && Number.isFinite(credits) && credits >= 0
      ? Math.round(credits)
      : Math.round(numericAmount * safeRate);
  const creditsFormatted = `${creditsAmount.toLocaleString()} CR`;
  const config = resolveInvoiceConfig(siteContent, lang, originUrl);
  const purchaseNote =
    typeof purchase.note === 'string' && purchase.note.trim() ? purchase.note.trim() : null;

  return {
    invoiceNo,
    issuedDate,
    expiresDate,
    statusLabel,
    statusTone,
    customerName: customerName || (isKm ? 'សមាជិក EDU' : 'EDU Member'),
    customerEmail: customerEmail || null,
    paymentKind: classifiedPayment.kind,
    paymentBadgeLabel: classifiedPayment.badgeLabel,
    paymentDisplay: classifiedPayment.display,
    purchaseNote,
    serviceTitle,
    unlockedFeatures: buildUnlockedFeaturesList(purchase, lang),
    cycleLabel,
    validityLabel,
    autoExpiryApplied,
    unitPriceFormatted: formattedAmount,
    subtotalFormatted: `${formattedAmount} ${currency}`,
    grandTotalFormatted: `${formattedAmount} ${currency}`,
    moneyAmountFormatted: `${formattedAmount} ${currency}`,
    creditsAmount,
    creditsFormatted,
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
  body { font-family: 'Kantumruy Pro', 'Plus Jakarta Sans', Arial, sans-serif; background: #f1f5f9; color: #0f172a; margin: 0; padding: 24px 14px; }
  .sheet { max-width: 210mm; min-height: 297mm; margin: 0 auto; background: #ffffff; border-radius: 10px; overflow: hidden; box-shadow: 0 20px 50px rgba(15, 23, 42, 0.12); display: grid; grid-template-columns: 12px 1fr; }
  .edge { background: linear-gradient(180deg, #0ea5e9 0%, #2563eb 50%, #1e3a5f 100%); }
  .inner { display: flex; flex-direction: column; min-width: 0; min-height: 297mm; }
  .top { padding: 28px 32px 20px; display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; flex-wrap: wrap; border-bottom: 1px solid #e2e8f0; }
  .brand { font-size: 22px; font-weight: 800; color: #0f172a; letter-spacing: -0.02em; }
  .inv-title { font-size: 30px; font-weight: 900; color: #0f172a; letter-spacing: 0.04em; text-align: right; }
  .billed { padding: 18px 32px 20px; display: grid; grid-template-columns: 1fr 1fr; gap: 16px; font-size: 13px; }
  .billed-box { border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 10px; padding: 12px 16px; }
  .table-wrap { padding: 0 32px; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  thead th { background: #1e3a5f; color: #ffffff; padding: 12px 14px; font-size: 12px; font-weight: 700; text-align: left; }
  thead th.right { text-align: right; }
  tbody td { padding: 16px 14px; border-bottom: 1px solid #e2e8f0; vertical-align: top; font-size: 13px; }
  .summary { padding: 24px 32px; display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; flex-wrap: wrap; }
  .totals { min-width: 270px; }
  .status-pill { background: #0ea5e9; color: #ffffff; padding: 8px 14px; border-radius: 8px; display: flex; justify-content: space-between; font-size: 13px; font-weight: 700; margin: 8px 0; }
  .grand { display: flex; justify-content: space-between; font-size: 17px; font-weight: 900; color: #1e3a5f; padding-top: 8px; border-top: 2px solid #cbd5e1; }
  .bottom-anchor { margin-top: auto; }
  .footer { background: #1e3a5f; color: #e2e8f0; padding: 20px 32px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; font-size: 11px; line-height: 1.5; }
  .footer h4 { margin: 0 0 6px; color: #ffffff; font-size: 12px; font-weight: 800; }
  @media (max-width: 600px) {
    body { padding: 12px 8px; }
    .sheet { grid-template-columns: 8px 1fr; border-radius: 12px; min-height: auto; }
    .inner { min-height: auto; }
    .top, .billed, .table-wrap, .summary, .footer { padding-left: 16px; padding-right: 16px; }
    .billed { grid-template-columns: 1fr; }
    .inv-title { text-align: left; font-size: 24px; }
    .totals { width: 100%; min-width: 0; }
    .footer { grid-template-columns: 1fr; gap: 12px; }
  }
  @media print {
    @page { size: A4 portrait; margin: 10mm; }
    body { background: #ffffff; padding: 0; }
    .sheet { box-shadow: none; max-width: 100%; min-height: 277mm; border-radius: 0; }
    .inner { min-height: 277mm; }
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="edge"></div>
    <div class="inner">
      <div class="top">
        <div style="display:flex;align-items:center;gap:12px;">
          <img src="${escapeInvoiceHtml(data.config.qrUrl.replace(/\/$/, '') + EDU_OFFICIAL_LOGO_PATH)}" alt="EDU Logo" style="width:46px;height:46px;object-fit:contain;border-radius:10px;" onerror="this.style.display='none'" />
          <div>
            <div class="brand">EDU Platform</div>
            <div style="font-size:12px;color:#64748b;margin-top:2px;">${isKm ? 'ស្ទូឌីយោរៀនសូត្រ និងឧបករណ៍ EDU ឆ្លាតវៃ' : 'Smart Education &amp; AI Studio · Cambodia'}</div>
          </div>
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
        <div class="billed-box">
          <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;">${isKm ? 'វិក្កយបត្រជូន (Invoice To)' : 'Invoice To'}</div>
          <div style="font-size:16px;font-weight:800;color:#0f172a;margin-top:4px;">${escapeInvoiceHtml(data.customerName)}</div>
          ${data.customerEmail ? `<div style="color:#475569;margin-top:2px;">${escapeInvoiceHtml(data.customerEmail)}</div>` : ''}
        </div>
        <div class="billed-box" style="text-align:right;">
          <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;">${isKm ? 'វិធីបង់ប្រាក់' : 'Payment Method'}</div>
          <div style="font-weight:700;color:#0f172a;margin-top:4px;">${escapeInvoiceHtml(data.paymentDisplay)}</div>
          <div style="font-size:12px;font-weight:700;color:#0284c7;margin-top:4px;">${escapeInvoiceHtml(data.moneyAmountFormatted)} · ${escapeInvoiceHtml(data.creditsFormatted)}</div>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${isKm ? 'សេវាកម្ម និងមុខងារ' : 'Service Description'}</th>
              <th>${isKm ? 'រយៈពេល &amp; សុពលភាព' : 'Cycle &amp; Validity'}</th>
              <th class="right">${isKm ? 'ចំនួន Credit' : 'Credits'}</th>
              <th class="right">${isKm ? 'ទឹកប្រាក់ ($)' : 'Amount (USD)'}</th>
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
              <td style="text-align:right;font-weight:700;color:#0284c7;white-space:nowrap;">${escapeInvoiceHtml(data.creditsFormatted)}</td>
              <td style="text-align:right;font-weight:600;white-space:nowrap;">${escapeInvoiceHtml(data.unitPriceFormatted)}</td>
              <td style="text-align:right;font-weight:800;color:#0f172a;white-space:nowrap;">${escapeInvoiceHtml(data.unitPriceFormatted)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="summary">
        ${qrBlock}
        <div class="totals">
          <div style="display:flex;justify-content:space-between;font-size:12px;color:#475569;margin-bottom:4px;">
            <span>${isKm ? 'ចំនួនទឹកប្រាក់ (Amount)' : 'Money Amount'}</span>
            <strong>${escapeInvoiceHtml(data.subtotalFormatted)}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:12px;color:#0284c7;margin-bottom:4px;">
            <span>${isKm ? 'ចំនួន Credit (Credits)' : 'Credit Amount'}</span>
            <strong>${escapeInvoiceHtml(data.creditsFormatted)}</strong>
          </div>
          <div class="status-pill" style="${
            data.statusTone === 'pending'
              ? 'background:#f59e0b;'
              : data.statusTone === 'failed'
                ? 'background:#e11d48;'
                : 'background:#0ea5e9;'
          }">
            <span>${escapeInvoiceHtml(data.statusLabel)}</span>
            <span>${escapeInvoiceHtml(data.unitPriceFormatted)} · ${escapeInvoiceHtml(data.creditsFormatted)}</span>
          </div>
          <div class="grand">
            <span>${isKm ? 'សរុបរួម (Grand Total)' : 'Grand Total'}</span>
            <span>${escapeInvoiceHtml(data.grandTotalFormatted)}</span>
          </div>
        </div>
      </div>

      ${data.purchaseNote ? `<div style="margin:0 32px 16px;padding:10px 14px;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12px;color:#334155;"><strong>${isKm ? 'កំណត់ចំណាំ៖ ' : 'Note: '}</strong>${escapeInvoiceHtml(data.purchaseNote)}</div>` : ''}

      <div class="bottom-anchor">
        <div style="padding:10px 32px 22px;display:flex;justify-content:flex-end;">
          <div style="min-width:210px;text-align:center;">
            <div style="height:60px;overflow:hidden;display:flex;align-items:flex-end;justify-content:center;padding-bottom:4px;">
              ${
                sanitizeSignatureDataUrl(data.config.signatureDataUrl)
                  ? `<img src="${sanitizeSignatureDataUrl(data.config.signatureDataUrl)}" alt="Authorized Signature" style="max-height:52px;max-width:180px;width:auto;height:auto;object-fit:contain;display:block;" />`
                  : `<span style="font-size:11px;color:#94a3b8;font-style:italic;">${isKm ? '(មិនទាន់មានហត្ថលេខា)' : '(No signature set)'}</span>`
              }
            </div>
            <div style="border-top:1.5px solid #334155;padding-top:6px;">
              <div style="font-size:13px;font-weight:800;color:#1e3a5f;">${escapeInvoiceHtml(data.config.signerName)}</div>
              <div style="font-size:11px;color:#64748b;margin-top:1px;">${escapeInvoiceHtml(data.config.signerRole)} · ${escapeInvoiceHtml(data.issuedDate)}</div>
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
  </div>
</body>
</html>`;
}
