import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPdfFromJpegPages,
  formatInlineForPlainLine,
  parsePresentationSlides,
} from './pdfExport.ts';

test('formatInlineForPlainLine strips LaTeX delimiters and formats readable math operations cleanly', () => {
  const rendered = formatInlineForPlainLine(
    'Solve **Step 1**: $x = \\frac{15 - 5}{2} = 5$ and $\\sqrt{x^2 + 1} \\implies y_1 \\geq 0$'
  );
  assert.ok(!rendered.includes('$'));
  assert.ok(!rendered.includes('\\frac'));
  assert.ok(!rendered.includes('\\sqrt'));
  assert.ok(rendered.includes('(15 - 5)/2'));
  assert.ok(rendered.includes('√(x² + 1)'));
});

test('parsePresentationSlides extracts numbered slides, bullets, and speaker notes', () => {
  const md = [
    '## Slide 1: Introduction to AI',
    '- AI transforms learning',
    '- Supports personalized tutoring',
    '**Speaker Notes:** Welcome the class warmly.',
    '',
    '## Slide 2: Real Applications',
    '- Math step-by-step solving',
    '- Language translation',
    'Notes: Give 2 quick examples.',
  ].join('\n');

  const slides = parsePresentationSlides(md);
  assert.equal(slides.length, 2);
  assert.equal(slides[0].slideNumber, 1);
  assert.equal(slides[0].title, 'Introduction to AI');
  assert.deepEqual(slides[0].bullets, ['AI transforms learning', 'Supports personalized tutoring']);
  assert.equal(slides[0].speakerNotes, 'Welcome the class warmly.');

  assert.equal(slides[1].slideNumber, 2);
  assert.equal(slides[1].title, 'Real Applications');
  assert.equal(slides[1].speakerNotes, 'Give 2 quick examples.');
});

test('buildPdfFromJpegPages generates valid %PDF-1.4 structure with xref and EOF', () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const pdf = buildPdfFromJpegPages([
    { jpegBytes: fakeJpeg, widthPx: 1600, heightPx: 900 },
    { jpegBytes: fakeJpeg, widthPx: 1600, heightPx: 900 },
  ]);

  const text = new TextDecoder('latin1').decode(pdf);
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.includes('/Count 2'));
  assert.ok(text.includes('/Filter /DCTDecode'));
  assert.ok(text.includes('xref\n0 9\n'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
});
