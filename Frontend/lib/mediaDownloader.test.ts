import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBytesLabel,
  formatDurationLabel,
  isAllowedThumbnailUrl,
  isPrivateOrReservedIpOrHost,
  parseMediaLink,
  sanitizeDownloadFilename,
  sanitizeMediaUrl,
} from './mediaDownloader.ts';

test('parseMediaLink recognizes YouTube, Shorts, Music, and Playlists', () => {
  const yt = parseMediaLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(yt?.platform, 'youtube');
  assert.equal(yt?.mediaId, 'dQw4w9WgXcQ');
  assert.equal(yt?.contentType, 'video');
  assert.equal(yt?.embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(yt?.supportsVideo, true);

  const short = parseMediaLink('https://youtube.com/shorts/abc123DEF45');
  assert.equal(short?.platform, 'youtube');
  assert.equal(short?.contentType, 'short');
  assert.equal(short?.mediaId, 'abc123DEF45');

  const youtuBe = parseMediaLink('youtu.be/dQw4w9WgXcQ');
  assert.equal(youtuBe?.platform, 'youtube');
  assert.equal(youtuBe?.mediaId, 'dQw4w9WgXcQ');

  const music = parseMediaLink('https://music.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(music?.platform, 'youtube');
  assert.equal(music?.contentType, 'music');

  const embed = parseMediaLink('https://www.youtube.com/embed/dQw4w9WgXcQ?si=123');
  assert.equal(embed?.platform, 'youtube');
  assert.equal(embed?.mediaId, 'dQw4w9WgXcQ');
  assert.equal(embed?.normalizedUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');

  const nocookieEmbed = parseMediaLink('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(nocookieEmbed?.platform, 'youtube');
  assert.equal(nocookieEmbed?.mediaId, 'dQw4w9WgXcQ');
  assert.equal(nocookieEmbed?.embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');

  const legacyV = parseMediaLink('https://www.youtube.com/v/dQw4w9WgXcQ');
  assert.equal(legacyV?.platform, 'youtube');
  assert.equal(legacyV?.mediaId, 'dQw4w9WgXcQ');

  const playlist = parseMediaLink('https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI');
  assert.equal(playlist?.platform, 'youtube');
  assert.equal(playlist?.contentType, 'playlist');
  assert.equal(playlist?.mediaId, 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI');

  const embedPlaylist = parseMediaLink('https://www.youtube-nocookie.com/embed/videoseries?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI');
  assert.equal(embedPlaylist?.platform, 'youtube');
  assert.equal(embedPlaylist?.contentType, 'playlist');
  assert.equal(embedPlaylist?.mediaId, 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI');
});

test('parseMediaLink recognizes Facebook, TikTok, Instagram, and Spotify links', () => {
  const fb = parseMediaLink('https://www.facebook.com/watch/?v=123456789012');
  assert.equal(fb?.platform, 'facebook');
  assert.equal(fb?.mediaId, '123456789012');
  assert.ok(fb?.embedUrl?.startsWith('https://www.facebook.com/plugins/video.php?'));

  const fbWatch = parseMediaLink('https://fb.watch/abcXYZ123/');
  assert.equal(fbWatch?.platform, 'facebook');

  const tt = parseMediaLink('https://www.tiktok.com/@scout2015/video/6718335390845095173');
  assert.equal(tt?.platform, 'tiktok');
  assert.equal(tt?.mediaId, '6718335390845095173');
  assert.equal(tt?.embedUrl, 'https://www.tiktok.com/player/v1/6718335390845095173');

  const ig = parseMediaLink('https://www.instagram.com/reel/C12345abcde/?igsh=foo');
  assert.equal(ig?.platform, 'instagram');
  assert.equal(ig?.contentType, 'reel');
  assert.equal(ig?.embedUrl, 'https://www.instagram.com/reel/C12345abcde/embed');

  const sp = parseMediaLink('https://open.spotify.com/intl-en/track/4cOdK2wGLETKBW3PvgPWqT');
  assert.equal(sp?.platform, 'spotify');
  assert.equal(sp?.contentType, 'track');
  assert.equal(sp?.drmProtected, true);
  assert.equal(sp?.supportsVideo, false);
  assert.equal(sp?.embedUrl, 'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT');
});

test('parseMediaLink and sanitizeMediaUrl reject unsafe schemes, spoofing hosts, and private IPs', () => {
  assert.equal(parseMediaLink('javascript:alert(1)'), null);
  assert.equal(parseMediaLink('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(parseMediaLink('file:///etc/passwd'), null);
  assert.equal(parseMediaLink('https://youtube.com.evil.example/watch?v=123456'), null);
  assert.equal(parseMediaLink('https://notfacebook.com/watch/?v=123456'), null);
  assert.equal(parseMediaLink('https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(parseMediaLink('http://127.0.0.1/watch?v=123456'), null);
  assert.equal(parseMediaLink('http://169.254.169.254/latest/meta-data/'), null);
  assert.equal(parseMediaLink('//www.youtube.com/watch?v=dQw4w9WgXcQ'), null);

  assert.equal(isPrivateOrReservedIpOrHost('localhost'), true);
  assert.equal(isPrivateOrReservedIpOrHost('10.0.0.5'), true);
  assert.equal(isPrivateOrReservedIpOrHost('192.168.1.10'), true);
  assert.equal(isPrivateOrReservedIpOrHost('172.16.0.1'), true);
  assert.equal(isPrivateOrReservedIpOrHost('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIpOrHost('8.8.8.8'), false);
  assert.equal(sanitizeMediaUrl('javascript:alert(1)'), null);
  assert.equal(isAllowedThumbnailUrl('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'), true);
  assert.equal(isAllowedThumbnailUrl('https://evil.example/pic.jpg'), false);
});

test('sanitizeDownloadFilename, formatDurationLabel, and formatBytesLabel handle edge cases', () => {
  assert.equal(sanitizeDownloadFilename('My Video: Part 1/2?*<>', 'mp4'), 'My Video Part 1 2.mp4');
  assert.equal(sanitizeDownloadFilename('', 'mp3'), 'media-download.mp3');
  assert.equal(formatDurationLabel(125), '2:05');
  assert.equal(formatDurationLabel(3661), '1:01:01');
  assert.equal(formatDurationLabel(null), null);
  assert.equal(formatBytesLabel(512), '512 B');
  assert.equal(formatBytesLabel(4096), '4 KB');
  assert.equal(formatBytesLabel(2_621_440), '2.5 MB');
  assert.equal(formatBytesLabel(0), null);
  assert.equal(isAllowedThumbnailUrl('https://www.tikwm.com/video/media/cover/sample.webp'), true);
});
