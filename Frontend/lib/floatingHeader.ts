export interface FloatingScrollInput {
  scrollTop: number;
  prevScrollTop: number;
  currentlyVisible: boolean;
}

/**
 * Pure scroll-direction helper for floating workspace controls:
 * - Always visible near top (scrollTop <= 16)
 * - Hides when user scrolls down past 28px (delta >= 6)
 * - Immediately springs back as soon as user scrolls up (delta <= -2)
 */
export function resolveFloatingVisibilityFromScroll(input: FloatingScrollInput): boolean {
  const { scrollTop, prevScrollTop, currentlyVisible } = input;
  if (scrollTop <= 16) return true;
  const delta = scrollTop - prevScrollTop;
  if (delta >= 6 && scrollTop > 28) return false;
  if (delta <= -2) return true;
  return currentlyVisible;
}

/**
 * Pure touch-swipe helper:
 * - Pulling finger down (deltaY > 4, scrolling up) immediately reveals controls
 * - Pushing finger up (deltaY < -8) when already scrolled past 10px hides controls
 */
export function resolveFloatingVisibilityFromTouch(
  deltaY: number,
  scrollTop: number,
  currentlyVisible: boolean
): boolean {
  if (deltaY > 4) return true;
  if (deltaY < -8 && scrollTop > 10) return false;
  return currentlyVisible;
}
