import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanBilingualTranscript,
  detectTranscriptLanguage,
  formatReportTimestamp,
} from './transcriptClean';

test('cleanBilingualTranscript stitches choppy Khmer syllables while keeping English intact', () => {
  const choppy = 'សួ ស្តី បង ប្អូន ថ្ងៃ នេះ យើង ប្រ ជុំ អំ ពី EDU AI 2026 ។ សូ ម អ រ គុ ណ';
  const cleaned = cleanBilingualTranscript(choppy);
  assert.equal(/\u1780\s+\u17B6/.test(cleaned), false);
  assert.match(cleaned, /សួស្តី/);
  assert.match(cleaned, /EDU AI 2026/);
  assert.match(cleaned, /អរគុណ/);
});

test('cleanBilingualTranscript joins spaces before Khmer vowels and coeng subscripts', () => {
  const broken = 'កា រ ប ង្កើ ត រ បា យ កា រ ណ៍ ត្រឹ ម ត្រូវ';
  const cleaned = cleanBilingualTranscript(broken);
  assert.match(cleaned, /ការ/);
  assert.match(cleaned, /របាយការណ៍/);
  assert.match(cleaned, /ត្រឹមត្រូវ/);
});

test('cleanBilingualTranscript strips stray Thai characters and ASR non-speech noise tags', () => {
  const mixed = 'Hello ภาษาไทย <noise> team [silence] ការងារ (no speech)';
  const cleaned = cleanBilingualTranscript(mixed);
  assert.equal(/[\u0E00-\u0E7F]/.test(cleaned), false);
  assert.equal(/<noise>|\[silence\]|\(no speech\)/i.test(cleaned), false);
  assert.match(cleaned, /Hello/);
  assert.match(cleaned, /ការងារ/);
});

test('detectTranscriptLanguage distinguishes English, Khmer, and Bilingual transcripts', () => {
  assert.equal(detectTranscriptLanguage('Today we reviewed the Q3 budget and launch milestones.'), 'en');
  assert.equal(detectTranscriptLanguage('ថ្ងៃនេះក្រុមការងារបានពិភាក្សាអំពីផែនការសិក្សាប្រចាំខែ។'), 'km');
  assert.equal(
    detectTranscriptLanguage('Today យើងប្រជុំអំពី Cloud Hosting and budget summary.'),
    'bilingual'
  );
});

test('formatReportTimestamp includes both full date and hours/minutes/seconds', () => {
  const d = new Date(2026, 11, 15, 14, 5, 9);
  const enStamp = formatReportTimestamp(d, 'en');
  const kmStamp = formatReportTimestamp(d, 'km');
  assert.equal(enStamp, '2026-12-15 14:05:09');
  assert.equal(kmStamp, '15/12/2026 · 14:05:09');
});
