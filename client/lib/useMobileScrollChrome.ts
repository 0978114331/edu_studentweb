import { useEffect, useRef, useState } from 'react';

export interface ScrollChromeState {
  lastScrollY: number;
  headerVisible: boolean;
  footerVisible: boolean;
}

export function computeNextScrollChrome(
  prev: ScrollChromeState,
  rawScrollY: number,
  options?: { lockVisible?: boolean; downDelta?: number; upDelta?: number }
): ScrollChromeState {
  const scrollY = Math.max(0, Number.isFinite(rawScrollY) ? rawScrollY : 0);
  const lockVisible = Boolean(options?.lockVisible);
  const downDelta = options?.downDelta ?? 8;
  const upDelta = options?.upDelta ?? 6;

  if (lockVisible || scrollY <= 16) {
    return {
      lastScrollY: scrollY,
      headerVisible: true,
      footerVisible: true,
    };
  }

  const delta = scrollY - prev.lastScrollY;

  if (delta >= downDelta && scrollY > 44) {
    return {
      lastScrollY: scrollY,
      headerVisible: false,
      footerVisible: scrollY > 88 ? false : prev.footerVisible,
    };
  }

  if (delta <= -upDelta) {
    return {
      lastScrollY: scrollY,
      headerVisible: true,
      footerVisible: true,
    };
  }

  return {
    lastScrollY: Math.abs(delta) >= 2 ? scrollY : prev.lastScrollY,
    headerVisible: prev.headerVisible,
    footerVisible: prev.footerVisible,
  };
}

export function useMobileScrollChrome(
  lockVisible = false,
  resetKey?: string
): {
  scrolled: boolean;
  headerVisible: boolean;
  footerVisible: boolean;
} {
  const [scrolled, setScrolled] = useState(false);
  const [visibility, setVisibility] = useState({
    headerVisible: true,
    footerVisible: true,
  });

  const stateRef = useRef<ScrollChromeState>({
    lastScrollY: 0,
    headerVisible: true,
    footerVisible: true,
  });
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    stateRef.current = {
      lastScrollY: 0,
      headerVisible: true,
      footerVisible: true,
    };
    setVisibility({ headerVisible: true, footerVisible: true });
    setScrolled(false);
  }, [resetKey]);

  useEffect(() => {
    if (lockVisible) {
      stateRef.current = {
        ...stateRef.current,
        headerVisible: true,
        footerVisible: true,
      };
      setVisibility({ headerVisible: true, footerVisible: true });
    }
  }, [lockVisible]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const update = () => {
      rafRef.current = null;
      const y = Math.max(0, window.scrollY || window.pageYOffset || 0);
      setScrolled(y > 10);

      if (window.innerWidth >= 768) {
        if (!stateRef.current.headerVisible || !stateRef.current.footerVisible) {
          stateRef.current = {
            lastScrollY: y,
            headerVisible: true,
            footerVisible: true,
          };
          setVisibility({ headerVisible: true, footerVisible: true });
        } else {
          stateRef.current.lastScrollY = y;
        }
        return;
      }

      const next = computeNextScrollChrome(stateRef.current, y, { lockVisible });
      const changed =
        next.headerVisible !== stateRef.current.headerVisible ||
        next.footerVisible !== stateRef.current.footerVisible;
      stateRef.current = next;
      if (changed) {
        setVisibility({
          headerVisible: next.headerVisible,
          footerVisible: next.footerVisible,
        });
      }
    };

    const onScroll = () => {
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [lockVisible]);

  return {
    scrolled,
    headerVisible: visibility.headerVisible,
    footerVisible: visibility.footerVisible,
  };
}
