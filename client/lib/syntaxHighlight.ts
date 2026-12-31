export type SyntaxTokenType =
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'tag'
  | 'attr'
  | 'function'
  | 'operator'
  | 'plain';

export interface SyntaxToken {
  type: SyntaxTokenType;
  value: string;
}

const KEYWORDS = new Set([
  'abstract', 'as', 'async', 'await', 'bool', 'boolean', 'break', 'case', 'catch',
  'char', 'class', 'const', 'continue', 'cout', 'cin', 'def', 'default', 'delete',
  'do', 'double', 'elif', 'else', 'endl', 'enum', 'export', 'extends', 'false',
  'final', 'finally', 'float', 'for', 'from', 'function', 'if', 'implements',
  'import', 'in', 'include', 'int', 'interface', 'is', 'lambda', 'let', 'long',
  'namespace', 'new', 'None', 'null', 'or', 'and', 'not', 'pass', 'print',
  'private', 'protected', 'public', 'raise', 'return', 'SELECT', 'FROM', 'WHERE',
  'INSERT', 'INTO', 'VALUES', 'UPDATE', 'DELETE', 'CREATE', 'TABLE', 'ORDER', 'BY',
  'std', 'string', 'struct', 'switch', 'this', 'throw', 'true', 'True', 'False',
  'try', 'type', 'typedef', 'typeof', 'undefined', 'using', 'var', 'void', 'while',
  'with', 'yield',
]);

export function highlightLine(line: string, language: string): SyntaxToken[] {
  const lang = language.toLowerCase();
  if (!line) return [{ type: 'plain', value: '' }];

  const isHtmlLike = lang === 'html' || lang === 'htm' || lang === 'xml' || lang === 'svg';
  const tokens: SyntaxToken[] = [];
  let i = 0;

  const push = (type: SyntaxTokenType, value: string) => {
    if (!value) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === type) {
      prev.value += value;
    } else {
      tokens.push({ type, value });
    }
  };

  while (i < line.length) {
    // HTML comments
    if (isHtmlLike && line.startsWith('<!--', i)) {
      const end = line.indexOf('-->', i + 4);
      const slice = end === -1 ? line.slice(i) : line.slice(i, end + 3);
      push('comment', slice);
      i += slice.length;
      continue;
    }

    // C-style / JS line comment //
    if (!isHtmlLike && line.startsWith('//', i)) {
      push('comment', line.slice(i));
      break;
    }

    // Python / Shell comment # (not C++ #include)
    if (
      !isHtmlLike &&
      line[i] === '#' &&
      (lang === 'python' || lang === 'py' || lang === 'bash' || lang === 'sh' || lang === 'yaml')
    ) {
      push('comment', line.slice(i));
      break;
    }

    // C/C++ preprocessor directive (#include, #define)
    if (!isHtmlLike && line[i] === '#' && (lang === 'cpp' || lang === 'c' || lang === 'c++')) {
      const directiveMatch = line.slice(i).match(/^#[a-zA-Z_]+/);
      if (directiveMatch) {
        push('keyword', directiveMatch[0]);
        i += directiveMatch[0].length;
        continue;
      }
    }

    // HTML tag opening / closing (<div, </div, <!DOCTYPE)
    if (isHtmlLike && line[i] === '<') {
      const tagMatch = line.slice(i).match(/^<\/?[a-zA-Z0-9!-]+/);
      if (tagMatch) {
        push('tag', tagMatch[0]);
        i += tagMatch[0].length;
        continue;
      }
    }

    // Quoted strings ("...", '...', `...`)
    if (line[i] === '"' || line[i] === "'" || line[i] === '`') {
      const quote = line[i];
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      push('string', line.slice(i, j));
      i = j;
      continue;
    }

    // HTML attribute name before =
    if (isHtmlLike && /[a-zA-Z_-]/.test(line[i])) {
      const attrMatch = line.slice(i).match(/^[a-zA-Z_:][a-zA-Z0-9_:-]*(?=\s*=)/);
      if (attrMatch) {
        push('attr', attrMatch[0]);
        i += attrMatch[0].length;
        continue;
      }
    }

    // Numbers (hex or decimal)
    if (/[0-9]/.test(line[i]) && (i === 0 || !/[a-zA-Z_$]/.test(line[i - 1]))) {
      const numMatch = line.slice(i).match(/^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)/);
      if (numMatch) {
        push('number', numMatch[0]);
        i += numMatch[0].length;
        continue;
      }
    }

    // Identifiers / keywords / function calls
    if (/[a-zA-Z_$]/.test(line[i])) {
      const idMatch = line.slice(i).match(/^[a-zA-Z_$][a-zA-Z0-9_$]*/);
      if (idMatch) {
        const word = idMatch[0];
        const nextChar = line[i + word.length];
        if (KEYWORDS.has(word) || KEYWORDS.has(word.toUpperCase())) {
          push('keyword', word);
        } else if (nextChar === '(') {
          push('function', word);
        } else {
          push('plain', word);
        }
        i += word.length;
        continue;
      }
    }

    // CSS property names (e.g. background-color:)
    if (lang === 'css' && line[i] === ':') {
      push('operator', ':');
      i++;
      continue;
    }

    // Operators / punctuation
    if (/[=<>!+\-*/%&|^~?:;{}()[\],.]/.test(line[i])) {
      push('operator', line[i]);
      i++;
      continue;
    }

    push('plain', line[i]);
    i++;
  }

  return tokens;
}

export function isBrowserRunnableLanguage(language: string): 'html' | 'js' | 'css' | 'ai' {
  const lang = language.toLowerCase();
  if (lang === 'html' || lang === 'htm' || lang === 'svg') return 'html';
  if (lang === 'javascript' || lang === 'js') return 'js';
  if (lang === 'css') return 'css';
  return 'ai';
}
