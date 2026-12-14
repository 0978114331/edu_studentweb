import { X, Printer, Download, CheckCircle2, Receipt, ShieldCheck } from 'lucide-react';
import type { Purchase } from '@/lib/supabase';
import { useLang } from '@/context/LanguageContext';

interface InvoiceModalProps {
  open: boolean;
  onClose: () => void;
  purchase: Purchase | null;
  customerName?: string | null;
  customerEmail?: string | null;
  itemName?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

  if (!open || !purchase) return null;

  const invoiceNo =
    purchase.invoice_number ||
    `INV-${new Date(purchase.created_at).getFullYear()}-${purchase.id.slice(0, 6).toUpperCase()}`;
  const issuedDate = new Date(purchase.created_at).toLocaleDateString(isKm ? 'km-KH' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const expiresDate = purchase.expires_at
    ? new Date(purchase.expires_at).toLocaleDateString(isKm ? 'km-KH' : 'en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  const cycleLabel =
    purchase.billing_cycle === '1y' || purchase.plan_months === 12
      ? isKm
        ? 'ប្រចាំឆ្នាំ (១២ ខែ)'
        : 'Annual Plan (12 Months)'
      : purchase.item_type === 'plan'
        ? isKm
          ? 'ប្រចាំខែ (១ ខែ)'
          : 'Monthly Plan (1 Month)'
        : isKm
          ? 'ទិញម្តង'
          : 'One-Time Unlock';

  const resolvedItem =
    itemName ||
    (purchase.item_type === 'plan'
      ? isKm
        ? 'សមាជិកភាព EDU Pro'
        : 'EDU Pro Membership'
      : isKm
        ? 'ឧបករណ៍ AI ពិសេស'
        : 'Premium AI Tool');

  function handleDownloadReceipt() {
    if (!purchase) return;
    const html = `<!DOCTYPE html>
<html lang="${isKm ? 'km' : 'en'}">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(invoiceNo)}</title>
<style>
  body { font-family: 'Kantumruy Pro', 'Inter', Arial, sans-serif; color: #0f172a; margin: 40px auto; max-width: 680px; padding: 24px; border: 1px solid #cbd5e1; border-radius: 16px; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 20px; }
  .brand { font-size: 22px; font-weight: 800; color: #2563eb; }
  .badge { display: inline-block; background: #dcfce7; color: #166534; padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; }
  th, td { padding: 10px 8px; border-bottom: 1px solid #e2e8f0; text-align: left; font-size: 14px; }
  th { color: #64748b; font-size: 12px; text-transform: uppercase; }
  .total { font-size: 20px; font-weight: 800; text-align: right; margin-top: 18px; }
</style>
</head>
<body>
  <div class="head">
    <div>
      <div class="brand">EDU AI Platform</div>
      <div style="font-size:12px;color:#64748b;margin-top:4px;">Phnom Penh, Cambodia · Official Digital Receipt</div>
    </div>
    <div style="text-align:right;">
      <div style="font-weight:700;font-size:15px;">${escapeHtml(invoiceNo)}</div>
      <div style="font-size:12px;color:#64748b;">${escapeHtml(issuedDate)}</div>
      <div class="badge" style="margin-top:6px;">PAID</div>
    </div>
  </div>
  <div style="font-size:14px;line-height:1.6;">
    <div><strong>Customer:</strong> ${escapeHtml(customerName || 'EDU Member')}</div>
    ${customerEmail ? `<div><strong>Email:</strong> ${escapeHtml(customerEmail)}</div>` : ''}
    <div><strong>Payment Method:</strong> ${escapeHtml(purchase.payment_method || 'card')}${purchase.card_last4 ? ` (•••• ${escapeHtml(purchase.card_last4)})` : ''}</div>
    ${expiresDate ? `<div><strong>Valid Until:</strong> ${escapeHtml(expiresDate)}</div>` : ''}
  </div>
  <table>
    <thead><tr><th>Description</th><th>Cycle</th><th style="text-align:right;">Amount</th></tr></thead>
    <tbody>
      <tr>
        <td>${escapeHtml(resolvedItem)}</td>
        <td>${escapeHtml(cycleLabel)}</td>
        <td style="text-align:right;font-weight:700;">$${Number(purchase.amount).toFixed(2)} ${escapeHtml(purchase.currency || 'USD')}</td>
      </tr>
    </tbody>
  </table>
  <div class="total">Total Paid: $${Number(purchase.amount).toFixed(2)} ${escapeHtml(purchase.currency || 'USD')}</div>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${invoiceNo}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 animate-fade-in">
      <div className="absolute inset-0 bg-slate-950/65 backdrop-blur-sm print:hidden" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isKm ? 'វិក្កយបត្របង់ប្រាក់' : 'Payment Invoice'}
        className="relative w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 sm:p-7 animate-fade-in-up"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 btn-ghost !p-2 print:hidden"
          aria-label={isKm ? 'បិទវិក្កយបត្រ' : 'Close invoice'}
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="grid place-items-center w-11 h-11 rounded-2xl bg-brand-600 text-white shrink-0">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400">
                {isKm ? 'វិក្កយបត្រផ្លូវការ EDU' : 'EDU Official Invoice'}
              </div>
              <h3 className="text-lg font-extrabold tabular-nums mt-0.5">{invoiceNo}</h3>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-lg bg-accent-50 dark:bg-accent-950/50 text-accent-700 dark:text-accent-300 px-2.5 py-1 text-xs font-bold shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {isKm ? 'បានទូទាត់រួច' : 'Paid'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 py-4 text-xs sm:text-sm border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="text-slate-400 text-xs">{isKm ? 'អតិថិជន' : 'Billed To'}</div>
            <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
              {customerName || (isKm ? 'សមាជិក EDU' : 'EDU Member')}
            </div>
            {customerEmail && (
              <div className="text-xs text-slate-500 truncate">{customerEmail}</div>
            )}
          </div>
          <div className="text-right">
            <div className="text-slate-400 text-xs">{isKm ? 'កាលបរិច្ឆេទចេញ' : 'Issued Date'}</div>
            <div className="font-semibold tabular-nums mt-0.5">{issuedDate}</div>
            {expiresDate && (
              <div className="text-xs text-brand-600 dark:text-brand-400 font-semibold mt-0.5 tabular-nums">
                {isKm ? `ផុតកំណត់៖ ${expiresDate}` : `Valid until: ${expiresDate}`}
              </div>
            )}
          </div>
        </div>

        <div className="py-4 space-y-3">
          <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/70 p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                {resolvedItem}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {cycleLabel} · {purchase.payment_method}
                {purchase.card_last4 ? ` •••• ${purchase.card_last4}` : ''}
              </div>
            </div>
            <div className="text-xl font-extrabold tabular-nums text-brand-600 dark:text-brand-400 shrink-0">
              ${Number(purchase.amount).toFixed(2)}
            </div>
          </div>

          <div className="flex items-center justify-between px-1 text-sm font-bold">
            <span className="text-slate-500 dark:text-slate-400">
              {isKm ? 'សរុបបានបង់' : 'Total Paid'}
            </span>
            <span className="text-lg tabular-nums">
              ${Number(purchase.amount).toFixed(2)} {purchase.currency || 'USD'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 print:hidden">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-accent-500" />
            {isKm ? 'រក្សាទុកក្នុងគណនីរបស់អ្នក' : 'Saved to your billing history'}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={handleDownloadReceipt}
              className="btn-outline !py-2 !px-3.5 text-xs"
            >
              <Download className="w-4 h-4" />
              {isKm ? 'ទាញយកវិក្កយបត្រ' : 'Download'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="btn-primary !py-2 !px-3.5 text-xs"
            >
              <Printer className="w-4 h-4" />
              {isKm ? 'បោះពុម្ព / PDF' : 'Print / PDF'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
