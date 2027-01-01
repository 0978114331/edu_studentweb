import test from 'node:test';
import assert from 'node:assert/strict';
import type { AITool } from './supabase';
import {
  BUILT_IN_CATALOG_TOOLS,
  findFallbackCatalogToolBySlug,
  findMissingCatalogTools,
  isCatalogFallbackId,
  mergeToolsWithCatalog,
} from './toolCatalogSync';

const LEGACY_REMOTE_TOOLS: AITool[] = BUILT_IN_CATALOG_TOOLS.filter(
  (tool) => tool.slug !== 'ai-voice-report' && tool.slug !== 'photo-studio'
).map((tool, index) => ({
  ...tool,
  id: `11111111-1111-4111-8111-${String(index + 1).padStart(12, '0')}`,
}));

test('mergeToolsWithCatalog adds ai-voice-report when filtering by Audio on legacy Supabase DB', () => {
  const merged = mergeToolsWithCatalog([], {
    category: 'Audio',
    filterPro: 'all',
    sort: 'rating',
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].slug, 'ai-voice-report');
  assert.equal(merged[0].category, 'Audio');
  assert.equal(isCatalogFallbackId(merged[0].id), true);
});

test('mergeToolsWithCatalog respects free/pro filter when merging missing tools', () => {
  const proAudio = mergeToolsWithCatalog([], {
    category: 'Audio',
    filterPro: 'pro',
    sort: 'rating',
  });
  assert.equal(proAudio.length, 0);

  const freeAudio = mergeToolsWithCatalog([], {
    category: 'Audio',
    filterPro: 'free',
    sort: 'rating',
  });
  assert.equal(freeAudio.length, 1);
  assert.equal(freeAudio[0].slug, 'ai-voice-report');
});

test('mergeToolsWithCatalog avoids duplicating tools already stored in Supabase', () => {
  const fullWithVoice = BUILT_IN_CATALOG_TOOLS.map((tool, index) => ({
    ...tool,
    id: `22222222-2222-4222-8222-${String(index + 1).padStart(12, '0')}`,
  }));

  const merged = mergeToolsWithCatalog(fullWithVoice, { sort: 'rating' });
  const voiceMatches = merged.filter((t) => t.slug === 'ai-voice-report');
  assert.equal(voiceMatches.length, 1);
  assert.equal(isCatalogFallbackId(voiceMatches[0].id), false);
});

test('mergeToolsWithCatalog sorts combined list and applies limit for featured section', () => {
  const merged = mergeToolsWithCatalog(LEGACY_REMOTE_TOOLS, {
    sort: 'rating',
    limit: 8,
  });

  assert.equal(merged.length, 8);
  assert.equal(merged.some((t) => t.slug === 'ai-voice-report'), true);
});

test('findFallbackCatalogToolBySlug resolves ai-voice-report and photo-studio cleanly', () => {
  const voice = findFallbackCatalogToolBySlug('ai-voice-report');
  assert.ok(voice);
  assert.equal(voice.icon, 'Mic');
  assert.equal(voice.category, 'Audio');

  const studio = findFallbackCatalogToolBySlug('photo-studio');
  assert.ok(studio);
  assert.equal(studio.icon, 'Camera');
  assert.equal(studio.category, 'Photo');

  assert.equal(findMissingCatalogTools(LEGACY_REMOTE_TOOLS).length, 2);
  assert.equal(findFallbackCatalogToolBySlug('non-existent-tool'), null);
});
