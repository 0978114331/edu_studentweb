import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Settings2, X } from 'lucide-react';
import { useLang } from '@/context/LanguageContext';

interface ToolSystemStatusModalProps {
  open: boolean;
  isKm?: boolean;
  toolName: string;
  onClose: () => void;
}

export default function ToolSystemStatusModal({
  open,
  toolName,
  onClose,
}: ToolSystemStatusModalProps) {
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

  const displayToolName = toolName.trim();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tool-system-status-title"
      data-testid="tool-system-status-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-fade-in"
    >
      <div className="w-full max-w-sm rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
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
          <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full border-[3px] border-brand-500/20 border-t-brand-600 border-r-indigo-500 animate-spin"
            />
            <span
              aria-hidden="true"
              className="absolute inset-2 rounded-full border-2 border-dashed border-amber-400/70 dark:border-amber-500/60 animate-spin"
              style={{ animationDirection: 'reverse', animationDuration: '3.2s' }}
            />
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-brand-500/15 to-indigo-500/15 text-brand-600 dark:text-brand-400 flex items-center justify-center shadow-inner">
              <Settings2 className="w-5 h-5 animate-spin" style={{ animationDuration: '5s' }} />
            </div>
          </div>

          <div className="space-y-2">
            {displayToolName && (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 dark:bg-amber-950/50 border border-amber-200/80 dark:border-amber-800/60 px-3 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                <RefreshCw className="w-3 h-3 animate-spin" style={{ animationDuration: '2s' }} />
                <span>{displayToolName}</span>
              </div>
            )}

            <h3
              id="tool-system-status-title"
              className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white leading-snug"
            >
              {t('toolStatus.disabled.title')}
            </h3>

            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('toolStatus.disabled.message')}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="button"
              data-testid="tool-system-status-close-btn"
              onClick={onClose}
              className="btn-primary flex-1 !py-2.5 text-xs sm:text-sm font-bold"
            >
              {t('toolStatus.disabled.ok')}
            </button>
            <Link
              to="/tools"
              data-testid="tool-system-status-switch-btn"
              onClick={onClose}
              className="btn-outline !py-2.5 !px-4 text-xs sm:text-sm font-semibold"
            >
              {t('toolStatus.disabled.switchTool')}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
