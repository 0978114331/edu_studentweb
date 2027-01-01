import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getMemoryStorageKey,
  normalizeToolMemoryMessages,
  type StoredMemoryMessage,
} from './userMemory';

test('getMemoryStorageKey isolates memory per user account and per AI tool slug', () => {
  const k1 = getMemoryStorageKey('user-a', 'ai-math-solver');
  const k2 = getMemoryStorageKey('user-b', 'ai-math-solver');
  const k3 = getMemoryStorageKey('user-a', 'ai-image-generator');
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);
  assert.equal(k1, 'edu_account_memory_v1:user-a:ai-math-solver');
});

test('normalizeToolMemoryMessages filters empty streaming slots and bounds image retention', () => {
  const raw: StoredMemoryMessage[] = [
    { id: '1', role: 'user', content: 'draw 1', createdAt: '2026-12-13T00:00:00Z' },
    { id: '2', role: 'assistant', content: 'img 1', imageUrl: 'data:image/png;base64,AAA', createdAt: '2026-12-13T00:00:01Z' },
    { id: '3', role: 'assistant', content: '   ', createdAt: '2026-12-13T00:00:02Z' },
    { id: '4', role: 'user', content: 'draw 2', createdAt: '2026-12-13T00:00:03Z' },
    { id: '5', role: 'assistant', content: 'img 2', imageUrl: 'data:image/png;base64,BBB', createdAt: '2026-12-13T00:00:04Z' },
    { id: '6', role: 'user', content: 'draw 3', createdAt: '2026-12-13T00:00:05Z' },
    { id: '7', role: 'assistant', content: 'img 3', imageUrl: 'data:image/png;base64,CCC', createdAt: '2026-12-13T00:00:06Z' },
  ];

  const normalized = normalizeToolMemoryMessages(raw, 10, 2);
  // Empty message '3' removed -> 6 entries remain
  assert.equal(normalized.length, 6);
  // Oldest image 'img 1' stripped, newest two ('img 2', 'img 3') preserved
  const img1 = normalized.find((m) => m.id === '2');
  const img2 = normalized.find((m) => m.id === '5');
  const img3 = normalized.find((m) => m.id === '7');
  assert.equal(img1?.imageUrl, undefined);
  assert.equal(img2?.imageUrl, 'data:image/png;base64,BBB');
  assert.equal(img3?.imageUrl, 'data:image/png;base64,CCC');
});

test('saveToolMemory and loadToolMemory persist photo-studio-history up to 12 images per user account', async () => {
  const { loadToolMemory, saveToolMemory, listAccountToolMemories } = await import('./userMemory');
  const { createMockSupabaseClient } = await import('./supabaseMock');

  const items: StoredMemoryMessage[] = Array.from({ length: 10 }, (_, idx) => ({
    id: `studio-${idx + 1}`,
    role: 'assistant',
    content: JSON.stringify({ sizeId: '4x6', bgColor: '#1d4ed8', label: `Photo ${idx + 1}` }),
    imageUrl: `data:image/jpeg;base64,IMG${idx + 1}`,
    createdAt: `2026-12-19T00:00:${String(idx).padStart(2, '0')}Z`,
  }));

  await saveToolMemory('user-sync-test', 'photo-studio-history', items);
  const loaded = await loadToolMemory('user-sync-test', 'photo-studio-history');
  assert.equal(loaded.length, 10);
  assert.equal(loaded.filter((m) => Boolean(m.imageUrl)).length, 10);

  const summary = await listAccountToolMemories('user-sync-test');
  const studioEntry = summary.find((s) => s.toolSlug === 'photo-studio-history');
  assert.ok(studioEntry);
  assert.equal(studioEntry.messages.length, 10);

  // Verify mock auth + get_admin_users returns profile emails cleanly
  const mockClient = createMockSupabaseClient();
  const signInRes = await mockClient.auth.signInWithPassword({
    email: 'admin@edu.app',
    password: 'password123',
  });
  assert.equal(signInRes.error, null);
  const adminUsersRes = await mockClient.rpc('get_admin_users');
  assert.equal(adminUsersRes.error, null);
  assert.ok(
    Array.isArray(adminUsersRes.data) &&
      (adminUsersRes.data as Array<{ email?: string }>).some((u) => u.email === 'student@edu.app')
  );
  await mockClient.auth.signOut();
});

