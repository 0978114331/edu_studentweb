import { Link } from 'react-router-dom';
import { Star, Heart, Lock, ArrowRight } from 'lucide-react';
import type { AITool } from '@/lib/supabase';
import { getToolIcon } from '@/data/catalog';
import { useLang } from '@/context/LanguageContext';
import { translateTool } from '@/lib/i18nCatalog';
import { getCompactToolDisplay } from '@/lib/toolCardVisuals';

interface ToolCardProps {
  tool: AITool;
  isFavorite?: boolean;
  onToggleFavorite?: (toolId: string) => void;
  compactOnDesktop?: boolean;
}

export default function ToolCard({
  tool,
  isFavorite = false,
  onToggleFavorite,
  compactOnDesktop = false,
}: ToolCardProps) {
  const { t, lang } = useLang();
  const Icon = getToolIcon(tool.icon);
  const tr = translateTool(tool, lang);
  const compactVisual = getCompactToolDisplay(tool, lang);

  const targetPath =
    tool.slug === 'photo-studio'
      ? '/photo-studio'
      : tool.slug === 'ai-resume-builder'
        ? '/cv-builder'
        : `/tools/${tool.slug}`;

  if (compactOnDesktop) {
    return (
      <Link
        to={targetPath}
        className="relative card home-desktop-glass edu-desktop-lift animate-edu-reveal flex min-h-[116px] flex-col items-center justify-center rounded-2xl p-3 text-center hover:border-brand-500 md:hover:border-sky-400/40 md:hover:-translate-y-1 active:scale-[0.98] group sm:min-h-[144px] sm:p-4"
      >
        {tool.is_pro && (
          <span
            aria-hidden="true"
            className="absolute top-2.5 right-2.5 text-brand-600 dark:text-brand-400 md:text-sky-600 md:dark:text-sky-400"
          >
            <Lock className="w-3.5 h-3.5" />
          </span>
        )}
        <div
          className={`grid h-10 w-10 place-items-center rounded-2xl ${compactVisual.tone} ring-1 ring-inset ring-brand-500/15 dark:ring-brand-400/25 md:ring-sky-400/20 mb-2 transition-transform duration-200 group-hover:scale-110 sm:h-12 sm:w-12`}
        >
          <Icon className="h-5 w-5 sm:h-6 sm:w-6" />
        </div>
        <h3 className="text-[11px] font-bold leading-tight text-slate-900 dark:text-slate-100 line-clamp-2 sm:text-sm">
          {compactVisual.title}
        </h3>
        <div className="mt-1.5 flex items-center justify-center gap-1 text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-slate-400 md:text-slate-600 md:dark:text-slate-300 whitespace-nowrap">
          <Star className="w-3 h-3 fill-brand-500 text-brand-500 md:fill-sky-500 md:text-sky-500 shrink-0" />
          <span className="tabular-nums">{Number(tool.rating).toFixed(1)}</span>
          <span aria-hidden="true">·</span>
          <span
            className={
              tool.is_pro
                ? 'text-brand-700 dark:text-brand-400 md:text-indigo-600 md:dark:text-indigo-300 font-semibold'
                : 'text-sky-600 dark:text-sky-400 font-semibold'
            }
          >
            {tool.is_pro ? t('common.pro') : t('common.free')}
          </span>
        </div>
      </Link>
    );
  }

  return (
    <>
      {/* Compact mobile 3-column mini card matching LandingPage aesthetic */}
      <Link
        to={targetPath}
        className="sm:hidden relative card edu-desktop-lift animate-edu-reveal flex min-h-[116px] flex-col items-center justify-center p-3 text-center hover:border-brand-500 active:scale-[0.98] group"
      >
        {tool.is_pro && (
          <span
            aria-hidden="true"
            className="absolute top-2.5 right-2.5 text-brand-600 dark:text-brand-400"
          >
            <Lock className="w-3.5 h-3.5" />
          </span>
        )}
        <div
          className={`grid h-10 w-10 place-items-center rounded-2xl ${compactVisual.tone} ring-1 ring-inset ring-brand-500/15 dark:ring-brand-400/25 mb-2 transition-transform duration-200 group-hover:scale-110`}
        >
          <Icon className="h-5 w-5" />
        </div>
        <h3 className="text-[11px] font-bold leading-tight text-slate-900 dark:text-slate-100 line-clamp-2">
          {compactVisual.title}
        </h3>
        <div className="mt-1.5 flex items-center justify-center gap-1 text-[10px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
          <Star className="w-3 h-3 fill-brand-500 text-brand-500 shrink-0" />
          <span className="tabular-nums">{Number(tool.rating).toFixed(1)}</span>
          <span aria-hidden="true">·</span>
          <span
            className={
              tool.is_pro
                ? 'text-brand-700 dark:text-brand-400 font-semibold'
                : 'text-sky-600 dark:text-sky-400 font-semibold'
            }
          >
            {tool.is_pro ? t('common.pro') : t('common.free')}
          </span>
        </div>
      </Link>

      {/* Rich tablet & desktop card */}
      <div className="hidden sm:flex card edu-desktop-lift p-5 flex-col gap-3 group hover:border-brand-300 dark:hover:border-brand-700">
        <div className="flex items-start justify-between">
          <div className="grid place-items-center w-12 h-12 rounded-xl bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 group-hover:scale-110 group-hover:rotate-3 transition-transform duration-300">
            <Icon className="w-6 h-6" />
          </div>
          <div className="flex items-center gap-2">
            {tool.is_pro ? (
              <span className="badge-pro">{t('common.pro')}</span>
            ) : (
              <span className="badge-free">{t('common.free')}</span>
            )}
            {onToggleFavorite && (
              <button
                type="button"
                onClick={() => onToggleFavorite(tool.id)}
                className="grid place-items-center w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                aria-label={lang === 'km' ? `ចូលចិត្ត ${tr.name}` : `Favorite ${tr.name}`}
              >
                <Heart
                  className={`w-4 h-4 ${
                    isFavorite ? 'fill-rose-500 text-rose-500' : 'text-slate-400'
                  }`}
                />
              </button>
            )}
          </div>
        </div>

        <div>
          <h3 className="font-bold text-base text-slate-900 dark:text-white">{tr.name}</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 line-clamp-2 mt-1">
            {tr.description}
          </p>
        </div>

        <div className="flex items-center justify-between mt-auto pt-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-1 text-sm">
            <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {Number(tool.rating).toFixed(1)}
            </span>
            <span className="text-slate-400 text-xs">({tool.reviews_count})</span>
          </div>
          <span className="font-medium">
            {tr.category} · {lang === 'km' ? 'ខ្មែរ / អង់គ្លេស' : 'KH / EN'}
          </span>
        </div>

        <Link
          to={targetPath}
          className="btn-outline w-full mt-1 justify-between group-hover:bg-brand-600 group-hover:text-white group-hover:border-brand-600 transition"
        >
          <span className="inline-flex items-center gap-1.5">
            {tool.is_pro ? <Lock className="w-3.5 h-3.5" /> : null}
            {t('common.openTool')}
          </span>
          <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
        </Link>
      </div>
    </>
  );
}
