import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAndConsumeServerQuota,
  checkToolPermissionOnServer,
  getAuthoritativeAdminSettings,
  getPublicSettingsForCaller,
  isCallerAuthorizedAdmin,
  resetServerStoreForTests,
  saveLocalAdminSettings,
} from './adminSettingsStore';
import { DEFAULT_CLAUDE_MODELS } from './anthropic';

const prevSupaUrl = process.env.VITE_SUPABASE_URL;
const prevSupaAnon = process.env.VITE_SUPABASE_ANON_KEY;

test.before(() => {
  delete process.env.VITE_SUPABASE_URL;
  delete process.env.VITE_SUPABASE_ANON_KEY;
});

test.after(() => {
  if (prevSupaUrl !== undefined) process.env.VITE_SUPABASE_URL = prevSupaUrl;
  if (prevSupaAnon !== undefined) process.env.VITE_SUPABASE_ANON_KEY = prevSupaAnon;
});

test('admin authorization rejects anonymous and non-admin callers and accepts admin token', async () => {
  resetServerStoreForTests();
  const noAuth = await isCallerAuthorizedAdmin({});
  assert.equal(noAuth.ok, false);
  assert.equal(noAuth.status, 401);

  const studentAuth = await isCallerAuthorizedAdmin({
    authorization: 'Bearer mock-access-token-user-student-1',
  });
  assert.equal(studentAuth.ok, false);
  assert.equal(studentAuth.status, 403);

  const adminAuth = await isCallerAuthorizedAdmin({
    authorization: 'Bearer mock-access-token-user-admin-1',
  });
  assert.equal(adminAuth.ok, true);
  resetServerStoreForTests();
});

test('checkToolPermissionOnServer blocks disabled tools for normal users and allows admins', async () => {
  resetServerStoreForTests();
  saveLocalAdminSettings({
    disabledTools: ['ai-essay-writer', 'photo-studio'],
    defaultDailyLimit: 10,
    toolDailyLimits: {},
    userDailyLimits: { 'user-student-1': 2, 'other-user': 99 },
    updatedAt: '2026-12-18T00:00:00Z',
  });

  const guestBlocked = await checkToolPermissionOnServer('ai-essay-writer', {});
  assert.equal(guestBlocked.allowed, false);
  if (!guestBlocked.allowed) {
    assert.equal(guestBlocked.status, 403);
    assert.equal(guestBlocked.code, 'TOOL_DISABLED');
  }

  const studentBlocked = await checkToolPermissionOnServer('photo-studio', {
    authorization: 'Bearer mock-access-token-user-student-1',
  });
  assert.equal(studentBlocked.allowed, false);

  const adminAllowed = await checkToolPermissionOnServer('photo-studio', {
    authorization: 'Bearer mock-access-token-user-admin-1',
  });
  assert.equal(adminAllowed.allowed, true);

  // Public settings must not expose other users' caps
  const publicStudent = await getPublicSettingsForCaller({
    authorization: 'Bearer mock-access-token-user-student-1',
  });
  assert.equal(publicStudent.userDailyLimit, 2);
  assert.equal('userDailyLimits' in publicStudent, false);
  resetServerStoreForTests();
});

test('checkAndConsumeServerQuota enforces configured per-user daily limits cleanly', async () => {
  resetServerStoreForTests();
  const settings = saveLocalAdminSettings({
    disabledTools: [],
    defaultDailyLimit: null,
    toolDailyLimits: {},
    userDailyLimits: { 'user-capped': 2 },
    updatedAt: '2026-12-18T00:00:00Z',
  });

  const check = await checkToolPermissionOnServer('ai-chat', {
    authorization: 'Bearer mock-access-token-user-capped',
  });
  assert.equal(check.allowed, true);
  if (check.allowed) {
    const r1 = checkAndConsumeServerQuota({ caller: check.caller, slug: 'ai-chat', settings });
    assert.equal(r1.allowed, true);
    const r2 = checkAndConsumeServerQuota({ caller: check.caller, slug: 'ai-chat', settings });
    assert.equal(r2.allowed, true);
    const r3 = checkAndConsumeServerQuota({ caller: check.caller, slug: 'ai-chat', settings });
    assert.equal(r3.allowed, false);
    if (!r3.allowed) {
      assert.equal(r3.status, 429);
      assert.equal(r3.code, 'DAILY_LIMIT_REACHED');
    }
  }
  resetServerStoreForTests();
});

