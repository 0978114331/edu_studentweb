import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUserAccessTool,
  getProToolFreeTrialInfo,
  isToolVisibleInCatalog,
  normalizeAdminToolSettings,
  parseAdminSettingsFromJson,
  resolveEffectiveToolPlan,
  resolveToolSlugForAiRoute,
  sanitizePublicToolSettings,
} from './toolPermissions';

test('normalizeAdminToolSettings sanitizes inputs, preserves 0 limits, and ignores negative/invalid limits', () => {
  const normalized = normalizeAdminToolSettings({
    disabledTools: [' photo-studio ', '', 'ai-chat', 'photo-studio'],
    deletedTools: [' ai-logo-generator ', ''],
    homeToolSlugs: [' ai-math-solver ', 'ai-writing', 'ai-math-solver'],
    defaultDailyLimit: 0,
    toolDailyLimits: { 'photo-studio': '10', 'ai-writing': 0, 'ai-math-solver': -3, '': 5 },
    userDailyLimits: { 'u-1': 25, 'u-0': 0, 'u-2': 'invalid' },
    updatedAt: '2026-12-18T00:00:00.000Z',
  });

  assert.deepEqual(normalized.disabledTools, ['photo-studio', 'ai-chat']);
  assert.deepEqual(normalized.deletedTools, ['ai-logo-generator']);
  assert.deepEqual(normalized.homeToolSlugs, ['ai-math-solver', 'ai-writing']);
  assert.equal(normalized.defaultDailyLimit, 0);
  assert.deepEqual(normalized.toolDailyLimits, { 'photo-studio': 10, 'ai-writing': 0 });
  assert.deepEqual(normalized.userDailyLimits, { 'u-1': 25, 'u-0': 0 });
});

test('canUserAccessTool and isToolVisibleInCatalog enforce disabled and deleted tools properly', () => {
  const settings = {
    disabledTools: ['photo-studio'],
    deletedTools: ['ai-logo-generator'],
  };
  assert.equal(canUserAccessTool('photo-studio', settings, 'user'), false);
  assert.equal(canUserAccessTool('photo-studio', settings, null), false);
  assert.equal(canUserAccessTool('photo-studio', settings, 'admin'), true);
  assert.equal(canUserAccessTool('ai-logo-generator', settings, 'admin'), false);
  assert.equal(canUserAccessTool('ai-math-solver', settings, 'user'), true);

  assert.equal(isToolVisibleInCatalog('photo-studio', settings), false);
  assert.equal(isToolVisibleInCatalog('ai-logo-generator', settings), false);
  assert.equal(isToolVisibleInCatalog('ai-math-solver', settings), true);
});

test('sanitizePublicToolSettings hides other users limits and returns current user cap only', () => {
  const settings = normalizeAdminToolSettings({
    disabledTools: ['ai-chat'],
    defaultDailyLimit: 8,
    toolDailyLimits: { 'photo-studio': 4 },
    userDailyLimits: { 'user-a': 12, 'user-b': 99 },
  });

  const publicA = sanitizePublicToolSettings(settings, 'user-a');
  assert.equal(publicA.userDailyLimit, 12);
  assert.equal(publicA.defaultDailyLimit, 8);
  assert.deepEqual(publicA.disabledTools, ['ai-chat']);
});

test('resolveToolSlugForAiRoute accurately identifies tool slugs across all AI endpoints', () => {
  assert.equal(resolveToolSlugForAiRoute('/api/ai/tool', { slug: 'ai-translator' }), 'ai-translator');
  assert.equal(
    resolveToolSlugForAiRoute('/api/ai/chat', { toolContext: { slug: 'ai-math-solver' } }),
    'ai-math-solver'
  );
  assert.equal(resolveToolSlugForAiRoute('/api/ai/chat', {}), 'ai-chat');
  assert.equal(resolveToolSlugForAiRoute('/api/ai/image', { mode: 'tryon' }), 'photo-studio');
  assert.equal(resolveToolSlugForAiRoute('/api/ai/image', { mode: 'retouch' }), 'photo-studio');
  assert.equal(resolveToolSlugForAiRoute('/api/ai/image', { mode: 'generate' }), 'ai-image-generator');
  assert.equal(resolveToolSlugForAiRoute('/api/ai/transcribe', {}), 'ai-voice-report');
});

test('parseAdminSettingsFromJson round-trips serialized settings cleanly', () => {
  const parsed = parseAdminSettingsFromJson(
    JSON.stringify({
      disabledTools: ['ai-voice-report'],
      deletedTools: ['ai-quiz-generator'],
      homeToolSlugs: ['ai-math-solver'],
      defaultDailyLimit: 10,
      toolDailyLimits: { 'photo-studio': 3 },
      userDailyLimits: { 'u-1': 15 },
      enabledEngines: { gemini: true, openai: false, anthropic: true },
      defaultAiEngine: 'anthropic',
      autoFailover: false,
      toolAiEngines: { 'ai-math-solver': 'openai', 'ai-writing': 'anthropic' },
    })
  );
  assert.deepEqual(parsed.disabledTools, ['ai-voice-report']);
  assert.deepEqual(parsed.deletedTools, ['ai-quiz-generator']);
  assert.deepEqual(parsed.homeToolSlugs, ['ai-math-solver']);
  assert.equal(parsed.defaultDailyLimit, 10);
  assert.equal(parsed.toolDailyLimits['photo-studio'], 3);
  assert.equal(parsed.userDailyLimits['u-1'], 15);
  assert.deepEqual(parsed.enabledEngines, { gemini: true, openai: false, anthropic: true });
  assert.equal(parsed.defaultAiEngine, 'anthropic');
  assert.equal(parsed.autoFailover, false);
  assert.deepEqual(parsed.toolAiEngines, { 'ai-math-solver': 'openai', 'ai-writing': 'anthropic' });
});

