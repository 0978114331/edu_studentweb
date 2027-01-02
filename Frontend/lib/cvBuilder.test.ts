import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyCvData,
  createSampleCvData,
  moveCvEntry,
  normalizeCvData,
  parseCvDraftFromJson,
  parseCvSkills,
  sanitizeHexColor,
  serializeCvDraft,
} from './cvBuilder';

test('parseCvSkills trims, filters empties, and deduplicates case-insensitively', () => {
  const skills = parseCvSkills(' Figma, React, figma , , TypeScript , Design Systems ');
  assert.deepEqual(skills, ['Figma', 'React', 'TypeScript', 'Design Systems']);
});

test('moveCvEntry reorders experience/education/projects cleanly without mutating original array', () => {
  const original = [
    { id: '1', name: 'First' },
    { id: '2', name: 'Second' },
    { id: '3', name: 'Third' },
  ];
  const movedDown = moveCvEntry(original, 0, 'down');
  assert.deepEqual(
    movedDown.map((i) => i.id),
    ['2', '1', '3']
  );
  const movedUp = moveCvEntry(movedDown, 2, 'up');
  assert.deepEqual(
    movedUp.map((i) => i.id),
    ['2', '3', '1']
  );
  assert.deepEqual(moveCvEntry(original, 0, 'up'), original);
  assert.deepEqual(moveCvEntry(original, 2, 'down'), original);
  assert.deepEqual(
    original.map((i) => i.id),
    ['1', '2', '3']
  );
});

test('serializeCvDraft and parseCvDraftFromJson round-trip full CV drafts and sanitize invalid options', () => {
  const sample = createSampleCvData('en');
  const raw = serializeCvDraft({
    data: sample,
    photoUrl: 'data:image/png;base64,AAA=',
    template: 'sidebar',
    accent: '#0e7490',
    font: 'georgia',
    fontSize: 12,
  });

  const restored = parseCvDraftFromJson(raw);
  assert.ok(restored);
  assert.equal(restored.data.name, sample.name);
  assert.equal(restored.data.languages.length, 2);
  assert.equal(restored.photoUrl, 'data:image/png;base64,AAA=');
  assert.equal(restored.template, 'sidebar');
  assert.equal(restored.accent, '#0e7490');
  assert.equal(restored.font, 'georgia');
  assert.equal(restored.fontSize, 12);
});

test('parseCvDraftFromJson gracefully migrates raw CVData JSON, clamps fontSize, and rejects non-image photoUrl', () => {
  const raw = JSON.stringify({
    name: 'Dara Sok',
    title: 'Software Engineer',
    skills: 'Go, React',
    template: 'unknown-tpl',
    accent: 'javascript:alert(1)',
    fontSize: 99,
    photoUrl: 'https://evil.example.com/tracker.png',
  });
  const parsed = parseCvDraftFromJson(raw);
  assert.ok(parsed);
  assert.equal(parsed.data.name, 'Dara Sok');
  assert.equal(parsed.template, 'modern');
  assert.equal(parsed.accent, sanitizeHexColor('bad'));
  assert.equal(parsed.fontSize, 13);
  assert.equal(parsed.photoUrl, null);
});

test('createEmptyCvData and normalizeCvData produce clean empty CV models', () => {
  const empty = createEmptyCvData();
  assert.equal(empty.name, '');
  assert.equal(empty.experience.length, 0);
  assert.equal(empty.education.length, 0);
  assert.equal(empty.projects.length, 0);
  assert.equal(empty.languages.length, 0);

  const normalized = normalizeCvData({ experience: [null, { role: 'Intern' }] });
  assert.equal(normalized.experience.length, 1);
  assert.equal(normalized.experience[0].role, 'Intern');
  assert.equal(normalized.experience[0].id, 'exp-1');
});
