import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Calculator, Code2, FileText, Mic } from 'lucide-react';
import { stepPingPongSlide } from '@/lib/marqueeMotion';

interface HeroAiTutorCardProps {
  isKm: boolean;
  bannerTitle: string;
  ctaLabel: string;
  mascotSrc: string;
}

export default function HeroAiTutorCard({
  isKm,
  bannerTitle,
  ctaLabel,
  mascotSrc,
}: HeroAiTutorCardProps) {
  const [slideIndex, setSlideIndex] = useState(0);
  const directionRef = useRef<1 | -1>(1);
  const pausedUntilRef = useRef<number>(0);
  const touchStartXRef = useRef<number | null>(null);

  const slides = [
    {
      id: 'tutor',
      title: bannerTitle,
      subtitle: isKm
        ? 'សួរ EDU Tutor ដោះស្រាយលំហាត់ និងពន្យល់មេរៀន 24/7'
        : 'Instant step-by-step EDU study help 24/7',
      ctaTo: '/assistant',
      ctaText: ctaLabel,
      visual: 'mascot' as const,
    },
    {
      id: 'math-code',
      title: isKm ? 'ដោះស្រាយគណិត & កូដងាយយល់' : 'Step-by-Step Math & Code',
      subtitle: isKm
        ? 'បំបែករូបមន្តគណិតវិទ្យាស្អាតៗ និងកូដ HTML / Python ផ្ទាល់'
        : 'Clean structured math steps and live HTML / Python previews',
      ctaTo: '/tools/ai-math-solver',
      ctaText: isKm ? 'សាកល្បងគណិតវិទ្យា' : 'Try Math Solver',
      visual: 'math' as const,
    },
    {
      id: 'voice-pdf',
      title: isKm ? 'និយាយសំឡេង ខ្មែរ / EN & PDF' : 'Khmer / EN Voice & PDF',
      subtitle: isKm
        ? 'និយាយសួរជាសំឡេងខ្មែរ ឬអង់គ្លេស និងភ្ជាប់រូបភាព/PDF'
        : 'Speak naturally in Khmer or English, or attach images & PDFs',
      ctaTo: '/assistant',
      ctaText: isKm ? 'សួរដោយសំឡេង' : 'Try Voice Chat',
      visual: 'voice' as const,
    },
  ];

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    const timer = window.setInterval(() => {
      if (Date.now() < pausedUntilRef.current) return;
      setSlideIndex((prev) => {
        const next = stepPingPongSlide(prev, directionRef.current, slides.length);
        directionRef.current = next.direction;
        return next.index;
      });
    }, 3800);

    return () => window.clearInterval(timer);
  }, [slides.length]);

  function selectSlide(idx: number) {
    pausedUntilRef.current = Date.now() + 6000;
    if (idx > slideIndex) directionRef.current = 1;
    else if (idx < slideIndex) directionRef.current = -1;
    setSlideIndex(idx);
  }

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 1) {
      touchStartXRef.current = e.touches[0].clientX;
      pausedUntilRef.current = Date.now() + 5000;
    }
  }

  function handleTouchEnd(e: React.TouchEvent<HTMLDivElement>) {
    if (touchStartXRef.current === null || e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(dx) < 36) return;

    if (dx < 0 && slideIndex < slides.length - 1) {
      selectSlide(slideIndex + 1);
    } else if (dx > 0 && slideIndex > 0) {
      selectSlide(slideIndex - 1);
    }
  }

  return (
    <div
      data-testid="hero-ai-portfolio"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="rounded-3xl bg-gradient-to-br from-[#2475F5] to-[#1A5CD8] text-white pt-4 pb-3 shadow-lg shadow-brand-600/25 overflow-hidden relative"
    >
      <div
        className="flex transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ transform: `translate3d(-${slideIndex * 100}%, 0, 0)` }}
      >
        {slides.map((slide) => (
          <div
            key={slide.id}
            className="w-full shrink-0 flex items-center justify-between gap-3 px-5"
          >
            <div className="flex-1 min-w-0">
              <h2 className="text-base font-extrabold leading-snug line-clamp-2">
                {slide.title}
              </h2>
              <p className="text-xs text-blue-100 mt-1 line-clamp-2 leading-relaxed">
                {slide.subtitle}
              </p>
              <Link
                to={slide.ctaTo}
                className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white text-brand-700 text-xs font-extrabold shadow-sm hover:bg-blue-50 active:scale-[0.98] transition min-h-[38px] whitespace-nowrap"
              >
                {slide.ctaText}
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {slide.visual === 'mascot' ? (
              <div className="w-[88px] h-[88px] rounded-2xl overflow-hidden bg-white/15 shrink-0 border border-white/25 shadow-md animate-edu-portfolio">
                <img
                  src={mascotSrc}
                  alt={isKm ? 'រូបតំណាង EDU Tutor របស់ EDU' : 'EDU Tutor Mascot'}
                  className="w-full h-full object-cover"
                />
              </div>
            ) : slide.visual === 'math' ? (
              <div className="w-[88px] h-[88px] rounded-2xl bg-white/15 shrink-0 border border-white/25 shadow-md flex flex-col items-center justify-center gap-1.5 animate-edu-portfolio">
                <div className="flex items-center gap-1.5">
                  <Calculator className="w-5 h-5 text-amber-200" />
                  <Code2 className="w-5 h-5 text-cyan-200" />
                </div>
                <span className="text-[11px] font-bold tracking-tight text-white/95">
                  {'∫ f(x) · </>'}
                </span>
              </div>
            ) : (
              <div className="w-[88px] h-[88px] rounded-2xl bg-white/15 shrink-0 border border-white/25 shadow-md flex flex-col items-center justify-center gap-1.5 animate-edu-portfolio">
                <div className="flex items-center gap-1.5">
                  <Mic className="w-5 h-5 text-emerald-200" />
                  <FileText className="w-5 h-5 text-blue-100" />
                </div>
                <span className="text-[11px] font-bold tracking-tight text-white/95">
                  ខ្មែរ · EN · PDF
                </span>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Portfolio Slide Controls (Forward & Backward Dots) */}
      <div className="mt-2.5 flex items-center justify-center gap-1.5" role="tablist" aria-label={isKm ? 'ផ្ទាំងបង្ហាញ EDU' : 'EDU Showcase Slides'}>
        {slides.map((slide, idx) => {
          const active = idx === slideIndex;
          return (
            <button
              key={slide.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={slide.title}
              onClick={() => selectSlide(idx)}
              className="p-1 flex items-center justify-center"
            >
              <span
                className={`block h-1.5 rounded-full transition-all duration-300 ${
                  active ? 'w-5 bg-white' : 'w-1.5 bg-white/45 hover:bg-white/70'
                }`}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
