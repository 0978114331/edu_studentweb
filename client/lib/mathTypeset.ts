export type MathNode =
  | { type: 'text'; value: string }
  | { type: 'frac'; num: MathNode[]; den: MathNode[] }
  | { type: 'sqrt'; index?: MathNode[]; body: MathNode[] }
  | { type: 'sup'; base: MathNode[]; exp: MathNode[] }
  | { type: 'sub'; base: MathNode[]; sub: MathNode[] }
  | { type: 'group'; children: MathNode[] };

const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  'n': 'ⁿ',
  'i': 'ⁱ',
};

const SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '=': '₌',
  '(': '₍',
  ')': '₎',
  'a': 'ₐ',
  'e': 'ₑ',
  'h': 'ₕ',
  'i': 'ᵢ',
  'j': 'ⱼ',
  'k': 'ₖ',
  'l': 'ₗ',
  'm': 'ₘ',
  'n': 'ₙ',
  'o': 'ₒ',
  'p': 'ₚ',
  'r': 'ᵣ',
  's': 'ₛ',
  't': 'ₜ',
  'u': 'ᵤ',
  'v': 'ᵥ',
  'x': 'ₓ',
};

function toUnicodeScript(raw: string, map: Record<string, string>): string | null {
  const cleaned = raw.trim();
  if (!cleaned) return '';
  let out = '';
  for (const ch of cleaned) {
    const mapped = map[ch];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

export function stripMathDelimiters(raw: string): string {
  let s = raw.trim();
  if (s.startsWith('$$') && s.endsWith('$$') && s.length >= 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('\\[') && s.endsWith('\\]') && s.length >= 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('\\(') && s.endsWith('\\)') && s.length >= 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('$') && s.endsWith('$') && s.length >= 2) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

export function normalizeMathTex(raw: string): string {
  let s = stripMathDelimiters(raw);
  s = s
    .replace(/\\begin\{(?:aligned|align\*?|gather\*?|cases|array)\}(?:\{[^}]*\})?/g, '')
    .replace(/\\end\{(?:aligned|align\*?|gather\*?|cases|array)\}/g, '')
    .replace(/&=/g, ' = ')
    .replace(/&/g, ' ')
    .replace(/\\left\s*([()[\]{}|.])/g, (_m, d) => (d === '.' ? '' : d))
    .replace(/\\right\s*([()[\]{}|.])/g, (_m, d) => (d === '.' ? '' : d))
    .replace(/\\(?:big|Big|bigg|Bigg)[lr]?\s*([()[\]{}|])/g, '$1')
    .replace(/\\(?:text|textrm|textbf|mathrm|mathbf|mathit|operatorname)\{([^}]*)\}/g, '$1')
    .replace(/\\boxed\{([^}]*)\}/g, '$1')
    .replace(/\\overline\{([^}]*)\}/g, '$1')
    .replace(/\\(?:quad|qquad|,|;|!)/g, ' ')
    .replace(/\\implies/g, ' ⟹ ')
    .replace(/\\iff/g, ' ⟺ ')
    .replace(/\\Rightarrow/g, ' ⇒ ')
    .replace(/\\rightarrow|\\to\b/g, ' → ')
    .replace(/\\leftarrow\b/g, ' ← ')
    .replace(/\\leftrightarrow\b/g, ' ↔ ')
    .replace(/\\times\b/g, ' × ')
    .replace(/\\div\b/g, ' ÷ ')
    .replace(/\\pm\b/g, ' ± ')
    .replace(/\\mp\b/g, ' ∓ ')
    .replace(/\\leq\b|\\le\b/g, ' ≤ ')
    .replace(/\\geq\b|\\ge\b/g, ' ≥ ')
    .replace(/\\neq\b|\\ne\b/g, ' ≠ ')
    .replace(/\\approx\b/g, ' ≈ ')
    .replace(/\\equiv\b/g, ' ≡ ')
    .replace(/\\cdot\b/g, ' · ')
    .replace(/\\therefore\b/g, ' ∴ ')
    .replace(/\\because\b/g, ' ∵ ')
    .replace(/\\infty\b/g, '∞')
    .replace(/\\pi\b/g, 'π')
    .replace(/\\theta\b/g, 'θ')
    .replace(/\\alpha\b/g, 'α')
    .replace(/\\beta\b/g, 'β')
    .replace(/\\gamma\b/g, 'γ')
    .replace(/\\delta\b/g, 'δ')
    .replace(/\\Delta\b/g, 'Δ')
    .replace(/\\lambda\b/g, 'λ')
    .replace(/\\sigma\b/g, 'σ')
    .replace(/\\Sigma\b/g, '∑')
    .replace(/\\sum\b/g, '∑')
    .replace(/\\int\b/g, '∫')
    .replace(/\\partial\b/g, '∂')
    .replace(/\\circ\b/g, '°')
    .replace(/\\deg\b/g, '°')
    .replace(/\\ln\b/g, 'ln')
    .replace(/\\log\b/g, 'log')
    .replace(/\\sin\b/g, 'sin')
    .replace(/\\cos\b/g, 'cos')
    .replace(/\\tan\b/g, 'tan')
    .replace(/\\lim\b/g, 'lim')
    .replace(/\\([%$])/g, '$1')
    .replace(/\{,\}/g, ',');

  // Collapse extra spaces while keeping intentional \\ line breaks intact
  return s
    .split('\\\\')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join(' \\\\ ');
}

