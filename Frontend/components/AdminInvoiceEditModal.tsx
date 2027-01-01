import { useState } from 'react';
import { Calendar, Loader2, Save, X } from 'lucide-react';
import type { Purchase } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import {
  saveLocalInvoiceOverride,
  type InvoicePurchaseOverride,
} from '@/lib/invoiceModel';
import { saveAdminPaymentOverrideApi } from '@/lib/walletApi';

interface AdminInvoiceEditModalProps {
  purchase: Purchase;
  defaultCreditExpiryDays: number;
  lang: 'en' | 'km';
  authHeaders?: {
    accessToken?: string | null;
    userEmail?: string | null;
    userName?: string | null;
    adminCode?: string | null;
  };
  onClose: () => void;
  onSaved: (updated: Purchase) => void;
}

const METHOD_PRESETS = [
  { value: 'KHQR', labelKm: 'Prepaid · KHQR', labelEn: 'Prepaid · KHQR' },
  { value: 'ABA Pay', labelKm: 'ABA Pay (ផ្ទាល់)', labelEn: 'ABA Pay (Direct)' },
  { value: 'Direct / Chat', labelKm: 'បង់ផ្ទាល់ / ឆាត', labelEn: 'Direct / Chat' },
  { value: 'Wing', labelKm: 'Wing Bank', labelEn: 'Wing Bank' },
];

