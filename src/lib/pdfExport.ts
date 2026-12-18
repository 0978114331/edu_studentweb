import { formatReportTimestamp } from './transcriptClean';

export interface SlideDeckItem {
  slideNumber: number;
  title: string;
  bullets: string[];
  speakerNotes?: string;
}

export interface JpegPdfPageInput {
  jpegBytes: Uint8Array;
  widthPx: number;
  heightPx: number;
}

export function parsePresentationSlides(markdown: string): SlideDeckItem[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const slides: SlideDeckItem[] = [];
  let current: SlideDeckItem | null = null;

  const pushCurrent = () => {
    if (current) {
      slides.push(current);
      current = null;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Detect ## Slide N: Title  or  ### Slide N - Title  or fallback ## Heading
    const slideHeaderMatch = trimmed.match(
      /^#{1,3}\s+(?:slide\s+(\d+)\s*[:\-–.]?\s*)?(.+)$/i
    );
    if (slideHeaderMatch && (trimmed.startsWith('## ') || /^#{1,3}\s+slide\s+\d+/i.test(trimmed))) {
      const explicitNum = slideHeaderMatch[1] ? Number(slideHeaderMatch[1]) : slides.length + 1;
      const titleText = slideHeaderMatch[2]
        .replace(/\*\*/g, '')
        .replace(/^[-–:]\s*/, '')
        .trim();

      if (titleText) {
        pushCurrent();
        current = {
          slideNumber: Number.isFinite(explicitNum) ? explicitNum : slides.length + 1,
          title: titleText,
          bullets: [],
        };
        continue;
      }
    }

    if (!current) {
      current = {
        slideNumber: slides.length + 1,
        title: 'Presentation Overview',
        bullets: [],
      };
    }

    const notesMatch = trimmed.match(/^(?:\*\*)?(?:speaker\s+notes?|notes?)\s*[:-]\s*(?:\*\*)?(.*)$/i);
    if (notesMatch) {
      const note = notesMatch[1].replace(/^\*\*\s*/, '').trim();
      if (note) {
        current.speakerNotes = current.speakerNotes ? `${current.speakerNotes} ${note}` : note;
      }
      continue;
    }

    const cleanBullet = trimmed
      .replace(/^[-*•]\s+/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/\*\*/g, '')
      .trim();

    if (cleanBullet) {
      current.bullets.push(cleanBullet);
    }
  }

  pushCurrent();

  if (slides.length === 0 && markdown.trim()) {
    slides.push({
      slideNumber: 1,
      title: 'Presentation',
      bullets: markdown
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 6),
    });
  }

  return slides.map((s, idx) => ({
    ...s,
    slideNumber: idx + 1,
  }));
}

export function buildPdfFromJpegPages(pages: JpegPdfPageInput[]): Uint8Array {
  if (pages.length === 0) {
    throw new Error('At least one page is required to build a PDF.');
  }

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0]; // index 0 unused (object numbers start at 1)
  let totalBytes = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    totalBytes += bytes.length;
  };
  const pushStr = (text: string) => pushBytes(encoder.encode(text));

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // Object 1: Catalog
  // Object 2: Pages
  // For each page i (0..N-1):
  //   Page obj = 3 + i * 3
  //   Content stream obj = 3 + i * 3 + 1
  //   Image XObject obj = 3 + i * 3 + 2
  const pageObjIds = pages.map((_, i) => 3 + i * 3);

  offsets[1] = totalBytes;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets[2] = totalBytes;
  pushStr(
    `2 0 obj\n<< /Type /Pages /Count ${pages.length} /Kids [${pageObjIds
      .map((id) => `${id} 0 R`)
      .join(' ')}] >>\nendobj\n`
  );

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const pageId = 3 + i * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;

    // 72 pt per inch, scaled cleanly to standard PDF points
    const widthPt = Math.round(page.widthPx * 0.75);
    const heightPt = Math.round(page.heightPx * 0.75);

    offsets[pageId] = totalBytes;
    pushStr(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] /Resources << /XObject << /Im${i} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );

    const streamCmd = `q\n${widthPt} 0 0 ${heightPt} 0 0 cm\n/Im${i} Do\nQ\n`;
    offsets[contentId] = totalBytes;
    pushStr(
      `${contentId} 0 obj\n<< /Length ${streamCmd.length} >>\nstream\n${streamCmd}endstream\nendobj\n`
    );

    offsets[imageId] = totalBytes;
    pushStr(
      `${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${page.widthPx} /Height ${page.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(page.jpegBytes);
    pushStr('\nendstream\nendobj\n');
  }

  const totalObjects = 2 + pages.length * 3;
  const xrefOffset = totalBytes;
  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id++) {
    const offStr = String(offsets[id]).padStart(10, '0');
    pushStr(`${offStr} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const result = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const c of chunks) {
    result.set(c, cursor);
    cursor += c.length;
  }
  return result;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/(\s+)/);
  const lines: string[] = [];
  let line = '';

  for (const segment of words) {
    const candidate = line + segment;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line.trim()) {
        lines.push(line.trim());
      }
      if (ctx.measureText(segment.trim()).width > maxWidth) {
        // Fallback character break for very long unbroken strings
        let chunk = '';
        for (const ch of segment.trim()) {
          if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        line = chunk;
      } else {
        line = segment.trimStart();
      }
    }
  }
  if (line.trim()) {
    lines.push(line.trim());
  }
  return lines;
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.9): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode PDF page image.'))),
      'image/jpeg',
      quality
    );
  });
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

