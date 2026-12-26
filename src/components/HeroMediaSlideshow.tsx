import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Film, Pause, Play } from 'lucide-react';
import {
  DEFAULT_HERO_SLIDES,
  HERO_SLIDE_VIDEO_MAX_SECONDS,
  clampImageDurationSeconds,
  computeVideoProgress,
  getNextSlideIndexSkippingFailed,
  resolveActiveHomepageSlides,
  resolveCachedMediaSrc,
  shouldLoadVideoForSlide,
  warmHeroMediaCache,
  type HeroSlideItem,
} from '@/lib/heroSlides';
import { useSiteContent } from '@/context/SiteContentContext';
import { useLang } from '@/context/LanguageContext';

export default function HeroMediaSlideshow({
  compact = false,
  className = '',
  hideControls = false,
  hideProgress = false,
}: {
  compact?: boolean;
  className?: string;
  hideControls?: boolean;
  hideProgress?: boolean;
}) {
  const { content } = useSiteContent();
  const { lang } = useLang();
  const isKm = lang === 'km';

  const [apiSlides, setApiSlides] = useState<HeroSlideItem[] | null>(null);
  const [localVersion, setLocalVersion] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [failedVideoIds, setFailedVideoIds] = useState<Set<string>>(() => new Set());
  const [failedImageUrls, setFailedImageUrls] = useState<Set<string>>(() => new Set());
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const imageElapsedMsRef = useRef<number>(0);
  const autoAdvanceLockRef = useRef<string | null>(null);
  const lastSingleLoopAtRef = useRef<number>(0);
  const [cachedSrcMap, setCachedSrcMap] = useState<Record<string, string>>({});
  const cachedObjectUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const objectUrls = cachedObjectUrlsRef.current;
    return () => {
      for (const u of objectUrls) {
        URL.revokeObjectURL(u);
      }
      objectUrls.clear();
    };
  }, []);

  // Respect prefers-reduced-motion dynamically
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  // Fetch server slides & listen for live updates after Admin edits
  const fetchSlidesFromApi = useCallback(() => {
    fetch('/api/hero-slides')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { slides?: HeroSlideItem[] } | null) => {
        if (payload && Array.isArray(payload.slides)) {
          setApiSlides(payload.slides);
        }
      })
      .catch(() => {
        // Keep CMS / localStorage / default slides gracefully
      });
  }, []);

  useEffect(() => {
    fetchSlidesFromApi();
    const handleUpdate = () => {
      setLocalVersion((v) => v + 1);
      setFailedVideoIds(new Set());
      setFailedImageUrls(new Set());
      fetchSlidesFromApi();
    };
    const handleOnline = () => {
      setFailedVideoIds(new Set());
      setFailedImageUrls(new Set());
    };
    window.addEventListener('edu-hero-slides-updated', handleUpdate);
    window.addEventListener('edu-site-content-updated', handleUpdate);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('edu-hero-slides-updated', handleUpdate);
      window.removeEventListener('edu-site-content-updated', handleUpdate);
      window.removeEventListener('online', handleOnline);
    };
  }, [fetchSlidesFromApi]);

  const rawCmsSlides = content['hero.slides']?.value_en;

  const slides = useMemo(() => {
    void localVersion;
    const resolved = resolveActiveHomepageSlides(rawCmsSlides, apiSlides);
    const healthy = resolved.filter(
      (s) => !(s.mediaType === 'video' && failedVideoIds.has(s.id))
    );
    return healthy.length > 0 ? healthy : DEFAULT_HERO_SLIDES;
  }, [rawCmsSlides, apiSlides, failedVideoIds, localVersion]);

  useEffect(() => {
    if (activeIndex >= slides.length) {
      setActiveIndex(0);
      setProgress(0);
      imageElapsedMsRef.current = 0;
    }
  }, [activeIndex, slides.length]);

  const activeSlide = slides[activeIndex] ?? slides[0];

  // Client Cache API: resolve cached blob URLs & warm active + about-to-play slides cleanly
  useEffect(() => {
    let active = true;
    const candidates: HeroSlideItem[] = [];
    if (activeSlide) candidates.push(activeSlide);
    if (slides.length > 1) {
      const nextIdx = (activeIndex + 1) % slides.length;
      if (slides[nextIdx]) candidates.push(slides[nextIdx]);
    }

    for (const slide of candidates) {
      const url = slide.mediaUrl;
      if (!url || cachedSrcMap[url]) continue;
      void resolveCachedMediaSrc(url).then((resolved) => {
        if (!active) {
          if (resolved.objectUrlToRevoke) URL.revokeObjectURL(resolved.objectUrlToRevoke);
          return;
        }
        if (resolved.objectUrlToRevoke) {
          cachedObjectUrlsRef.current.add(resolved.objectUrlToRevoke);
          setCachedSrcMap((prev) => (prev[url] ? prev : { ...prev, [url]: resolved.src }));
        } else if (slide.mediaType === 'image' || !reducedMotion) {
          void warmHeroMediaCache(url);
        }
      });
    }

    return () => {
      active = false;
    };
  }, [activeIndex, activeSlide, cachedSrcMap, reducedMotion, slides]);

  const advanceToStep = useCallback(
    (step: 1 | -1, options?: { auto?: boolean }) => {
      const slideKey = `${activeSlide?.id ?? ''}:${activeIndex}`;
      if (options?.auto && slides.length > 1) {
        if (autoAdvanceLockRef.current === slideKey) {
          return;
        }
        autoAdvanceLockRef.current = slideKey;
      }

      imageElapsedMsRef.current = 0;
      setProgress(0);
      if (slides.length <= 1) {
        const now = Date.now();
        if (options?.auto && now - lastSingleLoopAtRef.current < 350) {
          return;
        }
        lastSingleLoopAtRef.current = now;
        const vid = activeVideoRef.current;
        if (vid && activeSlide?.mediaType === 'video') {
          try {
            if (vid.currentTime > 0.25) {
              vid.currentTime = 0;
            }
            if (!isPaused && !reducedMotion && vid.paused) {
              vid.muted = true;
              vid.defaultMuted = true;
              void vid.play().catch(() => {});
            }
          } catch {
            // ignore
          }
        }
        return;
      }
      const nextIdx = getNextSlideIndexSkippingFailed({
        currentIndex: activeIndex,
        slides,
        failedIds: failedVideoIds,
        step,
      });
      if (nextIdx !== null) {
        setActiveIndex(nextIdx);
      }
    },
    [activeIndex, slides, failedVideoIds, activeSlide?.id, activeSlide?.mediaType, isPaused, reducedMotion]
  );

  // Reset per-slide clock & auto-advance lock when active slide changes
  useEffect(() => {
    autoAdvanceLockRef.current = null;
    imageElapsedMsRef.current = 0;
    setProgress(0);
  }, [activeSlide?.id, activeIndex]);

  // Image slide timer (admin-configured seconds); disabled when paused or reducedMotion
  useEffect(() => {
    if (!activeSlide || activeSlide.mediaType !== 'image' || isPaused || reducedMotion) {
      return;
    }
    const durationMs = clampImageDurationSeconds(activeSlide.durationSeconds) * 1000;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const delta = Math.max(0, Math.min(250, now - lastTs));
      lastTs = now;
      imageElapsedMsRef.current += delta;
      const ratio = Math.min(1, imageElapsedMsRef.current / durationMs);
      setProgress(ratio);

      if (imageElapsedMsRef.current >= durationMs) {
        imageElapsedMsRef.current = 0;
        advanceToStep(1, { auto: true });
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeSlide, isPaused, reducedMotion, advanceToStep]);

  const activeCachedSrc = activeSlide?.mediaUrl ? cachedSrcMap[activeSlide.mediaUrl] : undefined;

  // Sync play/pause & reduced motion state directly with active <video> element
  useEffect(() => {
    const video = activeVideoRef.current;
    if (!video || activeSlide?.mediaType !== 'video') return;
    video.defaultMuted = true;
    video.muted = true;

    if (reducedMotion || isPaused) {
      video.pause();
    } else {
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Headless or browser autoplay safeguard; stays ready if user clicks Play or onCanPlay fires
        });
      }
    }
  }, [activeSlide?.id, activeSlide?.mediaType, activeIndex, activeCachedSrc, isPaused, reducedMotion]);

  // Keep progress smoothly synced with active video currentTime and enforce 15s max cap
  useEffect(() => {
    if (!activeSlide || activeSlide.mediaType !== 'video' || isPaused || reducedMotion) {
      return;
    }
    let rafId = 0;
    const syncVideo = () => {
      const vid = activeVideoRef.current;
      if (vid && !vid.paused) {
        const res = computeVideoProgress({
          currentTime: vid.currentTime,
          duration: vid.duration,
          maxSeconds: HERO_SLIDE_VIDEO_MAX_SECONDS,
        });
        setProgress(res.progress);
        if (res.shouldAdvance) {
          advanceToStep(1, { auto: true });
          return;
        }
      }
      rafId = window.requestAnimationFrame(syncVideo);
    };
    rafId = window.requestAnimationFrame(syncVideo);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeSlide, isPaused, reducedMotion, advanceToStep]);

  const handleVideoFailure = useCallback(
    (slideId: string) => {
      setFailedVideoIds((prev) => {
        const next = new Set(prev);
        next.add(slideId);
        return next;
      });
      if (slides.length > 1) {
        const nextIdx = getNextSlideIndexSkippingFailed({
          currentIndex: activeIndex,
          slides,
          failedIds: new Set([...failedVideoIds, slideId]),
          step: 1,
        });
        if (nextIdx !== null && nextIdx !== activeIndex) {
          setActiveIndex(nextIdx);
          setProgress(0);
        }
      }
    },
    [activeIndex, failedVideoIds, slides]
  );

  const togglePause = useCallback(() => {
    setIsPaused((prev) => {
      const next = !prev;
      const vid = activeVideoRef.current;
      if (vid && activeSlide?.mediaType === 'video') {
        if (next) {
          vid.pause();
        } else if (!reducedMotion) {
          vid.muted = true;
          void vid.play().catch(() => {});
        }
      }
      return next;
    });
  }, [activeSlide?.mediaType, reducedMotion]);

  if (!activeSlide) return null;

  const titleText =
    (isKm ? activeSlide.titleKm : activeSlide.titleEn) ||
    activeSlide.titleEn ||
    activeSlide.titleKm ||
    '';
  const subtitleText =
    (isKm ? activeSlide.subtitleKm : activeSlide.subtitleEn) ||
    activeSlide.subtitleEn ||
    activeSlide.subtitleKm ||
    '';
  const linkUrl = (activeSlide.linkUrl || '').trim();
  const isExternalLink = /^https?:\/\//i.test(linkUrl);

  return (
    <div
      data-testid="hero-media-slideshow"
      data-active-slide-id={activeSlide.id}
      data-active-media-type={activeSlide.mediaType}
      data-paused={isPaused ? 'true' : 'false'}
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
      className={`relative w-full aspect-[1180/560] overflow-hidden bg-slate-900 select-none ${className}`}
    >
      {/* Slides Layer (renders active slide and lazy-preloads upcoming video only when about to play) */}
      {slides.map((slide, idx) => {
        const isCurrent = idx === activeIndex;
        const shouldMountVideo =
          slide.mediaType === 'video' &&
          shouldLoadVideoForSlide({
            slideIndex: idx,
            activeIndex,
            totalSlides: slides.length,
            progress,
            reducedMotion,
          });

        return (
          <div
            key={slide.id}
            data-testid={`hero-slide-item-${idx}`}
            data-slide-id={slide.id}
            data-video-loaded={slide.mediaType === 'video' ? (shouldMountVideo ? 'true' : 'false') : 'na'}
            aria-hidden={!isCurrent}
            className={`absolute inset-0 transition-opacity duration-500 ${
              isCurrent ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
            }`}
          >
            {slide.mediaType === 'video' ? (
              shouldMountVideo ? (
                <video
                  ref={isCurrent ? activeVideoRef : undefined}
                  data-testid={isCurrent ? 'hero-slideshow-active-video' : `hero-slideshow-video-${idx}`}
                  src={cachedSrcMap[slide.mediaUrl] || slide.mediaUrl}
                  poster={slide.posterUrl && !failedImageUrls.has(slide.posterUrl) ? slide.posterUrl : undefined}
                  muted
                  loop={slides.length <= 1}
                  autoPlay={isCurrent && !reducedMotion && !isPaused}
                  playsInline
                  preload={isCurrent ? 'auto' : 'metadata'}
                  className="w-full h-full object-cover"
                  onCanPlay={(e) => {
                    if (!isCurrent || reducedMotion || isPaused) return;
                    const el = e.currentTarget;
                    if (el.paused) {
                      el.defaultMuted = true;
                      el.muted = true;
                      void el.play().catch(() => {});
                    }
                  }}
                  onTimeUpdate={(e) => {
                    if (!isCurrent) return;
                    const el = e.currentTarget;
                    const res = computeVideoProgress({
                      currentTime: el.currentTime,
                      duration: el.duration,
                      maxSeconds: HERO_SLIDE_VIDEO_MAX_SECONDS,
                    });
                    setProgress(res.progress);
                    if (res.shouldAdvance) {
                      advanceToStep(1, { auto: true });
                    }
                  }}
                  onEnded={() => {
                    if (isCurrent) advanceToStep(1, { auto: true });
                  }}
                  onError={() => {
                    const cachedBlob = cachedSrcMap[slide.mediaUrl];
                    if (cachedBlob) {
                      if (cachedObjectUrlsRef.current.has(cachedBlob)) {
                        URL.revokeObjectURL(cachedBlob);
                        cachedObjectUrlsRef.current.delete(cachedBlob);
                      }
                      setCachedSrcMap((prev) => {
                        const copy = { ...prev };
                        delete copy[slide.mediaUrl];
                        return copy;
                      });
                      return;
                    }
                    handleVideoFailure(slide.id);
                  }}
                />
              ) : slide.posterUrl && !failedImageUrls.has(slide.posterUrl) ? (
                <img
                  data-testid={isCurrent ? 'hero-slideshow-poster-image' : undefined}
                  src={slide.posterUrl}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    setFailedImageUrls((prev) => {
                      const next = new Set(prev);
                      if (slide.posterUrl) next.add(slide.posterUrl);
                      return next;
                    });
                  }}
                  alt={
                    (isKm ? slide.titleKm : slide.titleEn) ||
                    slide.titleEn ||
                    slide.titleKm ||
                    (isKm ? 'គម្របវីដេអូ EDU' : 'EDU Slide Poster')
                  }
                  className="w-full h-full object-cover"
                />
              ) : (
                <div
                  data-testid={isCurrent ? 'hero-slideshow-poster-fallback' : undefined}
                  className="w-full h-full bg-gradient-to-br from-slate-900 via-brand-900 to-slate-950 flex flex-col items-center justify-center text-white/85 px-4 text-center"
                >
                  <Film className="w-8 h-8 mb-2 text-brand-300" />
                  <span className="text-xs sm:text-sm font-bold">
                    {(isKm ? slide.titleKm : slide.titleEn) || slide.titleEn || 'EDU Video Slide'}
                  </span>
                </div>
              )
            ) : failedImageUrls.has(slide.mediaUrl) ? (
              <div
                data-testid={isCurrent ? 'hero-slideshow-image-fallback' : undefined}
                className="w-full h-full bg-gradient-to-br from-slate-900 via-brand-900 to-slate-950 flex flex-col items-center justify-center text-white/85 px-4 text-center"
              >
                <span className="text-xs sm:text-sm font-bold">
                  {(isKm ? slide.titleKm : slide.titleEn) || slide.titleEn || 'EDU Slide'}
                </span>
              </div>
            ) : (
              <img
                data-testid={isCurrent ? 'hero-slideshow-active-image' : undefined}
                src={cachedSrcMap[slide.mediaUrl] || slide.mediaUrl}
                referrerPolicy="no-referrer"
                onError={() => {
                  const cachedBlob = cachedSrcMap[slide.mediaUrl];
                  if (cachedBlob) {
                    if (cachedObjectUrlsRef.current.has(cachedBlob)) {
                      URL.revokeObjectURL(cachedBlob);
                      cachedObjectUrlsRef.current.delete(cachedBlob);
                    }
                    setCachedSrcMap((prev) => {
                      const copy = { ...prev };
                      delete copy[slide.mediaUrl];
                      return copy;
                    });
                    return;
                  }
                  setFailedImageUrls((prev) => {
                    const next = new Set(prev);
                    next.add(slide.mediaUrl);
                    return next;
                  });
                }}
                alt={
                  (isKm ? slide.titleKm : slide.titleEn) ||
                  slide.titleEn ||
                  slide.titleKm ||
                  (isKm ? 'ស្លាយបច្ចេកវិទ្យា EDU' : 'EDU Hero Slide')
                }
                className="w-full h-full object-cover"
              />
            )}
          </div>
        );
      })}

      {/* High-contrast Bottom Scrim for Overlay Caption & Controls */}
      {(!hideControls || titleText || subtitleText || linkUrl) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-transparent z-20" />
      )}

      {/* Caption & Optional Slide Link */}
      {(titleText || subtitleText || linkUrl) && (
        <div
          className={`absolute left-3.5 right-3.5 ${hideControls ? 'bottom-4' : compact ? 'bottom-11' : 'bottom-12'} z-20 flex items-end justify-between gap-3 pointer-events-none`}
        >
          <div className="min-w-0">
            {titleText && (
              <div
                className={`font-bold text-white drop-shadow-sm truncate ${
                  compact ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'
                }`}
              >
                {titleText}
              </div>
            )}
            {subtitleText && !compact && (
              <div className="text-[11px] sm:text-xs text-slate-200/90 truncate mt-0.5">
                {subtitleText}
              </div>
            )}
          </div>

          {linkUrl &&
            (isExternalLink ? (
              <a
                href={linkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="pointer-events-auto shrink-0 rounded-lg bg-white/95 hover:bg-white text-slate-900 px-2.5 py-1 text-[11px] font-bold shadow-sm transition"
              >
                {isKm ? 'បើកមើល →' : 'Open →'}
              </a>
            ) : (
              <Link
                to={linkUrl}
                className="pointer-events-auto shrink-0 rounded-lg bg-white/95 hover:bg-white text-slate-900 px-2.5 py-1 text-[11px] font-bold shadow-sm transition"
              >
                {isKm ? 'បើកមើល →' : 'Explore →'}
              </Link>
            ))}
        </div>
      )}

      {/* Playback Controls Row (Prev / Pause-Play / Dots / Next) */}
      {!hideControls && (
      <div className="absolute inset-x-3 bottom-2 z-30 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="hero-slideshow-pause-btn"
            onClick={togglePause}
            aria-label={isPaused ? 'Play slideshow' : 'Pause slideshow'}
            title={isPaused ? (isKm ? 'ចាក់បន្ត' : 'Play') : isKm ? 'ផ្អាក' : 'Pause'}
            className="grid place-items-center w-8 h-8 rounded-full bg-slate-950/65 hover:bg-slate-950/85 text-white backdrop-blur-sm border border-white/20 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {isPaused || reducedMotion ? (
              <Play className="w-3.5 h-3.5" />
            ) : (
              <Pause className="w-3.5 h-3.5" />
            )}
          </button>

          {slides.length > 1 && (
            <>
              <button
                type="button"
                data-testid="hero-slideshow-prev-btn"
                onClick={() => advanceToStep(-1)}
                aria-label="Previous slide"
                className="grid place-items-center w-8 h-8 rounded-full bg-slate-950/65 hover:bg-slate-950/85 text-white backdrop-blur-sm border border-white/20 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                data-testid="hero-slideshow-next-btn"
                onClick={() => advanceToStep(1)}
                aria-label="Next slide"
                className="grid place-items-center w-8 h-8 rounded-full bg-slate-950/65 hover:bg-slate-950/85 text-white backdrop-blur-sm border border-white/20 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {/* Slide Indicator Tabs */}
        {slides.length > 1 && (
          <div className="flex items-center gap-1.5" role="tablist" aria-label="Hero slides">
            {slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={idx === activeIndex}
                aria-label={`Go to slide ${idx + 1}`}
                onClick={() => {
                  imageElapsedMsRef.current = 0;
                  setProgress(0);
                  setActiveIndex(idx);
                }}
                className={`h-2 rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                  idx === activeIndex ? 'w-5 bg-white' : 'w-2 bg-white/50 hover:bg-white/80'
                }`}
              />
            ))}
          </div>
        )}
      </div>
      )}

      {/* Synchronized Progress Bar (follows video currentTime or image seconds) */}
      {!hideProgress && (
      <div
        role="progressbar"
        data-testid="hero-slideshow-progress"
        aria-label="Slide progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        className="absolute inset-x-0 bottom-0 h-1 bg-white/20 z-30"
      >
        <div
          className="h-full bg-gradient-to-r from-sky-300 via-white to-brand-300 transition-[width] duration-75"
          style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
        />
      </div>
      )}
    </div>
  );
}
