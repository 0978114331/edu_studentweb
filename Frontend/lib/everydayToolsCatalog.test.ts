import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EVERYDAY_TOOLS_CATALOG,
  findEverydayToolBySlug,
  getEverydayToolsAsCatalogAiTools,
  isEverydayToolSlug,
  mergeAdminManageableTools,
  resolveEverydayToolRoute,
} from './everydayToolsCatalog.ts';
import { BUILT_IN_CATALOG_TOOLS, isCatalogFallbackId } from './toolCatalogSync.ts';

test('EVERYDAY_TOOLS_CATALOG defines 16 unique everyday tools with zero AI catalog slug collisions', () => {
  assert.equal(EVERYDAY_TOOLS_CATALOG.length, 16);
  const slugs = EVERYDAY_TOOLS_CATALOG.map((item) => item.slug);
  assert.equal(new Set(slugs).size, 16);

  const primaryCount = EVERYDAY_TOOLS_CATALOG.filter((item) => item.group === 'primary').length;
  const extraCount = EVERYDAY_TOOLS_CATALOG.filter((item) => item.group === 'extra').length;
  assert.equal(primaryCount, 6);
  assert.equal(extraCount, 10);

  const aiSlugs = new Set(BUILT_IN_CATALOG_TOOLS.map((tool) => tool.slug));
  for (const slug of slugs) {
    assert.equal(aiSlugs.has(slug), false, `Duplicate slug with AI tools: ${slug}`);
    assert.equal(isEverydayToolSlug(slug), true);
  }
});

test('getEverydayToolsAsCatalogAiTools uses fallback IDs and merges cleanly into Admin tools list', () => {
  const everydayAsAi = getEverydayToolsAsCatalogAiTools();
  assert.equal(everydayAsAi.length, 16);
  for (const tool of everydayAsAi) {
    assert.equal(isCatalogFallbackId(tool.id), true);
    assert.equal(tool.category, 'Everyday');
    assert.equal(tool.is_pro, false);
  }

  const merged = mergeAdminManageableTools(BUILT_IN_CATALOG_TOOLS, ['word-counter']);
  assert.equal(merged.length, BUILT_IN_CATALOG_TOOLS.length + 15);
  assert.equal(merged.some((t) => t.slug === 'video-downloader'), true);
  assert.equal(merged.some((t) => t.slug === 'word-counter'), false);
});

test('findEverydayToolBySlug and resolveEverydayToolRoute return valid routes', () => {
  assert.equal(findEverydayToolBySlug('unknown-tool'), null);
  assert.equal(resolveEverydayToolRoute('video-downloader'), '/video-downloader');
  assert.equal(resolveEverydayToolRoute('qr-code'), '/toolmore#qr-code-studio');
  assert.equal(resolveEverydayToolRoute('image-to-pdf'), '/toolmore?open=image-to-pdf');
  assert.equal(resolveEverydayToolRoute('percentage'), '/toolmore?open=percentage');
});