function triggerPdfDownload(pdfBytes: Uint8Array, filename: string): void {
  const blob = new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportPresentationPdf(title: string, markdown: string): Promise<void> {
  const slides = parsePresentationSlides(markdown);
  const widthPx = 1600;
  const heightPx = 900;
  const pages: JpegPdfPageInput[] = [];

  for (let idx = 0; idx < slides.length; idx++) {
    const slide = slides[idx];
    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable.');

    // Slide card backdrop
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, widthPx, heightPx);

    // Top accent bar
    const grad = ctx.createLinearGradient(0, 0, widthPx, 0);
    grad.addColorStop(0, '#4F46E5');
    grad.addColorStop(1, '#0EA5E9');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, widthPx, 16);

    // Subtle decorative side accent
    ctx.fillStyle = 'rgba(79, 70, 229, 0.06)';
    ctx.beginPath();
    ctx.arc(widthPx - 120, 140, 240, 0, Math.PI * 2);
    ctx.fill();

    // Slide badge
    ctx.fillStyle = '#4F46E5';
    ctx.font = '700 22px "Noto Sans Khmer", "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(`SLIDE ${idx + 1} OF ${slides.length}`, 88, 92);

    // Slide Title
    ctx.fillStyle = '#0F172A';
    ctx.font = '800 48px "Noto Sans Khmer", "Plus Jakarta Sans", system-ui, sans-serif';
    const titleLines = wrapCanvasText(ctx, slide.title, widthPx - 180).slice(0, 2);
    let y = 158;
    for (const line of titleLines) {
      ctx.fillText(line, 88, y);
      y += 60;
    }

    // Divider line
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(88, y + 6);
    ctx.lineTo(widthPx - 88, y + 6);
    ctx.stroke();
    y += 58;

    // Bullets
    ctx.font = '500 30px "Noto Sans Khmer", "Plus Jakarta Sans", system-ui, sans-serif';
    for (const bullet of slide.bullets.slice(0, 6)) {
      if (y > heightPx - 140) break;
      const wrapped = wrapCanvasText(ctx, bullet, widthPx - 230);
      // Bullet dot
      ctx.fillStyle = '#4F46E5';
      ctx.beginPath();
      ctx.arc(102, y - 10, 7, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#1E293B';
      for (const line of wrapped) {
        if (y > heightPx - 130) break;
        ctx.fillText(line, 132, y);
        y += 42;
      }
      y += 14;
    }

    // Speaker notes & footer
    if (slide.speakerNotes) {
      ctx.fillStyle = '#E2E8F0';
      ctx.fillRect(88, heightPx - 110, widthPx - 176, 64);
      ctx.fillStyle = '#475569';
      ctx.font = '500 20px "Noto Sans Khmer", "Plus Jakarta Sans", system-ui, sans-serif';
      const noteLine = wrapCanvasText(ctx, `Notes: ${slide.speakerNotes}`, widthPx - 220)[0] ?? '';
      ctx.fillText(noteLine, 108, heightPx - 71);
    }

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 18px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(title.slice(0, 60), 88, heightPx - 24);

    const jpegBytes = await canvasToJpegBytes(canvas, 0.92);
    pages.push({ jpegBytes, widthPx, heightPx });
  }

  const pdfBytes = buildPdfFromJpegPages(pages);
  const safeName = title.toLowerCase().replace(/[^a-z0-9\u1780-\u17ff]+/gi, '-').replace(/^-|-$/g, '') || 'slides';
  triggerPdfDownload(pdfBytes, `${safeName}-slides.pdf`);
}

