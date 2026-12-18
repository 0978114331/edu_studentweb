import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ADMIN_PLATFORM_SETTINGS,
  applyToolToggle,
  canUserAccessTool,
  isToolDisabled,
  normalizeAdminToolSettings,
  parseAdminSettingsFromJson,
  resolveToolSlugForAiRoute,
  sanitizePublicToolSettings,
  serializeAdminSettings,
} from './toolPermissions';

test('normalizeAdminToolSettings sanitizes inputs and ignores zero/negative/invalid limits', () => {
  const normalized = normalizeAdminToolSettings({
    disabledTools: [' photo-studio ', '', 'ai-chat', 'photo-studio'],
    defaultDailyLimit: 0,
    toolDailyLimits: {
      'ai-essay-writer': 8,
      'ai-math-solver': -3,
      '': 10,
    },
    userDailyLimits: {
      'user-1': '15',
      'user-2': null,
    },
    updatedAt: '2026-12-18T00:00:00.000Z',
  });

  assert.deepEqual(normalized.disabledTools, ['photo-studio', 'ai-chat']);
  assert.equal(normalized.defaultDailyLimit, null);
  assert.deepEqual(normalized.toolDailyLimits, { 'ai-essay-writer': 8 });
  assert.deepEqual(normalized.userDailyLimits, { 'user-1': 15 });
});

test('canUserAccessTool blocks disabled tools for normal users while allowing admins', () => {
  const settings = applyToolToggle(DEFAULT_ADMIN_PLATFORM_SETTINGS, 'photo-studio', false, '2026-12-18T01:00:00Z');
  assert.equal(isToolDisabled('photo-studio', settings), true);
  assert.equal(isToolDisabled('ai-chat', settings), false);

  assert.equal(canUserAccessTool('photo-studio', settings, null), false);
  assert.equal(canUserAccessTool('photo-studio', settings, 'user'), false);
  assert.equal(canUserAccessTool('photo-studio', settings, 'teacher'), false);
  assert.equal(canUserAccessTool('photo-studio', settings, 'admin'), true);

  const reEnabled = applyToolToggle(settings, 'photo-studio', true, '2026-12-18T01:05:00Z');
  assert.equal(canUserAccessTool('photo-studio', reEnabled, 'user'), true);
});

test('sanitizePublicToolSettings hides other users limits and returns current user cap only', () => {
  const full = normalizeAdminToolSettings({
    disabledTools: ['ai-logo-generator'],
    defaultDailyLimit: 10,
    toolDailyLimits: { 'photo-studio': 5 },
    userDailyLimits: { 'u-1': 25, 'u-secret': 99 },
    updatedAt: '2026-12-18T01:10:00Z',
  });

  const guestView = sanitizePublicToolSettings(full, null);
  assert.equal(guestView.myDailyLimit, null);
  assert.equal('userDailyLimits' in guestView, false);

  const user1View = sanitizePublicToolSettings(full, 'u-1');
  assert.equal(user1View.myDailyLimit, 25);
  assert.deepEqual(user1View.disabledTools, ['ai-logo-generator']);
  assert.equal(user1View.defaultDailyLimit, 10);
});

test('resolveToolSlugForAiRoute accurately identifies tool slugs across all AI endpoints', () => {
  assert.equal(resolveToolSlugForAiRoute('/api/ai/tool', { slug: 'ai-essay-writer' }), 'ai-essay-writer');
  assert.equal(
    resolveToolSlugForAiRoute('/api/ai/chat', { toolContext: { slug: 'ai-math-solver' } }),
    'ai-math-solver'
  );
  assert.equal(resolveToolSlugForAiRoute('/api/ai/chat', {}), 'ai-chat');
  assert.equal(resolveToolSlugForAiRoute('/api/ai/image', { mode: 'tryon' }), 'photo-studio');
  assert.equal(resolveToolSlugForAiRoute('/api/ai/image', { mode: 'retouch' }), 'photo-studio');
  assert.equal(
    resolveToolSlugForAiRoute('/api/ai/image', { mode: 'generate', slug: 'ai-logo-generator' }),
    'ai-logo-generator'
  );
  assert.equal(resolveToolSlugForAiRoute('/api/ai/image', { prompt: 'A lotus' }), 'ai-image-generator');
  assert.equal(resolveToolSlugForAiRoute('/api/ai/transcribe', { mode: 'meeting' }), 'ai-voice-report');
  assert.equal(resolveToolSlugForAiRoute('/api/ai/live-transcribe', {}), 'ai-voice-report');
});

test('parseAdminSettingsFromJson round-trips serialized settings cleanly', () => {
  const original = normalizeAdminToolSettings({
    disabledTools: ['ai-voice-report'],
    defaultDailyLimit: 12,
    toolDailyLimits: { 'photo-studio': 6 },
    userDailyLimits: { 'u-10': 30 },
    updatedAt: '2026-12-18T02:00:00Z',
  });
  const json = serializeAdminSettings(original);
  const parsed = parseAdminSettingsFromJson(json);
  assert.deepEqual(parsed, original);
  assert.deepEqual(parseAdminSettingsFromJson('{invalid'), DEFAULT_ADMIN_PLATFORM_SETTINGS);
});
