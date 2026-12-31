import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDocxDocumentXml,
  buildDocxPackageBytes,
  buildWordHtmlDocument,
  markdownToWordBodyHtml,
} from './wordExport.ts';

test('markdownToWordBodyHtml converts headings, bullets, bold, and escapes dangerous HTML', () => {
  const html = markdownToWordBodyHtml(
    [
      '### Executive Summary',
      'Meeting covered **Q4 Targets** and <script>alert(1)</script>.',
      '- Finalize budget',
      '- Launch campus portal',
      '1. Follow up Friday',
    ].join('\n')
  );

  assert.match(html, /<h3[^>]*>Executive Summary<\/h3>/);
  assert.match(html, /<strong>Q4 Targets<\/strong>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<ul[^>]*>[\s\S]*Finalize budget[\s\S]*<\/ul>/);
  assert.match(html, /<ol[^>]*>[\s\S]*Follow up Friday[\s\S]*<\/ol>/);
});

test('buildWordHtmlDocument wraps document with Word namespaces and Khmer-compatible fonts', () => {
  const doc = buildWordHtmlDocument({
    title: 'កំណត់ហេតុប្រជុំប្រចាំខែ',
    subtitle: 'EDU AI Voice Report',
    contentMarkdown: '### Key Points\n- Point A',
    generatedAt: 'Dec 14, 2026',
  });

  assert.match(doc, /urn:schemas-microsoft-com:office:word/);
  assert.match(doc, /Noto Sans Khmer/);
  assert.match(doc, /កំណត់ហេតុប្រជុំប្រចាំខែ/);
  assert.match(doc, /Dec 14, 2026/);
});

test('buildWordHtmlDocument defaults to full date and time timestamp when generatedAt is omitted', () => {
  const doc = buildWordHtmlDocument({
    title: 'Voice Summary',
    contentMarkdown: '- Item 1',
  });
  assert.match(doc, /Date:\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}/);
});

test('buildDocxDocumentXml formats A4 page geometry, Khmer fonts, headings, and lists cleanly', () => {
  const xml = buildDocxDocumentXml({
    title: 'កំណត់ហេតុប្រជុំប្រចាំសប្តាហ៍',
    subtitle: 'AI Voice Assistant',
    generatedAt: '2026-12-17 10:00:00',
    contentMarkdown: '### Key Discussion Points\n- Finalize budget\n- **Launch** module',
  });

  assert.match(xml, /w:pgSz w:w="11906" w:h="16838"/);
  assert.match(xml, /Noto Sans Khmer/);
  assert.match(xml, /កំណត់ហេតុប្រជុំប្រចាំសប្តាហ៍/);
  assert.match(xml, /Finalize budget/);
});

test('buildDocxPackageBytes outputs valid PK ZIP package containing OOXML document parts', () => {
  const bytes = buildDocxPackageBytes({
    title: 'Meeting Minutes',
    contentMarkdown: '### Action Items\n1. Send report',
  });

  // ZIP local file header signature: PK\x03\x04
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  const asciiText = new TextDecoder().decode(bytes);
  assert.match(asciiText, /\[Content_Types\]\.xml/);
  assert.match(asciiText, /word\/document\.xml/);
  assert.match(asciiText, /word\/styles\.xml/);
  assert.match(asciiText, /Send report/);
});
