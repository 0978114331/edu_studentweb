import { Fragment } from 'react';
import CodeBlock from '@/components/CodeBlock';
import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
  type InlineSegment,
} from '@/lib/markdownParser';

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
            className="rounded-md bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[0.85em] text-brand-700 dark:text-brand-300"
          >
            {seg.value}
          </code>
        );
      case 'math':
        return (
          <span
            key={idx}
            className="inline-block rounded-md bg-brand-50 dark:bg-brand-950/50 px-2 py-0.5 font-mono text-[0.9em] text-brand-700 dark:text-brand-300"
          >
            {seg.value}
          </span>
        );
      case 'link':
        return (
          <a
            key={idx}
            href={seg.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand-600 dark:text-brand-400 underline underline-offset-2 hover:text-brand-700 dark:hover:text-brand-300"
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
    <div className="space-y-3 text-sm sm:text-[15px] leading-relaxed text-slate-700 dark:text-slate-200 break-words">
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

        if (block.type === 'hr') {
          return <hr key={idx} className="border-slate-200 dark:border-slate-800 my-3" />;
        }

        if (block.type === 'blockquote') {
          return (
            <div
              key={idx}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 px-4 py-2.5 text-slate-600 dark:text-slate-300"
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
              className={`space-y-1.5 pl-5 ${
                block.ordered ? 'list-decimal' : 'list-disc'
              } marker:text-brand-500`}
            >
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="pl-1">
                  {renderInline(item)}
                </li>
              ))}
            </ListTag>
          );
        }

        return (
          <p key={idx} className="whitespace-pre-line">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
}
