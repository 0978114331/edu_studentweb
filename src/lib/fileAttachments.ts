export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'pdf' | 'text';
  data: string; // base64 for image/pdf, UTF-8 text for text/code files
  previewUrl?: string;
}

export const MAX_ATTACHMENTS = 4;
export const MAX_FILE_SIZE_BYTES = 6 * 1024 * 1024; // 6 MB per file

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'csv', 'json', 'js', 'jsx', 'ts', 'tsx', 'py', 'html', 'htm',
  'css', 'scss', 'c', 'cpp', 'h', 'hpp', 'java', 'sql', 'xml', 'yaml', 'yml',
  'sh', 'php', 'rb', 'go', 'rs',
]);

export function classifyFile(name: string, mimeType: string): 'image' | 'pdf' | 'text' | null {
  const lowerMime = mimeType.toLowerCase();
  const ext = name.split('.').pop()?.toLowerCase() ?? '';

  if (lowerMime.startsWith('image/') && ['png', 'jpeg', 'jpg', 'webp', 'gif'].some((k) => lowerMime.includes(k))) {
    return 'image';
  }
  if (lowerMime === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (
    lowerMime.startsWith('text/') ||
    lowerMime === 'application/json' ||
    lowerMime === 'application/javascript' ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    return 'text';
  }
  return null;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function readFileAsAttachment(file: File): Promise<ChatAttachment> {
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error(`"${file.name}" exceeds the 6 MB file size limit.`);
  }

  const kind = classifyFile(file.name, file.type);
  if (!kind) {
    throw new Error(`"${file.name}" is not a supported file type. Please upload an image, PDF, or text/code file.`);
  }

  const id = `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (kind === 'text') {
    const text = await file.text();
    return {
      id,
      name: file.name,
      mimeType: file.type || 'text/plain',
      size: file.size,
      kind,
      data: text.slice(0, 60000),
    };
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsDataURL(file);
  });

  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

  return {
    id,
    name: file.name,
    mimeType: file.type || (kind === 'pdf' ? 'application/pdf' : 'image/png'),
    size: file.size,
    kind,
    data: base64,
    previewUrl: kind === 'image' ? dataUrl : undefined,
  };
}

const IMAGE_EXT_REGEX = /\.(?:png|jpe?g|webp|gif|bmp|avif)(?:[?#].*)?$/i;

export function normalizeDroppedOrPastedImageUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let candidate = raw.trim();
  if (!candidate) return null;

  const htmlImg = candidate.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (htmlImg?.[1]) {
    candidate = htmlImg[1].trim();
  } else {
    const lines = candidate
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    candidate = (lines[0] || candidate).trim();
  }

  if (
    (candidate.startsWith('"') && candidate.endsWith('"')) ||
    (candidate.startsWith("'") && candidate.endsWith("'")) ||
    (candidate.startsWith('<') && candidate.endsWith('>'))
  ) {
    candidate = candidate.slice(1, -1).trim();
  }

  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(candidate)) {
    return candidate;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'drive.google.com') {
      const m = parsed.pathname.match(/^\/file\/d\/([^/]+)/);
      const id = m?.[1] || parsed.searchParams.get('id');
      if (id && !parsed.pathname.startsWith('/uc')) {
        return `https://drive.google.com/uc?export=view&id=${encodeURIComponent(id)}`;
      }
    }
    if (host === 'www.dropbox.com' || host === 'dropbox.com') {
      parsed.searchParams.delete('dl');
      parsed.searchParams.set('raw', '1');
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function looksLikeDirectImageUrl(rawUrl: string): boolean {
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(rawUrl)) return true;
  try {
    const parsed = new URL(rawUrl);
    if (IMAGE_EXT_REGEX.test(parsed.pathname + parsed.search)) return true;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'lh3.googleusercontent.com' ||
      host === 'images.unsplash.com' ||
      host === 'images.pexels.com' ||
      host === 'i.imgur.com' ||
      (host === 'drive.google.com' && parsed.pathname.startsWith('/uc')) ||
      (host.endsWith('.supabase.co') && parsed.pathname.includes('/storage/v1/object/public/'))
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function extractImageUrlFromTransfer(
  transfer: { getData?: (type: string) => string } | null | undefined,
  options: { requireExplicitImageShapeForPlainText?: boolean } = {}
): string | null {
  if (!transfer || typeof transfer.getData !== 'function') return null;

  const html = transfer.getData('text/html');
  if (html) {
    const fromHtml = normalizeDroppedOrPastedImageUrl(html);
    if (fromHtml) return fromHtml;
  }

  const uriList = transfer.getData('text/uri-list');
  if (uriList) {
    const fromUri = normalizeDroppedOrPastedImageUrl(uriList);
    if (fromUri && (!options.requireExplicitImageShapeForPlainText || looksLikeDirectImageUrl(fromUri))) {
      return fromUri;
    }
  }

  const plain = transfer.getData('text/plain');
  if (plain) {
    const trimmed = plain.trim();
    if (!/\s/.test(trimmed)) {
      const fromPlain = normalizeDroppedOrPastedImageUrl(trimmed);
      if (fromPlain && (!options.requireExplicitImageShapeForPlainText || looksLikeDirectImageUrl(fromPlain))) {
        return fromPlain;
      }
    }
  }

  return null;
}

export async function fetchImageUrlAsFile(rawUrl: string): Promise<File> {
  const normalized = normalizeDroppedOrPastedImageUrl(rawUrl);
  if (!normalized) {
    throw new Error('Invalid image URL.');
  }

  const res = await fetch(normalized);
  if (!res.ok) {
    throw new Error(`Image link returned HTTP ${res.status}.`);
  }
  const blob = await res.blob();
  const mime = (blob.type || '').toLowerCase();
  if (!mime.startsWith('image/')) {
    throw new Error('Link does not point to a supported image file.');
  }

  const ext = mime.includes('png')
    ? 'png'
    : mime.includes('webp')
      ? 'webp'
      : mime.includes('gif')
        ? 'gif'
        : 'jpg';
  let fileName = `pasted-image.${ext}`;
  if (!normalized.startsWith('data:')) {
    try {
      const seg = new URL(normalized).pathname.split('/').pop();
      if (seg && IMAGE_EXT_REGEX.test(seg)) {
        fileName = decodeURIComponent(seg).slice(0, 80);
      }
    } catch {
      // keep default filename
    }
  }
  return new File([blob], fileName, { type: mime });
}
