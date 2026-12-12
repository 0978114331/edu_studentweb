import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Star, Lock, Download, Play, BookOpen, Bookmark } from 'lucide-react';
import type { Resource } from '@/lib/supabase';
import { getResourceFallbackCover } from '@/data/catalog';
import { useLang } from '@/context/LanguageContext';
import { useEducation } from '@/context/EducationContext';
import { translateResource } from '@/lib/i18nCatalog';

const TYPE_ICON: Record<string, typeof BookOpen> = {
  course: BookOpen,
  ebook: BookOpen,
  document: BookOpen,
  video: Play,
  tutorial: Play,
  exercise: Download,
};

export default function ResourceCard({ resource }: { resource: Resource }) {
  const { t, lang } = useLang();
  const { userProgress, toggleSaveResource } = useEducation();
  const [imgFailed, setImgFailed] = useState(false);

  const Icon = TYPE_ICON[resource.type] ?? BookOpen;
  const tr = translateResource(resource, lang);
  const fallbackSrc = getResourceFallbackCover(resource.category);
  const coverSrc = !imgFailed && resource.image_url ? resource.image_url : fallbackSrc;
  const isSaved = userProgress.savedResourceIds.includes(resource.id);

  return (
    <Link
      to={`/resources/${resource.id}`}
      className="card overflow-hidden flex flex-col group cursor-pointer hover:shadow-lg transition-shadow"
    >
      <div className="relative h-40 overflow-hidden bg-slate-100 dark:bg-slate-800">
        <img
          src={coverSrc}
          alt={tr.name}
          loading="lazy"
          onError={() => {
            if (!imgFailed) setImgFailed(true);
          }}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
        />
        <div className="absolute top-3 left-3">
          {resource.is_premium ? (
            <span className="badge-pro">
              <Lock className="w-3 h-3" /> {t('common.premium')}
            </span>
          ) : (
            <span className="badge-free">{t('common.free')}</span>
          )}
        </div>
        <div className="absolute top-3 right-3 flex items-center gap-1.5">
          <span className="glass rounded-lg px-2 py-1 text-xs font-medium capitalize flex items-center gap-1">
            <Icon className="w-3 h-3" />
            {tr.type}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              toggleSaveResource(resource.id);
            }}
            aria-label={lang === 'km' ? `រក្សាទុក ${tr.name}` : `Save ${tr.name}`}
            className="grid place-items-center w-7 h-7 rounded-lg bg-white/90 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300 hover:text-brand-600 shadow-sm transition"
          >
            <Bookmark
              className={`w-3.5 h-3.5 ${isSaved ? 'fill-brand-600 text-brand-600' : ''}`}
            />
          </button>
        </div>
      </div>
      <div className="p-5 flex flex-col gap-2 flex-1">
        <h3 className="font-semibold text-base line-clamp-1">{tr.name}</h3>
        <p className="text-sm text-slate-500 dark:text-slate-400 line-clamp-2">
          {tr.description}
        </p>
        <div className="flex items-center justify-between mt-auto pt-2">
          <div className="flex items-center gap-1 text-sm">
            <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
            <span className="font-medium">{Number(resource.rating).toFixed(1)}</span>
          </div>
          <span className="text-xs text-slate-400">{tr.category}</span>
        </div>
      </div>
    </Link>
  );
}
