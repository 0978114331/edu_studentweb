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

export function downloadWordDocument(options: WordExportOptions, filenameBase?: string): void {
  const html = buildWordHtmlDocument(options);
  const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const slug = (filenameBase || options.title || 'edu-ai-report')
    .toLowerCase()
    .replace(/[^a-z0-9\u1780-\u17ff]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug || 'edu-ai-report'}.doc`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
