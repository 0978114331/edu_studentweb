import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Printer,
  QrCode,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import type { Purchase } from '@/lib/supabase';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import {
  EDU_OFFICIAL_LOGO_PATH,
  buildInvoiceData,
  buildInvoiceHtmlDocument,
  loadLocalInvoiceOverrides,
  sanitizeSignatureDataUrl,
  type InvoicePurchaseOverride,
} from '@/lib/invoiceModel';

export interface InvoiceOptionItem {
  purchase: Purchase;
  credits?: number | null;
  itemName?: string;
  label?: string;
}

interface InvoiceModalProps {
  open: boolean;
  onClose: () => void;
  purchase: Purchase | null;
  customerName?: string | null;
  customerEmail?: string | null;
  itemName?: string;
  credits?: number | null;
  creditPerUsd?: number;
  invoiceOptions?: InvoiceOptionItem[];
  onSelectPurchase?: (option: InvoiceOptionItem) => void;
  defaultCreditExpiryDays?: number;
  purchaseOverride?: InvoicePurchaseOverride | null;
  onConfirmPurchase?: (purchase: Purchase) => Promise<void>;
  confirming?: boolean;
}

export default function InvoiceModal({
  open,
  onClose,
  purchase,
  customerName,
  customerEmail,
  itemName,
  credits,
  creditPerUsd,
  invoiceOptions,
  onSelectPurchase,
  defaultCreditExpiryDays,
  purchaseOverride,
  onConfirmPurchase,
  confirming = false,
}: InvoiceModalProps) {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const { content } = useSiteContent();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [overrideVersion, setOverrideVersion] = useState(0);

  useEffect(() => {
    const onOverrides = () => setOverrideVersion((v) => v + 1);
    window.addEventListener('edu-invoice-overrides-updated', onOverrides);
    return () => window.removeEventListener('edu-invoice-overrides-updated', onOverrides);
  }, []);

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('edu-invoice-open');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.classList.remove('edu-invoice-open');
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : undefined;

  const matchedOption = useMemo(() => {
    if (!purchase || !Array.isArray(invoiceOptions)) return undefined;
    return invoiceOptions.find((opt) => opt.purchase.id === purchase.id);
  }, [invoiceOptions, purchase]);

  const effectiveCredits = credits ?? matchedOption?.credits;
  const effectiveItemName = itemName ?? matchedOption?.itemName;

  const invoice = useMemo(() => {
    if (!purchase) return null;
    const localOverrides = loadLocalInvoiceOverrides();
    const resolvedOverride = purchaseOverride ?? localOverrides[purchase.id] ?? null;
    return buildInvoiceData({
      purchase,
      lang,
      customerName,
      customerEmail,
      itemName: effectiveItemName,
      siteContent: content,
      originUrl,
      defaultCreditExpiryDays,
      purchaseOverride: resolvedOverride,
      credits: effectiveCredits,
      creditPerUsd,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, creditPerUsd, customerEmail, customerName, defaultCreditExpiryDays, effectiveCredits, effectiveItemName, lang, originUrl, overrideVersion, purchase, purchaseOverride]);

  useEffect(() => {
    if (!open || !invoice?.config.qrUrl) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(invoice.config.qrUrl, {
      width: 160,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [invoice?.config.qrUrl, open]);

  if (!open || !purchase || !invoice || typeof document === 'undefined') return null;

  function handleDownloadReceipt() {
    if (!invoice) return;
    const html = buildInvoiceHtmlDocument(invoice, qrDataUrl, lang);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${invoice.invoiceNo}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const safeSignatureSrc = sanitizeSignatureDataUrl(invoice.config.signatureDataUrl);

  return createPortal(
    <div className="edu-invoice-portal-root fixed inset-0 z-[110] flex items-center justify-center p-2 sm:p-5 animate-fade-in">
      <div
        className="absolute inset-0 bg-slate-950/75 backdrop-blur-sm print:hidden"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={isKm ? 'វិក្កយបត្រឌីជីថល EDU' : 'EDU Digital Invoice'}
        data-testid="digital-invoice-modal"
        className="edu-invoice-sheet-dialog relative w-full max-w-[820px] max-h-[94dvh] overflow-y-auto overflow-x-hidden rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 animate-fade-in-up"
      >
        {/* Sticky Top Action Bar (hidden on print) */}
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-6 py-2.5 bg-slate-50/95 backdrop-blur border-b border-slate-200 print:hidden">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                invoice.statusTone === 'pending'
                  ? 'bg-amber-100 text-amber-700'
                  : invoice.statusTone === 'failed'
                    ? 'bg-rose-100 text-rose-700'
                    : invoice.paymentKind === 'prepaid'
                      ? 'bg-sky-100 text-sky-700'
                      : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              <CheckCircle2 className="w-3 h-3" />
              {invoice.statusTone === 'pending'
                ? isKm ? 'កំពុងរង់ចាំ' : 'PENDING'
                : invoice.statusTone === 'failed'
                  ? isKm ? 'បរាជ័យ' : 'FAILED'
                  : invoice.paymentKind === 'prepaid'
                    ? 'PREPAID'
                    : isKm ? 'រួចរាល់' : 'PAID'}
            </span>
            <span className="text-xs font-bold text-slate-700 tabular-nums truncate">
              {invoice.invoiceNo}
            </span>
            {invoiceOptions && invoiceOptions.length > 1 && onSelectPurchase && (
              <select
                aria-label={isKm ? 'ជ្រើសរើសវិក្កយបត្រ' : 'Select invoice'}
                data-testid="invoice-record-selector"
                value={purchase.id}
                onChange={(e) => {
                  const next = invoiceOptions.find((o) => o.purchase.id === e.target.value);
                  if (next) onSelectPurchase(next);
                }}
                className="max-w-[210px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 focus:border-[#1e3a5f] focus:outline-none"
              >
                {invoiceOptions.map((opt) => (
                  <option key={opt.purchase.id} value={opt.purchase.id}>
                    {opt.label ||
                      `${opt.purchase.created_at.slice(0, 10)} · $${Number(opt.purchase.amount).toFixed(2)} (${(opt.credits ?? Math.round(Number(opt.purchase.amount) * (creditPerUsd || 20))).toLocaleString()} CR)`}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {onConfirmPurchase && invoice.statusTone !== 'paid' && (
              <button
                type="button"
                disabled={confirming}
                onClick={() => void onConfirmPurchase(purchase)}
                data-testid="invoice-confirm-btn"
                className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 text-xs font-bold inline-flex items-center gap-1.5 transition disabled:opacity-60"
              >
                {confirming ? (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isKm ? 'បញ្ជាក់ការទូទាត់' : 'Confirm'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadReceipt}
              data-testid="invoice-download-btn"
              className="px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{isKm ? 'ទាញយក' : 'Download'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              data-testid="invoice-print-btn"
              className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-[#1e3a5f] text-white hover:bg-[#162d4b] text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span>{isKm ? 'បោះពុម្ព A4' : 'Print A4'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[34px] min-w-[34px] grid place-items-center rounded-lg text-slate-500 hover:bg-slate-200/80 hover:text-slate-800 transition"
              aria-label={isKm ? 'បិទវិក្កយបត្រ' : 'Close invoice'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Full-Page A4 Digital Invoice Sheet */}
        <div
          data-testid="invoice-a4-sheet"
          className="edu-invoice-a4-frame grid grid-cols-[6px_1fr] sm:grid-cols-[12px_1fr] bg-white sm:min-h-[268mm] print:min-h-[277mm]"
        >
          <div
            aria-hidden="true"
            className="bg-gradient-to-b from-sky-500 via-blue-600 to-[#1e3a5f]"
          />

          <div className="flex flex-col min-w-0">
            {/* Document Header: Official EDU Brand Logo + INVOICE Title & Metadata */}
            <div className="px-4 sm:px-8 pt-6 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={EDU_OFFICIAL_LOGO_PATH}
                  alt={isKm ? 'និមិត្តសញ្ញា EDU Platform' : 'EDU Platform Logo'}
                  data-testid="invoice-brand-logo"
                  className="w-11 h-11 sm:w-12 sm:h-12 object-contain rounded-xl bg-white p-0.5 border border-slate-200/80 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
                    EDU Platform
                  </div>
                  <div className="text-[11px] sm:text-xs text-slate-500 font-medium truncate">
                    {isKm ? 'ស្ទូឌីយោរៀនសូត្រ និងឧបករណ៍ EDU ឆ្លាតវៃ' : 'Smart Learning & EDU Studio · Cambodia'}
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 sm:bg-transparent px-3 py-2 sm:p-0 border border-slate-200/70 sm:border-0 sm:text-right flex sm:block items-center justify-between gap-2">
                <div>
                  <div className="text-xl sm:text-3xl font-black tracking-wider text-slate-900 leading-none">
                    INVOICE
                  </div>
                  <div className="text-[10px] font-semibold text-sky-700 sm:hidden mt-0.5">
                    {isKm ? 'វិក្កយបត្រឌីជីថលផ្លូវការ' : 'Official Receipt'}
                  </div>
                </div>
                <div className="sm:mt-2 space-y-0.5 text-[11px] sm:text-xs text-slate-600 tabular-nums text-right">
                  <div>
                    <span className="font-semibold text-slate-500">
                      {isKm ? 'ថ្ងៃចេញ៖ ' : 'Date: '}
                    </span>
                    <span className="font-bold text-slate-900">{invoice.issuedDate}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-500">
                      {isKm ? 'លេខវិក្កយបត្រ៖ ' : 'Invoice No.: '}
                    </span>
                    <span className="font-bold text-slate-900 font-mono">{invoice.invoiceNo}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Billed To & Payment Method Tiles */}
            <div className="px-4 sm:px-8 py-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-3 min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isKm ? 'វិក្កយបត្រជូន (Invoice To)' : 'Invoice To'}
                </div>
                <div className="font-extrabold text-sm sm:text-base text-slate-900 mt-0.5 truncate">
                  {invoice.customerName}
                </div>
                {invoice.customerEmail && (
                  <div className="text-[11px] sm:text-xs text-slate-600 break-all mt-0.5">
                    {invoice.customerEmail}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-3 sm:text-right min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isKm ? 'វិធីទូទាត់ (Payment Method)' : 'Payment Method'}
                </div>
                <div className="font-bold text-xs sm:text-sm text-slate-800 mt-0.5 flex flex-wrap sm:justify-end items-center gap-1.5">
                  <span>{invoice.paymentDisplay}</span>
                </div>
                <div className="mt-1 flex flex-wrap sm:justify-end items-center gap-2 text-[11px]">
                  <span
                    className={`inline-flex items-center gap-1 font-bold ${
                      invoice.statusTone === 'pending'
                        ? 'text-amber-600'
                        : invoice.statusTone === 'failed'
                          ? 'text-rose-600'
                          : invoice.paymentKind === 'prepaid'
                            ? 'text-sky-700'
                            : 'text-emerald-700'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{invoice.statusLabel}</span>
                  </span>
                  <span className="font-mono font-bold text-[#1e3a5f] tabular-nums">
                    {invoice.unitPriceFormatted} · {invoice.creditsFormatted}
                  </span>
                </div>
              </div>
            </div>

            {/* Mobile Itemized Receipt Card (zero horizontal overflow on narrow phones, hidden on print) */}
            <div className="sm:hidden print:hidden px-4 pb-3">
              <div className="rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="bg-[#1e3a5f] text-white px-3 py-2 flex items-center justify-between gap-2 text-xs font-bold">
                  <span>{isKm ? 'បរិយាយសេវាកម្ម' : 'Service Details'}</span>
                  <span className="tabular-nums">
                    {invoice.unitPriceFormatted} · {invoice.creditsFormatted}
                  </span>
                </div>
                <div className="bg-slate-50/60 p-3 space-y-2.5">
                  <div>
                    <div className="font-extrabold text-xs sm:text-sm text-slate-900">
                      {invoice.serviceTitle}
                    </div>
                    <ul className="mt-1.5 space-y-0.5 text-[11px] text-slate-600">
                      {invoice.unlockedFeatures.map((feat) => (
                        <li key={feat} className="flex items-start gap-1.5">
                          <span className="text-sky-600 font-bold leading-4">•</span>
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="pt-2 border-t border-slate-200/80 grid grid-cols-3 gap-2 text-[11px]">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {isKm ? 'សុពលភាព' : 'Validity'}
                      </div>
                      <div className="font-bold text-slate-800 mt-0.5">{invoice.cycleLabel}</div>
                      <div className="text-[10px] font-semibold text-sky-700 mt-0.5 tabular-nums">
                        {invoice.validityLabel}
                      </div>
                    </div>
                    <div className="text-center">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Credit
                      </div>
                      <div className="font-extrabold text-xs text-sky-700 mt-0.5 tabular-nums">
                        {invoice.creditsFormatted}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {isKm ? 'ទឹកប្រាក់' : 'Amount'}
                      </div>
                      <div className="font-extrabold text-xs text-slate-900 mt-0.5 tabular-nums">
                        {invoice.unitPriceFormatted}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Desktop & A4 Print Navy Itemized Table */}
            <div className="hidden sm:block print:block px-8 pb-5">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="bg-[#1e3a5f] text-white text-[11px] font-bold">
                    <th className="py-2.5 px-3.5 rounded-tl-lg">
                      {isKm ? 'បរិយាយសេវាកម្ម' : 'Service Description'}
                    </th>
                    <th className="py-2.5 px-3.5">
                      {isKm ? 'រយៈពេល & សុពលភាព' : 'Cycle & Validity'}
                    </th>
                    <th className="py-2.5 px-3.5 text-right">
                      {isKm ? 'ចំនួន Credit' : 'Credits'}
                    </th>
                    <th className="py-2.5 px-3.5 text-right">
                      {isKm ? 'ទឹកប្រាក់ ($)' : 'Amount (USD)'}
                    </th>
                    <th className="py-2.5 px-3.5 text-right rounded-tr-lg">
                      {isKm ? 'សរុប' : 'Total'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  <tr className="bg-slate-50/60">
                    <td className="py-3.5 px-3.5 align-top">
                      <div className="font-extrabold text-sm text-slate-900">{invoice.serviceTitle}</div>
                      <ul className="mt-1.5 space-y-1 text-[11px] text-slate-600">
                        {invoice.unlockedFeatures.map((feat) => (
                          <li key={feat}>• {feat}</li>
                        ))}
                      </ul>
                    </td>
                    <td className="py-3.5 px-3.5 align-top">
                      <div className="font-bold text-slate-800">{invoice.cycleLabel}</div>
                      <div className="text-[11px] font-semibold text-sky-700 mt-0.5 tabular-nums">
                        {invoice.validityLabel}
                      </div>
                    </td>
                    <td className="py-3.5 px-3.5 align-top text-right font-extrabold text-sky-700 font-mono tabular-nums whitespace-nowrap">
                      {invoice.creditsFormatted}
                    </td>
                    <td className="py-3.5 px-3.5 align-top text-right font-semibold text-slate-700 font-mono tabular-nums whitespace-nowrap">
                      {invoice.unitPriceFormatted}
                    </td>
                    <td className="py-3.5 px-3.5 align-top text-right font-extrabold text-slate-900 font-mono tabular-nums whitespace-nowrap">
                      {invoice.unitPriceFormatted}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Summary: Totals (Money + Credit) & Scannable QR Code */}
            <div className="px-4 sm:px-8 pb-4 flex flex-col-reverse sm:flex-row sm:items-end justify-between gap-4">
              <div
                data-testid="invoice-qr-block"
                className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 w-full sm:w-auto"
              >
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={isKm ? 'QR Code បើកគេហទំព័រ EDU' : 'EDU Platform QR Code'}
                    data-testid="invoice-qr-image"
                    className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg bg-white p-1 border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 text-slate-400">
                    <QrCode className="w-7 h-7" />
                  </div>
                )}
                <div className="min-w-0 flex-1 sm:max-w-[210px]">
                  <div className="text-[10px] font-extrabold text-[#1e3a5f] uppercase tracking-wide">
                    {isKm ? 'ស្កេន QR បើកគេហទំព័រ' : 'Scan QR to Access EDU'}
                  </div>
                  <p className="text-[10px] sm:text-[11px] text-slate-500 mt-0.5 leading-snug">
                    {isKm
                      ? 'ស្កេនដើម្បីចូលគេហទំព័រផ្លូវការ និងផ្ទៀងផ្ទាត់វិក្កយបត្រ'
                      : 'Scan to open official EDU portal & verify receipt'}
                  </p>
                  <a
                    href={invoice.config.qrUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 hover:underline mt-0.5 max-w-full"
                  >
                    <span className="truncate max-w-[180px] sm:max-w-[175px]">{invoice.config.qrUrl}</span>
                    <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                  </a>
                </div>
              </div>

              <div
                data-testid="invoice-totals-summary"
                className="w-full sm:w-auto sm:min-w-[265px] rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:border-0 sm:bg-transparent sm:p-0 space-y-2"
              >
                <div className="flex items-center justify-between text-xs text-slate-600 px-0.5">
                  <span>{isKm ? 'ចំនួនទឹកប្រាក់ (Amount)' : 'Money Amount'}</span>
                  <span className="font-bold text-slate-900 font-mono tabular-nums">
                    {invoice.subtotalFormatted}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-sky-700 px-0.5">
                  <span>{isKm ? 'ចំនួន Credit (Credits)' : 'Credit Amount'}</span>
                  <span className="font-extrabold font-mono tabular-nums">
                    {invoice.creditsFormatted}
                  </span>
                </div>
                <div
                  className={`flex items-center justify-between rounded-lg text-white px-3 py-2 text-xs font-bold shadow-sm ${
                    invoice.statusTone === 'pending'
                      ? 'bg-amber-500'
                      : invoice.statusTone === 'failed'
                        ? 'bg-rose-600'
                        : 'bg-sky-500'
                  }`}
                >
                  <span>{invoice.statusLabel}</span>
                  <span className="font-mono tabular-nums">
                    {invoice.unitPriceFormatted} · {invoice.creditsFormatted}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-2 border-t-2 border-slate-300 px-0.5 text-sm sm:text-base font-black text-[#1e3a5f]">
                  <span>{isKm ? 'សរុបរួម (Grand Total)' : 'Grand Total'}</span>
                  <span className="font-mono tabular-nums">{invoice.grandTotalFormatted}</span>
                </div>
              </div>
            </div>

            {invoice.purchaseNote && (
              <div className="px-4 sm:px-8 pb-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2 text-xs text-slate-700">
                  <span className="font-bold text-slate-900">
                    {isKm ? 'កំណត់ចំណាំ៖ ' : 'Note: '}
                  </span>
                  {invoice.purchaseNote}
                </div>
              </div>
            )}

            {/* Bottom Anchor for Full-Page A4 Balance: Signature + Dark Navy Footer */}
            <div className="mt-auto">
              <div className="px-4 sm:px-8 pt-2 pb-5 flex justify-end">
                <div className="w-[210px] sm:w-[230px] text-center" data-testid="invoice-signature-block">
                  <div className="h-[60px] overflow-hidden flex items-end justify-center pb-1">
                    {safeSignatureSrc ? (
                      <img
                        src={safeSignatureSrc}
                        alt={invoice.config.signerName}
                        className="max-h-[54px] max-w-[185px] w-auto h-auto object-contain block"
                      />
                    ) : (
                      <span className="text-[11px] italic text-slate-400">
                        {isKm ? '(មិនទាន់មានហត្ថលេខា)' : '(No signature set)'}
                      </span>
                    )}
                  </div>
                  <div className="border-t border-slate-400 pt-1.5">
                    <div className="text-xs font-extrabold text-[#1e3a5f] truncate">
                      {invoice.config.signerName}
                    </div>
                    <div className="text-[10px] text-slate-500 tabular-nums truncate">
                      {invoice.config.signerRole} · {invoice.issuedDate}
                    </div>
                  </div>
                </div>
              </div>

              {/* Dark Navy Footer */}
              <div className="bg-[#1e3a5f] text-slate-200 px-4 sm:px-8 py-4 grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 text-[10px] sm:text-[11px] leading-relaxed">
                <div>
                  <div className="font-extrabold text-white mb-0.5">
                    {isKm ? 'ព័ត៌មានបង់ប្រាក់' : 'Payment Info'}
                  </div>
                  <p className="text-slate-300">{invoice.config.bankInfo}</p>
                </div>
                <div className="pt-2 sm:pt-0 border-t border-white/10 sm:border-0">
                  <div className="font-extrabold text-white mb-0.5">
                    {isKm ? 'សំណួរ និងជំនួយ' : 'Support & Questions'}
                  </div>
                  <p className="text-slate-300 break-words">{invoice.config.supportContact}</p>
                </div>
                <div className="pt-2 sm:pt-0 border-t border-white/10 sm:border-0">
                  <div className="font-extrabold text-white mb-0.5">
                    {isKm ? 'លក្ខខណ្ឌសេវាកម្ម' : 'Terms & Conditions'}
                  </div>
                  <p className="text-slate-300">{invoice.config.terms}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