export default function AdminInvoiceEditModal({
  purchase,
  defaultCreditExpiryDays,
  lang,
  authHeaders,
  onClose,
  onSaved,
}: AdminInvoiceEditModalProps) {
  const isKm = lang === 'km';
  const [invoiceNumber, setInvoiceNumber] = useState(
    purchase.invoice_number ||
      `INV-${new Date(purchase.created_at || Date.now()).getFullYear()}-${purchase.id.slice(0, 6).toUpperCase()}`
  );
  const [paymentMethod, setPaymentMethod] = useState(purchase.payment_method || 'Direct / Chat');
  const [status, setStatus] = useState<'pending' | 'completed' | 'failed'>(
    purchase.status === 'pending' || purchase.status === 'failed' ? purchase.status : 'completed'
  );
  const [amount, setAmount] = useState(String(Number(purchase.amount || 0).toFixed(2)));
  const [issueDate, setIssueDate] = useState((purchase.created_at || new Date().toISOString()).slice(0, 10));
  const [expiresDate, setExpiresDate] = useState(
    purchase.expires_at ? purchase.expires_at.slice(0, 10) : ''
  );
  const [note, setNote] = useState(purchase.note || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleApplyAutoExpiry = () => {
    const days = defaultCreditExpiryDays > 0 ? defaultCreditExpiryDays : 30;
    const baseMs = Date.parse(`${issueDate || new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    const safeBase = Number.isFinite(baseMs) ? baseMs : Date.now();
    const nextIso = new Date(safeBase + days * 86400_000).toISOString();
    setExpiresDate(nextIso.slice(0, 10));
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      setError(isKm ? 'សូមបញ្ចូលចំនួនទឹកប្រាក់ត្រឹមត្រូវ។' : 'Please enter a valid amount.');
      setSaving(false);
      return;
    }

    const createdAtIso = issueDate.trim()
      ? new Date(`${issueDate.trim()}T00:00:00.000Z`).toISOString()
      : purchase.created_at;
    const expiresAtIso = expiresDate.trim()
      ? new Date(`${expiresDate.trim()}T23:59:59.000Z`).toISOString()
      : null;

    const cleanMethod = paymentMethod.trim() || 'Direct / Chat';
    const cleanInvoiceNo = invoiceNumber.trim() || purchase.invoice_number || null;
    const cleanNote = note.trim() || null;

    const override: InvoicePurchaseOverride = {
      payment_method: cleanMethod,
      status,
      amount: Math.round(parsedAmount * 100) / 100,
      created_at: createdAtIso,
      expires_at: expiresAtIso,
      note: cleanNote,
      invoice_number: cleanInvoiceNo,
    };

    // Attempt Supabase update (gracefully falls back if optional `note` column isn't present yet)
    const dbPayload: Record<string, unknown> = {
      payment_method: cleanMethod,
      status,
      amount: override.amount,
      created_at: createdAtIso,
      expires_at: expiresAtIso,
      invoice_number: cleanInvoiceNo,
    };
    const { error: dbErr } = await supabase
      .from('purchases')
      .update({ ...dbPayload, ...(cleanNote !== null ? { note: cleanNote } : {}) })
      .eq('id', purchase.id);

    if (dbErr && /column|schema|note/i.test(dbErr.message)) {
      await supabase.from('purchases').update(dbPayload).eq('id', purchase.id);
    }

    // Save local override so InvoiceModal reflects Admin edits instantaneously (including note)
    saveLocalInvoiceOverride(purchase.id, override);

    // Sync override to backend wallet ledger for payment/invoice records stored on server
    if (authHeaders?.accessToken) {
      try {
        await saveAdminPaymentOverrideApi(authHeaders, {
          id: purchase.id,
          amount: override.amount,
          status,
          payment_method: cleanMethod,
          created_at: createdAtIso,
          expires_at: expiresAtIso,
          note: cleanNote,
          invoice_number: cleanInvoiceNo,
        });
      } catch {
        // Non-blocking fallback for Supabase-only records or static builds
      }
    }

    const updated: Purchase = {
      ...purchase,
      payment_method: cleanMethod,
      status,
      amount: override.amount ?? purchase.amount,
      created_at: createdAtIso,
      expires_at: expiresAtIso,
      invoice_number: cleanInvoiceNo,
      note: cleanNote,
    };

    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (token && purchase.id) {
        void fetch(`/api/admin/payments/${encodeURIComponent(purchase.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            method: cleanMethod,
            status: status === 'completed' ? 'credited' : status,
            amountUsd: override.amount ?? purchase.amount,
            notes: cleanNote,
          }),
        }).catch(() => undefined);
      }
    } catch {
      // Best-effort server sync for real-time SSE broadcast
    }

    try {
      window.dispatchEvent(new CustomEvent('edu:admin-purchases-updated', { detail: updated }));
    } catch {
      // Ignore event dispatch failure
    }

    setSaving(false);
    onSaved(updated);
  }

  return (
    <div
      className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="admin-edit-invoice-modal"
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              {isKm ? 'កែប្រែវិក្កយបត្រ (Direct / Chat / Admin)' : 'Edit Invoice Details'}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isKm
                ? 'កែវិធីបង់ប្រាក់ ស្ថានភាព កាលបរិច្ឆេទ និងកំណត់ចំណាំសម្រាប់ការទិញផ្ទាល់តាមឆាត។'
                : 'Update payment method, status, issue/expiry dates, or note for manual/chat orders.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {error && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {isKm ? 'លេខវិក្កយបត្រ' : 'Invoice No.'}
              </label>
              <input
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                className="input text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {isKm ? 'ស្ថានភាព' : 'Status'}
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'pending' | 'completed' | 'failed')}
                className="input text-xs"
              >
                <option value="completed">{isKm ? 'បានទូទាត់ (Paid / Prepaid)' : 'Completed (Paid)'}</option>
                <option value="pending">{isKm ? 'កំពុងរង់ចាំ (Pending)' : 'Pending'}</option>
                <option value="failed">{isKm ? 'បរាជ័យ (Failed)' : 'Failed'}</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {isKm ? 'វិធីបង់ប្រាក់ (System auto-labels Prepaid / ABA / Chat)' : 'Payment Method'}
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {METHOD_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setPaymentMethod(preset.value)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold border transition ${
                    paymentMethod.toLowerCase() === preset.value.toLowerCase()
                      ? 'bg-sky-500 text-white border-sky-500'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                  }`}
                >
                  {isKm ? preset.labelKm : preset.labelEn}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              placeholder={isKm ? 'ឧ. បង់ផ្ទាល់តាម Telegram' : 'e.g. Direct / Chat (Telegram)'}
              className="input text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {isKm ? 'ទឹកប្រាក់ (USD)' : 'Amount (USD)'}
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="input text-xs font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {isKm ? 'ថ្ងៃចេញ (Auto Date)' : 'Issue Date'}
              </label>
              <input
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="input text-xs"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {isKm ? 'ថ្ងៃផុតកំណត់' : 'Expiry Date'}
                </label>
                <button
                  type="button"
                  onClick={handleApplyAutoExpiry}
                  className="inline-flex items-center gap-0.5 text-[10px] font-bold text-sky-600 hover:underline"
                >
                  <Calendar className="w-2.5 h-2.5" />
                  +{defaultCreditExpiryDays > 0 ? defaultCreditExpiryDays : 30}d
                </button>
              </div>
              <input
                type="date"
                value={expiresDate}
                onChange={(e) => setExpiresDate(e.target.value)}
                className="input text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {isKm ? 'កំណត់ចំណាំលើវិក្កយបត្រ (Note)' : 'Invoice Note (optional)'}
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                isKm
                  ? 'ឧ. បង់ផ្ទាល់តាមឆាត Telegram និងបានបញ្ជាក់ដោយ Admin'
                  : 'e.g. Verified direct payment via Telegram chat'
              }
              className="input text-xs resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="btn-outline !py-2 !px-3.5 text-xs">
              {isKm ? 'បោះបង់' : 'Cancel'}
            </button>
            <button type="submit" disabled={saving} className="btn-primary !py-2 !px-4 text-xs">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {isKm ? 'រក្សាទុកវិក្កយបត្រ' : 'Save Invoice'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
