import { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, PenTool, Sparkles, Undo2 } from 'lucide-react';
import { sanitizeSignatureDataUrl } from '@/lib/invoiceModel';

interface Point {
  x: number;
  y: number;
  t: number;
}

interface Stroke {
  color: string;
  baseWidth: number;
  points: Point[];
}

interface AdminSignaturePadProps {
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  lang: 'en' | 'km';
}

const LOGICAL_WIDTH = 520;
const LOGICAL_HEIGHT = 170;

const PEN_COLORS: Array<{ hex: '#1d4ed8' | '#1e3a8a' | '#0f172a'; labelKm: string; labelEn: string }> = [
  { hex: '#1d4ed8', labelKm: 'ពណ៌ប៊ិចខៀវ (Pen Blue)', labelEn: 'Royal Pen Blue' },
  { hex: '#1e3a8a', labelKm: 'ពណ៌ទឹកប៊ិចក្រមៅ (Navy)', labelEn: 'Deep Navy Ink' },
  { hex: '#0f172a', labelKm: 'ពណ៌ទឹកប៊ិចខ្មៅ (Black)', labelEn: 'Ink Black' },
];

/**
 * Applies weighted moving-average smoothing + Chaikin corner-cutting passes
 * so jagged mouse or touchscreen gestures become smooth, clean pen calligraphy.
 */
function smoothPenPoints(rawPoints: Point[], passes = 2): Point[] {
  if (rawPoints.length <= 2) return rawPoints;

  // Step 1: Weighted moving average to suppress hand/mouse micro-tremor
  let pts = rawPoints.map((pt, idx) => {
    if (idx === 0 || idx === rawPoints.length - 1) return pt;
    const prev = rawPoints[idx - 1];
    const next = rawPoints[idx + 1];
    return {
      x: prev.x * 0.22 + pt.x * 0.56 + next.x * 0.22,
      y: prev.y * 0.22 + pt.y * 0.56 + next.y * 0.22,
      t: pt.t,
    };
  });

  // Step 2: Chaikin corner cutting for silky continuous curvature
  for (let p = 0; p < passes; p++) {
    if (pts.length <= 2) break;
    const nextPts: Point[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      nextPts.push({
        x: a.x * 0.75 + b.x * 0.25,
        y: a.y * 0.75 + b.y * 0.25,
        t: a.t * 0.75 + b.t * 0.25,
      });
      nextPts.push({
        x: a.x * 0.25 + b.x * 0.75,
        y: a.y * 0.25 + b.y * 0.75,
        t: a.t * 0.25 + b.t * 0.75,
      });
    }
    nextPts.push(pts[pts.length - 1]);
    pts = nextPts;
  }

  return pts;
}

/**
 * Draws a stroke with velocity-responsive fountain/ballpoint nib tapering
 * and quadratic Bezier interpolation for crisp pen-like ink flow.
 */
function drawPenStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  const pts = stroke.points;
  if (pts.length === 0) return;

  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, stroke.baseWidth * 0.55, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  if (pts.length === 2) {
    ctx.lineWidth = stroke.baseWidth;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.stroke();
    return;
  }

  let prevWidth = stroke.baseWidth * 0.85;
  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const dt = Math.max(1, p1.t - p0.t);
    const velocity = dist / dt; // px/ms

    // Faster sweeps taper slightly thinner; slower turns carry fuller ink
    const velocityFactor = Math.max(0.62, Math.min(1.12, 1.12 - velocity * 0.22));
    // Gentle tail taper on final 15% of points for natural pen lift
    const tailProgress = i / Math.max(1, pts.length - 1);
    const tailFactor = tailProgress > 0.86 ? Math.max(0.55, 1 - (tailProgress - 0.86) * 2.8) : 1;

    const targetWidth = stroke.baseWidth * velocityFactor * tailFactor;
    const width = prevWidth * 0.55 + targetWidth * 0.45;
    prevWidth = width;

    const midX = (p0.x + p1.x) / 2;
    const midY = (p0.y + p1.y) / 2;

    ctx.lineWidth = width;
    ctx.beginPath();
    if (i === 1) {
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(midX, midY);
    } else {
      const prevMidX = (pts[i - 2].x + p0.x) / 2;
      const prevMidY = (pts[i - 2].y + p0.y) / 2;
      ctx.moveTo(prevMidX, prevMidY);
      ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
    }
    ctx.stroke();
  }

  const lastPrev = pts[pts.length - 2];
  const last = pts[pts.length - 1];
  ctx.lineWidth = Math.max(1.1, prevWidth * 0.82);
  ctx.beginPath();
  ctx.moveTo((lastPrev.x + last.x) / 2, (lastPrev.y + last.y) / 2);
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

