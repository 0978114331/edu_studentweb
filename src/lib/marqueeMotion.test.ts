import test from 'node:test';
import assert from 'node:assert/strict';
import { stepPingPongSlide, wrapMarqueeScrollLeft } from './marqueeMotion';

test('wrapMarqueeScrollLeft wraps forward past halfWidth seamlessly', () => {
  assert.equal(wrapMarqueeScrollLeft(0, 600), 0);
  assert.equal(wrapMarqueeScrollLeft(320, 600), 320);
  assert.equal(wrapMarqueeScrollLeft(600, 600), 0);
  assert.equal(wrapMarqueeScrollLeft(615, 600), 15);
  assert.equal(wrapMarqueeScrollLeft(-10, 600), 590);
});

test('stepPingPongSlide moves forward and backward cleanly across slides', () => {
  let state: { index: number; direction: 1 | -1 } = { index: 0, direction: 1 };
  const sequence: number[] = [state.index];
  for (let i = 0; i < 6; i++) {
    state = stepPingPongSlide(state.index, state.direction, 3);
    sequence.push(state.index);
  }
  assert.deepEqual(sequence, [0, 1, 2, 1, 0, 1, 2]);
});
