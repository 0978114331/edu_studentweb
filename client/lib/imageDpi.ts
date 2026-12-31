/**
 * Embeds physical print resolution (DPI) metadata into PNG (`pHYs` chunk) and JPEG (JFIF APP0)
 * data URLs so photo labs and printers print exact physical ID sizes (e.g., 4x6 cm, 3x4 cm)
 * instead of stretching images to fill an entire page.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function computeDpiForPhysicalSize(
  pixelWidth: number,
  physicalWidthCm: number
): number {
  if (pixelWidth <= 0 || physicalWidthCm <= 0) return 300;
  const inches = physicalWidthCm / 2.54;
  return Math.max(72, Math.min(2400, Math.round(pixelWidth / inches)));
}

export function injectPngPhysChunk(pngBytes: Uint8Array, dpi: number): Uint8Array {
  // Validate PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    pngBytes.length < 33 ||
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    return pngBytes;
  }

  const pixelsPerMeter = Math.max(2835, Math.round(dpi / 0.0254));
  // Build pHYs chunk: length(4) + type(4) + data(9) + crc(4) = 21 bytes
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9, false); // payload length = 9 bytes
  chunk[4] = 0x70; // 'p'
  chunk[5] = 0x48; // 'H'
  chunk[6] = 0x59; // 'Y'
  chunk[7] = 0x73; // 's'
  view.setUint32(8, pixelsPerMeter, false);
  view.setUint32(12, pixelsPerMeter, false);
  chunk[16] = 1; // unit specifier: 1 = meter
  const crc = crc32(chunk.subarray(4, 17));
  view.setUint32(17, crc, false);

  // Strip any existing pHYs chunk and insert right after IHDR (starts at byte 8, length = 8 + 4+4+13+4 = 33)
  const parts: Uint8Array[] = [pngBytes.subarray(0, 8)];
  let pos = 8;
  let inserted = false;

  while (pos + 12 <= pngBytes.length) {
    const chunkView = new DataView(pngBytes.buffer, pngBytes.byteOffset + pos, 8);
    const len = chunkView.getUint32(0, false);
    const type = String.fromCharCode(
      pngBytes[pos + 4],
      pngBytes[pos + 5],
      pngBytes[pos + 6],
      pngBytes[pos + 7]
    );
    const totalChunkLen = 12 + len;
    if (pos + totalChunkLen > pngBytes.length) {
      parts.push(pngBytes.subarray(pos));
      break;
    }
    if (type !== 'pHYs') {
      parts.push(pngBytes.subarray(pos, pos + totalChunkLen));
      if (type === 'IHDR' && !inserted) {
        parts.push(chunk);
        inserted = true;
      }
    }
    pos += totalChunkLen;
  }

  const totalLen = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export function injectJpegDpi(jpegBytes: Uint8Array, dpi: number): Uint8Array {
  if (jpegBytes.length < 20 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return jpegBytes;
  }
  const safeDpi = Math.max(72, Math.min(2400, Math.round(dpi)));
  const out = new Uint8Array(jpegBytes);

  // Locate APP0 JFIF header (FF E0 <lenHi> <lenLo> 'J' 'F' 'I' 'F' 0x00)
  if (
    out[2] === 0xff &&
    out[3] === 0xe0 &&
    out[6] === 0x4a &&
    out[7] === 0x46 &&
    out[8] === 0x49 &&
    out[9] === 0x46 &&
    out[10] === 0x00
  ) {
    out[13] = 1; // units = dots per inch
    out[14] = (safeDpi >> 8) & 0xff;
    out[15] = safeDpi & 0xff;
    out[16] = (safeDpi >> 8) & 0xff;
    out[17] = safeDpi & 0xff;
    return out;
  }

  // Otherwise prepend a minimal JFIF APP0 segment right after SOI (FF D8)
  const app0 = new Uint8Array([
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00,
    0x01, 0x01, 0x01,
    (safeDpi >> 8) & 0xff, safeDpi & 0xff,
    (safeDpi >> 8) & 0xff, safeDpi & 0xff,
    0x00, 0x00,
  ]);
  const combined = new Uint8Array(2 + app0.length + (out.length - 2));
  combined[0] = 0xff;
  combined[1] = 0xd8;
  combined.set(app0, 2);
  combined.set(out.subarray(2), 2 + app0.length);
  return combined;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function embedDpiInDataUrl(dataUrl: string, dpi: number): string {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/i);
  if (!match) return dataUrl;
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const raw = base64ToBytes(match[2]);
  const patched = mime === 'image/png' ? injectPngPhysChunk(raw, dpi) : injectJpegDpi(raw, dpi);
  return `data:${mime};base64,${bytesToBase64(patched)}`;
}
