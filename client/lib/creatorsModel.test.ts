import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getCreatorInitials,
  getCreatorPalette,
  resolveCreatorLinks,
  sanitizeCreatorHttpUrl,
  wrapCreatorIndex,
} from './creatorsModel';

test('getCreatorInitials extracts clean initials and skips honorifics', () => {
  assert.equal(getCreatorInitials('Kean Sinuon'), 'KS');
  assert.equal(getCreatorInitials('Mr. Ren Seang Houy'), 'RS');
  assert.equal(getCreatorInitials('Mr. khouv Chvea'), 'KC');
  assert.equal(getCreatorInitials('Sopheak'), 'SO');
  assert.equal(getCreatorInitials(''), 'ED');
});

test('sanitizeCreatorHttpUrl allows only http and https URLs', () => {
  assert.equal(sanitizeCreatorHttpUrl('https://github.com/edu'), 'https://github.com/edu');
  assert.equal(sanitizeCreatorHttpUrl('http://example.com/cv'), 'http://example.com/cv');
  assert.equal(sanitizeCreatorHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeCreatorHttpUrl('data:text/html,hi'), null);
  assert.equal(sanitizeCreatorHttpUrl('   '), null);
  assert.equal(sanitizeCreatorHttpUrl('not-a-url'), null);
});

test('resolveCreatorLinks merges member fields and site_content safely', () => {
  const links = resolveCreatorLinks(
    {
      id: 'c-1',
      avatar_url: 'https://cdn.example.com/avatar.jpg',
      portfolio_url: '',
      facebook_url: 'javascript:void(0)',
    },
    {
      'creators.item.c-1.portfolio': { value_en: 'https://portfolio.example.com', value_km: 'https://portfolio.example.com' },
      'creators.item.c-1.telegram': { value_en: 'https://t.me/edukhai', value_km: 'https://t.me/edukhai' },
      'creators.item.c-1.github': { value_en: 'https://github.com/edukh', value_km: 'https://github.com/edukh' },
    }
  );
  assert.equal(links.photo, 'https://cdn.example.com/avatar.jpg');
  assert.equal(links.portfolio, 'https://portfolio.example.com/');
  assert.equal(links.facebook, null);
  assert.equal(links.telegram, 'https://t.me/edukhai');
  assert.equal(links.github, 'https://github.com/edukh');
});

test('wrapCreatorIndex and getCreatorPalette handle boundaries and negative offsets', () => {
  assert.equal(wrapCreatorIndex(0, -1, 5), 4);
  assert.equal(wrapCreatorIndex(4, 1, 5), 0);
  assert.equal(wrapCreatorIndex(2, 1, 5), 3);
  assert.equal(wrapCreatorIndex(0, 1, 0), 0);
  assert.ok(getCreatorPalette(0).gradient.includes('linear-gradient'));
  assert.equal(getCreatorPalette(5).gradient, getCreatorPalette(0).gradient);
});
