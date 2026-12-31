import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

export interface CutoutResult {
  width: number;
  height: number;
  /** Confidence mask in range [0..1] per pixel where 1 = foreground person, 0 = background */
  confidenceMask: Float32Array;
  method: 'mediapipe-ai' | 'edge-fallback';
}

const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const SELFIE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

export function isBenignMediaPipeInfoLog(args: unknown[]): boolean {
  if (args.length === 0) return false;
  const first = args[0];
  if (typeof first !== 'string') return false;
  return /^\s*INFO:\s+/i.test(first);
}

let segmenterPromise: Promise<ImageSegmenter> | null = null;

async function getOrCreateSegmenter(): Promise<ImageSegmenter> {
  if (segmenterPromise) return segmenterPromise;

  segmenterPromise = (async () => {
    const originalConsoleError = console.error;
    const filteredConsoleError = (...args: unknown[]) => {
      if (isBenignMediaPipeInfoLog(args)) {
        return;
      }
      originalConsoleError.apply(console, args);
    };

    console.error = filteredConsoleError;
    try {
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
      return await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: SELFIE_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
    } finally {
      if (console.error === filteredConsoleError) {
        console.error = originalConsoleError;
      }
    }
  })().catch((err) => {
    segmenterPromise = null;
    throw err;
  });

  return segmenterPromise;
}

/**
 * Smart offline edge-flood fallback background remover when WASM/CDN isn't reachable.
 * Samples border pixel colors + runs BFS flood fill from the outer edges + gentle central portrait protection.
 */
export function computeEdgeFallbackMask(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Float32Array {
  const total = width * height;
  const visited = new Uint8Array(total);
  const mask = new Float32Array(total).fill(1);

  // Sample average outer-border color (top, left, right corners/edges)
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sampleCount = 0;

  const samplePixel = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    sumR += rgba[idx];
    sumG += rgba[idx + 1];
    sumB += rgba[idx + 2];
    sampleCount += 1;
  };

  for (let x = 0; x < width; x += Math.max(1, Math.floor(width / 40))) {
    samplePixel(x, 0);
    samplePixel(x, 2);
  }
  for (let y = 0; y < Math.floor(height * 0.55); y += Math.max(1, Math.floor(height / 30))) {
    samplePixel(0, y);
    samplePixel(width - 1, y);
  }

  const refR = sumR / Math.max(1, sampleCount);
  const refG = sumG / Math.max(1, sampleCount);
  const refB = sumB / Math.max(1, sampleCount);

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const colorDist = (pIdx: number) => {
    const off = pIdx * 4;
    const dr = rgba[off] - refR;
    const dg = rgba[off + 1] - refG;
    const db = rgba[off + 2] - refB;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };

  const enqueue = (pIdx: number) => {
    if (visited[pIdx]) return;
    visited[pIdx] = 1;
    queue[tail++] = pIdx;
  };

  for (let x = 0; x < width; x += 1) {
    enqueue(x);
    enqueue((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    enqueue(y * width);
    enqueue(y * width + (width - 1));
  }

  const hardThresh = 64;
  const softThresh = 96;

  while (head < tail) {
    const curr = queue[head++];
    const x = curr % width;
    const y = (curr - x) / width;

    // Gentle center oval protection so white shirt inside inner chest isn't flood-eaten
    const nx = (x / width - 0.5) / 0.24;
    const ny = (y / height - 0.54) / 0.36;
    const insideProtectedCore = nx * nx + ny * ny < 0.85;

    const d = colorDist(curr);
    if (d > softThresh || (insideProtectedCore && d > 36)) {
      continue;
    }

    if (d <= hardThresh) {
      mask[curr] = 0;
    } else {
      mask[curr] = Math.max(0, Math.min(1, (d - hardThresh) / (softThresh - hardThresh)));
    }

    if (x > 0 && !visited[curr - 1]) enqueue(curr - 1);
    if (x + 1 < width && !visited[curr + 1]) enqueue(curr + 1);
    if (y > 0 && !visited[curr - width]) enqueue(curr - width);
    if (y + 1 < height && !visited[curr + width]) enqueue(curr + width);
  }

  return mask;
}

/**
 * Extracts portrait foreground mask using MediaPipe Selfie Segmenter on-device,
 * with a clean automatic Canvas edge-flood fallback if WASM/CDN is blocked.
 */
export async function segmentPortraitForeground(
  sourceImage: HTMLImageElement
): Promise<CutoutResult> {
  const natW = Math.max(1, sourceImage.naturalWidth || sourceImage.width || 1);
  const natH = Math.max(1, sourceImage.naturalHeight || sourceImage.height || 1);
  const maxDim = 960;
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const width = Math.max(1, Math.round(natW * scale));
  const height = Math.max(1, Math.round(natH * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = width;
  workCanvas.height = height;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context');
  }
  ctx.drawImage(sourceImage, 0, 0, width, height);

  try {
    const segmenter = await Promise.race([
      getOrCreateSegmenter(),
      new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error('Segmentation load timeout')), 12000)
      ),
    ]);

    const result = segmenter.segment(workCanvas);
    const masks = result.confidenceMasks ?? [];
    if (masks.length > 0) {
      const labels = segmenter.getLabels?.() ?? [];
      let chosenIdx = 0;
      if (masks.length > 1) {
        const selfieIdx = labels.findIndex((lbl) =>
          /selfie|person|foreground/i.test(lbl)
        );
        chosenIdx = selfieIdx >= 0 ? selfieIdx : 1;
      }

      const raw = masks[chosenIdx].getAsFloat32Array();
      const mask = new Float32Array(raw.length);
      mask.set(raw);

      // Verify orientation: center should have higher confidence than outer top corners
      const cornerIndices = [
        2 * width + 2,
        2 * width + (width - 3),
        Math.floor(height * 0.1) * width + 2,
      ];
      const centerIndices = [
        Math.floor(height * 0.45) * width + Math.floor(width * 0.5),
        Math.floor(height * 0.55) * width + Math.floor(width * 0.5),
        Math.floor(height * 0.65) * width + Math.floor(width * 0.5),
      ];
      const cornerAvg =
        cornerIndices.reduce((acc, idx) => acc + (mask[idx] ?? 0), 0) / cornerIndices.length;
      const centerAvg =
        centerIndices.reduce((acc, idx) => acc + (mask[idx] ?? 0), 0) / centerIndices.length;

      if (cornerAvg > centerAvg + 0.15) {
        for (let i = 0; i < mask.length; i += 1) {
          mask[i] = 1 - mask[i];
        }
      }

      result.close();
      return { width, height, confidenceMask: mask, method: 'mediapipe-ai' };
    }
    result.close();
  } catch {
    segmenterPromise = null;
  }

  const imageData = ctx.getImageData(0, 0, width, height);
  const fallbackMask = computeEdgeFallbackMask(imageData.data, width, height);
  return { width, height, confidenceMask: fallbackMask, method: 'edge-fallback' };
}

