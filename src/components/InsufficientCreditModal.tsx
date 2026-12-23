import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { CreditCard, Crown, X } from 'lucide-react';
import { useLang } from '@/context/LanguageContext';

interface InsufficientCreditModalProps {
  open: boolean;
  isKm?: boolean;
  toolName: string;
  requiredCredits: number;
  currentCredits: number | null;
  creditPerUsd?: number;
  onClose: () => void;
  onTopUp?: () => void;
}

export default function InsufficientCreditModal({
  open,
  onClose,
  onTopUp,
}: InsufficientCreditModalProps) {
  const { t } = useLang();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="insufficient-credit-modal-title"
      data-testid="insufficient-credit-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-fade-in"
    >
      <div className="w-full max-w-sm rounded-3xl border border-amber-200 dark:border-amber-800/70 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-end px-4 pt-3">
          <button
            type="button"
            onClick={onClose}
            aria-label={t('toolStatus.outOfCredits.close')}
            className="grid place-items-center w-8 h-8 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pb-6 pt-1 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 grid place-items-center mx-auto">
            <Crown className="w-7 h-7" />
          </div>

          <div className="space-y-2">
            <h3
              id="insufficient-credit-modal-title"
              className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white leading-snug"
            >
              {t('toolStatus.outOfCredits.title')}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('toolStatus.outOfCredits.message')}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            {onTopUp ? (
              <button
                type="button"
                data-testid="insufficient-credit-topup-btn"
                onClick={onTopUp}
                className="btn-primary flex-1 !py-2.5 text-xs sm:text-sm font-bold !bg-amber-500 hover:!bg-amber-600 !border-amber-500"
              >
                <CreditCard className="w-4 h-4" />
                <span>{t('toolStatus.outOfCredits.topUp')}</span>
              </button>
            ) : (
              <Link
                to="/dashboard?tab=topup"
                data-testid="insufficient-credit-topup-btn"
                onClick={onClose}
                className="btn-primary flex-1 !py-2.5 text-xs sm:text-sm font-bold !bg-amber-500 hover:!bg-amber-600 !border-amber-500"
              >
                <CreditCard className="w-4 h-4" />
                <span>{t('toolStatus.outOfCredits.topUp')}</span>
              </Link>
            )}
            <button
              type="button"
              data-testid="insufficient-credit-close-btn"
              onClick={onClose}
              className="btn-outline !py-2.5 !px-4 text-xs sm:text-sm font-semibold"
            >
              {t('toolStatus.outOfCredits.close')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
