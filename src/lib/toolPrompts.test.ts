import test from 'node:test';
import assert from 'node:assert/strict';
import { formatFriendlyAiError, getToolStarterPrompts } from './toolPrompts.ts';

test('getToolStarterPrompts returns localized tailored prompts per tool', () => {
  const codeEn = getToolStarterPrompts('ai-programming', false);
  const codeKm = getToolStarterPrompts('ai-programming', true);
  assert.equal(codeEn.length, 4);
  assert.equal(codeKm.length, 4);
  assert.match(codeEn[0], /HTML|CSS/i);
  assert.match(codeKm[0], /HTML|CSS/);

  const customPrompts = getToolStarterPrompts('unknown-tool', false);
  assert.equal(customPrompts.length, 4);

  const voiceEn = getToolStarterPrompts('ai-voice-report', false);
  const voiceKm = getToolStarterPrompts('ai-voice-report', true);
  assert.equal(voiceEn.length, 4);
  assert.equal(voiceKm.length, 4);
  assert.match(voiceEn[0], /Summary|report/i);
  assert.match(voiceKm[0], /សំឡេង|របាយការណ៍/);
});

test('formatFriendlyAiError translates rate-limit and busy messages for Khmer and English', () => {
  const rateRaw = 'AI rate limit or quota exceeded. Please wait ~20s and click Retry, or check your Gemini API billing/quota in Settings > Secrets.';
  const kmRate = formatFriendlyAiError(rateRaw, true);
  assert.match(kmRate, /20 វិនាទី/);
  assert.match(kmRate, /Settings > Secrets/);

  const enRate = formatFriendlyAiError(rateRaw, false);
  assert.match(enRate, /~20s/);
  assert.match(enRate, /Settings > Secrets/);

  const custom = formatFriendlyAiError('Custom error', true);
  assert.equal(custom, 'Custom error');
});
