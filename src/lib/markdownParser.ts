import { formatReadableMathText } from './mathTypeset';

export type MarkdownBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'code'; language: string; code: string; closed: boolean }
  | { type: 'math'; tex: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'blockquote'; text: string }
  | { type: 'hr' };

export type InlineSegment =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'code'; value: string }
  | { type: 'math'; value: string }
  | { type: 'link'; label: string; url: string };

export function cleanMathExpression(expr: string): string {
  return formatReadableMathText(expr);
}

function stripOuterMathDelimiters(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
    return trimmed.slice(2, -2).trim();
  }
  if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]') && trimmed.length > 4) {
    return trimmed.slice(2, -2).trim();
  }
  return trimmed;
}

function isStandaloneBareLatexLine(trimmed: string): boolean {
  if (!trimmed || trimmed.startsWith('$') || trimmed.startsWith('\\[')) return false;
  if (/^[#*>-]|^\d+[.)]\s/.test(trimmed)) return false;
  const hasStrongLatex = /\\(?:frac|dfrac|sqrt|sum|int|lim|implies|begin\{aligned\})/.test(trimmed);
  const hasNaturalProse = /[\u1780-\u17ff]{3,}|[a-zA-Z]{5,}\s+[a-zA-Z]{4,}/.test(
    trimmed.replace(/\\(?:text|mathrm)\{[^}]*\}/g, '').replace(/\\[a-zA-Z]+/g, '')
  );
  return hasStrongLatex && !hasNaturalProse;
}

function looksLikeMathFenceContent(language: string, code: string): boolean {
  const lang = language.toLowerCase();
  if (lang === 'math' || lang === 'latex' || lang === 'tex' || lang === 'katex') {
    return true;
  }
  if (lang !== '' && lang !== 'text' && lang !== 'txt' && lang !== 'plaintext') {
    return false;
  }
  const hasExplicitLatex = /\\(?:frac|int|sum|sqrt|implies|begin|partial|lim|cdot|times)\b|\$\$|\\\[/.test(code);
  const looksLikeSourceCode = /<\/?[a-z][\s\S]*>|function\s+\w+|const\s+\w+|import\s+|def\s+\w+\(|#include/.test(code);
  return hasExplicitLatex && !looksLikeSourceCode;
}

function isTableRowLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length >= 3;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return false;
  const cells = trimmed
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function parseTableCells(line: string): string[] {
  return line
    .trim()
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim());
}

export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const normalized = raw.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block (```lang ... ```)
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const language = (fenceMatch[1] || 'text').toLowerCase();
      const codeLines: string[] = [];
      i++;
      let closed = false;
      while (i < lines.length) {
        if (lines[i].trim() === '```') {
          closed = true;
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      const rawCode = codeLines.join('\n');
      if (looksLikeMathFenceContent(fenceMatch[1] || '', rawCode)) {
        const cleanTex = stripOuterMathDelimiters(rawCode);
        if (cleanTex) {
          blocks.push({ type: 'math', tex: cleanTex });
        }
      } else {
        blocks.push({
          type: 'code',
          language,
          code: rawCode,
          closed,
        });
      }
      continue;
    }

    // Single-line display math block: $$...$$ or \[...\]
    if (
      (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) ||
      (trimmed.startsWith('\\[') && trimmed.endsWith('\\]') && trimmed.length > 4)
    ) {
      const tex = stripOuterMathDelimiters(trimmed);
      if (tex) {
        blocks.push({ type: 'math', tex });
      }
      i++;
      continue;
    }

    // Multi-line display math block starting with $$ or \[
    if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
      const isDollar = trimmed.startsWith('$$');
      const endToken = isDollar ? '$$' : '\\]';
      const firstLineInner = trimmed.slice(2).trim();
      const mathLines: string[] = firstLineInner ? [firstLineInner] : [];
      i++;
      while (i < lines.length) {
        const curTrim = lines[i].trim();
        const endIdx = curTrim.indexOf(endToken);
        if (endIdx !== -1) {
          const beforeEnd = curTrim.slice(0, endIdx).trim();
          if (beforeEnd) mathLines.push(beforeEnd);
          i++;
          break;
        }
        mathLines.push(lines[i]);
        i++;
      }
      const tex = mathLines.join('\n').trim();
      if (tex) {
        blocks.push({ type: 'math', tex });
      }
      continue;
    }

    // Standalone bare LaTeX equation line (without $...$ delimiters)
    if (isStandaloneBareLatexLine(trimmed)) {
      blocks.push({ type: 'math', tex: trimmed });
      i++;
      continue;
    }

    // Markdown table
    if (
      i + 1 < lines.length &&
      isTableRowLine(lines[i]) &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = parseTableCells(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRowLine(lines[i])) {
        rows.push(parseTableCells(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'blockquote', text: quoteLines.join('\n') });
      continue;
    }

    // Unordered list (* or -)
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered list (1. 2. ...)
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (consume until blank line or block boundary)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        /^```/.test(cur) ||
        cur.startsWith('$$') ||
        cur.startsWith('\\[') ||
        isStandaloneBareLatexLine(cur) ||
        (i + 1 < lines.length && isTableRowLine(lines[i]) && isTableSeparatorLine(lines[i + 1])) ||
        /^(#{1,4})\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur) ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+[.)]\s+/.test(cur) ||
        cur.startsWith('>')
      ) {
        break;
      }
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join('\n').trim() });
    }
  }

  return blocks;
}

export function parseInlineMarkdown(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const pattern =
    /(\$\$[^$]+\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\\)\$(?!\s*\d+(?:[.,]\d+)?(?:\s|$))(?:\\.|[^$\n\\])+?(?<!\\)\$(?!\d)|`[^`\n]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s<>\]"']+)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }

    const token = match[0];
    if (token.startsWith('$$') && token.endsWith('$$')) {
      segments.push({ type: 'math', value: token.slice(2, -2).trim() });
    } else if (token.startsWith('\\[') && token.endsWith('\\]')) {
      segments.push({ type: 'math', value: token.slice(2, -2).trim() });
    } else if (token.startsWith('\\(') && token.endsWith('\\)')) {
      segments.push({ type: 'math', value: token.slice(2, -2).trim() });
    } else if (token.startsWith('$') && token.endsWith('$')) {
      segments.push({ type: 'math', value: token.slice(1, -1).trim() });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      segments.push({ type: 'code', value: token.slice(1, -1) });
    } else if (token.startsWith('**') && token.endsWith('**')) {
      segments.push({ type: 'bold', value: token.slice(2, -2) });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      segments.push({ type: 'italic', value: token.slice(1, -1) });
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (linkMatch) {
        segments.push({ type: 'link', label: linkMatch[1], url: linkMatch[2] });
      } else {
        segments.push({ type: 'text', value: token });
      }
    } else if (/^https?:\/\//.test(token)) {
      let cleanUrl = token;
      let trailing = '';
      while (/[.,;:!?)]$/.test(cleanUrl)) {
        if (cleanUrl.endsWith(')') && (cleanUrl.match(/\(/g)?.length ?? 0) >= (cleanUrl.match(/\)/g)?.length ?? 0)) {
          break;
        }
        trailing = cleanUrl.slice(-1) + trailing;
        cleanUrl = cleanUrl.slice(0, -1);
      }
      if (cleanUrl.length > 'https://'.length) {
        segments.push({ type: 'link', label: cleanUrl, url: cleanUrl });
        if (trailing) {
          segments.push({ type: 'text', value: trailing });
        }
      } else {
        segments.push({ type: 'text', value: token });
      }
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  const merged: InlineSegment[] = [];
  for (const seg of segments) {
    const prev = merged[merged.length - 1];
    if (seg.type === 'text' && prev && prev.type === 'text') {
      prev.value += seg.value;
    } else {
      merged.push(seg);
    }
  }

  return merged;
}
