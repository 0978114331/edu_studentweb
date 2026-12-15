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
import { buildInvoiceData, buildInvoiceHtmlDocument } from '@/lib/invoiceModel';

interface InvoiceModalProps {
  open: boolean;
  onClose: () => void;
  purchase: Purchase | null;
  customerName?: string | null;
  customerEmail?: string | null;
  itemName?: string;
}

export default function InvoiceModal({
  open,
  onClose,
  purchase,
  customerName,
  customerEmail,
  itemName,
}: InvoiceModalProps) {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const { content } = useSiteContent();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : undefined;

  const invoice = useMemo(() => {
    if (!purchase) return null;
    return buildInvoiceData({
      purchase,
      lang,
      customerName,
      customerEmail,
      itemName,
      siteContent: content,
      originUrl,
    });
  }, [content, customerEmail, customerName, itemName, lang, originUrl, purchase]);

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
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-5 animate-fade-in">
      <div
        className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm print:hidden"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={isKm ? 'វិក្កយបត្រឌីជីថល EDU' : 'EDU Digital Invoice'}
        data-testid="digital-invoice-modal"
        className="relative w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 animate-fade-in-up print:shadow-none print:max-h-none print:border-0"
      >
        {/* Top Action Bar (hidden on print) */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 print:hidden">
          <div className="text-xs font-bold text-slate-600 tabular-nums">
            {isKm ? 'វិក្កយបត្រឌីជីថលផ្លូវការ' : 'Official Digital Invoice'} · {invoice.invoiceNo}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadReceipt}
              data-testid="invoice-download-btn"
              className="px-3 py-1.5 min-h-[36px] rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5" />
              {isKm ? 'ទាញយក HTML' : 'Download'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              data-testid="invoice-print-btn"
              className="px-3 py-1.5 min-h-[36px] rounded-lg bg-[#1e3a5f] text-white hover:bg-[#162d4b] text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <Printer className="w-3.5 h-3.5" />
              {isKm ? 'បោះពុម្ព / PDF' : 'Print / PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/80 hover:text-slate-800 transition"
              aria-label={isKm ? 'បិទវិក្កយបត្រ' : 'Close invoice'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Digital Invoice Sheet (clean two-column grid with vertical blue document edge) */}
        <div className="grid grid-cols-[10px_1fr] sm:grid-cols-[14px_1fr] bg-white">
          <div
            aria-hidden="true"
            className="bg-gradient-to-b from-sky-500 via-blue-600 to-[#1e3a5f]"
          />

          <div className="flex flex-col">
            {/* Document Header: EDU Brand Top-Left + INVOICE Title & Metadata Top-Right */}
            <div className="px-5 sm:px-8 pt-6 pb-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="grid place-items-center w-12 h-12 rounded-xl bg-gradient-to-br from-sky-500 to-blue-700 text-white shadow-sm shrink-0">
                  <GraduationCap className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-lg font-extrabold tracking-tight text-slate-900">
                    EDU AI Platform
                  </div>
                  <div className="text-xs text-slate-500 font-medium">
                    {isKm ? 'ស្ទូឌីយោរៀនសូត្រ និងឧបករណ៍ AI ឆ្លាតវៃ' : 'Smart Learning & AI Studio'}
                  </div>
                </div>
              </div>

              <div className="sm:text-right">
                <div className="text-2xl sm:text-3xl font-black tracking-wider text-slate-900 leading-none">
                  INVOICE
                </div>
                <div className="mt-2 space-y-0.5 text-xs text-slate-600 tabular-nums">
                  <div>
                    <span className="font-semibold text-slate-500">
                      {isKm ? 'កាលបរិច្ឆេទ៖ ' : 'Date: '}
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

            {/* Billed To & Payment Info */}
            <div className="px-5 sm:px-8 py-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {isKm ? 'វិក្កយបត្រជូន (Invoice To)' : 'Invoice To'}
                </div>
                <div className="font-extrabold text-base text-slate-900 mt-0.5">
                  {invoice.customerName}
                </div>
                {invoice.customerEmail && (
                  <div className="text-xs text-slate-500">{invoice.customerEmail}</div>
                )}
              </div>

              <div className="sm:text-right">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {isKm ? 'ការទូទាត់ (Payment)' : 'Payment Method'}
                </div>
                <div className="font-bold text-slate-800 mt-0.5">{invoice.paymentDisplay}</div>
                <div className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 mt-0.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  {invoice.statusLabel}
                </div>
              </div>
            </div>

            {/* Navy Itemized Table */}
            <div className="px-5 sm:px-8 pb-5 overflow-x-auto">
              <table className="w-full border-collapse text-left min-w-[440px]">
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

            {/* Bottom Summary: Scannable QR Code (Left) + Subtotal/Status/Grand Total (Right) */}
            <div className="px-5 sm:px-8 pb-6 flex flex-col-reverse sm:flex-row sm:items-end justify-between gap-5">
              <div
                data-testid="invoice-qr-block"
                className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5"
              >
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={isKm ? 'QR Code បើកគេហទំព័រ EDU' : 'EDU Platform QR Code'}
                    data-testid="invoice-qr-image"
                    className="w-20 h-20 rounded-lg bg-white p-1 border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-20 h-20 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 text-slate-400">
                    <QrCode className="w-8 h-8" />
                  </div>
                )}
                <div className="min-w-0 max-w-[200px]">
                  <div className="text-[11px] font-extrabold text-[#1e3a5f] uppercase tracking-wide">
                    {isKm ? 'ស្កេន QR បើកគេហទំព័រ' : 'Scan QR to Access EDU'}
                  </div>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    {isKm
                      ? 'ស្កេនដើម្បីចូលគេហទំព័រផ្លូវការ និងផ្ទៀងផ្ទាត់វិក្កយបត្រ'
                      : 'Scan to open official EDU portal'}
                  </p>
                  <a
                    href={invoice.config.qrUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 hover:underline mt-1 break-all"
                  >
                    <span className="truncate max-w-[165px]">{invoice.config.qrUrl}</span>
                    <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                  </a>
                </div>
              </div>

              <div className="sm:min-w-[250px] space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-600 px-1">
                  <span>{isKm ? 'សរុបរង (Subtotal)' : 'Subtotal'}</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {invoice.subtotalFormatted}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-sky-500 text-white px-3.5 py-2 text-xs font-bold shadow-sm">
                  <span>{invoice.statusLabel}</span>
                  <span className="tabular-nums">{invoice.unitPriceFormatted}</span>
                </div>
                <div className="flex items-center justify-between pt-1.5 border-t-2 border-slate-300 px-1 text-base font-black text-[#1e3a5f]">
                  <span>{isKm ? 'សរុបរួម (Grand Total)' : 'Grand Total'}</span>
                  <span className="tabular-nums">{invoice.grandTotalFormatted}</span>
                </div>
              </div>
            </div>

            {/* Dark Navy 3-Column Footer */}
            <div className="bg-[#1e3a5f] text-slate-200 px-5 sm:px-8 py-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-[11px] leading-relaxed">
              <div>
                <div className="font-extrabold text-white mb-1">
                  {isKm ? 'ព័ត៌មានបង់ប្រាក់' : 'Payment Info'}
                </div>
                <p className="text-slate-300">{invoice.config.bankInfo}</p>
              </div>
              <div>
                <div className="font-extrabold text-white mb-1">
                  {isKm ? 'សំណួរ និងជំនួយ' : 'Question ?'}
                </div>
                <p className="text-slate-300 break-words">{invoice.config.supportContact}</p>
              </div>
              <div>
                <div className="font-extrabold text-white mb-1">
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
