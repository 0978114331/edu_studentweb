import { useEffect, useState } from 'react';

/**
 * Tracks the real visual viewport top and height on mobile iOS/Android browsers so fixed chat
 * workspaces remain flush above the on-screen keyboard even if iOS shifts visualViewport.offsetTop.
 */
export function useVisualViewportHeight(desktopHeaderOffsetPx = 64, mobileHeaderOffsetPx = 56) {
  const [viewportRect, setViewportRect] = useState<{
    topPx: number | null;
    heightPx: number | null;
    keyboardOpen: boolean;
  }>({
    topPx: null,
    heightPx: null,
    keyboardOpen: false,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const update = () => {
      const vv = window.visualViewport;
      const isDesktop = window.innerWidth >= 768;

      if (isDesktop) {
        setViewportRect({ topPx: null, heightPx: null, keyboardOpen: false });
        return;
      }

      const rawHeight = vv ? vv.height : window.innerHeight;
      const vvOffsetTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
      const fullHeight = window.innerHeight || rawHeight;
      const isKbOpen = Boolean(vv && fullHeight - vv.height > 110);
      const rawSafeTop = getComputedStyle(document.documentElement).getPropertyValue('--edu-safe-top');
      const safeTop = Number.isFinite(parseFloat(rawSafeTop)) ? Math.max(0, Math.round(parseFloat(rawSafeTop))) : 0;

      const visibleTop = Math.max(mobileHeaderOffsetPx + safeTop, vvOffsetTop);
      const visibleBottom = vvOffsetTop + Math.round(rawHeight);
      const heightPx = Math.max(240, visibleBottom - visibleTop);

      setViewportRect({
        topPx: visibleTop,
        heightPx,
        keyboardOpen: isKbOpen,
      });
    };

    update();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [desktopHeaderOffsetPx, mobileHeaderOffsetPx]);

  return viewportRect;
}
