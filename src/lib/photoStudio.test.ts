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
  applyStageDragDelta,
  buildStudioHistoryStorageKey,
  canExecutePhotoStudioGeneration,
  clampDragOffset,
  computeCoverDrawRect,
  computeOutfitOverlayRect,
  computePrintSheet8Grid,
  computePrintSheetGrid,
  computeSuitMaskCutoffY,
  createDemoPortraitDataUrl,
  loadUserStudioHistory,
  mergeStudioTemplates,
  parseCustomStudioTemplates,
  parseStudioHistoryItems,
  prependUserStudioHistoryItem,
  removeUserStudioHistoryItem,
  resolveBodyShapePreset,
  resolveGenderSamplePortraits,
  resolveNodeCardDefaultThumbnails,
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

test('canExecutePhotoStudioGeneration requires an uploaded user photo and blocks sample-only portraits', () => {
  assert.deepEqual(
    canExecutePhotoStudioGeneration({ hasUploadedPhoto: false, hasSourceImg: true, isProcessing: false }),
    { allowed: false, reason: 'NO_UPLOADED_PHOTO' }
  );
  assert.deepEqual(
    canExecutePhotoStudioGeneration({ hasUploadedPhoto: true, hasSourceImg: false, isProcessing: false }),
    { allowed: false, reason: 'NO_UPLOADED_PHOTO' }
  );
  assert.deepEqual(
    canExecutePhotoStudioGeneration({ hasUploadedPhoto: true, hasSourceImg: true, isProcessing: true }),
    { allowed: false, reason: 'PROCESSING' }
  );
  assert.deepEqual(
    canExecutePhotoStudioGeneration({ hasUploadedPhoto: true, hasSourceImg: true, isProcessing: false }),
    { allowed: true }
  );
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

test('resolveGenderSamplePortraits always returns strictly 2 buttons and overrides with latest Admin Male/Female uploads', () => {
  const defaultSlots = resolveGenderSamplePortraits(SAMPLE_PORTRAIT_PRESETS);
  assert.equal(defaultSlots.length, 2);
  assert.equal(defaultSlots[0].gender, 'male');
  assert.equal(defaultSlots[0].preset.id, 'sample-man');
  assert.equal(defaultSlots[0].isAdminCustom, false);
  assert.equal(defaultSlots[1].gender, 'female');
  assert.equal(defaultSlots[1].preset.id, 'sample-woman');
  assert.equal(defaultSlots[1].isAdminCustom, false);

  const mergedWithAdmin = mergeStudioTemplates([
    {
      id: 'custom-portrait-female-2',
      category: 'portrait',
      gender: 'female',
      labelEn: 'Admin Female New',
      labelKm: 'គំរូនារីថ្មី',
      imageUrl: 'https://example.com/female-new.jpg',
      createdAt: '2026-12-16T02:00:00Z',
    },
    {
      id: 'custom-portrait-female-1',
      category: 'portrait',
      gender: 'female',
      labelEn: 'Admin Female Older',
      labelKm: 'គំរូនារីចាស់',
      imageUrl: 'https://example.com/female-old.jpg',
      createdAt: '2026-12-16T01:00:00Z',
    },
    {
      id: 'custom-portrait-male-1',
      category: 'portrait',
      gender: 'male',
      labelEn: 'Admin Male Sample',
      labelKm: 'គំរូប្រុស',
      imageUrl: 'https://example.com/male-new.jpg',
      createdAt: '2026-12-16T01:30:00Z',
    },
  ]);

  // Merged catalog contains 5 portraits total, yet header switcher resolves strictly to 2 slots
  assert.equal(mergedWithAdmin.portraits.length, 5);
  const resolved = resolveGenderSamplePortraits(mergedWithAdmin.portraits);
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].gender, 'male');
  assert.equal(resolved[0].preset.imageUrl, 'https://example.com/male-new.jpg');
  assert.equal(resolved[0].isAdminCustom, true);
  assert.equal(resolved[1].gender, 'female');
  assert.equal(resolved[1].preset.imageUrl, 'https://example.com/female-new.jpg');
  assert.equal(resolved[1].isAdminCustom, true);
});

