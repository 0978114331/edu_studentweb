import { Check, Sparkles, X } from 'lucide-react';

interface GenerateConfirmModalProps {
  open: boolean;
  isKm: boolean;
  isProTool?: boolean;
  creditCost?: number;
  usdCost?: number;
  portraitUrl: string;
  sizeLabel: string;
  bgColor: string;
  bgName: string;
  outfitLabel: string;
  hairstyleLabel: string;
  glassesLabel: string;
  bodyShapeLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}

export default function GenerateConfirmModal({
  open,
  isKm,
  isProTool = true,
  creditCost = 1,
  usdCost = 0.05,
  portraitUrl,
  sizeLabel,
  bgColor,
  bgName,
  outfitLabel,
  hairstyleLabel,
  glassesLabel,
  bodyShapeLabel,
  onConfirm,
  onClose,
}: GenerateConfirmModalProps) {
  if (!open) return null;

  const cleanCredits = Math.max(1, Math.round(creditCost || 1));
  const cleanUsd = (Number.isFinite(usdCost) && usdCost > 0 ? usdCost : cleanCredits * 0.05).toFixed(2);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80"
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-confirm-title"
      data-testid="generate-confirm-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-brand-600/15 text-brand-600 dark:text-brand-400 flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="studio-confirm-title"
                className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white"
              >
                {isKm ? 'បញ្ជាក់ការបង្កើតរូប 4×6?' : 'Confirm Studio Generation?'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isKm
                  ? 'ពិនិត្យការកំណត់របស់អ្នកមុននឹងបញ្ជូនទៅ AI Studio'
                  : 'Review your selections before generating'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isKm ? 'បិទ' : 'Close'}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-center gap-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3 border border-slate-200/70 dark:border-slate-700/70">
            <div
              className="w-16 h-20 rounded-xl overflow-hidden shrink-0 border border-slate-200 dark:border-slate-700"
              style={{ backgroundColor: bgColor }}
            >
              <img
                src={portraitUrl}
                alt="Portrait preview"
                className="w-full h-full object-cover object-top"
              />
            </div>
            <dl className="min-w-0 flex-1 grid grid-cols-1 gap-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                  {isKm ? 'ខ្នាតរូប៖' : 'Size:'}
                </dt>
                <dd className="font-bold text-slate-800 dark:text-slate-100 truncate">{sizeLabel}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                  {isKm ? 'ឈុតអាវ៖' : 'Outfit:'}
                </dt>
                <dd className="font-semibold text-slate-800 dark:text-slate-100 truncate">{outfitLabel}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                  {isKm ? 'ម៉ូតសក់៖' : 'Hair:'}
                </dt>
                <dd className="font-semibold text-slate-800 dark:text-slate-100 truncate">{hairstyleLabel}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                  {isKm ? 'វែនតា៖' : 'Glasses:'}
                </dt>
                <dd className="font-semibold text-slate-800 dark:text-slate-100 truncate">{glassesLabel}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                  {isKm ? 'ផ្ទៃខាងក្រោយ៖' : 'Backdrop:'}
                </dt>
                <dd className="font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 truncate">
                  <span
                    className="w-3 h-3 rounded-full border border-slate-300 shrink-0"
                    style={{ backgroundColor: bgColor }}
                  />
                  {bgName}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                  {isKm ? 'រាងកាយ៖' : 'Fit:'}
                </dt>
                <dd className="font-semibold text-slate-800 dark:text-slate-100 truncate">{bodyShapeLabel}</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 px-3 py-2 text-[11px] text-emerald-800 dark:text-emerald-300 font-medium leading-relaxed">
            {isProTool
              ? isKm
                ? `ប្រព័ន្ធនឹងកាត់ ${cleanCredits} Credit ($${cleanUsd}) តែពេលបង្កើតរូប 4×6 ចេញជាលទ្ធផលជោគជ័យប៉ុណ្ណោះ។ បើចុច "បោះបង់" ឬបរាជ័យ នឹងមិនកាត់ Credit ឬលុយឡើយ។`
                : `Deducts ${cleanCredits} Credit ($${cleanUsd}) only when your 4×6 photo completes. Cancelling or errors charge $0.00.`
              : isKm
                ? 'មុខងារនេះកំពុងបើកឱ្យប្រើឥតគិតថ្លៃ (Free) — មិនមានការកាត់ Credit ឬទឹកប្រាក់ឡើយ។'
                : 'This tool is currently set to Free — zero credits will be charged.'}
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              data-testid="confirm-generate-cancel-btn"
              onClick={onClose}
              className="btn-outline !py-2.5 text-xs font-bold"
            >
              {isKm ? 'បោះបង់' : 'Cancel'}
            </button>
            <button
              type="button"
              data-testid="confirm-generate-proceed-btn"
              onClick={onConfirm}
              className="btn-primary !py-2.5 text-xs font-bold shadow-sm"
            >
              <Check className="w-4 h-4" />
              {isKm ? 'បញ្ជាក់បង្កើតស្អាត' : 'Confirm Generate'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
