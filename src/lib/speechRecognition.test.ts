import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAudioMimeType } from './speechRecognition';

test('normalizeAudioMimeType cleans codec parameters and iOS Safari video/mp4 or m4a containers', () => {
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('video/mp4'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/x-m4a'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/mp3'), 'audio/mpeg');
  assert.equal(normalizeAudioMimeType(''), 'audio/webm');
});
