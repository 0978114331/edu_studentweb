import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createVoiceSessionId,
  removeVoiceHistoryMeta,
  sortVoiceHistoryNewestFirst,
  upsertVoiceHistoryMeta,
  type VoiceRecordingMeta,
} from './voiceHistoryStore';

function makeMeta(overrides: Partial<VoiceRecordingMeta>): VoiceRecordingMeta {
  return {
    id: overrides.id ?? 'rec-1',
    userId: overrides.userId ?? 'guest',
    docTitle: overrides.docTitle ?? 'Weekly Sync',
    participants: overrides.participants ?? '',
    timestampLabel: overrides.timestampLabel ?? '2026-12-17 10:00:00',
    voiceLang: overrides.voiceLang ?? 'en-US',
    transcript: overrides.transcript ?? 'Sample transcript',
    reportMarkdown: overrides.reportMarkdown ?? '',
    audioDurationSeconds: overrides.audioDurationSeconds ?? 12,
    hasAudio: overrides.hasAudio ?? true,
    createdAt: overrides.createdAt ?? '2026-12-17T02:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-17T02:00:00.000Z',
  };
}

test('createVoiceSessionId produces unique rec-* identifiers', () => {
  const a = createVoiceSessionId();
  const b = createVoiceSessionId();
  assert.match(a, /^rec-/);
  assert.notEqual(a, b);
});

test('upsertVoiceHistoryMeta updates existing session in place and sorts newest first', () => {
  const older = makeMeta({ id: 'rec-old', updatedAt: '2026-12-17T01:00:00.000Z', docTitle: 'Old' });
  const newer = makeMeta({ id: 'rec-new', updatedAt: '2026-12-17T02:00:00.000Z', docTitle: 'New' });
  const list = sortVoiceHistoryNewestFirst([older, newer]);
  assert.equal(list[0].id, 'rec-new');

  // Continue & update the older session -> moves cleanly to top without duplicating ID
  const updatedOlder = makeMeta({
    id: 'rec-old',
    updatedAt: '2026-12-17T03:00:00.000Z',
    docTitle: 'Old Continued',
    transcript: 'Extended text',
  });
  const next = upsertVoiceHistoryMeta(list, updatedOlder);
  assert.equal(next.length, 2);
  assert.equal(next[0].id, 'rec-old');
  assert.equal(next[0].transcript, 'Extended text');
});

test('removeVoiceHistoryMeta removes only targeted recording ID', () => {
  const a = makeMeta({ id: 'rec-a' });
  const b = makeMeta({ id: 'rec-b' });
  const next = removeVoiceHistoryMeta([a, b], 'rec-a');
  assert.equal(next.length, 1);
  assert.equal(next[0].id, 'rec-b');
});
