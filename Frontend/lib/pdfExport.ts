import { formatReportTimestamp } from './transcriptClean';
import {
  cleanMathExpression,
  parseInlineMarkdown,
  parseMarkdownBlocks,
  type InlineSegment,
} from './markdownParser';
import { parseMathAst, splitMathLines, type MathNode } from './mathTypeset';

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

const BODY_FONT_FAMILY = '"Noto Sans Khmer", "Kantumruy Pro", "Plus Jakarta Sans", system-ui, sans-serif';
const MATH_FONT_FAMILY = '"Cambria Math", "Times New Roman", "Noto Sans Khmer", Georgia, serif';

export function formatInlineForPlainLine(raw: string): string {
  return parseInlineMarkdown(raw)
    .map((seg) => {
      if (seg.type === 'math') return cleanMathExpression(seg.value);
      if (seg.type === 'link') return seg.label;
      return seg.value;
    })
    .join('');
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
      const titleText = formatInlineForPlainLine(
        slideHeaderMatch[2].replace(/^[-–:]\s*/, '').trim()
      );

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
      const note = formatInlineForPlainLine(notesMatch[1].replace(/^\*\*\s*/, '').trim());
      if (note) {
        current.speakerNotes = current.speakerNotes ? `${current.speakerNotes} ${note}` : note;
      }
      continue;
    }

    const cleanBullet = formatInlineForPlainLine(
      trimmed
        .replace(/^[-*•]\s+/, '')
        .replace(/^\d+[.)]\s+/, '')
        .trim()
    );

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
        .map((l) => formatInlineForPlainLine(l.trim()))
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
  const offsets: number[] = [0];
  let totalBytes = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    totalBytes += bytes.length;
  };
  const pushStr = (text: string) => pushBytes(encoder.encode(text));

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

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

/* ──────────────────────────────────────────────────────────────────────────────
 * Canvas 2D Textbook Math Box-Model Typesetter
 * Renders real stacked fractions, radical bars, superscripts, subscripts, and
 * standard operators so exported PDFs look identical to formatted math solutions.
 * ────────────────────────────────────────────────────────────────────────────── */
interface MathBox {
  width: number;
  ascent: number;
  descent: number;
}

function mathFont(sizePx: number): string {
  return `500 ${Math.round(sizePx)}px ${MATH_FONT_FAMILY}`;
}

function measureMathNodeList(
  ctx: CanvasRenderingContext2D,
  nodes: MathNode[],
  fontSize: number
): MathBox {
  let width = 0;
  let ascent = Math.round(fontSize * 0.8);
  let descent = Math.round(fontSize * 0.25);

  for (const node of nodes) {
    const box = measureMathSingleNode(ctx, node, fontSize);
    width += box.width;
    if (box.ascent > ascent) ascent = box.ascent;
    if (box.descent > descent) descent = box.descent;
  }

  return { width, ascent, descent };
}

function measureMathSingleNode(
  ctx: CanvasRenderingContext2D,
  node: MathNode,
  fontSize: number
): MathBox {
  switch (node.type) {
    case 'text': {
      ctx.font = mathFont(fontSize);
      return {
        width: ctx.measureText(node.value).width,
        ascent: Math.round(fontSize * 0.8),
        descent: Math.round(fontSize * 0.24),
      };
    }
    case 'group':
      return measureMathNodeList(ctx, node.children, fontSize);
    case 'frac': {
      const subSize = Math.max(13, fontSize * 0.8);
      const numBox = measureMathNodeList(ctx, node.num, subSize);
      const denBox = measureMathNodeList(ctx, node.den, subSize);
      const numH = numBox.ascent + numBox.descent;
      const denH = denBox.ascent + denBox.descent;
      const midAxis = Math.round(fontSize * 0.3);
      return {
        width: Math.max(numBox.width, denBox.width) + 14,
        ascent: numH + 6 + midAxis,
        descent: Math.max(Math.round(fontSize * 0.25), denH + 6 - midAxis),
      };
    }
    case 'sqrt': {
      const bodyBox = measureMathNodeList(ctx, node.body, fontSize);
      const idxSize = Math.max(11, fontSize * 0.62);
      const idxBox = node.index ? measureMathNodeList(ctx, node.index, idxSize) : null;
      const hookWidth = Math.max(14, Math.round(fontSize * 0.65)) + (idxBox ? idxBox.width + 2 : 0);
      return {
        width: hookWidth + bodyBox.width + 6,
        ascent: bodyBox.ascent + 7,
        descent: bodyBox.descent + 2,
      };
    }
    case 'sup': {
      const baseBox = measureMathNodeList(ctx, node.base, fontSize);
      const expSize = Math.max(12, fontSize * 0.68);
      const expBox = measureMathNodeList(ctx, node.exp, expSize);
      const lift = Math.round(fontSize * 0.42);
      return {
        width: baseBox.width + expBox.width + 1,
        ascent: Math.max(baseBox.ascent, lift + expBox.ascent),
        descent: baseBox.descent,
      };
    }
    case 'sub': {
      const baseBox = measureMathNodeList(ctx, node.base, fontSize);
      const subSize = Math.max(12, fontSize * 0.68);
      const subBox = measureMathNodeList(ctx, node.sub, subSize);
      const drop = Math.round(fontSize * 0.24);
      return {
        width: baseBox.width + subBox.width + 1,
        ascent: baseBox.ascent,
        descent: Math.max(baseBox.descent, drop + subBox.descent),
      };
    }
  }
}

