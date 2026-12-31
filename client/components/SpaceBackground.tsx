import { useEffect, useRef } from 'react';
import { useTheme } from '@/context/ThemeContext';

interface Star {
  x: number;
  y: number;
  radius: number;
  baseAlpha: number;
  twinkleSpeed: number;
  twinklePhase: number;
  color: string;
  flare: boolean;
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  length: number;
  life: number;
  maxLife: number;
}

const DARK_STAR_COLORS = [
  '255, 255, 255',
  '226, 238, 255',
  '207, 226, 255',
  '255, 244, 220',
  '219, 228, 255',
  '255, 232, 198',
];

const LIGHT_STAR_COLORS = [
  '71, 85, 105',
  '100, 116, 139',
  '59, 130, 246',
  '99, 102, 241',
];

function createSeededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function generateStars(width: number, height: number, isDark: boolean): Star[] {
  const rand = createSeededRandom(isDark ? 20261224 : 9918273);
  const area = Math.max(1, width * height);
  const densityDivisor = isDark ? 5200 : 14000;
  const count = Math.min(isDark ? 320 : 110, Math.max(isDark ? 120 : 45, Math.floor(area / densityDivisor)));
  const palette = isDark ? DARK_STAR_COLORS : LIGHT_STAR_COLORS;
  const stars: Star[] = [];

  for (let i = 0; i < count; i += 1) {
    const roll = rand();
    const isBright = roll > 0.94;
    const isMid = roll > 0.72;
    const radius = isBright
      ? 1.55 + rand() * 0.95
      : isMid
        ? 0.95 + rand() * 0.55
        : 0.45 + rand() * 0.45;
    const baseAlpha = isDark
      ? isBright
        ? 0.8 + rand() * 0.2
        : isMid
          ? 0.45 + rand() * 0.35
          : 0.18 + rand() * 0.28
      : isBright
        ? 0.28 + rand() * 0.14
        : isMid
          ? 0.14 + rand() * 0.1
          : 0.08 + rand() * 0.08;

    stars.push({
      x: rand() * width,
      y: rand() * height,
      radius,
      baseAlpha,
      twinkleSpeed: 0.45 + rand() * 1.35,
      twinklePhase: rand() * Math.PI * 2,
      color: palette[Math.floor(rand() * palette.length)],
      flare: isDark && isBright && rand() > 0.35,
    });
  }

  return stars;
}

