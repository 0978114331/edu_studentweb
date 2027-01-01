import { useEffect, useRef, useState } from 'react';
import type { Language } from '@/context/LanguageContext';
import { translateCreator } from '@/lib/i18nCatalog';
import {
  getCreatorInitials,
  getCreatorPalette,
  resolveCreatorLinks,
  wrapCreatorIndex,
} from '@/lib/creatorsModel';
import type { SiteContentRow, Testimonial } from '@/lib/supabase';

interface CreatorsSectionProps {
  creators: Testimonial[];
  lang: Language;
  sectionTitle: string;
  sectionDesc: string;
  siteContent?: Record<string, SiteContentRow>;
}

function CodeBracketsIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
      <line x1="14" y1="4" x2="10" y2="20" />
    </svg>
  );
}

function GlobeIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  );
}

function FacebookIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13.5 22v-8h2.7l.4-3h-3.1V9.1c0-.9.3-1.5 1.6-1.5h1.6V5c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.4-4 4.1V11H7.6v3h2.7v8h3.2z" />
    </svg>
  );
}

function TelegramIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21.9 4.6c.3-1.2-.8-2.2-1.9-1.8L2.8 9.4c-1.2.5-1.1 2.2.1 2.6l4.4 1.4 1.7 5.3c.3 1 1.6 1.2 2.3.5l2.5-2.5 4.8 3.5c.9.7 2.2.2 2.4-.9l2.9-14.7zM9.2 12.9l8.5-5.3c.2-.1.4.2.2.3l-6.9 6.3-.3 3.2-1.5-4.5z" />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function ChevronLeftIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export default function CreatorsSection({
  creators,
  lang,
  sectionTitle,
  sectionDesc,
  siteContent,
}: CreatorsSectionProps) {
  const isKm = lang === 'km';
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [brokenPhotos, setBrokenPhotos] = useState<Record<string, boolean>>({});
  const [revealed, setRevealed] = useState(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const node = sectionRef.current;
    if (!node) return;
    if (
      typeof IntersectionObserver === 'undefined' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      setRevealed(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRevealed(true);
          observer.disconnect();
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (activeIndex === null) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveIndex(null);
        lastTriggerRef.current?.focus();
      } else if (e.key === 'ArrowLeft' && creators.length > 1) {
        setActiveIndex((cur) => (cur === null ? null : wrapCreatorIndex(cur, -1, creators.length)));
      } else if (e.key === 'ArrowRight' && creators.length > 1) {
        setActiveIndex((cur) => (cur === null ? null : wrapCreatorIndex(cur, 1, creators.length)));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeIndex, creators.length]);

  const closeModal = () => {
    setActiveIndex(null);
    window.setTimeout(() => {
      lastTriggerRef.current?.focus();
    }, 0);
  };

  const activeCreator = activeIndex !== null ? creators[activeIndex] ?? null : null;
  const activeTranslated = activeCreator ? translateCreator(activeCreator, lang, siteContent) : null;
  const activePalette = activeIndex !== null ? getCreatorPalette(activeIndex) : getCreatorPalette(0);
  const activeLinks = activeCreator ? resolveCreatorLinks(activeCreator, siteContent) : null;
  const activeKey = activeCreator ? activeCreator.id ?? `${activeCreator.name}-${activeIndex}` : '';
  const showModalPhoto = Boolean(activeLinks?.photo && !brokenPhotos[activeKey]);

  const totalLabel = String(creators.length).padStart(2, '0');
  const currentLabel = activeIndex !== null ? String(activeIndex + 1).padStart(2, '0') : '01';

  return (
    <section
      ref={sectionRef}
      id="creators"
      data-testid="creators-section"
      className="section py-14 sm:py-16 bg-transparent overflow-x-clip"
    >
      <div className={`text-center max-w-2xl mx-auto mb-10 sm:mb-12 creator-reveal ${revealed ? 'is-visible' : ''}`}>
        <div className="inline-flex items-center gap-2 rounded-full border border-slate-300/70 bg-white/75 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-sky-700 shadow-xs dark:border-white/10 dark:bg-slate-900/60 dark:text-sky-300 mb-3">
          <CodeBracketsIcon />
          <span>{isKm ? 'កម្មវិធី EDU Web App' : 'EDU Web App'}</span>
        </div>
        <h2 className="text-slate-900 dark:text-white home-desktop-gradient-text text-3xl sm:text-4xl font-extrabold tracking-tight break-words">
          {sectionTitle}
        </h2>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 mt-2.5 leading-relaxed break-words">
          {sectionDesc}
        </p>
      </div>

      <div
        data-testid="creators-grid"
        className="max-w-[840px] lg:max-w-[1060px] mx-auto flex flex-wrap justify-center gap-x-5 gap-y-9 sm:gap-x-8 md:gap-x-12 md:gap-y-11 lg:grid lg:grid-cols-4 lg:gap-x-8 lg:gap-y-11 lg:items-start"
      >
        {creators.map((member, idx) => {
          const trMember = translateCreator(member, lang, siteContent);
          const palette = getCreatorPalette(idx);
          const links = resolveCreatorLinks(member, siteContent);
          const itemKey = member.id ?? `${member.name}-${idx}`;
          const hasPhoto = Boolean(links.photo && !brokenPhotos[itemKey]);
          const numberText = String(idx + 1).padStart(2, '0');

          return (
            <div
              key={itemKey}
              style={{ transitionDelay: revealed ? `${Math.min(idx * 70, 320)}ms` : '0ms' }}
              className={`creator-reveal ${revealed ? 'is-visible' : ''} w-[calc(50%-0.625rem)] max-w-[180px] md:w-[232px] md:max-w-none lg:w-full flex flex-col items-center text-center`}
            >
              <button
                type="button"
                data-testid={`creator-card-${idx}`}
                onClick={(e) => {
                  lastTriggerRef.current = e.currentTarget;
                  setActiveIndex(idx);
                }}
                aria-label={`${member.name} — ${trMember.role}`}
                className="group relative flex flex-col items-center w-full min-h-[44px] min-w-[44px] rounded-2xl p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-950 cursor-pointer select-none"
              >
                <div
                  style={{ animationDelay: `${idx * 0.45}s` }}
                  className="creator-float relative w-[112px] h-[112px] md:w-[140px] md:h-[140px] flex items-center justify-center"
                >
                  {/* Soft colored glow */}
                  <span
                    aria-hidden="true"
                    style={{ background: palette.glow }}
                    className="creator-glow-aura absolute -inset-2 rounded-full blur-xl opacity-0 group-hover:opacity-85 group-focus-visible:opacity-85 group-active:opacity-85 transition-opacity duration-300 pointer-events-none"
                  />

                  {/* Rotating gradient ring */}
                  <span
                    aria-hidden="true"
                    style={{ backgroundImage: palette.ringConic }}
                    className="creator-spin-ring absolute -inset-[4px] rounded-full opacity-55 group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100 transition-opacity duration-300 pointer-events-none"
                  />

                  {/* Inner gap ring for clean separation */}
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-slate-50 dark:bg-[#081024] pointer-events-none transition-transform duration-300 ease-out group-hover:scale-110 group-focus-visible:scale-110 group-active:scale-110"
                  />

                  {/* Avatar circle (112px mobile / 140px desktop) */}
                  <span
                    style={hasPhoto ? undefined : { backgroundImage: palette.gradient }}
                    className="relative z-10 w-[104px] h-[104px] md:w-[132px] md:h-[132px] rounded-full overflow-hidden flex items-center justify-center shadow-md transition-transform duration-300 ease-out group-hover:scale-110 group-focus-visible:scale-110 group-active:scale-110"
                  >
                    {hasPhoto ? (
                      <img
                        src={links.photo!}
                        alt={member.name}
                        referrerPolicy="no-referrer"
                        onError={() => setBrokenPhotos((prev) => ({ ...prev, [itemKey]: true }))}
                        className="w-full h-full object-cover rounded-full"
                      />
                    ) : (
                      <span className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
                        {getCreatorInitials(member.name)}
                      </span>
                    )}
                  </span>

                  {/* Number badge */}
                  <span
                    style={{ borderColor: palette.badgeBorder, color: palette.badgeText }}
                    className="absolute -top-0.5 right-0.5 z-20 w-7 h-7 md:w-8 md:h-8 rounded-full bg-white dark:bg-[#0a1329] border-[1.5px] grid place-items-center text-[11px] font-bold tabular-nums shadow-sm transition-transform duration-300 group-hover:scale-110 group-focus-visible:scale-110"
                  >
                    {numberText}
                  </span>
                </div>

                <h3 className="mt-4 w-full text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-snug break-words [overflow-wrap:anywhere] group-hover:text-sky-600 dark:group-hover:text-sky-300 transition-colors">
                  {member.name}
                </h3>
                <p className="mt-1 w-full text-xs text-slate-600 dark:text-slate-400 leading-relaxed break-words [overflow-wrap:anywhere]">
                  {trMember.role}
                </p>
              </button>
            </div>
          );
        })}
      </div>

      {/* Creator Detail Popup (Centered modal on desktop, Bottom Sheet on mobile) */}
      {activeCreator && activeTranslated && activeIndex !== null && (
        <div
          data-testid="creator-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-md p-0 sm:p-4"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="creator-modal-name"
            data-testid="creator-modal"
            className="w-full sm:max-w-[490px] rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#0B1224] text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-white/10 shadow-2xl max-h-[90dvh] overflow-y-auto overflow-x-hidden pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            {/* Top Banner */}
            <div
              style={{ backgroundImage: activePalette.gradient }}
              className="relative h-28 sm:h-32 overflow-hidden"
            >
              <div className="creator-modal-banner-dots absolute inset-0 opacity-30 pointer-events-none" aria-hidden="true" />
              <div className="relative z-10 flex items-center justify-between px-4 pt-4">
                <span className="inline-flex items-center rounded-full bg-slate-950/35 border border-white/20 backdrop-blur-sm px-3 py-1 text-xs font-bold text-white tabular-nums">
                  {currentLabel} / {totalLabel}
                </span>
                <button
                  type="button"
                  data-testid="creator-modal-close"
                  onClick={closeModal}
                  aria-label={isKm ? 'បិទផ្ទាំងព័ត៌មាន' : 'Close creator details'}
                  className="min-w-[44px] min-h-[44px] rounded-full bg-slate-950/35 hover:bg-slate-950/55 border border-white/20 text-white grid place-items-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white cursor-pointer"
                >
                  <CloseIcon />
                </button>
              </div>
            </div>

            {/* Overlapping Round Avatar */}
            <div className="px-5 sm:px-6 -mt-12 sm:-mt-14 relative z-10 flex items-end justify-between">
              <div
                style={{
                  backgroundImage: showModalPhoto ? undefined : activePalette.gradient,
                  boxShadow: `0 12px 28px -6px ${activePalette.glow}`,
                  borderColor: activePalette.badgeBorder,
                }}
                className="w-24 h-24 sm:w-[108px] sm:h-[108px] rounded-full overflow-hidden border-2 ring-4 ring-white dark:ring-[#0B1224] flex items-center justify-center shrink-0"
              >
                {showModalPhoto ? (
                  <img
                    src={activeLinks!.photo!}
                    alt={activeCreator.name}
                    referrerPolicy="no-referrer"
                    onError={() => setBrokenPhotos((prev) => ({ ...prev, [activeKey]: true }))}
                    className="w-full h-full object-cover rounded-full"
                  />
                ) : (
                  <span className="text-3xl font-extrabold tracking-tight text-white">
                    {getCreatorInitials(activeCreator.name)}
                  </span>
                )}
              </div>
            </div>

            {/* Body */}
            <div className="px-5 sm:px-6 pt-4 pb-5 space-y-4">
              <div>
                <h3
                  id="creator-modal-name"
                  className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white leading-tight break-words [overflow-wrap:anywhere]"
                >
                  {activeCreator.name}
                </h3>
                <p className="mt-1.5 inline-block rounded-full border border-sky-500/25 bg-sky-500/10 px-3 py-1 text-xs font-semibold text-sky-700 dark:text-sky-300 break-words [overflow-wrap:anywhere] max-w-full">
                  {activeTranslated.role}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/85 dark:border-white/10 bg-slate-50/90 dark:bg-white/[0.04] p-4 text-sm text-slate-700 dark:text-slate-200 leading-relaxed break-words [overflow-wrap:anywhere]">
                {activeTranslated.text}
              </div>

              {/* Action Links (hidden automatically when URL is empty/invalid) */}
              {(activeLinks?.portfolio || activeLinks?.facebook || activeLinks?.telegram || activeLinks?.github) && (
                <div className="space-y-2.5 pt-1">
                  {activeLinks.portfolio && (
                    <a
                      href={activeLinks.portfolio}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="creator-link-portfolio"
                      className="w-full min-h-[44px] rounded-xl inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-white bg-gradient-to-r from-indigo-500 via-blue-500 to-cyan-500 hover:brightness-110 shadow-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      <GlobeIcon />
                      <span>{isKm ? 'មើល Portfolio ↗' : 'View Portfolio ↗'}</span>
                    </a>
                  )}

                  {(activeLinks.facebook || activeLinks.telegram || activeLinks.github) && (
                    <div className="flex flex-wrap gap-2.5">
                      {activeLinks.facebook && (
                        <a
                          href={activeLinks.facebook}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="creator-link-facebook"
                          className="flex-1 min-w-[110px] min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.05] px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-100 hover:bg-[#1877F2] hover:border-[#1877F2] hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2]"
                        >
                          <FacebookIcon />
                          <span>Facebook</span>
                        </a>
                      )}
                      {activeLinks.telegram && (
                        <a
                          href={activeLinks.telegram}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="creator-link-telegram"
                          className="flex-1 min-w-[110px] min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.05] px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-100 hover:bg-[#229ED9] hover:border-[#229ED9] hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#229ED9]"
                        >
                          <TelegramIcon />
                          <span>Telegram</span>
                        </a>
                      )}
                      {activeLinks.github && (
                        <a
                          href={activeLinks.github}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="creator-link-github"
                          className="flex-1 min-w-[110px] min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.05] px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-100 hover:bg-[#24292F] hover:border-[#24292F] hover:text-white dark:hover:bg-[#374151] dark:hover:border-[#4b5563] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                        >
                          <GitHubIcon />
                          <span>GitHub</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Previous / Next Navigation */}
              {creators.length > 1 && (
                <div className="pt-3 border-t border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-testid="creator-modal-prev"
                    onClick={() => setActiveIndex((cur) => (cur === null ? 0 : wrapCreatorIndex(cur, -1, creators.length)))}
                    aria-label={isKm ? 'អ្នកបង្កើតមុន' : 'Previous creator'}
                    className="min-w-[44px] min-h-[44px] rounded-full border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 grid place-items-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                  >
                    <ChevronLeftIcon />
                  </button>

                  <div className="flex items-center gap-0.5" role="tablist" aria-label={isKm ? 'រុករកក្រុមអ្នកបង្កើត' : 'Select creator'}>
                    {creators.map((cItem, cIdx) => {
                      const selected = cIdx === activeIndex;
                      return (
                        <button
                          key={cItem.id ?? `${cItem.name}-${cIdx}`}
                          type="button"
                          onClick={() => setActiveIndex(cIdx)}
                          aria-label={`${cIdx + 1}. ${cItem.name}`}
                          aria-current={selected ? 'true' : undefined}
                          className="min-h-[44px] min-w-[24px] px-1 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-full"
                        >
                          <span
                            className={`h-1.5 rounded-full transition-all duration-200 ${
                              selected
                                ? 'w-6 bg-sky-500 dark:bg-sky-400'
                                : 'w-1.5 bg-slate-300 dark:bg-slate-600'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    data-testid="creator-modal-next"
                    onClick={() => setActiveIndex((cur) => (cur === null ? 0 : wrapCreatorIndex(cur, 1, creators.length)))}
                    aria-label={isKm ? 'អ្នកបង្កើតបន្ទាប់' : 'Next creator'}
                    className="min-w-[44px] min-h-[44px] rounded-full border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 grid place-items-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                  >
                    <ChevronRightIcon />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
