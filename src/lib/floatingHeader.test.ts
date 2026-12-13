import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveFloatingVisibilityFromScroll,
  resolveFloatingVisibilityFromTouch,
} from './floatingHeader';

test('floating controls stay visible near top and hide on scroll down', () => {
  assert.equal(
    resolveFloatingVisibilityFromScroll({
      scrollTop: 10,
      prevScrollTop: 20,
      currentlyVisible: false,
    }),
    true
  );

  assert.equal(
    resolveFloatingVisibilityFromScroll({
      scrollTop: 60,
      prevScrollTop: 40,
      currentlyVisible: true,
    }),
    false
  );
});

test('floating controls immediately spring back on upward scroll or downward touch pull', () => {
  assert.equal(
    resolveFloatingVisibilityFromScroll({
      scrollTop: 50,
      prevScrollTop: 55,
      currentlyVisible: false,
    }),
    true
  );

  assert.equal(resolveFloatingVisibilityFromTouch(8, 100, false), true);
  assert.equal(resolveFloatingVisibilityFromTouch(-12, 100, true), false);
});
