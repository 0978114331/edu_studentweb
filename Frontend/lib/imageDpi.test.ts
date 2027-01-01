import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDpiForPhysicalSize,
  embedDpiInDataUrl,
  injectJpegDpi,
  injectPngPhysChunk,
} from './imageDpi';

test('computeDpiForPhysicalSize yields exact physical DPI for 4x6 cm at 945px', () => {
  // 945 px / (4 cm / 2.54) = 600 DPI -> prints at exact 4.00 cm width
  const dpi = computeDpiForPhysicalSize(945, 4);
  assert.equal(dpi, 600);
  // 472 px for 4 cm -> 300 DPI
  assert.equal(computeDpiForPhysicalSize(472, 4), 300);
});

test('injectPngPhysChunk embeds valid pHYs chunk right after IHDR', () => {
  // Minimal synthetic PNG header + IHDR + IEND
  const png = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0,
    0x90, 0x77, 0x53, 0xde,
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82,
  ]);
  const out = injectPngPhysChunk(png, 600);
  assert.equal(out.length, png.length + 21);
  // Chunk type at byte 37 should be 'pHYs'
  const chunkType = String.fromCharCode(out[37], out[38], out[39], out[40]);
  assert.equal(chunkType, 'pHYs');
  const view = new DataView(out.buffer, out.byteOffset);
  const ppm = view.getUint32(41, false);
  // 600 / 0.0254 = 23622 pixels per meter
  assert.equal(ppm, 23622);
});

test('injectJpegDpi updates JFIF APP0 DPI density cleanly', () => {
  const jpeg = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00,
    0x01, 0x01, 0x00,
    0x00, 0x48, 0x00, 0x48,
    0x00, 0x00,
    0xff, 0xd9,
  ]);
  const patched = injectJpegDpi(jpeg, 300);
  assert.equal(patched[13], 1); // inches
  const xDpi = (patched[14] << 8) | patched[15];
  const yDpi = (patched[16] << 8) | patched[17];
  assert.equal(xDpi, 300);
  assert.equal(yDpi, 300);

  const dataUrl = `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`;
  const updatedUrl = embedDpiInDataUrl(dataUrl, 600);
  const decoded = Buffer.from(updatedUrl.split(',')[1], 'base64');
  assert.equal((decoded[14] << 8) | decoded[15], 600);
});
