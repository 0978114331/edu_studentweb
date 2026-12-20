import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';

interface FloatingWorkspaceBarProps {
  visible: boolean;
  onBack: () => void;
  backLabel: string;
  backAriaLabel?: string;
  rightActions?: ReactNode;
}

/**
 * Single floating translucent navigation overlay for AI Assistant & AI Tools.
 * Eliminates the static 2-layer header strip under the main Navbar:
 * hides smoothly upward on scroll-down and springs back immediately on scroll-up.
 */
export default function FloatingWorkspaceBar({
  visible,
  onBack,
  backLabel,
  backAriaLabel,
  rightActions,
}: FloatingWorkspaceBarProps) {
  return (
    <div
      aria-hidden={!visible}
      className={`fixed top-[calc(3.95rem+env(safe-area-inset-top,0px))] md:top-[calc(4.45rem+env(safe-area-inset-top,0px))] left-0 right-0 z-30 pointer-events-none transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform ${
        visible ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 -translate-y-4 scale-[0.98]'
      }`}
    >
      <div className="max-w-4xl mx-auto px-3 sm:px-5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          tabIndex={visible ? 0 : -1}
          aria-label={backAriaLabel ?? backLabel}
          title={backLabel}
          className={`inline-flex items-center gap-1 rounded-full px-2.5 h-8 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-100 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200/90 dark:border-slate-700/80 shadow-sm hover:bg-white dark:hover:bg-slate-800 hover:-translate-x-0.5 active:scale-95 transition-all whitespace-nowrap ${
            visible ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <ArrowLeft className="w-3 h-3 shrink-0" />
          <span>{backLabel}</span>
        </button>

        {rightActions && (
          <div
            className={`inline-flex items-center gap-1 rounded-full px-1 h-8 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200/90 dark:border-slate-700/80 shadow-sm ${
              visible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            {rightActions}
          </div>
        )}
      </div>
    </div>
  );
}
