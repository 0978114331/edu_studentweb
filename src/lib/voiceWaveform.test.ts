import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeVoiceWaveformLevels,
  createQuietWaveformLevels,
} from './voiceWaveform';

test('computeVoiceWaveformLevels settles to quiet baseline during silence/pause', () => {
  const silentTime = new Uint8Array(64).fill(128); // zero amplitude around 128
  const quietFreq = new Uint8Array(32).fill(2);

  const levels = Array.from({ length: 28 }, () => 72);
  let lastResult = computeVoiceWaveformLevels({
    timeDomainBytes: silentTime,
    frequencyBytes: quietFreq,
    prevLevels: levels,
  });
  assert.equal(lastResult.isSpeechActive, false);

  for (let frame = 0; frame < 10; frame += 1) {
    lastResult = computeVoiceWaveformLevels({
      timeDomainBytes: silentTime,
      frequencyBytes: quietFreq,
      prevLevels: lastResult.levels,
    });
  }

  assert.deepEqual(lastResult.levels, createQuietWaveformLevels(28));
});

test('computeVoiceWaveformLevels activates proportionally when speech resumes', () => {
  const activeTime = new Uint8Array(64);
  for (let i = 0; i < activeTime.length; i += 1) {
    activeTime[i] = i % 2 === 0 ? 172 : 84;
  }
  const activeFreq = new Uint8Array(32).fill(180);

  const res = computeVoiceWaveformLevels({
    timeDomainBytes: activeTime,
    frequencyBytes: activeFreq,
    prevLevels: createQuietWaveformLevels(28),
  });

  assert.equal(res.isSpeechActive, true);
  assert.ok(res.rms > 0.2);
  assert.ok(Math.max(...res.levels) > 40);
  // Center bar should be taller than outer quiet edge bar
  assert.ok(res.levels[14] > res.levels[0]);
});
