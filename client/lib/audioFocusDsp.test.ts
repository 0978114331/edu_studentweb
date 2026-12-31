import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendLiveTranscriptSegment,
  downsampleFloat32ToInt16Pcm16k,
  int16ArrayToBase64,
  PrimarySpeakerFocusProcessor,
} from './audioFocusDsp';

function makeSineWave(freqHz: number, amplitude: number, sampleRate: number, length: number): Float32Array {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    buf[i] = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude;
  }
  return buf;
}

test('PrimarySpeakerFocusProcessor attenuates low-frequency 60Hz hum while passing speech band', () => {
  const sampleRate = 48000;
  const dsp = new PrimarySpeakerFocusProcessor(sampleRate, 95);

  const hum60Hz = makeSineWave(60, 0.25, sampleRate, 4096);
  const humOut = dsp.processFrame(hum60Hz);

  const dspVoice = new PrimarySpeakerFocusProcessor(sampleRate, 95);
  const voice600Hz = makeSineWave(600, 0.25, sampleRate, 4096);
  const voiceOut = dspVoice.processFrame(voice600Hz);

  assert.ok(humOut.outputRms < voiceOut.outputRms, '60Hz rumble should be attenuated compared to 600Hz voice');
});

test('PrimarySpeakerFocusProcessor locks onto loud foreground speaker and suppresses faint side-chatter', () => {
  const sampleRate = 48000;
  const dsp = new PrimarySpeakerFocusProcessor(sampleRate, 95);

  // Feed dominant speaker voice (~0.30 amplitude at 400Hz)
  const primaryVoice = makeSineWave(400, 0.3, sampleRate, 2048);
  const primaryRes = dsp.processFrame(primaryVoice);
  assert.equal(primaryRes.isPrimarySpeech, true);
  assert.ok(primaryRes.appliedGain >= 0.5);

  // Now feed faint background speaker (~0.015 amplitude) well below primary level
  const faintBackground = makeSineWave(350, 0.015, sampleRate, 2048);
  const bgRes = dsp.processFrame(faintBackground);
  assert.equal(bgRes.isPrimarySpeech, false);
  assert.ok(bgRes.appliedGain < 0.75, 'Background chatter should be suppressed by downward expander');
  assert.ok(bgRes.outputRms < primaryRes.outputRms * 0.25);
});

test('PrimarySpeakerFocusProcessor soft-limits loud peaks to prevent clipping', () => {
  const dsp = new PrimarySpeakerFocusProcessor(48000, 95);
  const loud = makeSineWave(500, 1.5, 48000, 2048);
  const res = dsp.processFrame(loud);
  let maxAbs = 0;
  for (let i = 0; i < res.samples.length; i += 1) {
    maxAbs = Math.max(maxAbs, Math.abs(res.samples[i]));
  }
  assert.ok(maxAbs <= 1.0, `Expected soft-limited peak <= 1.0, got ${maxAbs}`);
});

test('downsampleFloat32ToInt16Pcm16k and int16ArrayToBase64 convert 48kHz audio cleanly to 16kHz PCM16', () => {
  const src = makeSineWave(440, 0.5, 48000, 4800); // 100ms @ 48kHz
  const pcm16 = downsampleFloat32ToInt16Pcm16k(src, 48000, 16000);
  assert.equal(pcm16.length, 1600); // 100ms @ 16kHz
  const b64 = int16ArrayToBase64(pcm16);
  const decoded = Buffer.from(b64, 'base64');
  assert.equal(decoded.byteLength, 3200);
});

test('appendLiveTranscriptSegment merges English words and Khmer segments cleanly', () => {
  assert.equal(appendLiveTranscriptSegment('', '  សួស្តី  '), 'សួស្តី');
  assert.equal(
    appendLiveTranscriptSegment('Good morning', 'everyone', { isDelta: true }),
    'Good morning everyone'
  );
  assert.equal(
    appendLiveTranscriptSegment('សួស្តី', 'បងប្អូន', { isDelta: false }),
    'សួស្តី បងប្អូន'
  );
  assert.equal(
    appendLiveTranscriptSegment('សួ', 'ស្តី', { isDelta: true }),
    'សួស្តី'
  );
});
