import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSessionTitle,
  deleteChatSession,
  parseChatHistory,
  upsertChatSession,
  type ChatSession,
} from './chatHistory.ts';

test('upsertChatSession creates, updates, and sorts sessions newest-first', () => {
  let sessions: ChatSession[] = [];
  sessions = upsertChatSession(sessions, {
    id: 's1',
    updatedAt: '2026-12-10T10:00:00Z',
    messages: [
      { id: 'm1', role: 'user', content: 'Explain quadratic equations please' },
      { id: 'm2', role: 'assistant', content: 'A quadratic equation is ax^2 + bx + c = 0.' },
    ],
  });
  sessions = upsertChatSession(sessions, {
    id: 's2',
    updatedAt: '2026-12-11T10:00:00Z',
    messages: [{ id: 'm3', role: 'user', content: 'Where is RUPP Phnom Penh?' }],
  });

  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].id, 's2');
  assert.equal(sessions[1].id, 's1');

  // Updating s1 moves it to the top
  sessions = upsertChatSession(sessions, {
    id: 's1',
    updatedAt: '2026-12-12T10:00:00Z',
    messages: [
      { id: 'm1', role: 'user', content: 'Explain quadratic equations please' },
      { id: 'm2', role: 'assistant', content: 'Updated reply.' },
    ],
  });
  assert.equal(sessions[0].id, 's1');
  assert.equal(sessions[0].messages[1].content, 'Updated reply.');
});

test('deleteChatSession removes only the selected session', () => {
  const initial = upsertChatSession(
    upsertChatSession([], {
      id: 's1',
      updatedAt: '2026-12-10T10:00:00Z',
      messages: [{ id: 'm1', role: 'user', content: 'First question' }],
    }),
    {
      id: 's2',
      updatedAt: '2026-12-11T10:00:00Z',
      messages: [{ id: 'm2', role: 'user', content: 'Second question' }],
    }
  );

  const afterDelete = deleteChatSession(initial, 's1');
  assert.equal(afterDelete.length, 1);
  assert.equal(afterDelete[0].id, 's2');
});

test('parseChatHistory recovers safely from malformed JSON and ignores invalid entries', () => {
  assert.deepEqual(parseChatHistory('not-json{'), []);
  const parsed = parseChatHistory(
    JSON.stringify([
      { id: 'bad', messages: 'not-array' },
      {
        id: 'good',
        updatedAt: '2026-12-11T08:00:00Z',
        messages: [{ id: 'm1', role: 'user', content: 'Hello EDU' }],
      },
    ])
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'Hello EDU');
  assert.equal(buildSessionTitle([{ role: 'assistant', content: 'Hi' }]), 'New Conversation');
});
