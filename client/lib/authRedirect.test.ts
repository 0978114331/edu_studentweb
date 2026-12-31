import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANONICAL_APP_ORIGIN,
  getHomeRedirectUrl,
  getOAuthRedirectUrl,
  isChunkLoadFailure,
  parseOAuthCallbackError,
  resolveLegacyRedirectTarget,
  resolvePostAuthPath,
  resolvePostSignOutPath,
  shouldUseDirectGoogleGis,
} from './authRedirect';

test('auth and sign-out redirects target Home (/) and upgrade legacy/preview hosts to edusup.vercel.app', () => {
  assert.equal(resolvePostAuthPath(), '/');
  assert.equal(resolvePostSignOutPath(), '/');
  assert.equal(getHomeRedirectUrl('https://edusup.vercel.app'), `${CANONICAL_APP_ORIGIN}/`);
  assert.equal(getOAuthRedirectUrl('https://edusup.vercel.app/'), `${CANONICAL_APP_ORIGIN}/`);
  assert.equal(getOAuthRedirectUrl('https://edu-student-8acd.vercel.app'), `${CANONICAL_APP_ORIGIN}/`);
  assert.equal(
    getOAuthRedirectUrl('https://edu-student-8acd-git-main-school-ms-s-projects.vercel.app'),
    `${CANONICAL_APP_ORIGIN}/`
  );
  assert.equal(
    resolveLegacyRedirectTarget('https://edu-student-8acd.vercel.app/courses?id=1#top'),
    'https://edusup.vercel.app/courses?id=1#top'
  );
  assert.equal(resolveLegacyRedirectTarget('https://edusup.vercel.app/'), null);
  assert.equal(resolveLegacyRedirectTarget('http://localhost:3000/'), null);
  assert.equal(shouldUseDirectGoogleGis('edusup.vercel.app'), true);
  assert.equal(shouldUseDirectGoogleGis('edusup.com'), true);
  assert.equal(shouldUseDirectGoogleGis('edu-student-8acd.vercel.app'), false);
  assert.equal(
    shouldUseDirectGoogleGis('edu-student-8acd-git-main-school-ms-s-projects.vercel.app'),
    false
  );
  assert.equal(shouldUseDirectGoogleGis('ais-dev-abc123.asia-southeast1.run.app'), false);
});

test('parseOAuthCallbackError translates origin/redirect errors clearly and ignores clean URLs', () => {
  assert.equal(parseOAuthCallbackError('', '', 'km'), null);
  assert.equal(parseOAuthCallbackError('?code=abc123', '', 'en'), null);

  const kmMsg = parseOAuthCallbackError('?error=origin_mismatch', '', 'km');
  assert.ok(kmMsg && kmMsg.includes('Google Cloud Console'));

  const enMsg = parseOAuthCallbackError('', '#error_description=redirect_uri_mismatch', 'en');
  assert.ok(enMsg && enMsg.includes('Supabase URL Configuration'));
});

test('isChunkLoadFailure identifies dynamic import failures from stale deployments', () => {
  assert.equal(isChunkLoadFailure(new Error('Failed to fetch dynamically imported module: /assets/app.js')), true);
  assert.equal(isChunkLoadFailure(new Error('ChunkLoadError: Loading chunk 12 failed')), true);
  assert.equal(isChunkLoadFailure(new Error('Network timeout')), false);
});
