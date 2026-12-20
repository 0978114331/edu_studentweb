import { useEffect, useState } from 'react';
import { Building2, Check, Copy, Loader2, Pencil, Save, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useToast } from '@/components/ToastProvider';
import { getDashboardDict } from '@/lib/dashboardI18n';
import {
  fetchBankReceivingInfo,
  saveAdminBankReceivingInfo,
  type BankReceivingInfo,
} from '@/lib/walletApi';

const BANK_PRESETS = ['ABA Bank', 'ACLEDA', 'Wing', 'Bakong KHQR', 'Canadia'] as const;

interface BankReceivingCardProps {
  canEdit?: boolean;
  defaultEditing?: boolean;
}

export default function BankReceivingCard({
  canEdit = false,
  defaultEditing = false,
}: BankReceivingCardProps) {
  const { session } = useAuth();
  const { lang } = useLang();
  const { showToast } = useToast();
  const dict = getDashboardDict(lang);

  const [info, setInfo] = useState<BankReceivingInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(defaultEditing);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  const [bankName, setBankName] = useState('ABA Bank');
  const [accountNumber, setAccountNumber] = useState('017958107');
  const [accountHolder, setAccountHolder] = useState('');
  const [bakongAccountId, setBakongAccountId] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    let active = true;
    fetchBankReceivingInfo()
      .then((data) => {
        if (!active) return;
        setInfo(data);
        setBankName(data.bankName);
        setAccountNumber(data.accountNumber);
        setAccountHolder(data.accountHolder);
        setBakongAccountId(data.bakongAccountId);
        setNote(data.note);
      })
      .catch(() => {
        // Keep safe defaults gracefully
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleCopyAccount() {
    const value = (info?.accountNumber || accountNumber).trim();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be blocked in restricted iframes
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!session?.access_token) return;
    setSaving(true);
    try {
      const saved = await saveAdminBankReceivingInfo(
        { accessToken: session.access_token },
        {
          bankName: bankName.trim(),
          accountNumber: accountNumber.trim(),
          accountHolder: accountHolder.trim(),
          bakongAccountId: bakongAccountId.trim(),
          note: note.trim(),
        }
      );
      setInfo(saved);
      setBankName(saved.bankName);
      setAccountNumber(saved.accountNumber);
      setAccountHolder(saved.accountHolder);
      setBakongAccountId(saved.bakongAccountId);
      setNote(saved.note);
      if (!defaultEditing) setEditing(false);
      showToast({ title: dict.bankInfo.saved, variant: 'success' });
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : dict.bankInfo.saveError,
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  const displayedBank = info?.bankName || bankName;
  const displayedNumber = info?.accountNumber || accountNumber;
  const displayedHolder = info?.accountHolder || accountHolder;
  const displayedBakong = info?.bakongAccountId || bakongAccountId;
  const displayedNote = info?.note || note;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111A2E]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0088FF]/10 text-[#0088FF]">
            <Building2 className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {dict.bankInfo.title}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {dict.bankInfo.subtitle}
            </p>
          </div>
        </div>

        {canEdit && !defaultEditing && (
          <button
            type="button"
            onClick={() => {
              if (editing && info) {
                setBankName(info.bankName);
                setAccountNumber(info.accountNumber);
                setAccountHolder(info.accountHolder);
                setBakongAccountId(info.bakongAccountId);
                setNote(info.note);
              }
              setEditing((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {editing ? <X className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
            <span>{editing ? dict.bankInfo.cancel : dict.bankInfo.edit}</span>
          </button>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-[#0088FF]" />
        </div>
      ) : canEdit && editing ? (
        <form onSubmit={handleSave} className="mt-4 space-y-3.5">
          <div>
            <label
              htmlFor="bank-name-input"
              className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              {dict.bankInfo.bankName}
            </label>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {BANK_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setBankName(preset)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    bankName === preset
                      ? 'bg-[#0088FF] text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-600 hover:border-[#0088FF]/50 dark:border-slate-700 dark:bg-[#0B1220] dark:text-slate-300'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              id="bank-name-input"
              type="text"
              required
              maxLength={80}
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder={dict.bankInfo.bankPlaceholder}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="bank-account-number-input"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {dict.bankInfo.accountNumber}
              </label>
              <input
                id="bank-account-number-input"
                type="text"
                required
                maxLength={48}
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                placeholder={dict.bankInfo.accountNumberPlaceholder}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-sm font-semibold text-slate-900 placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="bank-account-holder-input"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {dict.bankInfo.accountHolder}
              </label>
              <input
                id="bank-account-holder-input"
                type="text"
                maxLength={100}
                value={accountHolder}
                onChange={(e) => setAccountHolder(e.target.value)}
                placeholder={dict.bankInfo.accountHolderPlaceholder}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="bank-bakong-id-input"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {dict.bankInfo.bakongAccountId}
              </label>
              <input
                id="bank-bakong-id-input"
                type="text"
                maxLength={80}
                value={bakongAccountId}
                onChange={(e) => setBakongAccountId(e.target.value)}
                placeholder={dict.bankInfo.bakongAccountIdPlaceholder}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="bank-note-input"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {dict.bankInfo.note}
              </label>
              <input
                id="bank-note-input"
                type="text"
                maxLength={240}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={dict.bankInfo.notePlaceholder}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-slate-700 dark:bg-[#0B1220] dark:text-white"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving || !bankName.trim() || !accountNumber.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0088FF] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0286F9] disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              <span>{saving ? dict.bankInfo.saving : dict.bankInfo.save}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-4 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-[#0B1220]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {displayedBank}
              </p>
              <p className="mt-0.5 font-mono text-lg font-extrabold tracking-wide text-slate-900 dark:text-white">
                {displayedNumber}
              </p>
              {displayedHolder && (
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {displayedHolder}
                </p>
              )}
              {displayedBakong && (
                <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Bakong: {displayedBakong}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={handleCopyAccount}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:border-[#0088FF]/50 dark:border-slate-700 dark:bg-[#111A2E] dark:text-slate-200"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-[#0088FF]" />
              )}
              <span>{copied ? dict.bankInfo.copied : dict.bankInfo.copy}</span>
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {displayedNote || dict.bankInfo.transferHint}
          </p>
        </div>
      )}
    </div>
  );
}