test('per-user studio history scopes records by account and supports prepend & delete safely', () => {
  assert.equal(buildStudioHistoryStorageKey('UserA@Example.com'), 'edu_photo_studio_history_v1:usera@example.com');
  assert.equal(buildStudioHistoryStorageKey(undefined), 'edu_photo_studio_history_v1:guest');
  assert.deepEqual(parseStudioHistoryItems('{bad'), []);

  const memoryStore = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => memoryStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memoryStore.set(k, v);
      },
      removeItem: (k: string) => {
        memoryStore.delete(k);
      },
    },
  };

  try {
    prependUserStudioHistoryItem('user-1', {
      id: 'hist-1',
      imageDataUrl: 'data:image/jpeg;base64,AAA',
      sizeId: '4x6',
      bgColor: '#1d4ed8',
      label: 'Passport 4x6',
      createdAt: '2026-12-16T03:00:00Z',
    });
    prependUserStudioHistoryItem('user-2', {
      id: 'hist-2',
      imageDataUrl: 'data:image/jpeg;base64,BBB',
      sizeId: '3x4',
      bgColor: '#b91c1c',
      label: 'Card 3x4',
      createdAt: '2026-12-16T03:05:00Z',
    });

    assert.equal(loadUserStudioHistory('user-1').length, 1);
    assert.equal(loadUserStudioHistory('user-1')[0].id, 'hist-1');
    assert.equal(loadUserStudioHistory('user-2').length, 1);
    assert.equal(loadUserStudioHistory('user-2')[0].id, 'hist-2');

    const afterRemove = removeUserStudioHistoryItem('user-1', 'hist-1');
    assert.equal(afterRemove.length, 0);
    assert.equal(loadUserStudioHistory('user-2').length, 1);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('resolveNodeCardDefaultThumbnails always returns real image URLs and prioritizes Admin custom assets', () => {
  const defaultCatalog = mergeStudioTemplates([]);
  const maleThumbs = resolveNodeCardDefaultThumbnails(defaultCatalog, 'male');
  assert.ok(maleThumbs.outfitUrl.includes('men'));
  assert.equal(maleThumbs.hairstyleUrl, '/assets/photo-studio/hair-neat-side-part.jpg');
  assert.ok(maleThumbs.glassesUrl.startsWith('/assets/photo-studio/glasses-'));

  const femaleThumbs = resolveNodeCardDefaultThumbnails(defaultCatalog, 'female');
  assert.ok(femaleThumbs.outfitUrl.includes('women'));
  assert.equal(femaleThumbs.hairstyleUrl, '/assets/photo-studio/hair-sleek-bob.jpg');

  const adminCatalog = mergeStudioTemplates([
    {
      id: 'custom-outfit-female-1',
      category: 'outfit',
      gender: 'female',
      labelEn: 'Admin Silk Blazer',
      labelKm: 'អាវសូត្រ Admin',
      imageUrl: 'https://example.com/admin-female-suit.jpg',
      createdAt: '2026-12-16T04:00:00Z',
    },
    {
      id: 'custom-glasses-1',
      category: 'glasses',
      gender: 'unisex',
      labelEn: 'Admin Glasses',
      labelKm: 'វែនតា Admin',
      imageUrl: 'https://example.com/admin-glasses.png',
      createdAt: '2026-12-16T04:00:00Z',
    },
  ]);
  const adminFemaleThumbs = resolveNodeCardDefaultThumbnails(adminCatalog, 'female');
  assert.equal(adminFemaleThumbs.outfitUrl, 'https://example.com/admin-female-suit.jpg');
  assert.equal(adminFemaleThumbs.glassesUrl, 'https://example.com/admin-glasses.png');
});

test('applyStageDragDelta moves portrait, suit collar/pan, and glasses safely within clamp limits', () => {
  const base = {
    panX: 0,
    panY: 0,
    collarOffset: 0,
    outfitPanX: 0,
    glassesOffsetX: 0,
    glassesOffsetY: 0,
  };

  const movedPortrait = applyStageDragDelta('portrait', 0.12, -0.8, base);
  assert.equal(movedPortrait.panX, 0.12);
  assert.equal(movedPortrait.panY, -0.45);

  const movedOutfit = applyStageDragDelta('outfit', 0.1, -0.08, base);
  assert.equal(movedOutfit.outfitPanX, 10);
  assert.equal(movedOutfit.collarOffset, -8);

  const movedGlasses = applyStageDragDelta('glasses', -0.5, 0.05, base);
  assert.equal(movedGlasses.glassesOffsetX, -0.3);
  assert.equal(movedGlasses.glassesOffsetY, 0.05);
});
