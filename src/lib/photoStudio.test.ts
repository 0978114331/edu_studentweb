import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BODY_SHAPE_PRESETS,
  EYEGLASSES_PRESETS,
  FRAME_PRESETS,
  HAIRSTYLE_PRESETS,
  PHOTO_SIZE_PRESETS,
  PHOTO_OUTFIT_TEMPLATES,
  SAMPLE_PORTRAIT_PRESETS,
  BACKGROUND_PRESETS,
  STUDIO_AUTO_ENHANCE_TONE,
  clampDragOffset,
  computeCoverDrawRect,
  computeOutfitOverlayRect,
  computePrintSheet8Grid,
  computePrintSheetGrid,
  computeSuitMaskCutoffY,
  createDemoPortraitDataUrl,
  mergeStudioTemplates,
  parseCustomStudioTemplates,
  resolveBodyShapePreset,
  resolveStudioFailoverOrder,
  shouldChargeStudioAction,
} from './photoStudio';

test('photo size presets default to 4x6 and include physical cm dimensions for exact DPI printing', () => {
  const ids = PHOTO_SIZE_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, ['4x6', '4x5', '3x4', '2x3', '3.5x4.5', '1x1']);

  const fourBySix = PHOTO_SIZE_PRESETS.find((p) => p.id === '4x6');
  assert.ok(fourBySix);
  assert.equal(fourBySix.widthPx, 945);
  assert.equal(fourBySix.heightPx, 1417);
  assert.equal(fourBySix.physicalWidthCm, 4);
  assert.equal(fourBySix.physicalHeightCm, 6);
  assert.ok(Math.abs(fourBySix.aspectRatio - 4 / 6) < 1e-6);

  const fourByFive = PHOTO_SIZE_PRESETS.find((p) => p.id === '4x5');
  assert.ok(fourByFive);
  assert.equal(fourByFive.widthPx, 945);
  assert.equal(fourByFive.heightPx, 1181);
  assert.equal(fourByFive.physicalWidthCm, 4);
  assert.equal(fourByFive.physicalHeightCm, 5);
});

