import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useLang } from '@/context/LanguageContext';
import { getDashboardDict } from '@/lib/dashboardI18n';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ShowToastOptions {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
  action?: ToastAction;
}

interface ToastItem extends ShowToastOptions {
  id: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  showToast: (options: ShowToastOptions) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const { lang } = useLang();
  const dict = getDashboardDict(lang);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (options: ShowToastOptions) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const item: ToastItem = {
        ...options,
        id,
        variant: options.variant ?? 'info',
      };
      setToasts((prev) => [...prev.slice(-3), item]);
      const duration = options.durationMs ?? 4500;
      if (duration > 0) {
        window.setTimeout(() => dismissToast(id), duration);
      }
    },
    [dismissToast]
  );

  const value = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed bottom-4 right-4 z-[90] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2.5"
      >
        {toasts.map((toast) => {
          const isSuccess = toast.variant === 'success';
          const isError = toast.variant === 'error';
          const isWarning = toast.variant === 'warning';

          const borderTone = isSuccess
            ? 'border-emerald-500/40 bg-emerald-50/95 text-emerald-950 dark:bg-[#0D1E19]/95 dark:text-emerald-100'
            : isError
              ? 'border-rose-500/40 bg-rose-50/95 text-rose-950 dark:bg-[#241117]/95 dark:text-rose-100'
              : isWarning
                ? 'border-amber-500/40 bg-amber-50/95 text-amber-950 dark:bg-[#221A0B]/95 dark:text-amber-100'
                : 'border-brand-500/40 bg-white/95 text-slate-900 dark:bg-[#0F1B2E]/95 dark:text-slate-100';

          const iconColor = isSuccess
            ? 'text-emerald-500'
            : isError
              ? 'text-rose-500'
              : isWarning
                ? 'text-amber-500'
                : 'text-brand-500';

          return (
            <div
              key={toast.id}
              role={isError ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start gap-3 rounded-2xl border p-4 shadow-xl backdrop-blur-md transition-all ${borderTone}`}
            >
              <span className={`mt-0.5 shrink-0 ${iconColor}`}>
                {isSuccess ? (
                  <CheckCircle2 className="h-5 w-5" />
                ) : isError || isWarning ? (
                  <AlertCircle className="h-5 w-5" />
                ) : (
                  <Info className="h-5 w-5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug">{toast.title}</p>
                {toast.description && (
                  <p className="mt-1 text-xs leading-relaxed opacity-85">{toast.description}</p>
                )}
                {toast.action && (
                  <button
                    type="button"
                    onClick={() => {
                      toast.action?.onClick();
                      dismissToast(toast.id);
                    }}
                    className="mt-2.5 inline-flex items-center rounded-lg bg-[#0088FF] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0286F9] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/50"
                  >
                    {toast.action.label}
                  </button>
                )}
              </div>
              <button
                type="button"
                aria-label={dict.toast.dismiss}
                onClick={() => dismissToast(toast.id)}
                className="shrink-0 rounded-lg p-1 opacity-60 transition hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-current/30"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
