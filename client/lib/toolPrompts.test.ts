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
  assert.equal(voiceEn.length, 0);
  assert.equal(voiceKm.length, 0);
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

  const noEngineKm = formatFriendlyAiError('All configured AI engines are currently disabled in Admin.', true);
  assert.match(noEngineKm, /Admin/);

  const claudeBusyKm = formatFriendlyAiError('ANTHROPIC_OVERLOADED', true);
  assert.match(claudeBusyKm, /Claude/);

  const claudeKeyEn = formatFriendlyAiError('ANTHROPIC_API_KEY_MISSING', false);
  assert.match(claudeKeyEn, /ANTHROPIC_API_KEY/);

  const claudeBillingKm = formatFriendlyAiError(
    'Your Anthropic API account needs billing credits to run this request.',
    true,
    { code: 'ANTHROPIC_BILLING_REQUIRED', engine: 'anthropic' }
  );
  assert.match(claudeBillingKm, /Claude \(Cloud\)/);
  assert.match(claudeBillingKm, /console\.anthropic\.com/);

  const openAiQuotaKm = formatFriendlyAiError('AI quota exceeded. Retry in ~10s.', true, {
    engine: 'openai',
  });
  assert.match(openAiQuotaKm, /OpenAI/);
  assert.match(openAiQuotaKm, /10 វិនាទី/);

  const geminiBusyEn = formatFriendlyAiError('Service overloaded', false, {
    code: 'SERVICE_UNAVAILABLE',
    engine: 'gemini',
  });
  assert.match(geminiBusyEn, /Gemini/);

  const claudeEmptyKm = formatFriendlyAiError('anthropic returned no text.', true, {
    code: 'ANTHROPIC_EMPTY',
    engine: 'anthropic',
  });
  assert.match(claudeEmptyKm, /Claude \(Cloud\)/);

  const genericEmptyClaude = formatFriendlyAiError('EMPTY_RESPONSE', true, {
    code: 'EMPTY_RESPONSE',
    engine: 'anthropic',
  });
  assert.match(genericEmptyClaude, /Claude \(Cloud\)/);
});

test('toolStatusMessages provides exact KM/EN strings, KM fallback, and {used}/{limit} interpolation', async () => {
  const {
    TOOL_STATUS_MESSAGES,
    formatDailyLimitMessage,
    getToolStatusBundle,
    toToolStatusDict,
  } = await import('./toolStatusMessages.ts');

  assert.equal(TOOL_STATUS_MESSAGES.km.disabled.title, 'មុខងារត្រូវបានផ្អាក');
  assert.equal(
    TOOL_STATUS_MESSAGES.km.disabled.message,
    'Admin បានបិទមុខងារនេះបណ្ដោះអាសន្ន។ (មិនកាត់ Credit)'
  );
  assert.equal(TOOL_STATUS_MESSAGES.km.disabled.ok, 'យល់ព្រម');
  assert.equal(TOOL_STATUS_MESSAGES.km.disabled.switchTool, 'ប្ដូរ Tool');
  assert.equal(TOOL_STATUS_MESSAGES.en.disabled.title, 'Feature Paused');
  assert.equal(
    TOOL_STATUS_MESSAGES.en.disabled.message,
    'Admin temporarily disabled this feature. (No credits deducted)'
  );
  assert.equal(TOOL_STATUS_MESSAGES.en.disabled.ok, 'OK');
  assert.equal(TOOL_STATUS_MESSAGES.en.disabled.switchTool, 'Switch Tool');

  assert.equal(TOOL_STATUS_MESSAGES.km.outOfCredits.title, 'Credit មិនគ្រប់គ្រាន់');
  assert.equal(TOOL_STATUS_MESSAGES.km.outOfCredits.topUp, 'បញ្ចូល Credit');
  assert.equal(TOOL_STATUS_MESSAGES.en.outOfCredits.title, 'Out of Credits');
  assert.equal(TOOL_STATUS_MESSAGES.en.outOfCredits.topUp, 'Top Up Credits');

  assert.equal(
    formatDailyLimitMessage('km', 3, 5),
    'អ្នកបានប្រើ Tool នេះ 3/5 ដងសម្រាប់ថ្ងៃនេះ។ សូមរង់ចាំថ្ងៃស្អែក។'
  );
  assert.equal(
    formatDailyLimitMessage('en', 3, 5),
    'You used this tool 3/5 times today. Please try again tomorrow.'
  );
  assert.equal(getToolStatusBundle('fr').aiError.title, 'សេវា AI មានបញ្ហាបណ្ដោះអាសន្ន');
  assert.equal(toToolStatusDict('en')['toolStatus.aiError.retry'], 'Try Again');
  assert.equal(toToolStatusDict('km')['toolStatus.aiError.close'], 'បិទ');

  assert.equal(
    formatFriendlyAiError('TOOL_DISABLED', true, { code: 'TOOL_DISABLED' }),
    TOOL_STATUS_MESSAGES.km.disabled.message
  );
  assert.equal(
    formatFriendlyAiError('INSUFFICIENT_CREDIT', false, { code: 'INSUFFICIENT_CREDIT' }),
    TOOL_STATUS_MESSAGES.en.outOfCredits.message
  );
  assert.equal(
    formatFriendlyAiError('DAILY_LIMIT_REACHED', true, {
      code: 'DAILY_LIMIT_REACHED',
      used: 5,
      limit: 5,
    }),
    'អ្នកបានប្រើ Tool នេះ 5/5 ដងសម្រាប់ថ្ងៃនេះ។ សូមរង់ចាំថ្ងៃស្អែក។'
  );
});