function drawMathNodeList(
  ctx: CanvasRenderingContext2D,
  nodes: MathNode[],
  x: number,
  baselineY: number,
  fontSize: number,
  color: string
): number {
  let cursorX = x;
  for (const node of nodes) {
    cursorX += drawMathSingleNode(ctx, node, cursorX, baselineY, fontSize, color);
  }
  return cursorX - x;
}

function drawMathSingleNode(
  ctx: CanvasRenderingContext2D,
  node: MathNode,
  x: number,
  baselineY: number,
  fontSize: number,
  color: string
): number {
  switch (node.type) {
    case 'text': {
      ctx.font = mathFont(fontSize);
      ctx.fillStyle = color;
      ctx.fillText(node.value, x, baselineY);
      return ctx.measureText(node.value).width;
    }
    case 'group':
      return drawMathNodeList(ctx, node.children, x, baselineY, fontSize, color);
    case 'frac': {
      const subSize = Math.max(13, fontSize * 0.8);
      const numBox = measureMathNodeList(ctx, node.num, subSize);
      const denBox = measureMathNodeList(ctx, node.den, subSize);
      const boxWidth = Math.max(numBox.width, denBox.width) + 14;
      const barY = baselineY - Math.round(fontSize * 0.3);

      const numBaselineY = barY - 6 - numBox.descent;
      const denBaselineY = barY + 6 + denBox.ascent;

      drawMathNodeList(ctx, node.num, x + (boxWidth - numBox.width) / 2, numBaselineY, subSize, color);
      drawMathNodeList(ctx, node.den, x + (boxWidth - denBox.width) / 2, denBaselineY, subSize, color);

      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.5, fontSize * 0.065);
      ctx.beginPath();
      ctx.moveTo(x + 3, barY);
      ctx.lineTo(x + boxWidth - 3, barY);
      ctx.stroke();

      return boxWidth;
    }
    case 'sqrt': {
      const bodyBox = measureMathNodeList(ctx, node.body, fontSize);
      const idxSize = Math.max(11, fontSize * 0.62);
      const idxBox = node.index ? measureMathNodeList(ctx, node.index, idxSize) : null;
      const idxPad = idxBox ? idxBox.width + 2 : 0;
      const hookBaseW = Math.max(14, Math.round(fontSize * 0.65));
      const hookWidth = idxPad + hookBaseW;
      const totalWidth = hookWidth + bodyBox.width + 6;
      const topY = baselineY - bodyBox.ascent - 5;
      const bottomY = baselineY + Math.min(bodyBox.descent, 4);
      const midY = baselineY - Math.round(bodyBox.ascent * 0.42);

      if (idxBox && node.index) {
        drawMathNodeList(ctx, node.index, x, midY - 4, idxSize, color);
      }

      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.5, fontSize * 0.068);
      ctx.beginPath();
      ctx.moveTo(x + idxPad + 1, midY);
      ctx.lineTo(x + idxPad + hookBaseW * 0.4, bottomY);
      ctx.lineTo(x + hookWidth - 2, topY);
      ctx.lineTo(x + totalWidth - 2, topY);
      ctx.stroke();

      drawMathNodeList(ctx, node.body, x + hookWidth + 1, baselineY, fontSize, color);
      return totalWidth;
    }
    case 'sup': {
      const baseW = drawMathNodeList(ctx, node.base, x, baselineY, fontSize, color);
      const expSize = Math.max(12, fontSize * 0.68);
      const lift = Math.round(fontSize * 0.42);
      const expW = drawMathNodeList(ctx, node.exp, x + baseW + 1, baselineY - lift, expSize, color);
      return baseW + expW + 1;
    }
    case 'sub': {
      const baseW = drawMathNodeList(ctx, node.base, x, baselineY, fontSize, color);
      const subSize = Math.max(12, fontSize * 0.68);
      const drop = Math.round(fontSize * 0.24);
      const subW = drawMathNodeList(ctx, node.sub, x + baseW + 1, baselineY + drop, subSize, color);
      return baseW + subW + 1;
    }
  }
}

