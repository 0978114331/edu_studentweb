import { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, PenTool, Undo2 } from 'lucide-react';
import { sanitizeSignatureDataUrl } from '@/lib/invoiceModel';

interface Point {
  x: number;
  y: number;
}

interface Stroke {
  color: string;
  points: Point[];
}

interface AdminSignaturePadProps {
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  lang: 'en' | 'km';
}

const LOGICAL_WIDTH = 520;
const LOGICAL_HEIGHT = 170;

function drawSmoothStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  const pts = stroke.points;
  if (pts.length === 0) return;

  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.6;

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, 1.5, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

/**
 * Renders strokes onto an offscreen canvas and trims empty borders so the
 * exported transparent PNG fits neatly inside every digital invoice box.
 */
function exportTrimmedSignaturePng(strokes: Stroke[]): string | null {
  if (strokes.length === 0) return null;

  const scale = 2;
  const off = document.createElement('canvas');
  off.width = LOGICAL_WIDTH * scale;
  off.height = LOGICAL_HEIGHT * scale;
  const ctx = off.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);
  for (const stroke of strokes) {
    drawSmoothStroke(ctx, stroke);
  }

  const { width, height } = off;
  const imgData = ctx.getImageData(0, 0, width, height).data;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let found = false;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = imgData[(y * width + x) * 4 + 3];
      if (alpha > 8) {
        found = true;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (!found) return null;

  const pad = 16;
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropW = Math.min(width - cropX, maxX - minX + pad * 2);
  const cropH = Math.min(height - cropY, maxY - minY + pad * 2);

  // Cap output dimensions to stay comfortably under signature size limit
  const maxOutW = 460;
  const maxOutH = 150;
  const fitRatio = Math.min(1, maxOutW / Math.max(1, cropW), maxOutH / Math.max(1, cropH));
  const outW = Math.max(1, Math.round(cropW * fitRatio));
  const outH = Math.max(1, Math.round(cropH * fitRatio));

  const trimmed = document.createElement('canvas');
  trimmed.width = outW;
  trimmed.height = outH;
  const tCtx = trimmed.getContext('2d');
  if (!tCtx) return null;
  tCtx.drawImage(off, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

  return sanitizeSignatureDataUrl(trimmed.toDataURL('image/png'));
}

export default function AdminSignaturePad({ value, onChange, lang }: AdminSignaturePadProps) {
  const isKm = lang === 'km';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const [inkColor, setInkColor] = useState<'#1e3a5f' | '#0f172a'>('#1e3a5f');
  const [hasNewStrokes, setHasNewStrokes] = useState(false);
  const [strokeCount, setStrokeCount] = useState(0);

  const safePreview = sanitizeSignatureDataUrl(value);

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();

    for (const stroke of strokesRef.current) {
      drawSmoothStroke(ctx, stroke);
    }
    if (activeStrokeRef.current) {
      drawSmoothStroke(ctx, activeStrokeRef.current);
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = LOGICAL_WIDTH * dpr;
    canvas.height = LOGICAL_HEIGHT * dpr;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(dpr, dpr);
    }
    redrawCanvas();
  }, [redrawCanvas]);

  const getLogicalPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * LOGICAL_WIDTH,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * LOGICAL_HEIGHT,
    };
  };

  const commitStrokes = () => {
    setStrokeCount(strokesRef.current.length);
    setHasNewStrokes(strokesRef.current.length > 0);
    const png = exportTrimmedSignaturePng(strokesRef.current);
    onChange(png);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getLogicalPoint(e);
    activeStrokeRef.current = { color: inkColor, points: [pt] };
    redrawCanvas();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeStrokeRef.current;
    if (!active) return;
    const pt = getLogicalPoint(e);
    const last = active.points[active.points.length - 1];
    // Skip micro jitter under 1.2px for cleaner curves
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 1.2) return;
    active.points.push(pt);
    redrawCanvas();
  };

  const handlePointerEnd = () => {
    const active = activeStrokeRef.current;
    if (!active) return;
    strokesRef.current.push(active);
    activeStrokeRef.current = null;
    redrawCanvas();
    commitStrokes();
  };

  const handleUndo = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current.pop();
    redrawCanvas();
    commitStrokes();
  };

  const handleClear = () => {
    strokesRef.current = [];
    activeStrokeRef.current = null;
    setStrokeCount(0);
    setHasNewStrokes(false);
    redrawCanvas();
    onChange(null);
  };

  return (
    <div className="space-y-2.5" data-testid="admin-signature-pad">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <PenTool className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
          <span>
            {isKm
              ? 'ហត្ថលេខាអនុញ្ញាត (គូសដោយម៉ៅ ឬដៃលើអេក្រង់)'
              : 'Authorized Signature (Draw with mouse or finger)'}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setInkColor('#1e3a5f')}
            aria-label={isKm ? 'ពណ៌ទឹកប៊ិចខៀវ' : 'Navy ink'}
            className={`w-5 h-5 rounded-full bg-[#1e3a5f] border-2 transition ${
              inkColor === '#1e3a5f' ? 'border-sky-400 scale-110' : 'border-transparent'
            }`}
          />
          <button
            type="button"
            onClick={() => setInkColor('#0f172a')}
            aria-label={isKm ? 'ពណ៌ទឹកប៊ិចខ្មៅ' : 'Black ink'}
            className={`w-5 h-5 rounded-full bg-[#0f172a] border-2 transition ${
              inkColor === '#0f172a' ? 'border-sky-400 scale-110' : 'border-transparent'
            }`}
          />
          <button
            type="button"
            disabled={strokeCount === 0}
            onClick={handleUndo}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <Undo2 className="w-3 h-3" />
            {isKm ? 'ថយក្រោយ' : 'Undo'}
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-500/30 px-2 py-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
          >
            <Eraser className="w-3 h-3" />
            {isKm ? 'លុប' : 'Clear'}
          </button>
        </div>
      </div>

      <div className="relative rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-600 bg-white overflow-hidden">
        {!hasNewStrokes && safePreview && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-3 opacity-85">
            <img
              src={safePreview}
              alt={isKm ? 'ហត្ថលេខាដែលបានរក្សាទុក' : 'Saved signature'}
              className="max-h-24 object-contain"
            />
          </div>
        )}
        {!hasNewStrokes && !safePreview && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400 select-none">
            {isKm ? 'គូសហត្ថលេខារបស់អ្នកនៅទីនេះ...' : 'Sign smoothly here...'}
          </div>
        )}
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          className="block w-full h-[140px] sm:h-[160px] touch-none cursor-crosshair relative z-10"
        />
        <div className="pointer-events-none absolute left-6 right-6 bottom-6 border-b border-slate-200" />
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        {isKm
          ? 'ប្រព័ន្ធនឹងសម្រួលខ្សែហត្ថលេខាឱ្យរលោង និងដាក់ចូលកន្លែងហត្ថលេខាលើវិក្កយបត្រដោយស្វ័យប្រវត្តិ។ កុំភ្លេចចុច «រក្សាទុក» ខាងក្រោម។'
          : 'Strokes are smoothed, auto-cropped, and placed automatically on every invoice. Click Save below to apply.'}
      </p>
    </div>
  );
}