/**
 * Renders strokes onto an offscreen canvas and trims empty borders so the
 * exported transparent PNG fits cleanly inside every digital invoice box.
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
    drawPenStroke(ctx, stroke);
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

  const pad = 12;
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropW = Math.min(width - cropX, maxX - minX + pad * 2);
  const cropH = Math.min(height - cropY, maxY - minY + pad * 2);

  // Strict max bounds so rendered signature fits comfortably inside invoice box
  const maxOutW = 400;
  const maxOutH = 124;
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
  const [inkColor, setInkColor] = useState<'#1d4ed8' | '#1e3a8a' | '#0f172a'>('#1d4ed8');
  const [penNibWidth, setPenNibWidth] = useState<number>(2.5);
  const [autoCleanPen, setAutoCleanPen] = useState<boolean>(true);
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
      drawPenStroke(ctx, stroke);
    }
    if (activeStrokeRef.current) {
      drawPenStroke(ctx, activeStrokeRef.current);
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
      t: e.timeStamp || performance.now(),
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
    activeStrokeRef.current = { color: inkColor, baseWidth: penNibWidth, points: [pt] };
    redrawCanvas();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeStrokeRef.current;
    if (!active) return;
    const pt = getLogicalPoint(e);
    const last = active.points[active.points.length - 1];
    // Filter out tiny pointer tremor under 2px for cleaner pen curves
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 2.0) return;
    active.points.push(pt);
    redrawCanvas();
  };

  const handlePointerEnd = () => {
    const active = activeStrokeRef.current;
    if (!active) return;
    const cleanedStroke: Stroke = {
      ...active,
      points: autoCleanPen ? smoothPenPoints(active.points, 2) : active.points,
    };
    strokesRef.current.push(cleanedStroke);
    activeStrokeRef.current = null;
    redrawCanvas();
    commitStrokes();
  };

  const handleBeautifyAll = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current = strokesRef.current.map((s) => ({
      ...s,
      color: inkColor,
      points: smoothPenPoints(s.points, 2),
    }));
    redrawCanvas();
    commitStrokes();
  };

  const handleColorSwitch = (color: '#1d4ed8' | '#1e3a8a' | '#0f172a') => {
    setInkColor(color);
    if (strokesRef.current.length > 0) {
      strokesRef.current = strokesRef.current.map((s) => ({ ...s, color }));
      redrawCanvas();
      commitStrokes();
    }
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
          <PenTool className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          <span>
            {isKm
              ? 'ហត្ថលេខាអនុញ្ញាត (គូសដោយម៉ៅ ឬដៃលើអេក្រង់ · ស្វ័យប្រវត្តិស្អាតដូចប៊ិច)'
              : 'Authorized Signature (Smooth Ballpoint Pen Ink)'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {PEN_COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              onClick={() => handleColorSwitch(c.hex)}
              title={isKm ? c.labelKm : c.labelEn}
              aria-label={isKm ? c.labelKm : c.labelEn}
              style={{ backgroundColor: c.hex }}
              className={`w-5 h-5 rounded-full border-2 transition ${
                inkColor === c.hex ? 'border-sky-400 scale-110 ring-2 ring-blue-500/30' : 'border-slate-300 dark:border-slate-600'
              }`}
            />
          ))}

          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[10px] font-semibold">
            {[
              { w: 2.0, km: 'ស្តើង', en: 'Fine' },
              { w: 2.5, km: 'កណ្តាល', en: 'Pen' },
              { w: 3.1, km: 'ក្រាស់', en: 'Bold' },
            ].map((nib) => (
              <button
                key={nib.en}
                type="button"
                onClick={() => setPenNibWidth(nib.w)}
                className={`px-1.5 py-0.5 transition ${
                  penNibWidth === nib.w
                    ? 'bg-blue-600 text-white'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
                }`}
              >
                {isKm ? nib.km : nib.en}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setAutoCleanPen((v) => !v)}
            aria-pressed={autoCleanPen}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
              autoCleanPen
                ? 'border-blue-500/40 bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            {isKm ? 'សម្រួលប៊ិច' : 'Auto-Pen'}
          </button>

          {strokeCount > 0 && (
            <button
              type="button"
              onClick={handleBeautifyAll}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 px-2 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-100"
              title={isKm ? 'សម្អាតខ្សែហត្ថលេខាឱ្យរលោងថែម' : 'Smooth & clean drawn strokes'}
            >
              <Sparkles className="w-3 h-3" />
              {isKm ? 'សម្អាត' : 'Clean'}
            </button>
          )}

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
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-3 opacity-90">
            <img
              src={safePreview}
              alt={isKm ? 'ហត្ថលេខាដែលបានរក្សាទុក' : 'Saved signature'}
              className="max-h-24 object-contain"
            />
          </div>
        )}
        {!hasNewStrokes && !safePreview && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400 select-none">
            {isKm ? 'គូសហត្ថលេខារបស់អ្នកនៅទីនេះ (ប៊ិចពណ៌ខៀវស្វ័យប្រវត្តិ)...' : 'Sign smoothly here (auto-smoothed blue pen ink)...'}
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
          ? 'ប្រព័ន្ធនឹងសម្រួលខ្សែហត្ថលេខាឱ្យរលោងដូចប៊ិចពណ៌ខៀវ កាត់ស៊ុមទំនេរស្វ័យប្រវត្តិ និងដាក់ចំប្រអប់ហត្ថលេខាលើវិក្កយបត្រដោយមិនបាំងអក្សរ។ កុំភ្លេចចុច «រក្សាទុក» ខាងក្រោម។'
          : 'Strokes are smoothed into clean pen ink, auto-trimmed, and fitted strictly inside the invoice signature box without overlapping totals. Click Save below to apply.'}
      </p>
    </div>
  );
}
