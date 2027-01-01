import test from 'node:test';
import assert from 'node:assert/strict';
import { isMobileSpeechDevice, normalizeAudioMimeType } from './speechRecognition';

test('normalizeAudioMimeType cleans codec parameters and iOS Safari video/mp4 or m4a containers', () => {
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('video/mp4'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/x-m4a'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/mp3'), 'audio/mpeg');
  assert.equal(normalizeAudioMimeType(''), 'audio/webm');
});

test('isMobileSpeechDevice detects iPhone, iPad, and Android browsers while excluding desktop', () => {
  assert.equal(
    isMobileSpeechDevice(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      5
    ),
    true
  );
  assert.equal(
    isMobileSpeechDevice(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
      5
    ),
    true
  );
  assert.equal(
    isMobileSpeechDevice(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
      5
    ),
    true
  );
  assert.equal(
    isMobileSpeechDevice(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      0
    ),
    false
  );
  assert.equal(
    isMobileSpeechDevice(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      0
    ),
    false
  );
});
