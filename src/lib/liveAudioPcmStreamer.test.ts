import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLiveWavChunkFromFrames, computeFloat32Rms } from './liveAudioPcmStreamer';

test('computeFloat32Rms returns 0 for silence and positive RMS for speech waveform', () => {
  const silence = new Float32Array(1024).fill(0);
  assert.equal(computeFloat32Rms(silence), 0);

  const tone = new Float32Array(1024);
  for (let i = 0; i < tone.length; i += 1) {
    tone[i] = i % 2 === 0 ? 0.2 : -0.2;
  }
  assert.ok(Math.abs(computeFloat32Rms(tone) - 0.2) < 0.001);
});

test('buildLiveWavChunkFromFrames skips silent or too-short segments and encodes valid WAV for speech', async () => {
  const sampleRate = 16000;
  const silentFrame = new Float32Array(sampleRate).fill(0.0005);
  assert.equal(
    buildLiveWavChunkFromFrames({ frames: [silentFrame], sampleRate }),
    null
  );

  const tooShort = new Float32Array(1000).fill(0.2);
  assert.equal(
    buildLiveWavChunkFromFrames({ frames: [tooShort], sampleRate }),
    null
  );

  const speechA = new Float32Array(8000);
  const speechB = new Float32Array(8000);
  for (let i = 0; i < 8000; i += 1) {
    speechA[i] = Math.sin((2 * Math.PI * 300 * i) / sampleRate) * 0.25;
    speechB[i] = Math.sin((2 * Math.PI * 350 * i) / sampleRate) * 0.25;
  }

  const res = buildLiveWavChunkFromFrames({
    frames: [speechA, speechB],
    sampleRate,
  });
  assert.ok(res !== null);
  assert.equal(res.blob.type, 'audio/wav');
  assert.ok(res.durationSec >= 0.95);
  const bytes = new Uint8Array(await res.blob.arrayBuffer());
  assert.equal(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), 'RIFF');
  assert.equal(String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]), 'WAVE');
});
