import { useEffect, useState } from 'react';

/**
 * Tracks the real visual viewport height on mobile iOS/Android browsers so chat workspaces
 * shrink smoothly above the on-screen keyboard instead of pushing the top bar or composer off-screen.
 */
export function useVisualViewportHeight(desktopHeaderOffsetPx = 64, mobileHeaderOffsetPx = 56) {
  const [viewportHeightPx, setViewportHeightPx] = useState<number | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const update = () => {
      const vv = window.visualViewport;
      const isDesktop = window.innerWidth >= 768;
      const headerOffset = isDesktop ? desktopHeaderOffsetPx : mobileHeaderOffsetPx;
      const rawHeight = vv ? vv.height : window.innerHeight;
      const fullHeight = window.innerHeight || rawHeight;
      const isKbOpen = Boolean(vv && fullHeight - vv.height > 110);

      setKeyboardOpen(isKbOpen);

      if (vv && !isDesktop) {
        setViewportHeightPx(Math.max(260, Math.round(rawHeight - headerOffset)));
      } else {
        setViewportHeightPx(null);
      }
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

  return { viewportHeightPx, keyboardOpen };
}
