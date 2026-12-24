import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  SERVER_HERO_IMAGE_MAX_BYTES,
  SERVER_HERO_VIDEO_MAX_BYTES,
  resolveSafeHeroMediaFilePath,
  validateAndStoreHeroMedia,
} from './mediaUpload';

test('validateAndStoreHeroMedia allows 15 MB MP4 (H.264) under 20 MB limit and rejects > 20 MB', async () => {
  const mp4Header = Buffer.alloc(64);
  mp4Header.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32], 0);
  mp4Header.write('avc1', 20, 'ascii');

  // Test 15 MB allocation to verify server allows > 10 MB up to 20 MB
  const valid15Mb = Buffer.concat([mp4Header, Buffer.alloc(15 * 1024 * 1024 - mp4Header.length)]);
  const okRes = await validateAndStoreHeroMedia({
    buffer: valid15Mb,
    fileName: 'hero-15mb.mp4',
    mimeType: 'video/mp4',
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.status, 200);
  assert.equal(okRes.mediaType, 'video');
  assert.ok(okRes.url?.startsWith('/api/hero-media/'));

  const fileName = okRes.url!.replace('/api/hero-media/', '');
  const diskPath = resolveSafeHeroMediaFilePath(fileName);
  assert.ok(diskPath && fs.existsSync(diskPath));
  if (diskPath) fs.unlinkSync(diskPath);

  const over20Mb = Buffer.concat([mp4Header, Buffer.alloc(SERVER_HERO_VIDEO_MAX_BYTES + 1024 - mp4Header.length)]);
  const failRes = await validateAndStoreHeroMedia({
    buffer: over20Mb,
    fileName: 'too-big.mp4',
    mimeType: 'video/mp4',
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.status, 413);
  assert.match(failRes.errorKm ?? '', /20 MB/);
});

test('validateAndStoreHeroMedia enforces 2 MB limit on images and rejects path traversal lookups', async () => {
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const bigImg = Buffer.concat([pngHeader, Buffer.alloc(SERVER_HERO_IMAGE_MAX_BYTES + 100)]);
  const failImg = await validateAndStoreHeroMedia({
    buffer: bigImg,
    fileName: 'oversize.png',
    mimeType: 'image/png',
    expectedKind: 'image',
  });
  assert.equal(failImg.ok, false);
  assert.equal(failImg.status, 400);
  assert.match(failImg.errorKm ?? '', /2 MB/);

  assert.equal(resolveSafeHeroMediaFilePath('../../etc/passwd'), null);
});
