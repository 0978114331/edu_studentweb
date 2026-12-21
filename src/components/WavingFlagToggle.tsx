import type { Language } from '@/context/LanguageContext';

interface WavingFlagIconProps {
  lang: Language;
  size?: 'sm' | 'md';
  className?: string;
}

export function WavingFlagIcon({ lang, size = 'sm', className = '' }: WavingFlagIconProps) {
  const dims = size === 'md' ? 'w-6 h-[17px]' : 'w-[22px] h-[15px]';

  return (
    <span
      aria-hidden="true"
      className={`edu-flag-pole relative inline-flex items-center shrink-0 ${dims} ${className}`}
    >
      <span className="edu-flag-cloth relative block w-full h-full rounded-[3px] overflow-hidden ring-1 ring-slate-900/15 dark:ring-white/20 shadow-xs">
        {lang === 'km' ? (
          /* Cambodia National Flag */
          <svg
            viewBox="0 0 36 24"
            className="block w-full h-full"
            preserveAspectRatio="none"
          >
            <rect width="36" height="24" fill="#032EA1" />
            <rect y="6" width="36" height="12" fill="#E00025" />
            {/* Angkor Wat silhouette */}
            <g fill="#FFFFFF">
              {/* Base terraces */}
              <rect x="10.5" y="15.2" width="15" height="1.5" rx="0.3" />
              <rect x="11.8" y="13.8" width="12.4" height="1.4" rx="0.2" />
              {/* Main temple gallery */}
              <rect x="12.6" y="11.9" width="10.8" height="2" />
              {/* Left tower */}
              <path d="M13.3 12V9.8L14.2 8.4L15.1 9.8V12Z" />
              {/* Center tallest tower */}
              <path d="M16.4 12V8.8L18 6.8L19.6 8.8V12Z" />
              {/* Right tower */}
              <path d="M20.9 12V9.8L21.8 8.4L22.7 9.8V12Z" />
              {/* Sanctuary doorways */}
              <rect x="14.0" y="13.9" width="0.8" height="1.4" fill="#E00025" opacity="0.45" />
              <rect x="17.5" y="13.4" width="1.0" height="1.9" fill="#E00025" opacity="0.45" />
              <rect x="21.2" y="13.9" width="0.8" height="1.4" fill="#E00025" opacity="0.45" />
            </g>
          </svg>
        ) : (
          /* English Flag (Union Jack) */
          <svg
            viewBox="0 0 36 24"
            className="block w-full h-full"
            preserveAspectRatio="none"
          >
            <rect width="36" height="24" fill="#012169" />
            {/* White diagonal saltire */}
            <path d="M0 0L36 24M36 0L0 24" stroke="#FFFFFF" strokeWidth="4.4" />
            {/* Red diagonal saltire */}
            <path d="M0 0L36 24M36 0L0 24" stroke="#C8102E" strokeWidth="2.2" />
            {/* White central cross */}
            <path d="M18 0V24M0 12H36" stroke="#FFFFFF" strokeWidth="6.4" />
            {/* Red central cross */}
            <path d="M18 0V24M0 12H36" stroke="#C8102E" strokeWidth="3.8" />
          </svg>
        )}
        <span className="edu-flag-sheen" />
      </span>
    </span>
  );
}