test('photorealistic sample portraits and hairstyle presets exist on disk', () => {
  assert.ok(SAMPLE_PORTRAIT_PRESETS.length >= 2);
  assert.equal(createDemoPortraitDataUrl(), SAMPLE_PORTRAIT_PRESETS[0].imageUrl);
  assert.ok(SAMPLE_PORTRAIT_PRESETS.some((s) => s.gender === 'male'));
  assert.ok(SAMPLE_PORTRAIT_PRESETS.some((s) => s.gender === 'female'));
  for (const sample of SAMPLE_PORTRAIT_PRESETS) {
    const diskPath = path.join(process.cwd(), 'public', sample.imageUrl.replace(/^\//, ''));
    assert.equal(fs.existsSync(diskPath), true, `Missing sample portrait: ${diskPath}`);
  }

  assert.equal(HAIRSTYLE_PRESETS.length, 5);
  assert.equal(HAIRSTYLE_PRESETS[0].id, 'none');
  for (const hair of HAIRSTYLE_PRESETS.filter((h) => h.id !== 'none')) {
    assert.ok(hair.imageUrl && hair.imageUrl.startsWith('/assets/photo-studio/'));
    const diskPath = path.join(process.cwd(), 'public', hair.imageUrl.replace(/^\//, ''));
    assert.equal(fs.existsSync(diskPath), true, `Missing hairstyle asset: ${diskPath}`);
  }
});

test('formal outfit templates provide 6 photorealistic Male & Female fashion images on disk', () => {
  assert.equal(PHOTO_OUTFIT_TEMPLATES.length, 6);
  assert.ok(PHOTO_OUTFIT_TEMPLATES.some((o) => o.gender === 'male'));
  assert.ok(PHOTO_OUTFIT_TEMPLATES.some((o) => o.gender === 'female'));
  for (const tpl of PHOTO_OUTFIT_TEMPLATES) {
    assert.ok(tpl.imageUrl.startsWith('/assets/photo-studio/outfit_'));
    assert.equal(tpl.imageUrl.endsWith('.jpg'), true);
    const diskPath = path.join(process.cwd(), 'public', tpl.imageUrl.replace(/^\//, ''));
    assert.equal(fs.existsSync(diskPath), true, `Missing photorealistic outfit asset: ${diskPath}`);
  }
});

test('body shape presets and silent 3-tier failover order are deterministic', () => {
  assert.ok(BODY_SHAPE_PRESETS.length >= 5);
  assert.equal(resolveBodyShapePreset('athletic').shoulderScale, 1.1);
  assert.equal(resolveBodyShapePreset('slim').shoulderScale, 0.93);
  assert.equal(resolveBodyShapePreset('unknown-id').id, 'standard');
  assert.deepEqual(resolveStudioFailoverOrder(), ['openai', 'gemini', 'cloud']);
});

test('eyeglasses presets provide none plus 5 real transparent cutouts and streamlined frames', () => {
  assert.equal(EYEGLASSES_PRESETS.length, 6);
  assert.equal(EYEGLASSES_PRESETS[0].id, 'none');
  const realGlasses = EYEGLASSES_PRESETS.filter((g) => g.id !== 'none');
  assert.equal(realGlasses.length, 5);
  for (const gl of realGlasses) {
    assert.ok(gl.imageUrl && gl.imageUrl.startsWith('/assets/photo-studio/'));
    const diskPath = path.join(process.cwd(), 'public', gl.imageUrl.replace(/^\//, ''));
    assert.equal(fs.existsSync(diskPath), true, `Missing glasses asset: ${diskPath}`);
  }

  assert.deepEqual(
    FRAME_PRESETS.map((f) => f.id),
    ['none', 'thin-white', 'rounded']
  );
});

test('parseCustomStudioTemplates and mergeStudioTemplates combine Admin Supabase items cleanly', () => {
  assert.deepEqual(parseCustomStudioTemplates(null), []);
  assert.deepEqual(parseCustomStudioTemplates('{bad json'), []);
  const items = parseCustomStudioTemplates(
    JSON.stringify([
      {
        id: 'c-outfit-1',
        category: 'outfit',
        gender: 'female',
        labelEn: 'Khmer Silk Jacket',
        labelKm: 'អាវសូត្រខ្មែរ',
        imageUrl: 'https://example.com/silk.png',
        description: 'Traditional silk jacket',
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'c-portrait-1',
        category: 'portrait',
        gender: 'male',
        labelEn: 'Sample Male Graduate',
        labelKm: 'គំរូនិស្សិតប្រុស',
        imageUrl: 'https://example.com/male.jpg',
        createdAt: '2026-01-01T00:00:00Z',
      },
      { invalid: true },
    ])
  );
  assert.equal(items.length, 2);
  assert.equal(items[0].gender, 'female');
  assert.equal(items[1].gender, 'male');
  const merged = mergeStudioTemplates(items);
  assert.equal(merged.outfits.length, PHOTO_OUTFIT_TEMPLATES.length + 1);
  assert.equal(merged.portraits.length, SAMPLE_PORTRAIT_PRESETS.length + 1);
});

test('shouldChargeStudioAction charges at most once per portrait session and skips unlimited plans', () => {
  assert.equal(shouldChargeStudioAction(false, false), true);
  assert.equal(shouldChargeStudioAction(true, false), false);
  assert.equal(shouldChargeStudioAction(false, true), false);
  assert.equal(shouldChargeStudioAction(true, true), false);
  assert.ok(STUDIO_AUTO_ENHANCE_TONE.brightness >= 100);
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

test('computePrintSheet8Grid arranges 8 exact physical-cm cells at 300 DPI on A4', () => {
  const layout4x6 = computePrintSheet8Grid(4, 6);
  assert.equal(layout4x6.sheetW, 2480);
  assert.equal(layout4x6.sheetH, 3508);
  assert.equal(layout4x6.positions.length, 8);
  for (const cell of layout4x6.positions) {
    assert.equal(cell.w, 472);
    assert.equal(cell.h, 709);
    assert.ok(cell.x >= 0 && cell.x + cell.w <= layout4x6.sheetW);
    assert.ok(cell.y >= 0 && cell.y + cell.h <= layout4x6.sheetH);
  }

  const layout5x5 = computePrintSheet8Grid(5, 5);
  assert.equal(layout5x5.positions.length, 8);
  for (const cell of layout5x5.positions) {
    assert.equal(cell.w, 591);
    assert.equal(cell.h, 591);
    assert.ok(cell.x >= 0 && cell.x + cell.w <= layout5x5.sheetW);
    assert.ok(cell.y >= 0 && cell.y + cell.h <= layout5x5.sheetH);
  }
});