export function splitMathLines(raw: string): string[] {
  const normalized = normalizeMathTex(raw);
  if (!normalized) return [];
  return normalized
    .split(/\s*\\\\\s*|\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function readBalancedGroup(src: string, startIdx: number, openChar = '{', closeChar = '}'): { content: string; nextIdx: number } | null {
  if (src[startIdx] !== openChar) return null;
  let depth = 0;
  let i = startIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return { content: src.slice(startIdx + 1, i), nextIdx: i + 1 };
      }
    }
    i++;
  }
  return { content: src.slice(startIdx + 1), nextIdx: src.length };
}

function readAtom(src: string, startIdx: number): { raw: string; nextIdx: number } {
  let i = startIdx;
  while (i < src.length && src[i] === ' ') i++;
  if (i >= src.length) return { raw: '', nextIdx: i };
  if (src[i] === '{') {
    const group = readBalancedGroup(src, i);
    if (group) return { raw: group.content, nextIdx: group.nextIdx };
  }
  if (src[i] === '\\') {
    const cmdMatch = src.slice(i).match(/^\\[a-zA-Z]+/);
    if (cmdMatch) {
      return { raw: cmdMatch[0], nextIdx: i + cmdMatch[0].length };
    }
  }
  return { raw: src[i], nextIdx: i + 1 };
}

function pushText(nodes: MathNode[], ch: string) {
  const prev = nodes[nodes.length - 1];
  if (prev && prev.type === 'text') {
    prev.value += ch;
  } else {
    nodes.push({ type: 'text', value: ch });
  }
}

