import { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  color: string;
}

export default function HomeAnimatedBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let isMobile = width < 768;

    const isDark = () => document.documentElement.classList.contains('dark');

    const getPalette = () =>
      isDark()
        ? {
            dots: ['rgba(56, 189, 248, 0.72)', 'rgba(129, 140, 248, 0.68)', 'rgba(34, 211, 238, 0.62)'],
            lineRgb: '56, 189, 248',
            lineMaxAlpha: 0.16,
          }
        : {
            dots: ['rgba(37, 99, 235, 0.36)', 'rgba(14, 165, 233, 0.34)', 'rgba(124, 58, 237, 0.28)'],
            lineRgb: '37, 99, 235',
            lineMaxAlpha: 0.11,
          };

    const createParticles = (count: number): Particle[] => {
      const palette = getPalette();
      return Array.from({ length: count }, (_, idx) => {
        const speed = isMobile ? 0.18 : 0.26;
        const angle = (idx * 2.39996) % (Math.PI * 2);
        return {
          x: ((idx * 173) % Math.max(1, width)),
          y: ((idx * 257) % Math.max(1, height)),
          vx: Math.cos(angle) * speed * (0.65 + (idx % 3) * 0.2),
          vy: Math.sin(angle) * speed * (0.65 + (idx % 4) * 0.16),
          radius: 1.2 + (idx % 3) * 0.65,
          alpha: 0.35 + (idx % 4) * 0.14,
          color: palette.dots[idx % palette.dots.length],
        };
      });
    };

    let particles: Particle[] = [];

    const resizeCanvas = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      isMobile = width < 768;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const targetCount = isMobile ? 16 : 36;
      particles = createParticles(targetCount);
    };

    const drawFrame = (advance: boolean) => {
      ctx.clearRect(0, 0, width, height);
      const palette = getPalette();
      const maxDist = isMobile ? 115 : 150;
      const maxDistSq = maxDist * maxDist;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (advance) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.x < -12) p.x = width + 12;
          else if (p.x > width + 12) p.x = -12;
          if (p.y < -12) p.y = height + 12;
          else if (p.y > height + 12) p.y = -12;
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = palette.dots[i % palette.dots.length];
        ctx.fill();

        for (let j = i + 1; j < particles.length; j++) {
          const q = particles[j];
          const dx = p.x - q.x;
          const dy = p.y - q.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < maxDistSq) {
            const ratio = 1 - Math.sqrt(distSq) / maxDist;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            ctx.strokeStyle = `rgba(${palette.lineRgb}, ${(ratio * palette.lineMaxAlpha).toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }
    };

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const tick = () => {
      if (document.hidden || reduceMq?.matches) {
        rafId = 0;
        drawFrame(false);
        return;
      }
      drawFrame(true);
      rafId = window.requestAnimationFrame(tick);
    };

    const startOrPause = () => {
      stopLoop();
      if (reduceMq?.matches || document.hidden) {
        drawFrame(false);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    resizeCanvas();
    startOrPause();

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startOrPause();
      }
    };

    const observer = new MutationObserver(() => {
      drawFrame(false);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    window.addEventListener('resize', resizeCanvas, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    reduceMq?.addEventListener?.('change', startOrPause);

    return () => {
      stopLoop();
      observer.disconnect();
      window.removeEventListener('resize', resizeCanvas);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reduceMq?.removeEventListener?.('change', startOrPause);
    };
  }, []);

  return (
    <div aria-hidden="true" className="home-bg-stage" data-testid="home-animated-background">
      <div className="home-bg-blob home-bg-blob-blue" />
      <div className="home-bg-blob home-bg-blob-cyan" />
      <div className="home-bg-blob home-bg-blob-purple" />
      <div className="home-bg-grid" />
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full opacity-90" />
    </div>
  );
}
