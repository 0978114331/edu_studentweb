import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyFile,
  extractImageUrlFromTransfer,
  formatFileSize,
  normalizeDroppedOrPastedImageUrl,
} from './fileAttachments.ts';

test('classifyFile categorizes images, pdfs, code/text files, and rejects unsupported binaries', () => {
  assert.equal(classifyFile('diagram.png', 'image/png'), 'image');
  assert.equal(classifyFile('photo.jpg', 'image/jpeg'), 'image');
  assert.equal(classifyFile('notes.pdf', 'application/pdf'), 'pdf');
  assert.equal(classifyFile('main.cpp', ''), 'text');
  assert.equal(classifyFile('app.py', 'text/x-python'), 'text');
  assert.equal(classifyFile('archive.zip', 'application/zip'), null);
});

test('formatFileSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(1.5 * 1024 * 1024), '1.5 MB');
});

test('normalizeDroppedOrPastedImageUrl and extractImageUrlFromTransfer extract valid image links', () => {
  assert.equal(
    normalizeDroppedOrPastedImageUrl('<img src="https://cdn.example.com/pic.png?w=800" />'),
    'https://cdn.example.com/pic.png?w=800'
  );
  assert.equal(
    normalizeDroppedOrPastedImageUrl('https://drive.google.com/file/d/99XYZ/view?usp=sharing'),
    'https://drive.google.com/uc?export=view&id=99XYZ'
  );
  assert.equal(normalizeDroppedOrPastedImageUrl('javascript:alert(1)'), null);

  const mockHtmlPaste = {
    getData: (t: string) =>
      t === 'text/html' ? '<meta charset="utf-8"><img src="https://example.org/photo.webp">' : '',
  };
  assert.equal(
    extractImageUrlFromTransfer(mockHtmlPaste, { requireExplicitImageShapeForPlainText: true }),
    'https://example.org/photo.webp'
  );

  const mockNonImagePageLink = {
    getData: (t: string) => (t === 'text/plain' ? 'https://example.org/courses/math' : ''),
  };
  assert.equal(
    extractImageUrlFromTransfer(mockNonImagePageLink, { requireExplicitImageShapeForPlainText: true }),
    null
  );
  assert.equal(
    extractImageUrlFromTransfer({
      getData: (t: string) => (t === 'text/plain' ? 'https://example.org/diagram.jpg?v=2' : ''),
    }, { requireExplicitImageShapeForPlainText: true }),
    'https://example.org/diagram.jpg?v=2'
  );
});
