import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HERO_SLIDE_IMAGE_MAX_BYTES,
  HERO_SLIDE_VIDEO_MAX_BYTES,
  HERO_SLIDE_VIDEO_MAX_SECONDS,
  computeHeroScrollTransform,
  computeVideoProgress,
  getNextSlideIndexSkippingFailed,
  shouldLoadVideoForSlide,
  validateHeroMediaDescriptor,
  validateHeroMediaMagicBytes,
  parseHeroSlidesJson,
  sanitizeHeroMediaUrl,
  isCacheableHeroMediaUrl,
} from './heroSlides';

test('validateHeroMediaDescriptor accepts valid JPG/PNG/WebP images up to 2 MB and rejects > 2 MB', () => {
  const validPng = validateHeroMediaDescriptor({
    fileName: 'hero-banner.png',
    mimeType: 'image/png',
    sizeBytes: HERO_SLIDE_IMAGE_MAX_BYTES,
  });
  assert.equal(validPng.ok, true);
  assert.equal(validPng.mediaType, 'image');

  const tooBigImg = validateHeroMediaDescriptor({
    fileName: 'hero-banner.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: HERO_SLIDE_IMAGE_MAX_BYTES + 1,
  });
  assert.equal(tooBigImg.ok, false);
  assert.match(tooBigImg.errorKm ?? '', /2 MB/);

  const badImgExt = validateHeroMediaDescriptor({
    fileName: 'animated.gif',
    mimeType: 'image/gif',
    sizeBytes: 100_000,
    expectedKind: 'image',
  });
  assert.equal(badImgExt.ok, false);
  assert.match(badImgExt.errorKm ?? '', /JPG, PNG.*WebP/);
});

test('validateHeroMediaDescriptor allows MP4 videos up to 20 MB, warns > 10 MB, and rejects > 20 MB or non-MP4', () => {
  const under10 = validateHeroMediaDescriptor({
    fileName: 'promo.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 8 * 1024 * 1024,
  });
  assert.equal(under10.ok, true);
  assert.equal(under10.mediaType, 'video');
  assert.equal(under10.warningsKm.length, 0);

  const exact20 = validateHeroMediaDescriptor({
    fileName: 'promo-hd.mp4',
    mimeType: 'video/mp4',
    sizeBytes: HERO_SLIDE_VIDEO_MAX_BYTES,
  });
  assert.equal(exact20.ok, true);
  assert.equal(exact20.mediaType, 'video');
  assert.equal(exact20.warningsKm.length, 1);
  assert.match(exact20.warningsKm[0], /10 MB/);

  const over20 = validateHeroMediaDescriptor({
    fileName: 'too-big.mp4',
    mimeType: 'video/mp4',
    sizeBytes: HERO_SLIDE_VIDEO_MAX_BYTES + 512,
  });
  assert.equal(over20.ok, false);
  assert.match(over20.errorKm ?? '', /20 MB/);

  const webmRejected = validateHeroMediaDescriptor({
    fileName: 'clip.webm',
    mimeType: 'video/webm',
    sizeBytes: 1_000_000,
  });
  assert.equal(webmRejected.ok, false);
  assert.match(webmRejected.errorKm ?? '', /MP4 \(H\.264/);

  const webmVideoOnly = validateHeroMediaDescriptor({
    fileName: 'clip.webm',
    mimeType: 'video/webm',
    sizeBytes: 1_000_000,
    expectedKind: 'video',
  });
  assert.equal(webmVideoOnly.ok, false);
  assert.match(webmVideoOnly.errorKm ?? '', /MP4 \(H\.264\)/);
});

test('validateHeroMediaMagicBytes verifies real signatures and rejects HEVC/VP9 disguised as MP4', () => {
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(validateHeroMediaMagicBytes(jpegBytes, 'image').ok, true);

  const fakeMp4 = new TextEncoder().encode('<svg>not a video</svg>');
  const fakeRes = validateHeroMediaMagicBytes(fakeMp4, 'video');
  assert.equal(fakeRes.ok, false);
  assert.match(fakeRes.errorKm ?? '', /MP4/);

  const validAvcMp4 = new Uint8Array(64);
  validAvcMp4.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32], 0);
  validAvcMp4.set(new TextEncoder().encode('avc1'), 20);
  assert.equal(validateHeroMediaMagicBytes(validAvcMp4, 'video').ok, true);

  const hevcMp4 = new Uint8Array(64);
  hevcMp4.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32], 0);
  hevcMp4.set(new TextEncoder().encode('hvc1'), 20);
  const hevcRes = validateHeroMediaMagicBytes(hevcMp4, 'video');
  assert.equal(hevcRes.ok, false);
  assert.match(hevcRes.errorKm ?? '', /H\.264/);
});

