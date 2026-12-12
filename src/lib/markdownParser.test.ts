import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanMathExpression, parseInlineMarkdown, parseMarkdownBlocks } from './markdownParser.ts';

test('parseMarkdownBlocks parses headings, lists, hr, and fenced code blocks', () => {
  const md = [
    '### ១. តើមុខវិជ្ជា IT រៀនអំពីអ្វី?',
    '',
    '* **ការបង្កើតកម្មវិធី:** HTML, CSS, JavaScript',
    '* **បណ្តាញកុំព្យូទ័រ:** Networking',
    '',
    '---',
    '',
    '```html',
    '<h1>Hello EDU</h1>',
    '```',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[1].type, 'list');
  assert.equal(blocks[2].type, 'hr');
  assert.deepEqual(blocks[3], {
    type: 'code',
    language: 'html',
    code: '<h1>Hello EDU</h1>',
    closed: true,
  });
});

test('parseMarkdownBlocks handles unclosed streaming code fences gracefully', () => {
  const blocks = parseMarkdownBlocks('```python\ndef greet():\n    return "hi"');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'code');
  if (blocks[0].type === 'code') {
    assert.equal(blocks[0].language, 'python');
    assert.equal(blocks[0].closed, false);
  }
});

test('parseInlineMarkdown parses bold, italic, inline code, links, and math expressions', () => {
  const segments = parseInlineMarkdown(
    'Use `cout` and **variables** with *caution* for $$\\text{Sunlight} \\rightarrow \\text{Glucose}$$'
  );
  assert.deepEqual(segments, [
    { type: 'text', value: 'Use ' },
    { type: 'code', value: 'cout' },
    { type: 'text', value: ' and ' },
    { type: 'bold', value: 'variables' },
    { type: 'text', value: ' with ' },
    { type: 'italic', value: 'caution' },
    { type: 'text', value: ' for ' },
    { type: 'math', value: 'Sunlight → Glucose' },
  ]);
});

test('cleanMathExpression strips LaTeX wrappers cleanly', () => {
  assert.equal(
    cleanMathExpression('\\text{Water} + \\text{CO}_2 \\rightarrow \\text{Glucose}'),
    'Water + CO_2 → Glucose'
  );
});

test('parseInlineMarkdown auto-links bare URLs and keeps markdown links clickable', () => {
  const segments = parseInlineMarkdown(
    'Open https://maps.google.com/?q=Phnom+Penh, or visit [EDU](https://edu.example.com).'
  );
  assert.deepEqual(segments, [
    { type: 'text', value: 'Open ' },
    { type: 'link', label: 'https://maps.google.com/?q=Phnom+Penh', url: 'https://maps.google.com/?q=Phnom+Penh' },
    { type: 'text', value: ', or visit ' },
    { type: 'link', label: 'EDU', url: 'https://edu.example.com' },
    { type: 'text', value: '.' },
  ]);
});