test('checkAndConsumeServerQuota blocks both users and guests immediately when daily limit is 0', async () => {
  resetServerStoreForTests();
  const settings = saveLocalAdminSettings({
    disabledTools: [],
    defaultDailyLimit: null,
    toolDailyLimits: { 'photo-studio': 0 },
    userDailyLimits: { 'user-zero': 0 },
    updatedAt: '2026-12-18T00:00:00Z',
  });

  const guestToolZero = checkAndConsumeServerQuota({
    caller: { authenticated: false, userId: null, role: null, profile: null, bearerToken: null },
    slug: 'photo-studio',
    settings,
  });
  assert.equal(guestToolZero.allowed, false);
  if (!guestToolZero.allowed) {
    assert.equal(guestToolZero.status, 429);
    assert.equal(guestToolZero.code, 'DAILY_LIMIT_REACHED');
  }

  const checkUserZero = await checkToolPermissionOnServer('ai-chat', {
    authorization: 'Bearer mock-access-token-user-zero',
  });
  assert.equal(checkUserZero.allowed, true);
  if (checkUserZero.allowed) {
    const blocked = checkAndConsumeServerQuota({ caller: checkUserZero.caller, slug: 'ai-chat', settings });
    assert.equal(blocked.allowed, false);
    if (!blocked.allowed) {
      assert.equal(blocked.status, 429);
      assert.equal(blocked.code, 'DAILY_LIMIT_REACHED');
    }
  }
  resetServerStoreForTests();
});

test('DEFAULT_CLAUDE_MODELS excludes retired models and prefers current Claude 4.5 / 4 Sonnet models', () => {
  assert.ok(!DEFAULT_CLAUDE_MODELS.includes('claude-3-5-sonnet-latest' as never));
  assert.equal(DEFAULT_CLAUDE_MODELS[0], 'claude-sonnet-4-5-20250929');
});

test('getAuthoritativeAdminSettings keeps newer local settings when Supabase returns older updatedAt', async () => {
  resetServerStoreForTests();
  const origFetch = globalThis.fetch;
  try {
    saveLocalAdminSettings({
      enabledEngines: { gemini: false, openai: false, anthropic: true },
      defaultAiEngine: 'anthropic',
      updatedAt: '2026-12-19T10:00:00.000Z',
    });

    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-test-key';

    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify([
          {
            value_en: JSON.stringify({
              enabledEngines: { gemini: true, openai: true, anthropic: true },
              defaultAiEngine: 'gemini',
              updatedAt: '2026-12-18T10:00:00.000Z',
            }),
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const resolved = await getAuthoritativeAdminSettings(true);
    assert.deepEqual(resolved.enabledEngines, { gemini: false, openai: false, anthropic: true });
    assert.equal(resolved.defaultAiEngine, 'anthropic');
  } finally {
    globalThis.fetch = origFetch;
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.VITE_SUPABASE_ANON_KEY;
    resetServerStoreForTests();
  }
});

test('checkToolPermissionOnServer enforces toolPlanOverrides and email-keyed userDailyLimits', async () => {
  resetServerStoreForTests();
  const settings = saveLocalAdminSettings({
    disabledTools: [],
    defaultDailyLimit: null,
    toolDailyLimits: {},
    userDailyLimits: { 'student.cap@example.com': 1 },
    toolPlanOverrides: {
      'ai-writing': { is_pro: true, price: 0.15, cost: 3 },
      'ai-image-generator': { is_pro: false, price: 0, cost: 0 },
    },
    updatedAt: '2026-12-20T00:00:00Z',
  });

  const authHeaders = {
    authorization: 'Bearer mock-access-token-user-email-cap',
  };
  const caller = {
    authenticated: true,
    userId: 'user-email-cap',
    email: 'student.cap@example.com',
    role: 'user',
    profile: { id: 'user-email-cap', email: 'student.cap@example.com', role: 'user', plan: 'free' },
    bearerToken: 'mock-access-token-user-email-cap',
  };

  // Email-keyed daily cap of 1 allows first request and blocks second
  const firstQuota = checkAndConsumeServerQuota({ caller, slug: 'ai-writing', settings });
  assert.equal(firstQuota.allowed, true);
  const secondQuota = checkAndConsumeServerQuota({ caller, slug: 'ai-writing', settings });
  assert.equal(secondQuota.allowed, false);
  if (!secondQuota.allowed) {
    assert.equal(secondQuota.status, 429);
    assert.equal(secondQuota.code, 'DAILY_LIMIT_REACHED');
  }

  // Pro->Free override allows Pro-catalog tool immediately for a 0-credit free user
  const proToFree = await checkToolPermissionOnServer('ai-image-generator', authHeaders);
  assert.equal(proToFree.allowed, true);
  resetServerStoreForTests();
});
