import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LONG_PRESS_DURATION_MS,
  canSaveEditedMessage,
  sliceConversationForEdit,
} from './chatMessageEdit';

test('LONG_PRESS_DURATION_MS is at least 400ms for intentional mobile hold', () => {
  assert.ok(LONG_PRESS_DURATION_MS >= 400 && LONG_PRESS_DURATION_MS <= 700);
});

test('canSaveEditedMessage requires non-empty text or existing attachment', () => {
  assert.equal(canSaveEditedMessage('', false), false);
  assert.equal(canSaveEditedMessage('   ', false), false);
  assert.equal(canSaveEditedMessage('  hello  ', false), true);
  assert.equal(canSaveEditedMessage('   ', true), true);
});

test('sliceConversationForEdit preserves messages prior to the edited message', () => {
  const msgs = ['u1', 'a1', 'u2', 'a2'];
  assert.deepEqual(sliceConversationForEdit(msgs, 0), []);
  assert.deepEqual(sliceConversationForEdit(msgs, 2), ['u1', 'a1']);
  assert.deepEqual(sliceConversationForEdit(msgs, 10), ['u1', 'a1', 'u2', 'a2']);
});
