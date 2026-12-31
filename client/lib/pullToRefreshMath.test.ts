import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePullProgress,
  PULL_DEADZONE_PX,
  PULL_MAX_VISUAL_PX,
  PULL_RAW_THRESHOLD_PX,
} from './pullToRefreshMath';

test('computePullProgress ignores upward drags, scrolled pages, and small micro-touches', () => {
  assert.deepEqual(computePullProgress(150, false), {
    pullDistance: 0,
    progress: 0,
    shouldTrigger: false,
  });

  assert.deepEqual(computePullProgress(-40, true), {
    pullDistance: 0,
    progress: 0,
    shouldTrigger: false,
  });

  assert.deepEqual(computePullProgress(PULL_DEADZONE_PX, true), {
    pullDistance: 0,
    progress: 0,
    shouldTrigger: false,
  });
});

test('computePullProgress requires a firm pull >= 120px to trigger refresh and caps visual travel', () => {
  const lightPull = computePullProgress(65, true);
  assert.ok(lightPull.pullDistance > 0);
  assert.equal(lightPull.shouldTrigger, false);

  const firmPull = computePullProgress(PULL_RAW_THRESHOLD_PX, true);
  assert.equal(firmPull.shouldTrigger, true);
  assert.equal(firmPull.progress, 1);

  const extremePull = computePullProgress(600, true);
  assert.ok(extremePull.pullDistance <= PULL_MAX_VISUAL_PX);
  assert.equal(extremePull.shouldTrigger, true);
});