type RichRun =
  | { kind: 'text'; text: string; bold: boolean; italic: boolean; code: boolean; color: string; width: number; font: string }
  | { kind: 'math'; nodes: MathNode[]; box: MathBox; fontSize: number; color: string };

function tokenizeSegmentToRichRuns(
  ctx: CanvasRenderingContext2D,
  seg: InlineSegment,
  baseSize: number,
  defaultColor: string
): RichRun[] {
  if (seg.type === 'math') {
    const nodes = parseMathAst(seg.value);
    const box = measureMathNodeList(ctx, nodes, baseSize);
    return [{ kind: 'math', nodes, box, fontSize: baseSize, color: '#0F172A' }];
  }

  const bold = seg.type === 'bold';
  const italic = seg.type === 'italic';
  const code = seg.type === 'code';
  const color = seg.type === 'link' ? '#4338CA' : bold ? '#0F172A' : defaultColor;
  const textVal = seg.type === 'link' ? seg.label : seg.value;
  const font = code
    ? `500 ${Math.round(baseSize * 0.9)}px "JetBrains Mono", monospace`
    : `${italic ? 'italic ' : ''}${bold ? '700' : '400'} ${baseSize}px ${BODY_FONT_FAMILY}`;

  ctx.font = font;
  const parts = textVal.split(/(\s+)/).filter((p) => p.length > 0);
  return parts.map((part) => {
    ctx.font = font;
    return {
      kind: 'text',
      text: part,
      bold,
      italic,
      code,
      color,
      font,
      width: ctx.measureText(part).width,
    };
  });
}

