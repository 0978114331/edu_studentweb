import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVoiceDocumentMarkdown,
  createDefaultVoiceDraft,
  getVoiceDraftStorageKey,
  parseStructuredVoiceReport,
} from './voiceReportParser.ts';

test('parseStructuredVoiceReport extracts all 4 required meeting report sections cleanly', () => {
  const md = [
    '# Weekly Product & Education Sync',
    '### Executive Summary',
    'Reviewed semester curriculum rollout and Khmer voice AI upgrades.',
    '',
    '### Key Discussion Points',
    '- Real-time speech-to-text in Khmer and English',
    '- Improving A4 Word and PDF export quality',
    '',
    '### Important Decisions',
    '- Adopt OpenAI Whisper + GPT-4o as primary speech & summary engine',
    '- Keep Gemini as automatic cross-check fallback',
    '',
    '### Meeting Results',
    '- Completed two-panel A4 preview specification',
    '',
    '### Action Items and Tasks',
    '1. Implement real `.docx` A4 export — Engineering',
    '2. Verify desktop and mobile viewports — QA',
  ].join('\n');

  const parsed = parseStructuredVoiceReport(md);
  assert.equal(parsed.title, 'Weekly Product & Education Sync');
  assert.match(parsed.executiveSummary, /semester curriculum rollout/);
  assert.equal(parsed.keyDiscussionPoints.length, 2);
  assert.equal(parsed.importantDecisions.length, 2);
  assert.equal(parsed.meetingResults.length, 1);
  assert.equal(parsed.actionItems.length, 2);
});

test('parseStructuredVoiceReport handles Khmer section headings accurately', () => {
  const md = [
    '### សេចក្តីសង្ខេបប្រតិបត្តិ',
    'កិច្ចប្រជុំប្រចាំខែបានពិនិត្យវឌ្ឍនភាពកម្មវិធីសិក្សា។',
    '### ចំណុចពិភាក្សាសំខាន់ៗ',
    '- បង្កើនគុណភាពថតសំឡេង',
    '### សេចក្តីសម្រេចសំខាន់ៗ',
    '- អនុម័តផែនការបង្រៀនថ្មី',
    '### លទ្ធផលនៃកិច្ចប្រជុំ',
    '- សម្រេចបានកាលវិភាគត្រីមាស',
    '### កិច្ចការបន្ត និងភារកិច្ច',
    '- រៀបចំឯកសារបង្រៀនត្រឹមថ្ងៃសុក្រ',
  ].join('\n');

  const parsed = parseStructuredVoiceReport(md);
  assert.match(parsed.executiveSummary, /កិច្ចប្រជុំប្រចាំខែ/);
  assert.deepEqual(parsed.keyDiscussionPoints, ['បង្កើនគុណភាពថតសំឡេង']);
  assert.deepEqual(parsed.importantDecisions, ['អនុម័តផែនការបង្រៀនថ្មី']);
  assert.deepEqual(parsed.meetingResults, ['សម្រេចបានកាលវិភាគត្រីមាស']);
  assert.deepEqual(parsed.actionItems, ['រៀបចំឯកសារបង្រៀនត្រឹមថ្ងៃសុក្រ']);
});

test('buildVoiceDocumentMarkdown combines metadata, live transcript, and AI report cleanly', () => {
  const combined = buildVoiceDocumentMarkdown({
    title: 'Meeting Minutes',
    timestampLabel: '2026-12-17 09:30:00',
    participants: 'Dara, Sopheap',
    transcript: 'សួស្តីក្រុមការងារ We reviewed the Q1 goals.',
    reportMarkdown: '### Important Decisions\n- Approved launch',
    isKm: false,
  });

  assert.match(combined, /\*\*Date & Time:\*\* 2026-12-17 09:30:00/);
  assert.match(combined, /\*\*Participants:\*\* Dara, Sopheap/);
  assert.match(combined, /### Live Speech Transcript/);
  assert.match(combined, /## AI Meeting Report/);
  assert.match(combined, /- Approved launch/);
});

test('draft key & defaults respect user scope and localization', () => {
  assert.equal(getVoiceDraftStorageKey('user-123'), 'edu_voice_assistant_draft_v1:user-123');
  const kmDraft = createDefaultVoiceDraft(true);
  assert.equal(kmDraft.voiceLang, 'km-KH');
  assert.equal(kmDraft.outputMode, 'report');
});
