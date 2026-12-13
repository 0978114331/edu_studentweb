import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dataUrlToBytes,
  sanitizeDownloadFilename,
  selectDownloadStrategy,
} from './downloadImage';

test('sanitizeDownloadFilename strips unsafe characters and normalizes extension', () => {
  assert.equal(sanitizeDownloadFilename('My Photo 4x6!.png', 'png'), 'My-Photo-4x6.png');
  assert.equal(sanitizeDownloadFilename('portrait-shot.jpg', 'jpeg'), 'portrait-shot.jpg');
  assert.equal(sanitizeDownloadFilename('   ', 'png'), 'edu-image.png');
});

test('dataUrlToBytes decodes base64 PNG data URLs cleanly into Uint8Array', () => {
  // 1x1 transparent PNG bytes encoded as base64
  const sampleBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const dataUrl = `data:image/png;base64,${sampleBase64}`;
  const parsed = dataUrlToBytes(dataUrl);
  assert.equal(parsed.mimeType, 'image/png');
  assert.ok(parsed.bytes instanceof Uint8Array);
  // PNG magic header: 0x89 0x50 0x4E 0x47
  assert.equal(parsed.bytes[0], 0x89);
  assert.equal(parsed.bytes[1], 0x50);
  assert.equal(parsed.bytes[2], 0x4e);
  assert.equal(parsed.bytes[3], 0x47);
});

test('selectDownloadStrategy picks share on iOS with file share support and blob-anchor otherwise', () => {
  assert.equal(
    selectDownloadStrategy({ hasShareFiles: true, isIosLike: true, isMobileLike: true }),
    'share'
  );
  assert.equal(
    selectDownloadStrategy({ hasShareFiles: false, isIosLike: true, isMobileLike: true }),
    'blob-anchor'
  );
  assert.equal(
    selectDownloadStrategy({ hasShareFiles: true, isIosLike: false, isMobileLike: false }),
    'blob-anchor'
  );
});
