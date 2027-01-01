import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSseBuffer } from './sseParser.ts';

test('parseSseBuffer parses complete SSE events and preserves incomplete tail', () => {
  const chunk =
    'data: {"text":"Hello "}\n\n' +
    'data: {"text":"world"}\n\n' +
    'data: {"text":"part';

  const { events, remainder } = parseSseBuffer(chunk);
  assert.deepEqual(events, [{ text: 'Hello ' }, { text: 'world' }]);
  assert.equal(remainder, 'data: {"text":"part');
});

test('parseSseBuffer handles CRLF, error frames, and done frames', () => {
  const chunk =
    'data: {"error":"Quota exceeded"}\r\n\r\n' +
    'data: {"done":true}\r\n\r\n';

  const { events, remainder } = parseSseBuffer(chunk);
  assert.deepEqual(events, [{ error: 'Quota exceeded' }, { done: true }]);
  assert.equal(remainder, '');
});