test('computeVideoProgress tracks video time and caps advancement at 15 seconds', () => {
  const mid = computeVideoProgress({ currentTime: 5, duration: 10 });
  assert.equal(mid.effectiveMax, 10);
  assert.equal(mid.progress, 0.5);
  assert.equal(mid.shouldAdvance, false);

  const longVideo = computeVideoProgress({ currentTime: 7.5, duration: 28 });
  assert.equal(longVideo.effectiveMax, HERO_SLIDE_VIDEO_MAX_SECONDS);
  assert.equal(longVideo.progress, 0.5);
  assert.equal(longVideo.shouldAdvance, false);

  const cappedEnd = computeVideoProgress({ currentTime: 15, duration: 28 });
  assert.equal(cappedEnd.progress, 1);
  assert.equal(cappedEnd.shouldAdvance, true);
});

test('shouldLoadVideoForSlide only loads current or about-to-play next slide and respects reduced motion', () => {
  assert.equal(
    shouldLoadVideoForSlide({
      slideIndex: 0,
      activeIndex: 0,
      totalSlides: 4,
      progress: 0.1,
      reducedMotion: false,
    }),
    true
  );
  // Slide 1 shouldn't load early at 0.1 progress
  assert.equal(
    shouldLoadVideoForSlide({
      slideIndex: 1,
      activeIndex: 0,
      totalSlides: 4,
      progress: 0.1,
      reducedMotion: false,
    }),
    false
  );
  // Slide 1 loads once slide 0 is about to finish (>= 0.55)
  assert.equal(
    shouldLoadVideoForSlide({
      slideIndex: 1,
      activeIndex: 0,
      totalSlides: 4,
      progress: 0.7,
      reducedMotion: false,
    }),
    true
  );
  // Slide 2 never loads while slide 0 is playing
  assert.equal(
    shouldLoadVideoForSlide({
      slideIndex: 2,
      activeIndex: 0,
      totalSlides: 4,
      progress: 0.9,
      reducedMotion: false,
    }),
    false
  );
  // With reduced motion, videos never auto-load
  assert.equal(
    shouldLoadVideoForSlide({
      slideIndex: 0,
      activeIndex: 0,
      totalSlides: 4,
      progress: 0.5,
      reducedMotion: true,
    }),
    false
  );
});

test('getNextSlideIndexSkippingFailed skips broken video slides cleanly', () => {
  const slides = [{ id: 'a' }, { id: 'b-broken' }, { id: 'c' }];
  const failed = new Set(['b-broken']);
  assert.equal(
    getNextSlideIndexSkippingFailed({ currentIndex: 0, slides, failedIds: failed }),
    2
  );
  assert.equal(
    getNextSlideIndexSkippingFailed({ currentIndex: 1, slides, failedIds: failed }),
    2
  );
});

