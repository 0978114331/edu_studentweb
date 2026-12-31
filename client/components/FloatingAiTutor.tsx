import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Send } from 'lucide-react';
import { useLang } from '@/context/LanguageContext';

interface FloatingPos {
  x: number;
  y: number;
}

const STORAGE_KEY = 'edu_floating_tutor_pos_v1';
const BTN_W_DESKTOP = 148;
const BTN_W_MOBILE = 48;
const BTN_H = 48;

function getBtnWidth(): number {
  if (typeof window === 'undefined') return BTN_W_DESKTOP;
  return window.innerWidth < 768 ? BTN_W_MOBILE : BTN_W_DESKTOP;
}

function clampPosition(x: number, y: number): FloatingPos {
  if (typeof window === 'undefined') return { x: 240, y: 680 };
  const btnW = getBtnWidth();
  const minX = 10;
  const maxX = Math.max(minX, window.innerWidth - btnW - 10);
  const minY = 64;
  const bottomReserve = window.innerWidth < 768 ? 82 : 20;
  const maxY = Math.max(minY, window.innerHeight - BTN_H - bottomReserve);
  return {
    x: Math.min(Math.max(x, minX), maxX),
    y: Math.min(Math.max(y, minY), maxY),
  };
}

function loadInitialPosition(): FloatingPos {
  if (typeof window === 'undefined') return { x: 240, y: 680 };
  const btnW = getBtnWidth();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FloatingPos>;
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return clampPosition(parsed.x, parsed.y);
      }
    }
  } catch {
    // ignore invalid storage
  }
  const bottomReserve = window.innerWidth < 768 ? 84 : 24;
  return clampPosition(window.innerWidth - btnW - 14, window.innerHeight - BTN_H - bottomReserve);
}

export default function FloatingAiTutor() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { lang } = useLang();
  const isKm = lang === 'km';

  const [pos, setPos] = useState<FloatingPos>(() => loadInitialPosition());
  const [dragging, setDragging] = useState(false);

  const dragStateRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
    moved: false,
  });

  useEffect(() => {
    const onResize = () => {
      setPos((prev) => clampPosition(prev.x, prev.y));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Hide inside full-screen AI chat workspaces and Telegram Bot page
  if (pathname === '/assistant' || pathname.startsWith('/tools/') || pathname.startsWith('/telegram-bot')) {
    return null;
  }

  function handlePointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    };
    setDragging(true);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const st = dragStateRef.current;
    if (st.pointerId !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (Math.hypot(dx, dy) > 6) {
      st.moved = true;
    }
    if (st.moved) {
      setPos(clampPosition(st.originX + dx, st.originY + dy));
    }
  }

  function handlePointerUp(e: React.PointerEvent<HTMLButtonElement>) {
    const st = dragStateRef.current;
    if (st.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const wasMoved = st.moved;
    dragStateRef.current.pointerId = null;
    dragStateRef.current.moved = false;
    setDragging(false);

    if (wasMoved) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(pos));
      } catch {
        // ignore quota issues
      }
      return;
    }

    navigate('/telegram-bot');
  }

  return (
    <button
      type="button"
      data-testid="floating-telegram-bot"
      aria-label={isKm ? 'បើកសេវាកម្ម Telegram Bot (អាចចាប់រំកិលបាន)' : 'Open Telegram Bot service (draggable)'}
      title={isKm ? 'ចុចដើម្បីបើកសេវាកម្ម Telegram Bot ឬចាប់រំកិលទីតាំង' : 'Click to open Telegram Bot service or drag to move'}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        dragStateRef.current.pointerId = null;
        setDragging(false);
      }}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        touchAction: 'none',
      }}
      className={`fixed z-50 h-12 w-12 md:w-auto md:px-3.5 rounded-full bg-gradient-to-r from-[#0088cc] to-[#229ED9] text-white shadow-xl shadow-[#0088cc]/35 border border-white/25 flex items-center justify-center md:gap-2 select-none ${
        dragging ? 'scale-105 cursor-grabbing opacity-95' : 'hover:scale-105 cursor-grab transition-transform duration-150'
      }`}
    >
      <span className="w-7 h-7 rounded-full bg-white/20 grid place-items-center shrink-0">
        <Send className="w-4 h-4 text-white" />
      </span>
      <span className="hidden md:inline text-xs font-extrabold tracking-tight whitespace-nowrap">
        Telegram Bot
      </span>
    </button>
  );
}
