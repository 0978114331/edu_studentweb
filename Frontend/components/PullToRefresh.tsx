import { useEffect, useRef, useState } from 'react';
import { ArrowDown, Loader2 } from 'lucide-react';
import {
  computePullProgress,
  PULL_RAW_THRESHOLD_PX,
} from '@/lib/pullToRefreshMath';

function hasScrolledAncestor(target: EventTarget | null): boolean {
  let el = target instanceof HTMLElement ? target : null;
  while (el && el !== document.body && el !== document.documentElement) {
    const style = window.getComputedStyle(el);
    const overflowY = style.overflowY;
    const isScrollable =
      (overflowY === 'auto' || overflowY === 'scroll') &&
      el.scrollHeight > el.clientHeight + 4;
    if (isScrollable && el.scrollTop > 2) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

export default function PullToRefresh() {
  const [pullPx, setPullPx] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const pullPxRef = useRef(0);
  const refreshingRef = useRef(false);

  useEffect(() => {
    function onTouchStart(e: TouchEvent) {
      const path = window.location.pathname;
      if (path === '/assistant' || path.startsWith('/tools/')) return;
      if (refreshingRef.current || e.touches.length !== 1) return;
      if (window.scrollY > 2) return;
      if (hasScrolledAncestor(e.target)) return;

      startYRef.current = e.touches[0].clientY;
      startXRef.current = e.touches[0].clientX;
      activeRef.current = false;
    }

    function onTouchMove(e: TouchEvent) {
      if (refreshingRef.current || startYRef.current === null || startXRef.current === null) return;
      if (window.scrollY > 2) {
        startYRef.current = null;
        startXRef.current = null;
        if (pullPxRef.current !== 0) {
          pullPxRef.current = 0;
          setPullPx(0);
        }
        return;
      }

      const dy = e.touches[0].clientY - startYRef.current;
      const dx = Math.abs(e.touches[0].clientX - startXRef.current);

      if (!activeRef.current) {
        if (dy < 18 || dx > dy * 0.75) {
          if (dy < -8) {
            startYRef.current = null;
            startXRef.current = null;
          }
          return;
        }
        activeRef.current = true;
      }

      if (dy <= 0) {
        pullPxRef.current = 0;
        setPullPx(0);
        return;
      }

      pullPxRef.current = Math.min(dy, 180);
      setPullPx(pullPxRef.current);
    }

    function onTouchEnd() {
      const finalPull = pullPxRef.current;
      startYRef.current = null;
      startXRef.current = null;
      activeRef.current = false;

      const state = computePullProgress(finalPull, window.scrollY <= 2);
      if (!refreshingRef.current && state.shouldTrigger) {
        refreshingRef.current = true;
        setRefreshing(true);
        pullPxRef.current = PULL_RAW_THRESHOLD_PX;
        setPullPx(PULL_RAW_THRESHOLD_PX);
        window.setTimeout(() => {
          window.location.reload();
        }, 320);
        return;
      }

      pullPxRef.current = 0;
      setPullPx(0);
    }

    function onPageShow() {
      refreshingRef.current = false;
      pullPxRef.current = 0;
      startYRef.current = null;
      startXRef.current = null;
      activeRef.current = false;
      setRefreshing(false);
      setPullPx(0);
    }

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('pageshow', onPageShow);

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  if (!refreshing && pullPx < 24) return null;

  const { pullDistance, progress, shouldTrigger } = computePullProgress(pullPx, true);
  const translateY = refreshing ? 10 : Math.max(4, Math.round(pullDistance * 0.55) - 6);
  const ready = shouldTrigger || progress >= 1;

  return (
    <div
      aria-hidden="true"
      className="fixed left-1/2 top-[calc(3.75rem+var(--edu-safe-top))] md:top-[calc(4.25rem+var(--edu-safe-top))] z-[120] -translate-x-1/2 pointer-events-none transition-transform duration-150 ease-out"
      style={{ transform: `translate3d(-50%, ${translateY}px, 0)` }}
    >
      <div
        className={`grid place-items-center w-10 h-10 rounded-full border shadow-lg backdrop-blur-md transition-colors ${
          ready || refreshing
            ? 'bg-brand-600 text-white border-brand-500'
            : 'bg-white/95 dark:bg-slate-900/95 text-brand-600 dark:text-brand-400 border-slate-200 dark:border-slate-700'
        }`}
      >
        {refreshing ? (
          <Loader2 className="w-5 h-5 animate-spin" />
        ) : (
          <ArrowDown
            className="w-5 h-5 transition-transform duration-150"
            style={{ transform: `rotate(${Math.round(progress * 180)}deg)` }}
          />
        )}
      </div>
    </div>
  );
}
