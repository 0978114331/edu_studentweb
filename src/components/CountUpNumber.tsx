import { useEffect, useRef, useState } from 'react';

interface CountUpNumberProps {
  target: number;
  durationMs?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}

export default function CountUpNumber({
  target,
  durationMs = 1200,
  prefix = '',
  suffix = '',
  className = '',
}: CountUpNumberProps) {
  const safeTarget = Number.isFinite(target) ? Math.max(0, Math.round(target)) : 0;
  const [displayValue, setDisplayValue] = useState<number>(() => (safeTarget > 0 ? 1 : 0));
  const [hasEnteredView, setHasEnteredView] = useState(false);
  const elRef = useRef<HTMLSpanElement | null>(null);
  const currentDisplayedRef = useRef<number>(safeTarget > 0 ? 1 : 0);

  useEffect(() => {
    const node = elRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setHasEnteredView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setHasEnteredView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.1 }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!hasEnteredView) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || safeTarget === 0) {
      currentDisplayedRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    const startValue =
      currentDisplayedRef.current > 0 && currentDisplayedRef.current < safeTarget
        ? currentDisplayedRef.current
        : safeTarget >= 1
          ? 1
          : 0;

    if (startValue === safeTarget) {
      setDisplayValue(safeTarget);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();
    const totalDelta = safeTarget - startValue;

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextValue = Math.round(startValue + totalDelta * eased);
      currentDisplayedRef.current = nextValue;
      setDisplayValue(nextValue);
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [hasEnteredView, safeTarget, durationMs]);

  return (
    <span ref={elRef} className={`tabular-nums ${className}`}>
      {prefix}
      {displayValue.toLocaleString()}
      {suffix}
    </span>
  );
}
