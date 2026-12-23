import test from 'node:test';
import assert from 'node:assert/strict';
import { getCompactToolDisplay } from './toolCardVisuals.ts';

test('getCompactToolDisplay returns concise curated Khmer/English labels and matching icon tones', () => {
  const voice = getCompactToolDisplay(
    {
      slug: 'ai-voice-report',
      name: 'AI Voice Report Summarizer',
      description: '',
      category: 'Audio',
    },
    'km'
  );
  assert.equal(voice.title, 'របាយការណ៍សំឡេង');
  assert.ok(voice.tone.includes('sky'));

  const studio = getCompactToolDisplay(
    {
      slug: 'photo-studio',
      name: '4x6 AI Photo Studio',
      description: '',
      category: 'Photo',
    },
    'km'
  );
  assert.equal(studio.title, 'រូបថត 4x6 AI');
  assert.ok(studio.tone.includes('bg-blue-600'));

  const studioEn = getCompactToolDisplay(
    {
      slug: 'photo-studio',
      name: '4x6 AI Photo Studio',
      description: '',
      category: 'Photo',
    },
    'en'
  );
  assert.equal(studioEn.title, '4x6 Studio');
});

test('getCompactToolDisplay falls back to translated name and default brand tone for custom tools', () => {
  const custom = getCompactToolDisplay(
    {
      slug: 'cyber-security-helper',
      name: 'Cyber Security',
      description: '',
      category: 'Coding',
    },
    'km'
  );
  assert.equal(custom.title, 'Cyber Security');
  assert.ok(custom.tone.includes('bg-brand-50'));
});
