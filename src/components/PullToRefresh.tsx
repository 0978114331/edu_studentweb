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

function isInteractiveTouchTarget(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  return Boolean(
    el?.closest('header, nav, button, a, input, textarea, select, [role="button"], [data-no-pull-refresh]')
  );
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
    function resetPull() {
      startYRef.current = null;
      startXRef.current = null;
      activeRef.current = false;
      if (pullPxRef.current !== 0) {
        pullPxRef.current = 0;
        setPullPx(0);
      }
    }

    function onTouchStart(e: TouchEvent) {
      const path = window.location.pathname;
      if (path === '/assistant' || path.startsWith('/tools/')) return;
      if (refreshingRef.current || e.touches.length !== 1) return;
      if (window.scrollY > 1) return;
      if (isInteractiveTouchTarget(e.target)) return;
      if (hasScrolledAncestor(e.target)) return;

      startYRef.current = e.touches[0].clientY;
      startXRef.current = e.touches[0].clientX;
      activeRef.current = false;
    }

    function onTouchMove(e: TouchEvent) {
      if (refreshingRef.current || startYRef.current === null || startXRef.current === null) return;
      if (window.scrollY > 1) {
        resetPull();
        return;
      }

      const dy = e.touches[0].clientY - startYRef.current;
      const dx = Math.abs(e.touches[0].clientX - startXRef.current);

      if (!activeRef.current) {
        if (dy < 30 || dx > dy * 0.45) {
          if (dy < -8 || dx > 24) {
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

      const state = computePullProgress(finalPull, window.scrollY <= 1);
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

    function onWindowScroll() {
      if (!refreshingRef.current && window.scrollY > 2) {
        resetPull();
      }
    }

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('scroll', onWindowScroll, { passive: true });
    window.addEventListener('blur', resetPull);

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('scroll', onWindowScroll);
      window.removeEventListener('blur', resetPull);
    };
  }, []);

  if (!refreshing && pullPx < 42) return null;

  const { pullDistance, progress, shouldTrigger } = computePullProgress(pullPx, true);
  const translateY = refreshing ? 10 : Math.max(0, Math.round(pullDistance * 0.55) - 6);
  const ready = shouldTrigger || progress >= 1;

  return (
    <div
      aria-hidden="true"
      className="fixed left-1/2 z-[45] -translate-x-1/2 pointer-events-none transition-transform duration-150 ease-out"
      style={{
        top: 'calc(var(--edu-safe-top, 0px) + 4.1rem)',
        transform: `translate3d(-50%, ${translateY}px, 0)`,
      }}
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
