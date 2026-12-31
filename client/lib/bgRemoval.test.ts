import assert from 'node:assert/strict';
import test from 'node:test';
import { computeEdgeFallbackMask, isBenignMediaPipeInfoLog } from './bgRemoval.ts';

test('isBenignMediaPipeInfoLog identifies TFLite CPU delegate info messages without suppressing real errors', () => {
  assert.equal(
    isBenignMediaPipeInfoLog(['INFO: Created TensorFlow Lite XNNPACK delegate for CPU.']),
    true
  );
  assert.equal(isBenignMediaPipeInfoLog(['  info: Initialized 1 subgraph']), true);
  assert.equal(isBenignMediaPipeInfoLog(['E1215 19:59:09 StartGraph failed: INTERNAL']), false);
  assert.equal(isBenignMediaPipeInfoLog(['WARNING: Graph node skipped']), false);
  assert.equal(isBenignMediaPipeInfoLog([new Error('boom')]), false);
  assert.equal(isBenignMediaPipeInfoLog([]), false);
});

test('computeEdgeFallbackMask clears uniform outer background while preserving center subject', () => {
  const width = 12;
  const height = 12;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const inCenter = x >= 4 && x <= 7 && y >= 4 && y <= 8;
      rgba[idx] = inCenter ? 40 : 245;
      rgba[idx + 1] = inCenter ? 55 : 245;
      rgba[idx + 2] = inCenter ? 160 : 245;
      rgba[idx + 3] = 255;
    }
  }

  const mask = computeEdgeFallbackMask(rgba, width, height);
  assert.equal(mask[0], 0);
  assert.equal(mask[6 * width + 6], 1);
});
