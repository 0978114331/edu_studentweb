import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTIRE_PRESETS,
  EYEGLASSES_PRESETS,
  PHOTO_SIZE_PRESETS,
  PHOTO_OUTFIT_TEMPLATES,
  BACKGROUND_PRESETS,
  clampDragOffset,
  computeCoverDrawRect,
  computeOutfitOverlayRect,
  computePrintSheetGrid,
  computeSuitMaskCutoffY,
} from './photoStudio';

test('photo size presets default to 4x6 and include 4x5, 3x4, 2x3, passport, and 1:1 dimensions', () => {
  const ids = PHOTO_SIZE_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, ['4x6', '4x5', '3x4', '2x3', '3.5x4.5', '1x1']);

  const fourBySix = PHOTO_SIZE_PRESETS.find((p) => p.id === '4x6');
  assert.ok(fourBySix);
  assert.equal(fourBySix.widthPx, 945);
  assert.equal(fourBySix.heightPx, 1417);
  assert.ok(Math.abs(fourBySix.aspectRatio - 4 / 6) < 1e-6);

  const fourByFive = PHOTO_SIZE_PRESETS.find((p) => p.id === '4x5');
  assert.ok(fourByFive);
  assert.equal(fourByFive.widthPx, 945);
  assert.equal(fourByFive.heightPx, 1181);
});

test('formal outfit templates include all 16 local studio assets and exist on disk', () => {
  assert.equal(PHOTO_OUTFIT_TEMPLATES.length, 16);
  for (const tpl of PHOTO_OUTFIT_TEMPLATES) {
    assert.ok(
      tpl.imageUrl.startsWith('/assets/aistudio/') || tpl.imageUrl.startsWith('/assets/photo-studio/')
    );
    const diskPath = path.join(process.cwd(), 'public', tpl.imageUrl.replace(/^\//, ''));
    assert.equal(fs.existsSync(diskPath), true, `Missing outfit asset: ${diskPath}`);
    if (tpl.isPreCutout) {
      assert.equal(tpl.collarTopFrac, 0);
    } else {
      assert.ok(tpl.collarTopFrac > 0.3 && tpl.collarTopFrac < 0.8);
    }
  }
});

test('expanded attire and eyeglasses presets provide rich formal studio options and valid cutout files', () => {
  assert.ok(ATTIRE_PRESETS.length >= 8);
  assert.ok(ATTIRE_PRESETS.some((a) => a.id === 'student-uniform'));
  assert.ok(ATTIRE_PRESETS.some((a) => a.id === 'academic-gown'));
  assert.ok(EYEGLASSES_PRESETS.length >= 11);
  assert.ok(EYEGLASSES_PRESETS.some((g) => g.id === 'bold-black-frame'));
  assert.ok(EYEGLASSES_PRESETS.some((g) => g.id === 'browline-clubmaster'));
  assert.ok(EYEGLASSES_PRESETS.some((g) => g.id === 'classic-black'));
  assert.ok(EYEGLASSES_PRESETS.some((g) => g.id === 'gold-round'));
  for (const gl of EYEGLASSES_PRESETS) {
    if (gl.imageUrl) {
      const diskPath = path.join(process.cwd(), 'public', gl.imageUrl.replace(/^\//, ''));
      assert.equal(fs.existsSync(diskPath), true, `Missing glasses asset: ${diskPath}`);
    }
  }
});

test('background presets provide crisp standard studio colors', () => {
  assert.ok(BACKGROUND_PRESETS.length >= 6);
  for (const bg of BACKGROUND_PRESETS) {
    assert.match(bg.hex, /^#[0-9a-fA-F]{6}$/);
  }
});

test('computeCoverDrawRect scales to cover and centers by default', () => {
  const rect = computeCoverDrawRect(1000, 1000, 800, 1000, 1, 0, 0);
  assert.equal(rect.dw, 1000);
  assert.equal(rect.dh, 1000);
  assert.equal(rect.dx, -100);
  assert.equal(rect.dy, 0);

  const zoomed = computeCoverDrawRect(1000, 1000, 800, 1000, 1.5, 0.1, -0.05);
  assert.equal(zoomed.dw, 1500);
  assert.equal(zoomed.dh, 1500);
  assert.equal(zoomed.dx, (800 - 1500) / 2 + 80);
  assert.equal(zoomed.dy, (1000 - 1500) / 2 - 50);
});

test('computeOutfitOverlayRect positions suit torso and applies horizontal/vertical drag offsets', () => {
  const rect = computeOutfitOverlayRect(945, 1417, 600, 320, 0, 100, 0);
  assert.ok(rect.dw > 945);
  assert.ok(rect.dy > 800 && rect.dy < 950);
  assert.ok(rect.dh > 400);

  const shifted = computeOutfitOverlayRect(945, 1417, 600, 320, -5, 100, 10);
  assert.ok(Math.abs((shifted.dx - rect.dx) - 94.5) < 0.01);
  assert.ok(Math.abs((shifted.dy - rect.dy) - (-0.05 * 1417)) < 0.01);
});

test('clampDragOffset bounds coordinates safely', () => {
  assert.equal(clampDragOffset(0.95, -0.6, 0.6), 0.6);
  assert.equal(clampDragOffset(-0.95, -0.6, 0.6), -0.6);
  assert.equal(clampDragOffset(Number.NaN, -0.6, 0.6), 0);
});

test('computeSuitMaskCutoffY clips outer shoulders earlier than center neck column', () => {
  const dstW = 945;
  const dstH = 1417;
  const suitTopY = 900;
  const centerY = computeSuitMaskCutoffY(dstW * 0.5, dstW, dstH, suitTopY, 100);
  const shoulderY = computeSuitMaskCutoffY(dstW * 0.82, dstW, dstH, suitTopY, 100);
  assert.ok(centerY > shoulderY + 120);
  assert.ok(shoulderY <= suitTopY + dstH * 0.02);
});

test('computePrintSheetGrid packs 4x6 and 4x5 photos cleanly on a 4R 1800x1200 print sheet', () => {
  const sheet4x6 = computePrintSheetGrid(945, 1417);
  assert.equal(sheet4x6.sheetW, 1800);
  assert.equal(sheet4x6.sheetH, 1200);
  assert.equal(sheet4x6.positions.length, 4);

  const sheet4x5 = computePrintSheetGrid(945, 1181);
  assert.ok(sheet4x5.positions.length >= 4);
  for (const pos of sheet4x6.positions) {
    assert.ok(pos.x >= 0 && pos.x + pos.w <= sheet4x6.sheetW);
    assert.ok(pos.y >= 0 && pos.y + pos.h <= sheet4x6.sheetH);
  }
});
