import { Fragment, useEffect, useRef } from 'react';
import katex from 'katex';
import CodeBlock from '@/components/CodeBlock';
import {
  cleanMathExpression,
  parseInlineMarkdown,
  parseMarkdownBlocks,
  type InlineSegment,
} from '@/lib/markdownParser';

function KatexMath({
  tex,
  displayMode = false,
}: {
  tex: string;
  displayMode?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      katex.render(tex, el, {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      el.textContent = cleanMathExpression(tex);
    }
  }, [tex, displayMode]);

  return (
    <span
      ref={ref}
      className={
        displayMode
          ? 'block w-full text-center text-slate-900 dark:text-slate-100'
          : 'inline-block align-middle text-slate-900 dark:text-slate-100'
      }
    />
  );
}

function renderInline(text: string) {
  const segments: InlineSegment[] = parseInlineMarkdown(text);
  return segments.map((seg, idx) => {
    switch (seg.type) {
      case 'bold':
        return (
          <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
            {seg.value}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic text-slate-700 dark:text-slate-300">
            {seg.value}
          </em>
        );
      case 'code':
        return (
          <code
            key={idx}
            className="rounded-md bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[0.85em] text-brand-700 dark:text-brand-300 break-words"
          >
            {seg.value}
          </code>
        );
      case 'math':
        return (
          <span
            key={idx}
            className="edu-math-inline inline-flex items-center max-w-full overflow-x-auto align-middle px-0.5 text-slate-900 dark:text-slate-100"
          >
            <KatexMath tex={seg.value} displayMode={false} />
          </span>
        );
      case 'link':
        return (
          <a
            key={idx}
            href={seg.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand-600 dark:text-brand-400 underline underline-offset-2 hover:text-brand-700 dark:hover:text-brand-300 break-words"
          >
            {seg.label}
          </a>
        );
      default:
        return <Fragment key={idx}>{seg.value}</Fragment>;
    }
  });
}

export default function FormattedMessage({ content }: { content: string }) {
  const blocks = parseMarkdownBlocks(content);

  return (
    <div className="w-full min-w-0 max-w-full overflow-hidden space-y-3 text-sm sm:text-[15px] leading-relaxed text-slate-700 dark:text-slate-200 [overflow-wrap:anywhere]">
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          const sizeClass =
            block.level === 1
              ? 'text-lg sm:text-xl font-bold text-slate-900 dark:text-white pt-1'
              : block.level === 2
                ? 'text-base sm:text-lg font-bold text-slate-900 dark:text-white pt-1'
                : 'text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white pt-1';

          return (
            <h3 key={idx} className={sizeClass}>
              {renderInline(block.text)}
            </h3>
          );
        }

        if (block.type === 'code') {
          return <CodeBlock key={idx} language={block.language} code={block.code} />;
        }

        if (block.type === 'math') {
          return (
            <div
              key={idx}
              className="edu-math-display my-2.5 w-full max-w-full overflow-x-auto rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-900/50 px-3 sm:px-4 py-2.5"
            >
              <KatexMath tex={block.tex} displayMode />
            </div>
          );
        }

        if (block.type === 'table') {
          return (
            <div
              key={idx}
              className="my-3 w-full max-w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60"
            >
              <table className="w-max min-w-full text-left text-xs sm:text-sm border-collapse">
                <thead className="bg-slate-100/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    {block.headers.map((h, hIdx) => (
                      <th
                        key={hIdx}
                        className="px-3 py-2 font-semibold text-slate-900 dark:text-white whitespace-nowrap"
                      >
                        {renderInline(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="px-3 py-2 text-slate-700 dark:text-slate-200">
                          {renderInline(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.type === 'hr') {
          return <hr key={idx} className="border-slate-200 dark:border-slate-800 my-3" />;
        }

        if (block.type === 'blockquote') {
          return (
            <div
              key={idx}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 px-3.5 sm:px-4 py-2.5 text-slate-600 dark:text-slate-300 max-w-full overflow-hidden"
            >
              <p className="whitespace-pre-line">{renderInline(block.text)}</p>
            </div>
          );
        }

        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag
              key={idx}
              className={`space-y-1.5 pl-5 min-w-0 max-w-full ${
                block.ordered ? 'list-decimal' : 'list-disc'
              } marker:text-brand-500`}
            >
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="pl-1 min-w-0">
                  {renderInline(item)}
                </li>
              ))}
            </ListTag>
          );
        }

        return (
          <p key={idx} className="whitespace-pre-line min-w-0 max-w-full">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
}
