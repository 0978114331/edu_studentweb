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
