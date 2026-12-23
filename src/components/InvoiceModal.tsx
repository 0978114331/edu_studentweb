import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  GraduationCap,
  Printer,
  QrCode,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import type { Purchase } from '@/lib/supabase';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import {
  buildInvoiceData,
  buildInvoiceHtmlDocument,
  loadLocalInvoiceOverrides,
  sanitizeSignatureDataUrl,
  type InvoicePurchaseOverride,
} from '@/lib/invoiceModel';

interface InvoiceModalProps {
  open: boolean;
  onClose: () => void;
  purchase: Purchase | null;
  customerName?: string | null;
  customerEmail?: string | null;
  itemName?: string;
  defaultCreditExpiryDays?: number;
  purchaseOverride?: InvoicePurchaseOverride | null;
}

export default function InvoiceModal({
  open,
  onClose,
  purchase,
  customerName,
  customerEmail,
  itemName,
  defaultCreditExpiryDays,
  purchaseOverride,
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

  const originUrl = typeof window !== 'undefined' ? window.location.origin : undefined;

  const invoice = useMemo(() => {
    if (!purchase) return null;
    const localOverrides = loadLocalInvoiceOverrides();
    const resolvedOverride = purchaseOverride ?? localOverrides[purchase.id] ?? null;
    return buildInvoiceData({
      purchase,
      lang,
      customerName,
      customerEmail,
      itemName,
      siteContent: content,
      originUrl,
      defaultCreditExpiryDays,
      purchaseOverride: resolvedOverride,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, customerEmail, customerName, defaultCreditExpiryDays, itemName, lang, originUrl, overrideVersion, purchase, purchaseOverride]);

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

  if (!open || !purchase || !invoice) return null;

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

  return (
    <div className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-2 sm:p-5 animate-fade-in">
      <div
        className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm print:hidden"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={isKm ? 'វិក្កយបត្រឌីជីថល EDU' : 'EDU Digital Invoice'}
        data-testid="digital-invoice-modal"
        className="relative w-full max-w-2xl max-h-[92vh] overflow-y-auto overflow-x-hidden rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 animate-fade-in-up print:shadow-none print:max-h-none print:border-0 print:rounded-none"
      >
        {/* Sticky Top Action Bar (hidden on print) */}
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-6 py-2.5 sm:py-3 bg-slate-50/95 backdrop-blur border-b border-slate-200 print:hidden">
          <div className="flex items-center gap-2 min-w-0">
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
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadReceipt}
              data-testid="invoice-download-btn"
              className="px-2.5 sm:px-3 py-1.5 min-h-[36px] rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{isKm ? 'ទាញយក' : 'Download'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              data-testid="invoice-print-btn"
              className="px-2.5 sm:px-3 py-1.5 min-h-[36px] rounded-lg bg-[#1e3a5f] text-white hover:bg-[#162d4b] text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span>{isKm ? 'បោះពុម្ព' : 'Print'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] min-w-[36px] grid place-items-center rounded-lg text-slate-500 hover:bg-slate-200/80 hover:text-slate-800 transition"
              aria-label={isKm ? 'បិទវិក្កយបត្រ' : 'Close invoice'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Digital Invoice Sheet */}
        <div className="grid grid-cols-[8px_1fr] sm:grid-cols-[12px_1fr] bg-white">
          <div
            aria-hidden="true"
            className="bg-gradient-to-b from-sky-500 via-blue-600 to-[#1e3a5f]"
          />

          <div className="flex flex-col min-w-0">
            {/* Document Header: EDU Brand + INVOICE Title & Metadata */}
            <div className="px-4 sm:px-8 pt-5 sm:pt-6 pb-4 sm:pb-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-100">
              <div className="flex items-center gap-3 min-w-0">
                <div className="grid place-items-center w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-gradient-to-br from-sky-500 to-blue-700 text-white shadow-sm shrink-0">
                  <GraduationCap className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <div className="min-w-0">
                  <div className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
                    EDU Platform
                  </div>
                  <div className="text-xs text-slate-500 font-medium">
                    {isKm ? 'ស្ទូឌីយោរៀនសូត្រ និងឧបករណ៍ EDU ឆ្លាតវៃ' : 'Smart Learning & EDU Studio · Cambodia'}
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 sm:bg-transparent p-3 sm:p-0 border border-slate-200/70 sm:border-0 sm:text-right flex sm:block items-center justify-between gap-3">
                <div>
                  <div className="text-xl sm:text-3xl font-black tracking-wider text-slate-900 leading-none">
                    INVOICE
                  </div>
                  <div className="text-[11px] font-semibold text-sky-700 sm:hidden mt-1">
                    {isKm ? 'វិក្កយបត្រឌីជីថលផ្លូវការ' : 'Official Receipt'}
                  </div>
                </div>
                <div className="sm:mt-2 space-y-0.5 text-xs text-slate-600 tabular-nums text-right">
                  <div>
                    <span className="font-semibold text-slate-500">
                      {isKm ? 'ថ្ងៃចេញ៖ ' : 'Date: '}
                    </span>
                    <span className="font-bold text-slate-900">{invoice.issuedDate}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-500">
                      {isKm ? 'លេខ៖ ' : 'No.: '}
                    </span>
                    <span className="font-bold text-slate-900 font-mono">{invoice.invoiceNo}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Billed To & Payment Method Tiles */}
            <div className="px-4 sm:px-8 py-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 sm:p-3.5 min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isKm ? 'វិក្កយបត្រជូន (Invoice To)' : 'Invoice To'}
                </div>
                <div className="font-extrabold text-sm sm:text-base text-slate-900 mt-0.5 truncate">
                  {invoice.customerName}
                </div>
                {invoice.customerEmail && (
                  <div className="text-xs text-slate-600 break-all mt-0.5">
                    {invoice.customerEmail}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 sm:p-3.5 sm:text-right min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isKm ? 'វិធីទូទាត់ (Payment Method)' : 'Payment Method'}
                </div>
                <div className="font-bold text-sm text-slate-800 mt-0.5 flex flex-wrap sm:justify-end items-center gap-1.5">
                  <span>{invoice.paymentDisplay}</span>
                </div>
                <div
                  className={`inline-flex items-center gap-1 text-xs font-bold mt-1 ${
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
                </div>
              </div>
            </div>

            {/* Mobile Itemized Receipt Card (zero horizontal overflow on narrow phones) */}
            <div className="sm:hidden print:hidden px-4 pb-4">
              <div className="rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="bg-[#1e3a5f] text-white px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-bold">
                  <span>{isKm ? 'បរិយាយសេវាកម្ម' : 'Service Details'}</span>
                  <span className="tabular-nums">{invoice.unitPriceFormatted}</span>
                </div>
                <div className="bg-slate-50/60 p-3.5 space-y-3">
                  <div>
                    <div className="font-extrabold text-sm text-slate-900">
                      {invoice.serviceTitle}
                    </div>
                    <ul className="mt-2 space-y-1 text-xs text-slate-600">
                      {invoice.unlockedFeatures.map((feat) => (
                        <li key={feat} className="flex items-start gap-1.5">
                          <span className="text-sky-600 font-bold leading-5">•</span>
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="pt-2.5 border-t border-slate-200/80 grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {isKm ? 'រយៈពេល & សុពលភាព' : 'Cycle & Validity'}
                      </div>
                      <div className="font-bold text-slate-800 mt-0.5">{invoice.cycleLabel}</div>
                      <div className="text-[11px] font-semibold text-sky-700 mt-0.5 tabular-nums">
                        {invoice.validityLabel}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {isKm ? 'តម្លៃសេវា' : 'Price'}
                      </div>
                      <div className="font-extrabold text-sm text-slate-900 mt-0.5 tabular-nums">
                        {invoice.unitPriceFormatted}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Desktop & Print Navy Itemized Table */}
            <div className="hidden sm:block print:block px-8 pb-5">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="bg-[#1e3a5f] text-white text-xs font-bold">
                    <th className="py-2.5 px-3.5 rounded-tl-lg">
                      {isKm ? 'បរិយាយសេវាកម្ម' : 'Service Description'}
                    </th>
                    <th className="py-2.5 px-3">
                      {isKm ? 'រយៈពេល & សុពលភាព' : 'Cycle & Validity'}
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      {isKm ? 'តម្លៃ' : 'Price'}
                    </th>
                    <th className="py-2.5 px-3.5 text-right rounded-tr-lg">
                      {isKm ? 'សរុប' : 'Total'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                  <tr className="bg-slate-50/60">
                    <td className="py-3.5 px-3.5 align-top">
                      <div className="font-extrabold text-slate-900">{invoice.serviceTitle}</div>
                      <ul className="mt-1.5 space-y-0.5 text-[11px] text-slate-600">
                        {invoice.unlockedFeatures.map((feat) => (
                          <li key={feat}>• {feat}</li>
                        ))}
                      </ul>
                    </td>
                    <td className="py-3.5 px-3 align-top">
                      <div className="font-bold text-slate-800">{invoice.cycleLabel}</div>
                      <div className="text-[11px] font-semibold text-sky-700 mt-1 tabular-nums">
                        {invoice.validityLabel}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 align-top text-right font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                      {invoice.unitPriceFormatted}
                    </td>
                    <td className="py-3.5 px-3.5 align-top text-right font-extrabold text-slate-900 tabular-nums whitespace-nowrap">
                      {invoice.unitPriceFormatted}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Bottom Summary: Totals & Scannable QR Code */}
            <div className="px-4 sm:px-8 pb-5 sm:pb-6 flex flex-col-reverse sm:flex-row sm:items-end justify-between gap-4 sm:gap-5">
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
                    <QrCode className="w-7 h-7 sm:w-8 sm:h-8" />
                  </div>
                )}
                <div className="min-w-0 flex-1 sm:max-w-[205px]">
                  <div className="text-[11px] font-extrabold text-[#1e3a5f] uppercase tracking-wide">
                    {isKm ? 'ស្កេន QR បើកគេហទំព័រ' : 'Scan QR to Access EDU'}
                  </div>
                  <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                    {isKm
                      ? 'ស្កេនដើម្បីចូលគេហទំព័រផ្លូវការ និងផ្ទៀងផ្ទាត់វិក្កយបត្រ'
                      : 'Scan to open official EDU portal & verify receipt'}
                  </p>
                  <a
                    href={invoice.config.qrUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 hover:underline mt-1 max-w-full"
                  >
                    <span className="truncate max-w-[190px] sm:max-w-[170px]">{invoice.config.qrUrl}</span>
                    <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                  </a>
                </div>
              </div>

              <div className="w-full sm:w-auto sm:min-w-[250px] rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:border-0 sm:bg-transparent sm:p-0 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-600 px-0.5">
                  <span>{isKm ? 'សរុបរង (Subtotal)' : 'Subtotal'}</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {invoice.subtotalFormatted}
                  </span>
                </div>
                <div
                  className={`flex items-center justify-between rounded-lg text-white px-3.5 py-2 text-xs font-bold shadow-sm ${
                    invoice.statusTone === 'pending'
                      ? 'bg-amber-500'
                      : invoice.statusTone === 'failed'
                        ? 'bg-rose-600'
                        : 'bg-sky-500'
                  }`}
                >
                  <span>{invoice.statusLabel}</span>
                  <span className="tabular-nums">{invoice.unitPriceFormatted}</span>
                </div>
                <div className="flex items-center justify-between pt-2 border-t-2 border-slate-300 px-0.5 text-base font-black text-[#1e3a5f]">
                  <span>{isKm ? 'សរុបរួម (Grand Total)' : 'Grand Total'}</span>
                  <span className="tabular-nums">{invoice.grandTotalFormatted}</span>
                </div>
              </div>
            </div>

            {invoice.purchaseNote && (
              <div className="px-4 sm:px-8 pb-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2 text-xs text-slate-700">
                  <span className="font-bold text-slate-900">
                    {isKm ? 'កំណត់ចំណាំ៖ ' : 'Note: '}
                  </span>
                  {invoice.purchaseNote}
                </div>
              </div>
            )}

            {/* Auto-placed Authorized Admin Signature */}
            <div className="px-4 sm:px-8 pb-5 flex justify-end">
              <div className="min-w-[190px] sm:min-w-[220px] text-center" data-testid="invoice-signature-block">
                <div className="h-14 flex items-end justify-center pb-1">
                  {sanitizeSignatureDataUrl(invoice.config.signatureDataUrl) ? (
                    <img
                      src={sanitizeSignatureDataUrl(invoice.config.signatureDataUrl) ?? undefined}
                      alt={invoice.config.signerName}
                      className="max-h-13 max-w-[190px] object-contain"
                    />
                  ) : (
                    <span className="text-[11px] italic text-slate-400">
                      {isKm ? '(មិនទាន់មានហត្ថលេខា)' : '(No signature set)'}
                    </span>
                  )}
                </div>
                <div className="border-t border-slate-400 pt-1.5">
                  <div className="text-xs sm:text-sm font-extrabold text-[#1e3a5f]">
                    {invoice.config.signerName}
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-slate-500 tabular-nums">
                    {invoice.config.signerRole} · {invoice.issuedDate}
                  </div>
                </div>
              </div>
            </div>

            {/* Dark Navy Footer */}
            <div className="bg-[#1e3a5f] text-slate-200 px-4 sm:px-8 py-4 sm:py-5 grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-4 text-[11px] leading-relaxed">
              <div>
                <div className="font-extrabold text-white mb-0.5">
                  {isKm ? 'ព័ត៌មានបង់ប្រាក់' : 'Payment Info'}
                </div>
                <p className="text-slate-300">{invoice.config.bankInfo}</p>
              </div>
              <div className="pt-2.5 sm:pt-0 border-t border-white/10 sm:border-0">
                <div className="font-extrabold text-white mb-0.5">
                  {isKm ? 'សំណួរ និងជំនួយ' : 'Support & Questions'}
                </div>
                <p className="text-slate-300 break-words">{invoice.config.supportContact}</p>
              </div>
              <div className="pt-2.5 sm:pt-0 border-t border-white/10 sm:border-0">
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
  );
}
