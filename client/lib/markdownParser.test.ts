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

test('parseMarkdownBlocks parses display math blocks and normalizes fenced math/latex blocks', () => {
  const md = [
    '$$\\frac{dy}{dx} = 2x^2 - x + 1$$',
    '',
    '\\[',
    'y = \\int (2x^2 - x + 1)\\,dx = \\frac{2}{3}x^3 - \\frac{1}{2}x^2 + x + C',
    '\\]',
    '',
    '```latex',
    'y = \\ln|x| + C',
    '```',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks.length, 3);
  assert.deepEqual(blocks[0], { type: 'math', tex: '\\frac{dy}{dx} = 2x^2 - x + 1' });
  assert.deepEqual(blocks[1], {
    type: 'math',
    tex: 'y = \\int (2x^2 - x + 1)\\,dx = \\frac{2}{3}x^3 - \\frac{1}{2}x^2 + x + C',
  });
  assert.deepEqual(blocks[2], { type: 'math', tex: 'y = \\ln|x| + C' });
});

test('parseMarkdownBlocks parses markdown tables cleanly', () => {
  const md = [
    '| Step | Expression |',
    '| --- | --- |',
    '| 1 | $y = x^2$ |',
  ].join('\n');
  const blocks = parseMarkdownBlocks(md);
  assert.deepEqual(blocks, [
    {
      type: 'table',
      headers: ['Step', 'Expression'],
      rows: [['1', '$y = x^2$']],
    },
  ]);
});

test('parseInlineMarkdown parses bold, italic, inline code, links, and raw LaTeX math expressions', () => {
  const segments = parseInlineMarkdown(
    'Use `cout` and **variables** with *caution* for $$\\text{Sunlight} \\rightarrow \\text{Glucose}$$ and \\(y\' = 2x\\)'
  );
  assert.deepEqual(segments, [
    { type: 'text', value: 'Use ' },
    { type: 'code', value: 'cout' },
    { type: 'text', value: ' and ' },
    { type: 'bold', value: 'variables' },
    { type: 'text', value: ' with ' },
    { type: 'italic', value: 'caution' },
    { type: 'text', value: ' for ' },
    { type: 'math', value: '\\text{Sunlight} \\rightarrow \\text{Glucose}' },
    { type: 'text', value: ' and ' },
    { type: 'math', value: "y' = 2x" },
  ]);
});

test('parseInlineMarkdown does not mistake currency amounts for inline math while allowing spaced inline math', () => {
  const segments = parseInlineMarkdown('It costs $5 or $10 USD, while $x = 5$ and $ \\frac{2}{3} $ are math.');
  assert.deepEqual(segments, [
    { type: 'text', value: 'It costs $5 or $10 USD, while ' },
    { type: 'math', value: 'x = 5' },
    { type: 'text', value: ' and ' },
    { type: 'math', value: '\\frac{2}{3}' },
    { type: 'text', value: ' are math.' },
  ]);
});

test('parseMarkdownBlocks promotes bare LaTeX equation lines to display math blocks', () => {
  const blocks = parseMarkdownBlocks('ជំហានទី ១\n\nx = \\frac{15 - 5}{2} = 5');
  assert.equal(blocks[1]?.type, 'math');
});

test('cleanMathExpression strips LaTeX wrappers cleanly', () => {
  assert.equal(
    cleanMathExpression('\\text{Water} + \\text{CO}_2 \\rightarrow \\text{Glucose}'),
    'Water + CO₂ → Glucose'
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
