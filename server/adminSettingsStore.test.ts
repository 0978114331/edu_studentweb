import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAndConsumeServerQuota,
  checkToolPermissionOnServer,
  getPublicSettingsForCaller,
  isCallerAuthorizedAdmin,
  resetServerStoreForTests,
  saveLocalAdminSettings,
} from './adminSettingsStore';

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