test('normalizeAdminToolSettings keeps at least one AI engine enabled and sanitizes engine overrides', () => {
  const normalized = normalizeAdminToolSettings({
    enabledEngines: { gemini: false, openai: false, anthropic: false },
    defaultAiEngine: 'invalid' as 'auto',
    toolAiEngines: {
      'ai-chat': 'anthropic',
      'ai-translator': 'unknown' as 'default',
      'ai-writing': 'default',
    },
  });

  assert.equal(
    normalized.enabledEngines.gemini ||
      normalized.enabledEngines.openai ||
      normalized.enabledEngines.anthropic,
    true
  );
  assert.equal(normalized.defaultAiEngine, 'auto');
  assert.deepEqual(normalized.toolAiEngines, { 'ai-chat': 'anthropic' });
});

test('resolveEffectiveToolPlan respects Admin toolPlanOverrides for Free->Pro and Pro->Free toggles', () => {
  const settings = normalizeAdminToolSettings({
    toolPlanOverrides: {
      'ai-writing': { is_pro: true, price: 0.05 },
      'photo-studio': { is_pro: false, price: 0 },
    },
  });

  const writingPlan = resolveEffectiveToolPlan(
    { slug: 'ai-writing', is_pro: false, price: 0 },
    settings,
    20
  );
  assert.deepEqual(writingPlan, { is_pro: true, price: 0.05, creditCost: 1 });

  const studioPlan = resolveEffectiveToolPlan(
    { slug: 'photo-studio', is_pro: true, price: 0.05, cost: 1 },
    settings,
    20
  );
  assert.deepEqual(studioPlan, { is_pro: false, price: 0, creditCost: 0 });

  const defaultPro = resolveEffectiveToolPlan(
    { slug: 'ai-image-generator', is_pro: true, price: 0.05, cost: 1 },
    settings,
    20
  );
  assert.deepEqual(defaultPro, { is_pro: true, price: 0.05, creditCost: 1 });
});

test('resolveEffectiveToolPlan recalculates USD price dynamically when override.cost and creditPerUsd change', () => {
  const settings = normalizeAdminToolSettings({
    toolPlanOverrides: {
      'ai-writing': { is_pro: true, price: 0.15, cost: 3 },
    },
  });

  const atDefaultRate = resolveEffectiveToolPlan(
    { slug: 'ai-writing', is_pro: false, price: 0 },
    settings,
    20
  );
  assert.deepEqual(atDefaultRate, { is_pro: true, price: 0.15, creditCost: 3 });

  const atPromotionalRate = resolveEffectiveToolPlan(
    { slug: 'ai-writing', is_pro: false, price: 0 },
    settings,
    50
  );
  assert.deepEqual(atPromotionalRate, { is_pro: true, price: 0.06, creditCost: 3 });
});

test('proToolFreeTrials normalizes positive integers and calculates remaining trials accurately', () => {
  const settings = normalizeAdminToolSettings({
    proToolFreeTrials: {
      'photo-studio': 2,
      'ai-image-generator': 1.9,
      'ai-logo-generator': 0,
      'ai-voice-report': -2,
      'ai-chat': 250,
    },
  });

  assert.deepEqual(settings.proToolFreeTrials, {
    'photo-studio': 2,
    'ai-image-generator': 1,
    'ai-chat': 100,
  });

  const publicSettings = sanitizePublicToolSettings(settings, 'u-1');
  assert.deepEqual(publicSettings.proToolFreeTrials, settings.proToolFreeTrials);

  assert.deepEqual(
    getProToolFreeTrialInfo({
      slug: 'photo-studio',
      isProTool: true,
      settings,
      toolTrialUsage: { 'photo-studio': 1 },
    }),
    {
      trialLimit: 2,
      usedTrials: 1,
      remainingTrials: 1,
      hasFreeTrialAvailable: true,
    }
  );

  assert.deepEqual(
    getProToolFreeTrialInfo({
      slug: 'photo-studio',
      isProTool: true,
      settings,
      toolTrialUsage: { 'photo-studio': 2 },
    }),
    {
      trialLimit: 2,
      usedTrials: 2,
      remainingTrials: 0,
      hasFreeTrialAvailable: false,
    }
  );

  assert.deepEqual(
    getProToolFreeTrialInfo({
      slug: 'photo-studio',
      isProTool: false,
      settings,
      toolTrialUsage: {},
    }),
    {
      trialLimit: 0,
      usedTrials: 0,
      remainingTrials: 0,
      hasFreeTrialAvailable: false,
    }
  );
});


