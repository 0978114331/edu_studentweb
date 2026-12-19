import { useEffect, useRef, useState } from 'react';
import {
  resolveFloatingVisibilityFromScroll,
  resolveFloatingVisibilityFromTouch,
} from '@/lib/floatingHeader';

/**
 * Window-level smooth floating bar visibility hook for scrollable tool pages
 * (e.g. Photo Studio, Everyday Tools / QR Studio).
 */
export function useWindowFloatingBar(initialVisible = true): boolean {
  const [visible, setVisible] = useState(initialVisible);
  const lastScrollTopRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    lastScrollTopRef.current = window.scrollY || document.documentElement.scrollTop || 0;

    const onScroll = () => {
      const currentTop = window.scrollY || document.documentElement.scrollTop || 0;
      const prevTop = lastScrollTopRef.current;
      lastScrollTopRef.current = currentTop;
      setVisible((vis) =>
        resolveFloatingVisibilityFromScroll({
          scrollTop: currentTop,
          prevScrollTop: prevTop,
          currentlyVisible: vis,
        })
      );
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        touchStartYRef.current = e.touches[0].clientY;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || touchStartYRef.current === null) return;
      const currentY = e.touches[0].clientY;
      const deltaY = currentY - touchStartYRef.current;
      if (Math.abs(deltaY) < 4) return;
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      setVisible((vis) => resolveFloatingVisibilityFromTouch(deltaY, scrollTop, vis));
      touchStartYRef.current = currentY;
    };

    const onTouchEnd = () => {
      touchStartYRef.current = null;
    };

    const onWheel = (e: WheelEvent) => {
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      if (e.deltaY < -3) {
        setVisible(true);
      } else if (e.deltaY > 8 && scrollTop > 24) {
        setVisible(false);
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);

  return visible;
}
