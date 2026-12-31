import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RAW_UPLOAD_BYTES,
  MAX_VOICE_FILE_BYTES,
  TARGET_VOICE_SAMPLE_RATE,
  computeChunkSampleRanges,
  downsampleToMono16k,
  encodeMonoPcmWav,
  normalizeQuietAudioSamples,
} from './audioChunker';

test('audio limits allow up to 60 MB long meetings while chunking under 3.2 MB', () => {
  assert.equal(MAX_VOICE_FILE_BYTES, 60 * 1024 * 1024);
  assert.ok(MAX_RAW_UPLOAD_BYTES <= 3.5 * 1024 * 1024);
  assert.equal(TARGET_VOICE_SAMPLE_RATE, 16000);
});

test('computeChunkSampleRanges splits 200 seconds at 16kHz into 3 chunks of <= 90s', () => {
  const ranges = computeChunkSampleRanges(200 * 16000, 16000, 90);
  assert.equal(ranges.length, 3);
  assert.deepEqual(ranges[0], { startSample: 0, endSample: 90 * 16000 });
  assert.deepEqual(ranges[1], { startSample: 90 * 16000, endSample: 180 * 16000 });
  assert.deepEqual(ranges[2], { startSample: 180 * 16000, endSample: 200 * 16000 });
});

test('downsampleToMono16k averages stereo channels and resamples cleanly', () => {
  const left = new Float32Array(48000).fill(0.5);
  const right = new Float32Array(48000).fill(-0.1);
  const resampled = downsampleToMono16k([left, right], 48000, 16000);
  assert.equal(resampled.length, 16000);
  // Average is 0.2 -> 0.2 * 32767 ~= 6553
  assert.ok(Math.abs(resampled[0] - 6553) <= 2);
});

test('encodeMonoPcmWav emits a valid RIFF/WAVE PCM16 header and payload size', () => {
  const samples = new Int16Array([0, 1000, -1000, 32767]);
  const wav = encodeMonoPcmWav(samples, 16000);
  assert.equal(wav.length, 44 + samples.length * 2);
  const headerText = String.fromCharCode(wav[0], wav[1], wav[2], wav[3]);
  const waveText = String.fromCharCode(wav[8], wav[9], wav[10], wav[11]);
  assert.equal(headerText, 'RIFF');
  assert.equal(waveText, 'WAVE');
});

test('normalizeQuietAudioSamples amplifies faint distant voice without clipping and skips digital silence', () => {
  const faint = new Int16Array([0, 1200, -1500, 3000, -4000]);
  const boosted = normalizeQuietAudioSamples(faint);
  assert.equal(boosted[0], 0);
  assert.ok(Math.abs(boosted[4]) >= 22000 && Math.abs(boosted[4]) <= 32767);

  const silence = new Int16Array([0, 10, -12, 5]);
  const keptSilence = normalizeQuietAudioSamples(silence);
  assert.deepEqual(Array.from(keptSilence), Array.from(silence));
});
