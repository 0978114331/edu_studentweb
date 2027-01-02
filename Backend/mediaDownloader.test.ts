import test from 'node:test';
import assert from 'node:assert/strict';
import { getActiveExtractorMode, inspectMediaLink } from './mediaDownloaderService.ts';
import { parseMediaLink } from '../Frontend/lib/mediaDownloader.ts';

test('getActiveExtractorMode enables native-youtube for YouTube videos/shorts without external cobalt/yt-dlp', async () => {
  const savedCobalt = process.env.COBALT_API_URL;
  const savedYtdlp = process.env.YTDLP_BINARY_PATH;
  try {
    delete process.env.COBALT_API_URL;
    delete process.env.YTDLP_BINARY_PATH;

    const ytVideo = parseMediaLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.ok(ytVideo);
    const mode = await getActiveExtractorMode(ytVideo);
    assert.equal(mode, 'native-youtube');

    const ytPlaylist = parseMediaLink('https://www.youtube.com/playlist?list=PL1234567890');
    assert.ok(ytPlaylist);
    assert.equal(await getActiveExtractorMode(ytPlaylist), 'metadata_only');

    const tt = parseMediaLink('https://www.tiktok.com/@scout2015/video/6718335390845095173');
    assert.ok(tt);
    assert.equal(await getActiveExtractorMode(tt), 'native-tiktok');

    const fb = parseMediaLink('https://www.facebook.com/watch/?v=10153231379946729');
    assert.ok(fb);
    assert.equal(await getActiveExtractorMode(fb), 'native-facebook');

    const ig = parseMediaLink('https://www.instagram.com/reel/C12345abcde/');
    assert.ok(ig);
    assert.equal(await getActiveExtractorMode(ig), 'native-instagram');

    const sp = parseMediaLink('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT');
    assert.ok(sp);
    assert.equal(await getActiveExtractorMode(sp), 'metadata_only');
  } finally {
    if (savedCobalt !== undefined) process.env.COBALT_API_URL = savedCobalt;
    if (savedYtdlp !== undefined) process.env.YTDLP_BINARY_PATH = savedYtdlp;
  }
});

test('inspectMediaLink returns direct-download readiness for YouTube and rejects unsafe URLs', async () => {
  const invalid = await inspectMediaLink('http://127.0.0.1/watch?v=dQw4w9WgXcQ');
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.equal(invalid.status, 400);
    assert.equal(invalid.code, 'UNSUPPORTED_URL');
  }

  const savedCobalt = process.env.COBALT_API_URL;
  try {
    delete process.env.COBALT_API_URL;
    const yt = await inspectMediaLink('https://youtu.be/dQw4w9WgXcQ');
    assert.equal(yt.ok, true);
    if (yt.ok) {
      assert.equal(yt.parsed.platform, 'youtube');
      assert.equal(yt.extractorMode, 'native-youtube');
      assert.equal(yt.extractorConfigured, true);
      assert.equal(
        yt.canDirectDownload,
        yt.extractorWarning !== 'youtube_bot_check' && yt.extractorWarning !== 'youtube_unavailable'
      );
      assert.ok(Array.isArray(yt.extractedLinks));
      assert.ok(yt.thumbnailUrl?.includes('dQw4w9WgXcQ'));
    }
  } finally {
    if (savedCobalt !== undefined) process.env.COBALT_API_URL = savedCobalt;
  }
});
