import test from 'node:test';
import assert from 'node:assert/strict';
import { highlightLine, isBrowserRunnableLanguage } from './syntaxHighlight.ts';

test('highlightLine tokenizes keywords, strings, functions, numbers, and comments', () => {
  const tokens = highlightLine('const total = sum(10, 20); // calc', 'javascript');
  assert.ok(tokens.some((t) => t.type === 'keyword' && t.value === 'const'));
  assert.ok(tokens.some((t) => t.type === 'function' && t.value === 'sum'));
  assert.ok(tokens.some((t) => t.type === 'number' && t.value === '10'));
  assert.ok(tokens.some((t) => t.type === 'comment' && t.value.includes('calc')));
});

test('highlightLine tokenizes HTML tags, attributes, and strings', () => {
  const tokens = highlightLine('<div class="card">Hello</div>', 'html');
  assert.ok(tokens.some((t) => t.type === 'tag' && t.value === '<div'));
  assert.ok(tokens.some((t) => t.type === 'attr' && t.value === 'class'));
  assert.ok(tokens.some((t) => t.type === 'string' && t.value === '"card"'));
  assert.ok(tokens.some((t) => t.type === 'tag' && t.value === '</div'));
});

test('isBrowserRunnableLanguage classifies web vs compiled/script languages', () => {
  assert.equal(isBrowserRunnableLanguage('html'), 'html');
  assert.equal(isBrowserRunnableLanguage('svg'), 'html');
  assert.equal(isBrowserRunnableLanguage('js'), 'js');
  assert.equal(isBrowserRunnableLanguage('css'), 'css');
  assert.equal(isBrowserRunnableLanguage('cpp'), 'ai');
  assert.equal(isBrowserRunnableLanguage('python'), 'ai');
});