/**
 * Renders an alpha-cutout Canvas from the original image + confidence mask with smooth edge feathering.
 */
export function buildCutoutCanvas(
  sourceImage: HTMLImageElement,
  mask: Float32Array,
  maskWidth: number,
  maskHeight: number,
  edgeSoftness = 0.25
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = maskWidth;
  out.height = maskHeight;
  const ctx = out.getContext('2d');
  if (!ctx) return out;

  ctx.drawImage(sourceImage, 0, 0, maskWidth, maskHeight);
  const imgData = ctx.getImageData(0, 0, maskWidth, maskHeight);
  const data = imgData.data;

  // Threshold ramp controlled by edgeSoftness (0.05 crisp -> 0.45 soft feathered hair edge)
  const halfRamp = Math.max(0.04, Math.min(0.45, edgeSoftness * 0.5));
  const low = 0.5 - halfRamp;
  const high = 0.5 + halfRamp;
  const span = Math.max(0.01, high - low);

  for (let i = 0; i < mask.length; i += 1) {
    const conf = mask[i];
    let alpha: number;
    if (conf <= low) alpha = 0;
    else if (conf >= high) alpha = 1;
    else {
      const t = (conf - low) / span;
      // Smoothstep curve for natural studio edges
      alpha = t * t * (3 - 2 * t);
    }
    data[i * 4 + 3] = Math.round(alpha * 255);
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Applies a circular erase (targetValue = 0) or restore (targetValue = 1) brush stroke to the mask.
 */
export function applyBrushStrokeToMask(
  mask: Float32Array,
  maskWidth: number,
  maskHeight: number,
  centerX: number,
  centerY: number,
  radius: number,
  mode: 'erase' | 'restore'
): void {
  const target = mode === 'erase' ? 0 : 1;
  const r2 = radius * radius;
  const minX = Math.max(0, Math.floor(centerX - radius));
  const maxX = Math.min(maskWidth - 1, Math.ceil(centerX + radius));
  const minY = Math.max(0, Math.floor(centerY - radius));
  const maxY = Math.min(maskHeight - 1, Math.ceil(centerY + radius));

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x - centerX;
      const dy = y - centerY;
      const dist2 = dx * dx + dy * dy;
      if (dist2 <= r2) {
        const falloff = 1 - Math.sqrt(dist2) / Math.max(1, radius);
        const strength = Math.min(1, falloff * 1.45);
        const idx = y * maskWidth + x;
        mask[idx] = mask[idx] + (target - mask[idx]) * strength;
      }
    }
  }
}
