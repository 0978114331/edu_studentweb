import test from 'node:test';
import assert from 'node:assert/strict';
import { concatFloat32Arrays, encodeMonoWavBytes } from './audioStitcher';

test('concatFloat32Arrays preserves sample order across segments', () => {
  const a = new Float32Array([0.1, 0.2]);
  const b = new Float32Array([-0.3, 0.4, 0.5]);
  const out = concatFloat32Arrays([a, b]);
  assert.equal(out.length, 5);
  assert.ok(Math.abs(out[0] - 0.1) < 1e-5);
  assert.ok(Math.abs(out[2] - -0.3) < 1e-5);
  assert.ok(Math.abs(out[4] - 0.5) < 1e-5);
});

test('encodeMonoWavBytes writes valid RIFF WAVE PCM16 header and clamped payload', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1.5, -1.5]);
  const wav = encodeMonoWavBytes(samples, 16000);
  const ascii = String.fromCharCode(...wav.slice(0, 12));
  assert.equal(ascii, 'RIFF\x2e\x00\x00\x00WAVE');
  assert.equal(wav.byteLength, 44 + samples.length * 2);

  const view = new DataView(wav.buffer);
  assert.equal(view.getUint32(24, true), 16000); // sampleRate
  assert.equal(view.getInt16(44, true), 0);
  assert.equal(view.getInt16(50, true), 0x7fff); // clamped +1.5 -> +32767
  assert.equal(view.getInt16(52, true), -0x8000); // clamped -1.5 -> -32768
});
