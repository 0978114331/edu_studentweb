export type DownloadStrategy = 'share' | 'blob-anchor' | 'preview-modal';

export interface ParsedDataUrl {
  mimeType: string;
  bytes: Uint8Array;
}

export function sanitizeDownloadFilename(baseName: string, extension: 'png' | 'jpg' | 'jpeg'): string {
  const cleaned = (baseName || 'edu-image')
    .trim()
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const safeBase = cleaned || 'edu-image';
  const ext = extension === 'jpeg' ? 'jpg' : extension;
  return `${safeBase}.${ext}`;
}

export function dataUrlToBytes(dataUrl: string): ParsedDataUrl {
  const match = dataUrl.match(/^data:([^;,]+)?(?:;(base64))?,(.*)$/s);
  if (!match) {
    throw new Error('Invalid data URL');
  }
  const mimeType = match[1] || 'image/png';
  const isBase64 = Boolean(match[2]);
  const payload = match[3] || '';

  if (!isBase64) {
    const decoded = decodeURIComponent(payload);
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < decoded.length; i += 1) {
      bytes[i] = decoded.charCodeAt(i) & 0xff;
    }
    return { mimeType, bytes };
  }

  const normalized = payload.replace(/\s+/g, '');
  let binary: string;
  if (typeof atob === 'function') {
    binary = atob(normalized);
  } else {
    binary = Buffer.from(normalized, 'base64').toString('binary');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { mimeType, bytes };
}

export function selectDownloadStrategy(env: {
  hasShareFiles: boolean;
  isIosLike: boolean;
  isMobileLike: boolean;
}): DownloadStrategy {
  if (env.isIosLike && env.hasShareFiles) {
    return 'share';
  }
  if (env.isMobileLike && env.hasShareFiles && typeof navigator !== 'undefined' && /webview|fbav|instagram|line|telegram/i.test(navigator.userAgent)) {
    return 'share';
  }
  return 'blob-anchor';
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouch = navigator.maxTouchPoints || 0;
  return /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouch > 1);
}

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '') || isIosDevice();
}

export async function urlToBlob(url: string): Promise<Blob> {
  if (url.startsWith('data:')) {
    const { mimeType, bytes } = dataUrlToBytes(url);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Blob([copy.buffer], { type: mimeType });
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Image fetch failed (${response.status})`);
  }
  return await response.blob();
}

export interface DownloadImageResult {
  ok: boolean;
  method: DownloadStrategy | 'cancelled';
  previewDataUrl: string;
  filename: string;
}

export async function downloadImageFile(params: {
  url: string;
  filename: string;
  title?: string;
}): Promise<DownloadImageResult> {
  const { url, filename, title } = params;
  const blob = await urlToBlob(url);
  const extMatch = filename.toLowerCase().endsWith('.jpg') || filename.toLowerCase().endsWith('.jpeg') ? 'jpg' : 'png';
  const safeName = sanitizeDownloadFilename(filename, extMatch);
  const mime = blob.type || (extMatch === 'jpg' ? 'image/jpeg' : 'image/png');
  const file = typeof File !== 'undefined' ? new File([blob], safeName, { type: mime }) : null;

  const canShareFiles =
    Boolean(file) &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    (() => {
      try {
        return navigator.canShare({ files: [file!] });
      } catch {
        return false;
      }
    })();

  const strategy = selectDownloadStrategy({
    hasShareFiles: canShareFiles,
    isIosLike: isIosDevice(),
    isMobileLike: isMobileDevice(),
  });

  if (strategy === 'share' && file) {
    try {
      await navigator.share({
        files: [file],
        title: title || safeName,
      });
      return { ok: true, method: 'share', previewDataUrl: url, filename: safeName };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return { ok: true, method: 'cancelled', previewDataUrl: url, filename: safeName };
      }
      // Fall through to blob anchor download + preview modal fallback
    }
  }

  try {
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = safeName;
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore revoke failures
      }
    }, 15000);

    return { ok: true, method: 'blob-anchor', previewDataUrl: url, filename: safeName };
  } catch {
    return { ok: false, method: 'preview-modal', previewDataUrl: url, filename: safeName };
  }
}
