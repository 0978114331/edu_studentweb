/**
 * Pure layout & animation math helpers for the subject marquee and hero ping-pong carousel.
 */

export function wrapMarqueeScrollLeft(
  scrollLeft: number,
  halfWidth: number
): number {
  if (!Number.isFinite(halfWidth) || halfWidth <= 0) {
    return Math.max(0, scrollLeft);
  }
  if (scrollLeft >= halfWidth) {
    return scrollLeft - halfWidth * Math.floor(scrollLeft / halfWidth);
  }
  if (scrollLeft < 0) {
    const wrapped = halfWidth + (scrollLeft % halfWidth);
    return wrapped === halfWidth ? 0 : wrapped;
  }
  return scrollLeft;
}

export function stepPingPongSlide(
  currentIndex: number,
  direction: 1 | -1,
  totalSlides: number
): { index: number; direction: 1 | -1 } {
  if (totalSlides <= 1) {
    return { index: 0, direction: 1 };
  }

  const clamped = Math.max(0, Math.min(totalSlides - 1, currentIndex));
  let nextDir = direction;
  let nextIndex = clamped + nextDir;

  if (nextIndex >= totalSlides) {
    nextDir = -1;
    nextIndex = Math.max(0, totalSlides - 2);
  } else if (nextIndex < 0) {
    nextDir = 1;
    nextIndex = Math.min(totalSlides - 1, 1);
  }

  return { index: nextIndex, direction: nextDir };
}
