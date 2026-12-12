import { Link } from 'react-router-dom';
import { Star, Heart, Lock, ArrowRight } from 'lucide-react';
import type { AITool } from '@/lib/supabase';
import { getToolIcon } from '@/data/catalog';
import { useLang } from '@/context/LanguageContext';
import { translateTool } from '@/lib/i18nCatalog';

interface ToolCardProps {
  tool: AITool;
  isFavorite: boolean;
  onToggleFavorite?: (toolId: string) => void;
}

export default function ToolCard({ tool, isFavorite, onToggleFavorite }: ToolCardProps) {
  const { t, lang } = useLang();
  const Icon = getToolIcon(tool.icon);
  const tr = translateTool(tool, lang);

  return (
    <div className="card p-5 flex flex-col gap-3 group hover:border-brand-300 dark:hover:border-brand-700 transition">
      <div className="flex items-start justify-between">
        <div className="grid place-items-center w-12 h-12 rounded-xl bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 group-hover:scale-105 transition-transform">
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
        to={`/tools/${tool.slug}`}
        className="btn-outline w-full mt-1 justify-between group-hover:bg-brand-600 group-hover:text-white group-hover:border-brand-600 transition"
      >
        <span className="inline-flex items-center gap-1.5">
          {tool.is_pro ? <Lock className="w-3.5 h-3.5" /> : null}
          {t('common.openTool')}
        </span>
        <ArrowRight className="w-4 h-4" />
      </Link>
    </div>
  );
}
