import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGravatarUrl,
  getAvatarGradient,
  getEmailDisplayName,
  getInitials,
  resolveUserAvatarCandidates,
  sha256Hex,
} from './userAvatar';

test('sha256Hex hashes normalized email consistently', async () => {
  const h1 = await sha256Hex('  Test@Example.COM ');
  const h2 = await sha256Hex('test@example.com');
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
});

test('getEmailDisplayName and getInitials extract clean labels', () => {
  assert.equal(getEmailDisplayName('chvea09781@gmail.com', 'Khouv Chvea'), 'Khouv Chvea');
  assert.equal(getEmailDisplayName('chvea09781@gmail.com', null), 'Chvea09781');
  assert.equal(getInitials('Khouv Chvea'), 'KC');
  assert.equal(getInitials('chvea09781@gmail.com'), 'CH');
});

test('resolveUserAvatarCandidates orders custom/OAuth URLs before Gravatar email URL', () => {
  const hash = 'abc123';
  const urls = resolveUserAvatarCandidates({
    profileAvatarUrl: null,
    metadataPicture: 'https://lh3.googleusercontent.com/a/photo.jpg',
    sha256EmailHash: hash,
  });
  assert.deepEqual(urls, [
    'https://lh3.googleusercontent.com/a/photo.jpg',
    buildGravatarUrl(hash),
  ]);
  assert.ok(getAvatarGradient('chvea09781@gmail.com').startsWith('from-'));
});
