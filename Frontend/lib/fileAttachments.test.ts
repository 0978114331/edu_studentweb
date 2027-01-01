import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFile, formatFileSize } from './fileAttachments.ts';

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