export interface MarkdownPdfExportOptions {
  generatedAt?: string;
  subtitle?: string;
}

export async function exportMarkdownAsPdf(
  title: string,
  markdown: string,
  options?: MarkdownPdfExportOptions
): Promise<void> {
  const widthPx = 1240;
  const heightPx = 1754; // A4 @ ~150 DPI
  const marginX = 96;
  const maxWidth = widthPx - marginX * 2;
  const bottomLimit = heightPx - 104;
  const dateLabel = options?.generatedAt || formatReportTimestamp(new Date(), 'en');
  const metaLine = options?.subtitle ? `${options.subtitle}  ·  ${dateLabel}` : `Date & Time: ${dateLabel}`;

  const makePageCanvas = (pageNum: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable.');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, widthPx, heightPx);

    // Header band
    ctx.fillStyle = '#4F46E5';
    ctx.fillRect(0, 0, widthPx, 10);

    if (pageNum === 1) {
      ctx.fillStyle = '#0F172A';
      ctx.font = '800 34px "Noto Sans Khmer", "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText(title.slice(0, 72), marginX, 74);
      ctx.fillStyle = '#64748B';
      ctx.font = '600 18px "Noto Sans Khmer", "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText(metaLine.slice(0, 96), marginX, 106);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(marginX, 124);
      ctx.lineTo(widthPx - marginX, 124);
      ctx.stroke();
    }

    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 18px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(`Page ${pageNum}`, widthPx - marginX - 70, heightPx - 44);

    return { canvas, ctx };
  };

  const pageCanvases: HTMLCanvasElement[] = [];
  let pageNum = 1;
  let { canvas, ctx } = makePageCanvas(pageNum);
  pageCanvases.push(canvas);
  let y = 166;

  const nextPage = () => {
    pageNum++;
    const created = makePageCanvas(pageNum);
    canvas = created.canvas;
    ctx = created.ctx;
    pageCanvases.push(canvas);
    y = 92;
  };

  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      y += 14;
      if (y > bottomLimit) nextPage();
      continue;
    }

    if (/^#{1,3}\s+/.test(trimmed)) {
      const heading = trimmed.replace(/^#{1,3}\s+/, '').replace(/\*\*/g, '');
      y += 10;
      ctx.font = '700 28px "Noto Sans Khmer", "Plus Jakarta Sans", system-ui, sans-serif';
      const wrapped = wrapCanvasText(ctx, heading, maxWidth);
      for (const l of wrapped) {
        if (y > bottomLimit) {
          nextPage();
          ctx.font = '700 28px "Noto Sans Khmer", "Plus Jakarta Sans", system-ui, sans-serif';
        }
        ctx.fillStyle = '#1E1B4B';
        ctx.fillText(l, marginX, y);
        y += 38;
      }
      y += 6;
      continue;
    }

    const cleanText = trimmed.replace(/\*\*/g, '').replace(/`/g, '');
    ctx.font = '400 23px "Noto Sans Khmer", "Plus Jakarta Sans", system-ui, sans-serif';
    const wrapped = wrapCanvasText(ctx, cleanText, maxWidth);
    for (const l of wrapped) {
      if (y > bottomLimit) {
        nextPage();
        ctx.font = '400 23px "Noto Sans Khmer", "Plus Jakarta Sans", system-ui, sans-serif';
      }
      ctx.fillStyle = '#1E293B';
      ctx.fillText(l, marginX, y);
      y += 33;
    }
    y += 6;
  }

  const pages: JpegPdfPageInput[] = [];
  for (const c of pageCanvases) {
    pages.push({
      jpegBytes: await canvasToJpegBytes(c, 0.9),
      widthPx,
      heightPx,
    });
  }

  const pdfBytes = buildPdfFromJpegPages(pages);
  const safeName = title.toLowerCase().replace(/[^a-z0-9\u1780-\u17ff]+/gi, '-').replace(/^-|-$/g, '') || 'document';
  triggerPdfDownload(pdfBytes, `${safeName}.pdf`);
}