export function parseMathAst(raw: string): MathNode[] {
  const src = normalizeMathTex(raw);
  const nodes: MathNode[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    // \frac{num}{den} or \dfrac{num}{den}
    if (src.startsWith('\\frac', i) || src.startsWith('\\dfrac', i) || src.startsWith('\\tfrac', i)) {
      const cmdLen = src.startsWith('\\frac', i) ? 5 : 6;
      let cursor = i + cmdLen;
      while (cursor < src.length && src[cursor] === ' ') cursor++;
      const numGroup = readBalancedGroup(src, cursor);
      if (numGroup) {
        let denCursor = numGroup.nextIdx;
        while (denCursor < src.length && src[denCursor] === ' ') denCursor++;
        const denGroup = readBalancedGroup(src, denCursor);
        if (denGroup) {
          nodes.push({
            type: 'frac',
            num: parseMathAst(numGroup.content),
            den: parseMathAst(denGroup.content),
          });
          i = denGroup.nextIdx;
          continue;
        }
      }
    }

    // \sqrt[n]{body} or \sqrt{body}
    if (src.startsWith('\\sqrt', i)) {
      let cursor = i + 5;
      while (cursor < src.length && src[cursor] === ' ') cursor++;
      let indexNodes: MathNode[] | undefined;
      if (src[cursor] === '[') {
        const idxGroup = readBalancedGroup(src, cursor, '[', ']');
        if (idxGroup) {
          indexNodes = parseMathAst(idxGroup.content);
          cursor = idxGroup.nextIdx;
          while (cursor < src.length && src[cursor] === ' ') cursor++;
        }
      }
      const bodyGroup = readBalancedGroup(src, cursor);
      if (bodyGroup) {
        nodes.push({
          type: 'sqrt',
          ...(indexNodes ? { index: indexNodes } : {}),
          body: parseMathAst(bodyGroup.content),
        });
        i = bodyGroup.nextIdx;
        continue;
      }
    }

    // Superscript ^ and subscript _
    if ((ch === '^' || ch === '_') && nodes.length > 0) {
      const prevNode = nodes.pop()!;
      let base: MathNode[];
      if (prevNode.type === 'text' && prevNode.value.length > 1) {
        const lastChar = prevNode.value.slice(-1);
        const prefix = prevNode.value.slice(0, -1);
        nodes.push({ type: 'text', value: prefix });
        base = [{ type: 'text', value: lastChar }];
      } else {
        base = prevNode.type === 'group' ? prevNode.children : [prevNode];
      }
      const atom = readAtom(src, i + 1);
      const parsedArg = parseMathAst(atom.raw);
      if (ch === '^') {
        nodes.push({ type: 'sup', base, exp: parsedArg });
      } else {
        nodes.push({ type: 'sub', base, sub: parsedArg });
      }
      i = atom.nextIdx;
      continue;
    }

    // Parenthesized / braced group
    if (ch === '{') {
      const grp = readBalancedGroup(src, i);
      if (grp) {
        nodes.push({ type: 'group', children: parseMathAst(grp.content) });
        i = grp.nextIdx;
        continue;
      }
    }

    // Strip any unrecognized leftover TeX backslash commands cleanly
    if (ch === '\\') {
      const rest = src.slice(i);
      const cmdMatch = rest.match(/^\\([a-zA-Z]+)/);
      if (cmdMatch) {
        pushText(nodes, cmdMatch[1]);
        i += cmdMatch[0].length;
        continue;
      }
      i++;
      continue;
    }

    pushText(nodes, ch);
    i++;
  }

  return nodes;
}

function astToPlainText(nodes: MathNode[]): string {
  let out = '';
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out += node.value;
        break;
      case 'group':
        out += astToPlainText(node.children);
        break;
      case 'frac': {
        const numText = astToPlainText(node.num).trim();
        const denText = astToPlainText(node.den).trim();
        const needsNumParen = /[+\-\s]/.test(numText) && !(numText.startsWith('(') && numText.endsWith(')'));
        const needsDenParen = /[+\-\s*/×÷]/.test(denText) && !(denText.startsWith('(') && denText.endsWith(')'));
        const nStr = needsNumParen ? `(${numText})` : numText;
        const dStr = needsDenParen ? `(${denText})` : denText;
        out += `${nStr}/${dStr}`;
        break;
      }
      case 'sqrt': {
        const bodyText = astToPlainText(node.body).trim();
        const idxText = node.index ? astToPlainText(node.index).trim() : '';
        const prefix = idxText ? `${toUnicodeScript(idxText, SUPERSCRIPT_MAP) ?? `${idxText}`}` : '';
        out += bodyText.length <= 2 && !/[+\-\s]/.test(bodyText)
          ? `${prefix}√${bodyText}`
          : `${prefix}√(${bodyText})`;
        break;
      }
      case 'sup': {
        const baseText = astToPlainText(node.base);
        const expText = astToPlainText(node.exp);
        const sup = toUnicodeScript(expText, SUPERSCRIPT_MAP);
        out += sup !== null ? `${baseText}${sup}` : `${baseText}^(${expText})`;
        break;
      }
      case 'sub': {
        const baseText = astToPlainText(node.base);
        const subText = astToPlainText(node.sub);
        const sub = toUnicodeScript(subText, SUBSCRIPT_MAP);
        out += sub !== null ? `${baseText}${sub}` : `${baseText}_${subText}`;
        break;
      }
    }
  }
  return out.replace(/[ \t]+/g, ' ');
}

export function formatReadableMathText(raw: string): string {
  const lines = splitMathLines(raw);
  if (lines.length === 0) return '';
  return lines.map((line) => astToPlainText(parseMathAst(line)).trim()).join('\n');
}