test('parseHeroSlidesJson normalizes posterUrl and video vs image durations', () => {
  const parsed = parseHeroSlidesJson(
    JSON.stringify([
      {
        id: 'v1',
        mediaType: 'video',
        mediaUrl: '/api/hero-media/demo.mp4',
        posterUrl: '/api/hero-media/poster.jpg',
        durationSeconds: 99,
      },
      {
        id: 'i1',
        mediaType: 'image',
        mediaUrl: '/api/hero-media/banner.webp',
        durationSeconds: 8,
      },
    ])
  );
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].durationSeconds, HERO_SLIDE_VIDEO_MAX_SECONDS);
  assert.equal(parsed[0].posterUrl, '/api/hero-media/poster.jpg');
  assert.equal(parsed[1].durationSeconds, 8);
});

test('computeHeroScrollTransform zooms, drifts, and fades smoothly from uncropped rest state', () => {
  const rest = computeHeroScrollTransform({ scrollY: 0, heroHeight: 600 });
  assert.deepEqual(rest, { progress: 0, scale: 1, opacity: 1, translateY: 0 });

  const neg = computeHeroScrollTransform({ scrollY: -120, heroHeight: 600 });
  assert.deepEqual(neg, { progress: 0, scale: 1, opacity: 1, translateY: 0 });

  const mid = computeHeroScrollTransform({ scrollY: 300, heroHeight: 600 });
  assert.equal(mid.progress, 0.5);
  assert.equal(mid.scale, 1.1);
  assert.ok(mid.opacity > 0.4 && mid.opacity < 0.6);
  assert.equal(mid.translateY, 126);

  const end = computeHeroScrollTransform({ scrollY: 1200, heroHeight: 600 });
  assert.equal(end.progress, 1);
  assert.equal(end.scale, 1.2);
  assert.equal(end.opacity, 0.06);
  assert.equal(end.translateY, 252);
});

test('sanitizeHeroMediaUrl preserves lightweight external MP4 links and blocks data:video base64 bloat', () => {
  assert.equal(
    sanitizeHeroMediaUrl('https://cdn.example.com/hero-promo.mp4'),
    'https://cdn.example.com/hero-promo.mp4'
  );
  assert.equal(
    sanitizeHeroMediaUrl('/api/hero-media/hero-123.mp4'),
    '/api/hero-media/hero-123.mp4'
  );
  assert.equal(
    sanitizeHeroMediaUrl('data:video/mp4;base64,AAAAIGZ0eXA='),
    ''
  );
  assert.equal(sanitizeHeroMediaUrl('javascript:alert(1)', { allowDataImage: true }), '');
  assert.equal(
    sanitizeHeroMediaUrl('data:image/png;base64,iVBORw0KGgo=', { allowDataImage: true }),
    'data:image/png;base64,iVBORw0KGgo='
  );

  // External cross-origin CDNs stream directly via <video> (media-src) without violating connect-src CSP
  assert.equal(isCacheableHeroMediaUrl('https://cdn.example.com/hero.mp4'), false);
  // Same-origin /api/hero-media/* assets are cached via Cache API
  assert.equal(isCacheableHeroMediaUrl('/api/hero-media/hero-1.mp4'), true);
  assert.equal(isCacheableHeroMediaUrl('data:image/png;base64,abc'), false);
});

test('sanitizeHeroMediaUrl extracts HTML img src and normalizes Drive/Dropbox share links', () => {
  assert.equal(
    sanitizeHeroMediaUrl('<img src="https://images.unsplash.com/photo-1.jpg?w=1200" alt="hero" />'),
    'https://images.unsplash.com/photo-1.jpg?w=1200'
  );
  assert.equal(
    sanitizeHeroMediaUrl('https://drive.google.com/file/d/1AbCdEfGhIj/view?usp=sharing'),
    'https://drive.google.com/uc?export=view&id=1AbCdEfGhIj'
  );
  assert.equal(
    sanitizeHeroMediaUrl('https://www.dropbox.com/s/xyz/banner.mp4?dl=0'),
    'https://www.dropbox.com/s/xyz/banner.mp4?raw=1'
  );
});