function layoutRichLines(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  maxWidth: number,
  baseSize: number,
  defaultColor: string
): Array<{ runs: RichRun[]; ascent: number; descent: number }> {
  const segments = parseInlineMarkdown(rawText);
  const runs: RichRun[] = [];
  for (const seg of segments) {
    runs.push(...tokenizeSegmentToRichRuns(ctx, seg, baseSize, defaultColor));
  }

  const lines: Array<{ runs: RichRun[]; ascent: number; descent: number }> = [];
  let current: RichRun[] = [];
  let lineWidth = 0;
  let lineAscent = Math.round(baseSize * 0.85);
  let lineDescent = Math.round(baseSize * 0.35);

  const flush = () => {
    if (current.length > 0) {
      lines.push({ runs: current, ascent: lineAscent, descent: lineDescent });
      current = [];
      lineWidth = 0;
      lineAscent = Math.round(baseSize * 0.85);
      lineDescent = Math.round(baseSize * 0.35);
    }
  };

  for (const run of runs) {
    const runW = run.kind === 'math' ? run.box.width : run.width;
    const isSpace = run.kind === 'text' && /^\s+$/.test(run.text);

    if (current.length === 0 && isSpace) continue;

    if (lineWidth + runW > maxWidth && current.length > 0) {
      flush();
      if (isSpace) continue;
    }

    // Break oversized single text word cleanly
    if (run.kind === 'text' && runW > maxWidth && !isSpace) {
      ctx.font = run.font;
      let chunk = '';
      for (const ch of run.text) {
        if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
          current.push({ ...run, text: chunk, width: ctx.measureText(chunk).width });
          flush();
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      if (chunk) {
        current.push({ ...run, text: chunk, width: ctx.measureText(chunk).width });
        lineWidth += ctx.measureText(chunk).width;
      }
      continue;
    }

    current.push(run);
    lineWidth += runW;
    if (run.kind === 'math') {
      if (run.box.ascent + 2 > lineAscent) lineAscent = run.box.ascent + 2;
      if (run.box.descent + 2 > lineDescent) lineDescent = run.box.descent + 2;
    }
  }
  flush();

  return lines;
}

function drawRichLine(
  ctx: CanvasRenderingContext2D,
  runs: RichRun[],
  startX: number,
  baselineY: number
) {
  let x = startX;
  for (const run of runs) {
    if (run.kind === 'math') {
      x += drawMathNodeList(ctx, run.nodes, x, baselineY, run.fontSize, run.color);
    } else {
      ctx.font = run.font;
      ctx.fillStyle = run.color;
      ctx.fillText(run.text, x, baselineY);
      x += run.width;
    }
  }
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

    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, widthPx, heightPx);

    const grad = ctx.createLinearGradient(0, 0, widthPx, 0);
    grad.addColorStop(0, '#4F46E5');
    grad.addColorStop(1, '#0EA5E9');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, widthPx, 16);

    ctx.fillStyle = 'rgba(79, 70, 229, 0.06)';
    ctx.beginPath();
    ctx.arc(widthPx - 120, 140, 240, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#4F46E5';
    ctx.font = `700 22px ${BODY_FONT_FAMILY}`;
    ctx.fillText(`SLIDE ${idx + 1} OF ${slides.length}`, 88, 92);

    ctx.fillStyle = '#0F172A';
    ctx.font = `800 48px ${BODY_FONT_FAMILY}`;
    const titleLines = wrapCanvasText(ctx, slide.title, widthPx - 180).slice(0, 2);
    let y = 158;
    for (const line of titleLines) {
      ctx.fillText(line, 88, y);
      y += 60;
    }

    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(88, y + 6);
    ctx.lineTo(widthPx - 88, y + 6);
    ctx.stroke();
    y += 58;

    ctx.font = `500 30px ${BODY_FONT_FAMILY}`;
    for (const bullet of slide.bullets.slice(0, 6)) {
      if (y > heightPx - 140) break;
      const wrapped = wrapCanvasText(ctx, bullet, widthPx - 230);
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

    if (slide.speakerNotes) {
      ctx.fillStyle = '#E2E8F0';
      ctx.fillRect(88, heightPx - 110, widthPx - 176, 64);
      ctx.fillStyle = '#475569';
      ctx.font = `500 20px ${BODY_FONT_FAMILY}`;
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

    ctx.fillStyle = '#4F46E5';
    ctx.fillRect(0, 0, widthPx, 10);

    if (pageNum === 1) {
      ctx.fillStyle = '#0F172A';
      ctx.font = `800 34px ${BODY_FONT_FAMILY}`;
      ctx.fillText(title.slice(0, 72), marginX, 74);
      ctx.fillStyle = '#64748B';
      ctx.font = `600 18px ${BODY_FONT_FAMILY}`;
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

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > bottomLimit) {
      pageNum++;
      const created = makePageCanvas(pageNum);
      canvas = created.canvas;
      ctx = created.ctx;
      pageCanvases.push(canvas);
      y = 92;
    }
  };

  const blocks = parseMarkdownBlocks(markdown);

  for (const block of blocks) {
    if (block.type === 'hr') {
      ensureSpace(24);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(marginX, y + 6);
      ctx.lineTo(widthPx - marginX, y + 6);
      ctx.stroke();
      y += 22;
      continue;
    }

    if (block.type === 'heading') {
      const headingSize = block.level === 1 ? 30 : block.level === 2 ? 27 : 25;
      y += 8;
      const headingText = formatInlineForPlainLine(block.text);
      ctx.font = `700 ${headingSize}px ${BODY_FONT_FAMILY}`;
      const wrapped = wrapCanvasText(ctx, headingText, maxWidth);
      for (const line of wrapped) {
        ensureSpace(headingSize + 12);
        ctx.font = `700 ${headingSize}px ${BODY_FONT_FAMILY}`;
        ctx.fillStyle = '#1E1B4B';
        ctx.fillText(line, marginX, y);
        y += headingSize + 11;
      }
      y += 4;
      continue;
    }

    if (block.type === 'math') {
      const eqLines = splitMathLines(block.tex);
      if (eqLines.length === 0) continue;

      const measuredLines = eqLines.map((eq) => {
        const ast = parseMathAst(eq);
        let fontSize = 26;
        let box = measureMathNodeList(ctx, ast, fontSize);
        if (box.width > maxWidth - 56) {
          fontSize = Math.max(17, Math.floor(fontSize * ((maxWidth - 56) / box.width)));
          box = measureMathNodeList(ctx, ast, fontSize);
        }
        return { ast, box, fontSize };
      });

      const lineGap = 16;
      const totalEqHeight =
        measuredLines.reduce((acc, l) => acc + l.box.ascent + l.box.descent, 0) +
        Math.max(0, measuredLines.length - 1) * lineGap;
      const cardHeight = totalEqHeight + 36;

      ensureSpace(cardHeight + 14);

      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(marginX, y - 8, maxWidth, cardHeight, 14);
      ctx.fill();
      ctx.stroke();

      let eqY = y + 10;
      for (const item of measuredLines) {
        const baselineY = eqY + item.box.ascent;
        const startX = marginX + Math.max(24, (maxWidth - item.box.width) / 2);
        drawMathNodeList(ctx, item.ast, startX, baselineY, item.fontSize, '#0F172A');
        eqY += item.box.ascent + item.box.descent + lineGap;
      }

      y += cardHeight + 14;
      continue;
    }

    if (block.type === 'code') {
      const codeLines = block.code.split('\n');
      for (const rawCodeLine of codeLines) {
        ctx.font = '400 20px "JetBrains Mono", monospace';
        const wrapped = rawCodeLine.trim() ? wrapCanvasText(ctx, rawCodeLine, maxWidth - 32) : [''];
        for (const l of wrapped) {
          ensureSpace(30);
          ctx.fillStyle = '#F1F5F9';
          ctx.fillRect(marginX, y - 20, maxWidth, 28);
          ctx.fillStyle = '#1E293B';
          ctx.font = '400 20px "JetBrains Mono", monospace';
          ctx.fillText(l, marginX + 16, y);
          y += 28;
        }
      }
      y += 10;
      continue;
    }

    if (block.type === 'blockquote') {
      const richLines = layoutRichLines(ctx, block.text, maxWidth - 36, 22, '#334155');
      const totalH = richLines.reduce((acc, l) => acc + l.ascent + l.descent + 8, 0) + 18;
      ensureSpace(totalH + 12);

      ctx.fillStyle = '#F1F5F9';
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(marginX, y - 10, maxWidth, totalH, 12);
      ctx.fill();
      ctx.stroke();

      let innerY = y + 4;
      for (const line of richLines) {
        const baselineY = innerY + line.ascent;
        drawRichLine(ctx, line.runs, marginX + 18, baselineY);
        innerY += line.ascent + line.descent + 8;
      }
      y += totalH + 12;
      continue;
    }

    if (block.type === 'table') {
      const colCount = Math.max(1, block.headers.length);
      const colWidth = maxWidth / colCount;
      const drawRow = (cells: string[], isHeader: boolean) => {
        const rowH = 44;
        ensureSpace(rowH + 4);
        ctx.fillStyle = isHeader ? '#EEF2FF' : '#FFFFFF';
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1;
        ctx.fillRect(marginX, y - 10, maxWidth, rowH);
        ctx.strokeRect(marginX, y - 10, maxWidth, rowH);

        for (let c = 0; c < colCount; c++) {
          const cellX = marginX + c * colWidth;
          if (c > 0) {
            ctx.beginPath();
            ctx.moveTo(cellX, y - 10);
            ctx.lineTo(cellX, y - 10 + rowH);
            ctx.stroke();
          }
          const cellText = formatInlineForPlainLine(cells[c] ?? '');
          ctx.font = `${isHeader ? '700' : '400'} 20px ${BODY_FONT_FAMILY}`;
          ctx.fillStyle = isHeader ? '#1E1B4B' : '#1E293B';
          const line = wrapCanvasText(ctx, cellText, colWidth - 18)[0] ?? '';
          ctx.fillText(line, cellX + 10, y + 18);
        }
        y += rowH;
      };
      drawRow(block.headers, true);
      for (const r of block.rows) {
        drawRow(r, false);
      }
      y += 14;
      continue;
    }

    if (block.type === 'list') {
      block.items.forEach((item, idx) => {
        const marker = block.ordered ? `${idx + 1}.` : '•';
        const indent = 36;
        const richLines = layoutRichLines(ctx, item, maxWidth - indent, 23, '#1E293B');
        richLines.forEach((line, lineIdx) => {
          const rowH = line.ascent + line.descent + 8;
          ensureSpace(rowH);
          const baselineY = y + line.ascent - 16;
          if (lineIdx === 0) {
            ctx.font = `700 23px ${BODY_FONT_FAMILY}`;
            ctx.fillStyle = '#4F46E5';
            ctx.fillText(marker, marginX + 4, baselineY);
          }
          drawRichLine(ctx, line.runs, marginX + indent, baselineY);
          y += rowH;
        });
        y += 4;
      });
      y += 8;
      continue;
    }

    // Paragraph (supports multiple lines & inline math fractions/roots seamlessly)
    const paraLines = block.text.split('\n');
    for (const pLine of paraLines) {
      const richLines = layoutRichLines(ctx, pLine, maxWidth, 23, '#1E293B');
      for (const line of richLines) {
        const rowH = line.ascent + line.descent + 9;
        ensureSpace(rowH);
        const baselineY = y + line.ascent - 16;
        drawRichLine(ctx, line.runs, marginX, baselineY);
        y += rowH;
      }
    }
    y += 8;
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