export default function SpaceBackground() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let stars: Star[] = generateStars(width, height, isDark);
    let shootingStar: ShootingStar | null = null;
    let nextShootAt = performance.now() + 5000 + Math.random() * 8000;
    let rafId = 0;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      stars = generateStars(width, height, isDark);
    };

    const drawFrame = (nowMs: number, animate: boolean) => {
      ctx.clearRect(0, 0, width, height);
      const t = nowMs / 1000;

      for (let i = 0; i < stars.length; i += 1) {
        const s = stars[i];
        const wave = animate
          ? 0.62 + 0.38 * Math.sin(t * s.twinkleSpeed + s.twinklePhase)
          : 1;
        const alpha = Math.max(0.05, Math.min(1, s.baseAlpha * wave));

        if (s.flare) {
          const glowR = s.radius * 5.2;
          const grad = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, glowR);
          grad.addColorStop(0, `rgba(${s.color}, ${alpha * 0.65})`);
          grad.addColorStop(0.35, `rgba(${s.color}, ${alpha * 0.16})`);
          grad.addColorStop(1, `rgba(${s.color}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(s.x, s.y, glowR, 0, Math.PI * 2);
          ctx.fill();

          const arm = s.radius * 4.4;
          ctx.strokeStyle = `rgba(${s.color}, ${alpha * 0.42})`;
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(s.x - arm, s.y);
          ctx.lineTo(s.x + arm, s.y);
          ctx.moveTo(s.x, s.y - arm);
          ctx.lineTo(s.x, s.y + arm);
          ctx.stroke();
        }

        ctx.fillStyle = `rgba(${s.color}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      if (animate && isDark) {
        if (!shootingStar && nowMs >= nextShootAt) {
          const startX = width * (0.1 + Math.random() * 0.65);
          const startY = height * (0.04 + Math.random() * 0.3);
          const angle = Math.PI * (0.14 + Math.random() * 0.1);
          const speed = 560 + Math.random() * 240;
          shootingStar = {
            x: startX,
            y: startY,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            length: 95 + Math.random() * 75,
            life: 0,
            maxLife: 0.75 + Math.random() * 0.35,
          };
        }

        if (shootingStar) {
          const dt = 1 / 60;
          shootingStar.x += shootingStar.vx * dt;
          shootingStar.y += shootingStar.vy * dt;
          shootingStar.life += dt;

          const progress = shootingStar.life / shootingStar.maxLife;
          const fade = progress < 0.2 ? progress / 0.2 : Math.max(0, 1 - (progress - 0.2) / 0.8);
          const mag = Math.hypot(shootingStar.vx, shootingStar.vy) || 1;
          const tailX = shootingStar.x - (shootingStar.vx / mag) * shootingStar.length;
          const tailY = shootingStar.y - (shootingStar.vy / mag) * shootingStar.length;

          const grad = ctx.createLinearGradient(shootingStar.x, shootingStar.y, tailX, tailY);
          grad.addColorStop(0, `rgba(255, 255, 255, ${0.85 * fade})`);
          grad.addColorStop(0.35, `rgba(186, 214, 255, ${0.38 * fade})`);
          grad.addColorStop(1, 'rgba(186, 214, 255, 0)');

          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.6;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(shootingStar.x, shootingStar.y);
          ctx.lineTo(tailX, tailY);
          ctx.stroke();

          if (shootingStar.life >= shootingStar.maxLife) {
            shootingStar = null;
            nextShootAt = nowMs + 10000 + Math.random() * 14000;
          }
        }
      }
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });

    if (prefersReducedMotion) {
      drawFrame(0, false);
    } else {
      const tick = (now: number) => {
        drawFrame(now, true);
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isDark]);

  return (
    <div
      aria-hidden="true"
      data-testid="space-background"
      className="fixed inset-0 z-0 overflow-hidden pointer-events-none select-none print:hidden"
    >
      {/* Base deep-space sky gradient (dark) / subtle cool-gray canvas (light) */}
      <div
        className={
          isDark
            ? 'absolute inset-0 bg-[radial-gradient(ellipse_115%_80%_at_78%_12%,#142347_0%,#080f24_42%,#040711_82%,#02040a_100%)]'
            : 'absolute inset-0 bg-[radial-gradient(ellipse_110%_75%_at_78%_12%,#d8dfe9_0%,#e3e8f0_46%,#eaedf3_100%)]'
        }
      />

      {/* Subtle atmospheric nebula mist layers */}
      <div
        className={
          isDark
            ? 'absolute -left-[15%] top-[18%] h-[58vh] w-[58vw] rounded-full bg-[radial-gradient(circle,rgba(56,92,168,0.16)_0%,rgba(30,52,112,0.06)_45%,transparent_72%)] blur-2xl'
            : 'absolute -left-[12%] top-[22%] h-[52vh] w-[52vw] rounded-full bg-[radial-gradient(circle,rgba(148,163,184,0.22)_0%,rgba(203,213,225,0.12)_48%,transparent_75%)] blur-2xl'
        }
      />
      <div
        className={
          isDark
            ? 'absolute -bottom-[18%] right-[8%] h-[52vh] w-[60vw] rounded-full bg-[radial-gradient(circle,rgba(49,46,129,0.14)_0%,rgba(15,23,42,0.04)_50%,transparent_75%)] blur-3xl'
            : 'absolute -bottom-[15%] right-[6%] h-[48vh] w-[55vw] rounded-full bg-[radial-gradient(circle,rgba(148,163,184,0.18)_0%,transparent_72%)] blur-3xl'
        }
      />

      {/* Animated starfield canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      {/* Realistic glowing moon in the upper-right sky */}
      <div className="edu-space-moon-wrap absolute right-[5%] top-[6.5rem] sm:right-[7%] sm:top-[5.5rem] md:right-[8%] md:top-[5.25rem]">
        {/* Outer atmospheric lunar halo */}
        <div
          className={
            isDark
              ? 'absolute -inset-16 sm:-inset-24 rounded-full bg-[radial-gradient(circle,rgba(219,234,254,0.22)_0%,rgba(147,197,253,0.09)_36%,rgba(59,130,246,0.025)_60%,transparent_76%)]'
              : 'absolute -inset-12 sm:-inset-20 rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.65)_0%,rgba(191,219,254,0.24)_45%,transparent_76%)]'
          }
        />

        {/* Subtle crisp orbital ring around moon */}
        <div
          className={
            isDark
              ? 'hidden sm:block absolute -inset-7 rounded-full border border-blue-200/[0.08]'
              : 'hidden sm:block absolute -inset-6 rounded-full border border-slate-400/[0.12]'
          }
        />

        <svg
          viewBox="0 0 180 180"
          className={`relative h-[74px] w-[74px] sm:h-[104px] sm:w-[104px] md:h-[126px] md:w-[126px] ${
            isDark
              ? 'opacity-[0.94] drop-shadow-[0_0_28px_rgba(203,222,255,0.34)]'
              : 'opacity-[0.68] drop-shadow-[0_0_18px_rgba(148,163,184,0.25)]'
          }`}
        >
          <defs>
            <radialGradient id="eduMoonSurfaceDark" cx="36%" cy="32%" r="70%">
              <stop offset="0%" stopColor="#f8fafc" />
              <stop offset="48%" stopColor="#dce5f2" />
              <stop offset="82%" stopColor="#a7b7cf" />
              <stop offset="100%" stopColor="#647896" />
            </radialGradient>
            <radialGradient id="eduMoonSurfaceLight" cx="35%" cy="32%" r="72%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="55%" stopColor="#e2e8f0" />
              <stop offset="100%" stopColor="#cbd5e1" />
            </radialGradient>
            <radialGradient id="eduMoonShadow" cx="72%" cy="68%" r="65%">
              <stop offset="0%" stopColor="rgba(11, 18, 38, 0.34)" />
              <stop offset="55%" stopColor="rgba(11, 18, 38, 0.1)" />
              <stop offset="100%" stopColor="rgba(11, 18, 38, 0)" />
            </radialGradient>
            <clipPath id="eduMoonClip">
              <circle cx="90" cy="90" r="78" />
            </clipPath>
          </defs>

          <g clipPath="url(#eduMoonClip)">
            <circle
              cx="90"
              cy="90"
              r="78"
              fill={isDark ? 'url(#eduMoonSurfaceDark)' : 'url(#eduMoonSurfaceLight)'}
            />

            {/* Subtle lunar maria (seas) */}
            <ellipse
              cx="66"
              cy="70"
              rx="26"
              ry="19"
              transform="rotate(-18 66 70)"
              fill={isDark ? 'rgba(94, 114, 146, 0.24)' : 'rgba(148, 163, 184, 0.18)'}
            />
            <ellipse
              cx="112"
              cy="86"
              rx="22"
              ry="28"
              transform="rotate(14 112 86)"
              fill={isDark ? 'rgba(84, 102, 134, 0.22)' : 'rgba(148, 163, 184, 0.16)'}
            />
            <ellipse
              cx="78"
              cy="122"
              rx="28"
              ry="16"
              transform="rotate(8 78 122)"
              fill={isDark ? 'rgba(90, 108, 140, 0.18)' : 'rgba(148, 163, 184, 0.14)'}
            />

            {/* Soft crater details */}
            <circle
              cx="56"
              cy="96"
              r="8.5"
              fill={isDark ? 'rgba(78, 96, 128, 0.2)' : 'rgba(148, 163, 184, 0.16)'}
              stroke={isDark ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.5)'}
              strokeWidth="1"
            />
            <circle
              cx="104"
              cy="52"
              r="11"
              fill={isDark ? 'rgba(84, 104, 136, 0.18)' : 'rgba(148, 163, 184, 0.14)'}
              stroke={isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.45)'}
              strokeWidth="1"
            />
            <circle
              cx="126"
              cy="118"
              r="6.5"
              fill={isDark ? 'rgba(76, 94, 124, 0.2)' : 'rgba(148, 163, 184, 0.14)'}
              stroke={isDark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(255, 255, 255, 0.4)'}
              strokeWidth="0.9"
            />
            <circle
              cx="84"
              cy="88"
              r="4.2"
              fill={isDark ? 'rgba(76, 94, 124, 0.22)' : 'rgba(148, 163, 184, 0.16)'}
            />
            <circle
              cx="116"
              cy="132"
              r="3.2"
              fill={isDark ? 'rgba(76, 94, 124, 0.18)' : 'rgba(148, 163, 184, 0.12)'}
            />
            <circle
              cx="60"
              cy="52"
              r="4.8"
              fill={isDark ? 'rgba(76, 94, 124, 0.16)' : 'rgba(148, 163, 184, 0.12)'}
            />

            {/* Terminator depth shadow */}
            <circle cx="90" cy="90" r="78" fill="url(#eduMoonShadow)" />
          </g>

          {/* Subtle rim highlight */}
          <circle
            cx="90"
            cy="90"
            r="77.5"
            fill="none"
            stroke={isDark ? 'rgba(241, 245, 249, 0.35)' : 'rgba(255, 255, 255, 0.7)'}
            strokeWidth="1"
          />
        </svg>
      </div>
    </div>
  );
}
