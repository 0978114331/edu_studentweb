import { formatReportTimestamp } from './transcriptClean';
import { cleanMathExpression, parseInlineMarkdown, parseMarkdownBlocks } from './markdownParser';
import { splitMathLines } from './mathTypeset';

export interface WordExportOptions {
  title: string;
  contentMarkdown: string;
  subtitle?: string;
  generatedAt?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXml(text: string): string {
  // Strip control chars disallowed in XML 1.0 except tab, LF, CR
  // eslint-disable-next-line no-control-regex
  const safe = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  return safe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatInlineMarkdown(raw: string): string {
  return parseInlineMarkdown(raw)
    .map((seg) => {
      switch (seg.type) {
        case 'bold':
          return `<strong>${escapeHtml(seg.value)}</strong>`;
        case 'italic':
          return `<em>${escapeHtml(seg.value)}</em>`;
        case 'code':
          return `<code style="background:#f1f5f9;padding:1px 4px;border-radius:3px;font-family:Consolas,monospace;font-size:10pt;">${escapeHtml(seg.value)}</code>`;
        case 'math':
          return `<span style="font-family:'Cambria Math','Times New Roman',serif;font-weight:500;">${escapeHtml(cleanMathExpression(seg.value))}</span>`;
        case 'link':
          return `<a href="${escapeHtml(seg.url)}" style="color:#4f46e5;">${escapeHtml(seg.label)}</a>`;
        default:
          return escapeHtml(seg.value);
      }
    })
    .join('');
}

export function markdownToWordBodyHtml(markdown: string): string {
  const blocks = parseMarkdownBlocks(markdown);
  const htmlParts: string[] = [];

  for (const block of blocks) {
    if (block.type === 'hr') {
      htmlParts.push('<hr style="border:none;border-top:1px solid #cbd5e1;margin:14pt 0;" />');
      continue;
    }

    if (block.type === 'heading') {
      if (block.level === 1) {
        htmlParts.push(
          `<h1 style="font-size:18pt;color:#0f172a;margin:16pt 0 6pt 0;font-weight:700;">${formatInlineMarkdown(block.text)}</h1>`
        );
      } else if (block.level === 2) {
        htmlParts.push(
          `<h2 style="font-size:14pt;color:#1e293b;margin:14pt 0 6pt 0;border-bottom:1px solid #e2e8f0;padding-bottom:3pt;font-weight:700;">${formatInlineMarkdown(block.text)}</h2>`
        );
      } else {
        htmlParts.push(
          `<h3 style="font-size:12pt;color:#312e81;margin:11pt 0 4pt 0;font-weight:700;">${formatInlineMarkdown(block.text)}</h3>`
        );
      }
      continue;
    }

    if (block.type === 'math') {
      const eqLines = splitMathLines(block.tex)
        .map((line) => escapeHtml(cleanMathExpression(line)))
        .join('<br />');
      htmlParts.push(
        `<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:6pt;padding:8pt 12pt;margin:8pt 0;text-align:center;font-family:'Cambria Math','Times New Roman',serif;font-size:12pt;color:#0f172a;">${eqLines}</div>`
      );
      continue;
    }

    if (block.type === 'list') {
      const tag = block.ordered ? 'ol' : 'ul';
      const itemsHtml = block.items
        .map((item) => `<li style="margin:3pt 0;line-height:1.55;">${formatInlineMarkdown(item)}</li>`)
        .join('\n');
      htmlParts.push(`<${tag} style="margin:4pt 0 8pt 18pt;padding:0;">\n${itemsHtml}\n</${tag}>`);
      continue;
    }

    if (block.type === 'table') {
      const th = block.headers
        .map((h) => `<th style="border:1px solid #cbd5e1;background:#eef2ff;padding:5pt 8pt;text-align:left;">${formatInlineMarkdown(h)}</th>`)
        .join('');
      const trs = block.rows
        .map(
          (row) =>
            `<tr>${row
              .map((c) => `<td style="border:1px solid #cbd5e1;padding:5pt 8pt;">${formatInlineMarkdown(c)}</td>`)
              .join('')}</tr>`
        )
        .join('');
      htmlParts.push(
        `<table style="width:100%;border-collapse:collapse;margin:8pt 0;font-size:10.5pt;"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`
      );
      continue;
    }

    if (block.type === 'blockquote') {
      htmlParts.push(
        `<div style="background:#f1f5f9;border:1px solid #cbd5e1;padding:7pt 10pt;margin:6pt 0;color:#334155;">${formatInlineMarkdown(block.text).replace(/\n/g, '<br />')}</div>`
      );
      continue;
    }

    if (block.type === 'code') {
      htmlParts.push(
        `<pre style="background:#f1f5f9;padding:8pt;border-radius:4pt;font-family:Consolas,monospace;font-size:9.5pt;">${escapeHtml(block.code)}</pre>`
      );
      continue;
    }

    htmlParts.push(
      `<p style="margin:5pt 0;line-height:1.6;color:#1e293b;">${formatInlineMarkdown(block.text).replace(/\n/g, '<br />')}</p>`
    );
  }

  return htmlParts.join('\n');
}

export function buildWordHtmlDocument(options: WordExportOptions): string {
  const safeTitle = escapeHtml(options.title || 'EDU AI Meeting Report');
  const safeSubtitle = options.subtitle ? escapeHtml(options.subtitle) : '';
  const dateText = escapeHtml(
    options.generatedAt || formatReportTimestamp(new Date(), 'en')
  );
  const bodyHtml = markdownToWordBodyHtml(options.contentMarkdown || '');

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page { size: A4; margin: 20mm 18mm; }
    body {
      font-family: 'Noto Sans Khmer', 'Khmer OS Siemreap', 'Segoe UI', Arial, sans-serif;
      font-size: 11pt;
      color: #0f172a;
      line-height: 1.6;
    }
  </style>
</head>
<body>
  <div style="border-bottom:2px solid #4f46e5;padding-bottom:10pt;margin-bottom:14pt;">
    <div style="font-size:9.5pt;color:#4f46e5;font-weight:700;letter-spacing:0.04em;">EDU AI REPORT</div>
    <div style="font-size:19pt;font-weight:700;color:#0f172a;margin-top:4pt;">${safeTitle}</div>
    ${safeSubtitle ? `<div style="font-size:10.5pt;color:#475569;margin-top:3pt;">${safeSubtitle}</div>` : ''}
    <div style="font-size:9.5pt;color:#64748b;margin-top:4pt;">Date: ${dateText}</div>
  </div>
  ${bodyHtml}
</body>
</html>`;
}

// ---------- Genuine OOXML (.docx) A4 Document Generator with Khmer Font Support ----------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildStoreZip(entries: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const crc = crc32(dataBytes);

    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // store (uncompressed)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    local.set(dataBytes, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const centralSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

function docxRunXml(
  text: string,
  opts: {
    bold?: boolean;
    italic?: boolean;
    sizeHalfPt?: number;
    colorHex?: string;
    fontName?: string;
  } = {}
): string {
  const font = opts.fontName || 'Noto Sans Khmer';
  const rPrParts = [
    `<w:rFonts w:ascii="${escapeXml(font)}" w:hAnsi="${escapeXml(font)}" w:cs="${escapeXml(font)}"/>`,
  ];
  if (opts.bold) rPrParts.push('<w:b/><w:bCs/>');
  if (opts.italic) rPrParts.push('<w:i/><w:iCs/>');
  if (opts.sizeHalfPt) rPrParts.push(`<w:sz w:val="${opts.sizeHalfPt}"/><w:szCs w:val="${opts.sizeHalfPt}"/>`);
  if (opts.colorHex) rPrParts.push(`<w:color w:val="${escapeXml(opts.colorHex)}"/>`);

  return `<w:r><w:rPr>${rPrParts.join('')}</w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function docxInlineRunsXml(raw: string, baseOpts: { sizeHalfPt?: number; colorHex?: string; bold?: boolean } = {}): string {
  return parseInlineMarkdown(raw)
    .map((seg) => {
      switch (seg.type) {
        case 'bold':
          return docxRunXml(seg.value, { ...baseOpts, bold: true });
        case 'italic':
          return docxRunXml(seg.value, { ...baseOpts, italic: true });
        case 'code':
          return docxRunXml(seg.value, { ...baseOpts, fontName: 'Consolas', colorHex: '334155' });
        case 'math':
          return docxRunXml(cleanMathExpression(seg.value), { ...baseOpts, fontName: 'Cambria Math' });
        case 'link':
          return docxRunXml(`${seg.label} (${seg.url})`, { ...baseOpts, colorHex: '4F46E5' });
        default:
          return docxRunXml(seg.value, baseOpts);
      }
    })
    .join('');
}

export function buildDocxDocumentXml(options: WordExportOptions): string {
  const safeTitle = options.title || 'EDU AI Meeting Report';
  const safeSubtitle = options.subtitle?.trim() || '';
  const dateText = options.generatedAt || formatReportTimestamp(new Date(), 'en');
  const blocks = parseMarkdownBlocks(options.contentMarkdown || '');

  const paragraphs: string[] = [];

  // Document Header Banner
  paragraphs.push(
    `<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr>${docxRunXml('EDU AI VOICE REPORT · A4 DOCUMENT', {
      bold: true,
      sizeHalfPt: 18,
      colorHex: '4F46E5',
    })}</w:p>`
  );
  paragraphs.push(
    `<w:p><w:pPr><w:spacing w:before="40" w:after="80"/></w:pPr>${docxRunXml(safeTitle, {
      bold: true,
      sizeHalfPt: 38,
      colorHex: '0F172A',
    })}</w:p>`
  );
  if (safeSubtitle) {
    paragraphs.push(
      `<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr>${docxRunXml(safeSubtitle, {
        sizeHalfPt: 22,
        colorHex: '475569',
      })}</w:p>`
    );
  }
  paragraphs.push(
    `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="6" w:color="4F46E5"/></w:pBdr><w:spacing w:before="0" w:after="200"/></w:pPr>${docxRunXml(
      `Date: ${dateText}`,
      { sizeHalfPt: 19, colorHex: '64748B' }
    )}</w:p>`
  );

  for (const block of blocks) {
    if (block.type === 'hr') {
      paragraphs.push(
        `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="CBD5E1"/></w:pBdr><w:spacing w:before="120" w:after="120"/></w:pPr></w:p>`
      );
      continue;
    }

    if (block.type === 'heading') {
      const sizeHalfPt = block.level === 1 ? 32 : block.level === 2 ? 27 : 24;
      const colorHex = block.level === 3 ? '312E81' : '0F172A';
      const borderXml =
        block.level <= 2
          ? '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="E2E8F0"/></w:pBdr>'
          : '';
      paragraphs.push(
        `<w:p><w:pPr>${borderXml}<w:spacing w:before="200" w:after="80"/></w:pPr>${docxInlineRunsXml(block.text, {
          bold: true,
          sizeHalfPt,
          colorHex,
        })}</w:p>`
      );
      continue;
    }

    if (block.type === 'math') {
      const eqLines = splitMathLines(block.tex).map((l) => cleanMathExpression(l));
      for (const eq of eqLines) {
        paragraphs.push(
          `<w:p><w:pPr><w:jc w:val="center"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/><w:spacing w:before="80" w:after="80"/></w:pPr>${docxRunXml(
            eq,
            { sizeHalfPt: 24, fontName: 'Cambria Math', colorHex: '0F172A' }
          )}</w:p>`
        );
      }
      continue;
    }

    if (block.type === 'list') {
      block.items.forEach((item, idx) => {
        const prefix = block.ordered ? `${idx + 1}. ` : '• ';
        paragraphs.push(
          `<w:p><w:pPr><w:ind w:left="360" w:hanging="200"/><w:spacing w:before="40" w:after="60" w:line="320" w:lineRule="auto"/></w:pPr>${docxRunXml(
            prefix,
            { bold: true, sizeHalfPt: 22, colorHex: '4F46E5' }
          )}${docxInlineRunsXml(item, { sizeHalfPt: 22, colorHex: '1E293B' })}</w:p>`
        );
      });
      continue;
    }

    if (block.type === 'table') {
      const renderRow = (cells: string[], isHeader: boolean) => {
        const tcs = cells
          .map(
            (c) =>
              `<w:tc><w:tcPr>${
                isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF2FF"/>' : ''
              }<w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tcMar></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr>${docxInlineRunsXml(
                c,
                { bold: isHeader, sizeHalfPt: 20, colorHex: '0F172A' }
              )}</w:p></w:tc>`
          )
          .join('');
        return `<w:tr>${tcs}</w:tr>`;
      };
      const tblBorders =
        '<w:tblBorders><w:top w:val="single" w:sz="4" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:color="E2E8F0"/><w:insideV w:val="single" w:sz="4" w:color="E2E8F0"/></w:tblBorders>';
      const rowsXml = [renderRow(block.headers, true), ...block.rows.map((r) => renderRow(r, false))].join('');
      paragraphs.push(`<w:tbl><w:tblPr>${tblBorders}</w:tblPr>${rowsXml}</w:tbl>`);
      continue;
    }

    if (block.type === 'blockquote') {
      paragraphs.push(
        `<w:p><w:pPr><w:ind w:left="280"/><w:pBdr><w:left w:val="single" w:sz="16" w:space="8" w:color="4F46E5"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/><w:spacing w:before="80" w:after="80"/></w:pPr>${docxInlineRunsXml(
          block.text.replace(/\n/g, ' '),
          { sizeHalfPt: 22, colorHex: '334155' }
        )}</w:p>`
      );
      continue;
    }

    if (block.type === 'code') {
      for (const codeLine of block.code.split('\n')) {
        paragraphs.push(
          `<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/><w:spacing w:before="20" w:after="20"/></w:pPr>${docxRunXml(
            codeLine || ' ',
            { sizeHalfPt: 19, fontName: 'Consolas', colorHex: '0F172A' }
          )}</w:p>`
        );
      }
      continue;
    }

    const lines = block.text.split('\n');
    const runs: string[] = [];
    lines.forEach((line, idx) => {
      if (idx > 0) runs.push('<w:r><w:br/></w:r>');
      runs.push(docxInlineRunsXml(line, { sizeHalfPt: 22, colorHex: '1E293B' }));
    });
    paragraphs.push(
      `<w:p><w:pPr><w:spacing w:before="60" w:after="100" w:line="340" w:lineRule="auto"/></w:pPr>${runs.join('')}</w:p>`
    );
  }

  // A4 dimensions in twips: 210mm = 11906 twips, 297mm = 16838 twips, margins = 20mm (1134 twips)
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1020" w:bottom="1134" w:left="1020" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;
}

export function buildDocxPackageBytes(options: WordExportOptions): Uint8Array {
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Noto Sans Khmer" w:hAnsi="Noto Sans Khmer" w:cs="Noto Sans Khmer"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
</w:styles>`;

  const documentXml = buildDocxDocumentXml(options);

  return buildStoreZip([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'word/_rels/document.xml.rels', content: docRelsXml },
    { name: 'word/styles.xml', content: stylesXml },
    { name: 'word/document.xml', content: documentXml },
  ]);
}

function sanitizeExportSlug(filenameBase: string | undefined, fallbackTitle: string): string {
  const raw = filenameBase || fallbackTitle || 'edu-ai-report';
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9\u1780-\u17ff]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'edu-ai-report'
  );
}

export function downloadDocxDocument(options: WordExportOptions, filenameBase?: string): void {
  const bytes = buildDocxPackageBytes(options);
  const blob = new Blob([new Uint8Array(bytes).buffer], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  const url = URL.createObjectURL(blob);
  const slug = sanitizeExportSlug(filenameBase, options.title);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug}.docx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadWordDocument(options: WordExportOptions, filenameBase?: string): void {
  const html = buildWordHtmlDocument(options);
  const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const slug = sanitizeExportSlug(filenameBase, options.title);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug}.doc`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
