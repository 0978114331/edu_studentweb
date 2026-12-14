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
  let out = escapeHtml(raw);
  out = out.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 4px;border-radius:3px;font-family:Consolas,monospace;font-size:10pt;">$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" style="color:#4f46e5;">$1</a>');
  return out;
}

export function markdownToWordBodyHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      htmlParts.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      htmlParts.push('</ol>');
      inOl = false;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      closeLists();
      continue;
    }

    if (trimmed === '---' || trimmed === '***') {
      closeLists();
      htmlParts.push('<hr style="border:none;border-top:1px solid #cbd5e1;margin:14pt 0;" />');
      continue;
    }

    const h1 = trimmed.match(/^#\s+(.+)$/);
    if (h1) {
      closeLists();
      htmlParts.push(
        `<h1 style="font-size:18pt;color:#0f172a;margin:16pt 0 6pt 0;font-weight:700;">${formatInlineMarkdown(h1[1])}</h1>`
      );
      continue;
    }

    const h2 = trimmed.match(/^##\s+(.+)$/);
    if (h2) {
      closeLists();
      htmlParts.push(
        `<h2 style="font-size:14pt;color:#1e293b;margin:14pt 0 6pt 0;border-bottom:1px solid #e2e8f0;padding-bottom:3pt;font-weight:700;">${formatInlineMarkdown(h2[1])}</h2>`
      );
      continue;
    }

    const h3 = trimmed.match(/^###\s+(.+)$/);
    if (h3) {
      closeLists();
      htmlParts.push(
        `<h3 style="font-size:12pt;color:#312e81;margin:11pt 0 4pt 0;font-weight:700;">${formatInlineMarkdown(h3[1])}</h3>`
      );
      continue;
    }

    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (inOl) {
        htmlParts.push('</ol>');
        inOl = false;
      }
      if (!inUl) {
        htmlParts.push('<ul style="margin:4pt 0 8pt 18pt;padding:0;">');
        inUl = true;
      }
      htmlParts.push(`<li style="margin:3pt 0;line-height:1.55;">${formatInlineMarkdown(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (olMatch) {
      if (inUl) {
        htmlParts.push('</ul>');
        inUl = false;
      }
      if (!inOl) {
        htmlParts.push('<ol style="margin:4pt 0 8pt 18pt;padding:0;">');
        inOl = true;
      }
      htmlParts.push(`<li style="margin:3pt 0;line-height:1.55;">${formatInlineMarkdown(olMatch[1])}</li>`);
      continue;
    }

    closeLists();
    htmlParts.push(`<p style="margin:5pt 0;line-height:1.6;color:#1e293b;">${formatInlineMarkdown(trimmed)}</p>`);
  }

  closeLists();
  return htmlParts.join('\n');
}

export function buildWordHtmlDocument(options: WordExportOptions): string {
  const safeTitle = escapeHtml(options.title || 'EDU AI Meeting Report');
  const safeSubtitle = options.subtitle ? escapeHtml(options.subtitle) : '';
  const dateText = escapeHtml(
    options.generatedAt ||
      new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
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
