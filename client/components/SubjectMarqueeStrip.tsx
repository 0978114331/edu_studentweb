import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import type { SubjectInfo } from '@/lib/lmsEngine';
import { wrapMarqueeScrollLeft } from '@/lib/marqueeMotion';

export interface MarqueeExtraItem {
  id: string;
  to: string;
  labelKm: string;
  labelEn: string;
  icon: LucideIcon;
  accentBg: string;
  accentText: string;
}

interface SubjectMarqueeStripProps {
  ariaLabel: string;
  subjects: SubjectInfo[];
  iconMap: Record<SubjectInfo['slug'], LucideIcon>;
  extraItems?: MarqueeExtraItem[];
}

export default function SubjectMarqueeStrip({
  ariaLabel,
  subjects,
  iconMap,
  extraItems = [],
}: SubjectMarqueeStripProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pausedUntilRef = useRef<number>(0);
  const isInteractingRef = useRef<boolean>(false);
  const accumDeltaRef = useRef<number>(0);

  const combinedItems = [
    ...subjects.map((sub) => ({
      key: `sub-${sub.slug}`,
      to: `/courses?subject=${sub.slug}`,
      primary: sub.nameKm,
      secondary: sub.nameEn,
      icon: iconMap[sub.slug],
      accentBg: sub.accentBg,
      accentText: sub.accentText,
    })),
    ...extraItems.map((item) => ({
      key: `tool-${item.id}`,
      to: item.to,
      primary: item.labelKm,
      secondary: item.labelEn,
      icon: item.icon,
      accentBg: item.accentBg,
      accentText: item.accentText,
    })),
  ];

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || combinedItems.length === 0) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    let rafId = 0;
    let lastTime = performance.now();
    const speedPxPerSec = 34;

    const tick = (now: number) => {
      const dt = Math.min(0.06, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      const node = scrollerRef.current;
      if (node) {
        const halfWidth = node.scrollWidth / 2;
        if (!isInteractingRef.current && now >= pausedUntilRef.current && halfWidth > node.clientWidth) {
          accumDeltaRef.current += dt * speedPxPerSec;
          const wholePx = Math.trunc(accumDeltaRef.current);
          if (wholePx >= 1) {
            accumDeltaRef.current -= wholePx;
            const nextLeft = wrapMarqueeScrollLeft(node.scrollLeft + wholePx, halfWidth);
            node.scrollLeft = nextLeft;
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [combinedItems.length]);

  function pauseTemporarily(ms = 1400) {
    accumDeltaRef.current = 0;
    pausedUntilRef.current = performance.now() + ms;
  }

  function handleUserScroll() {
    const node = scrollerRef.current;
    if (!node) return;
    const halfWidth = node.scrollWidth / 2;
    if (halfWidth <= 0) return;
    if (node.scrollLeft >= halfWidth) {
      node.scrollLeft = wrapMarqueeScrollLeft(node.scrollLeft, halfWidth);
    }
  }

  const doubled = [
    ...combinedItems.map((item) => ({ item, dup: false })),
    ...combinedItems.map((item) => ({ item, dup: true })),
  ];

  return (
    <div
      ref={scrollerRef}
      aria-label={ariaLabel}
      data-testid="subjects-marquee"
      onScroll={handleUserScroll}
      onTouchStart={() => {
        isInteractingRef.current = true;
        pauseTemporarily(1800);
      }}
      onTouchEnd={() => {
        isInteractingRef.current = false;
        pauseTemporarily(1400);
      }}
      onPointerDown={() => {
        isInteractingRef.current = true;
        pauseTemporarily(1800);
      }}
      onPointerUp={() => {
        isInteractingRef.current = false;
        pauseTemporarily(1400);
      }}
      onMouseEnter={() => {
        isInteractingRef.current = true;
      }}
      onMouseLeave={() => {
        isInteractingRef.current = false;
        pauseTemporarily(900);
      }}
      onWheel={() => pauseTemporarily(1600)}
      className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-1.5 -mx-1 px-1 select-none"
    >
      {doubled.map(({ item, dup }, index) => {
        const Icon = item.icon;
        return (
          <Link
            key={`${item.key}-${dup ? 'clone' : 'orig'}-${index}`}
            to={item.to}
            aria-hidden={dup || undefined}
            tabIndex={dup ? -1 : undefined}
            className="min-w-[96px] sm:min-w-[108px] shrink-0 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2.5 flex flex-col items-center text-center shadow-sm hover:border-brand-400 active:scale-[0.98] transition"
          >
            <div className={`grid place-items-center w-10 h-10 rounded-xl ${item.accentBg} ${item.accentText} mb-1.5`}>
              <Icon className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-bold text-slate-900 dark:text-slate-100 leading-tight line-clamp-1">
              {item.primary}
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight line-clamp-1">
              {item.secondary}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
