import test from 'node:test';
import assert from 'node:assert/strict';
import { computeNextScrollChrome, type ScrollChromeState } from './useMobileScrollChrome.ts';

test('computeNextScrollChrome keeps header and footer visible near top of page (scrollY <= 16)', () => {
  const hidden: ScrollChromeState = {
    lastScrollY: 120,
    headerVisible: false,
    footerVisible: false,
  };
  const next = computeNextScrollChrome(hidden, 12);
  assert.equal(next.headerVisible, true);
  assert.equal(next.footerVisible, true);
  assert.equal(next.lastScrollY, 12);
});

test('computeNextScrollChrome keeps chrome visible when lockVisible is true', () => {
  const prev: ScrollChromeState = {
    lastScrollY: 100,
    headerVisible: false,
    footerVisible: false,
  };
  const next = computeNextScrollChrome(prev, 240, { lockVisible: true });
  assert.equal(next.headerVisible, true);
  assert.equal(next.footerVisible, true);
});

test('computeNextScrollChrome hides header first then footer staggered when scrolling down', () => {
  const top: ScrollChromeState = {
    lastScrollY: 20,
    headerVisible: true,
    footerVisible: true,
  };
  const step1 = computeNextScrollChrome(top, 64);
  assert.equal(step1.headerVisible, false);
  assert.equal(step1.footerVisible, true);

  const step2 = computeNextScrollChrome(step1, 110);
  assert.equal(step2.headerVisible, false);
  assert.equal(step2.footerVisible, false);
});

test('computeNextScrollChrome reveals both header and footer on upward scroll delta', () => {
  const hidden: ScrollChromeState = {
    lastScrollY: 180,
    headerVisible: false,
    footerVisible: false,
  };
  const stepUp = computeNextScrollChrome(hidden, 168);
  assert.equal(stepUp.headerVisible, true);
  assert.equal(stepUp.footerVisible, true);
});
