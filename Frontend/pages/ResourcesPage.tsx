import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, Filter, Bookmark } from 'lucide-react';
import type { Resource } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import { RESOURCE_TYPES } from '@/data/catalog';
import ResourceCard from '@/components/ResourceCard';
import { useLang } from '@/context/LanguageContext';
import { useEducation } from '@/context/EducationContext';
import { translateResource, translateResourceType } from '@/lib/i18nCatalog';

export default function ResourcesPage() {
  const { t, lang } = useLang();
  const { userProgress } = useEducation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [resources, setResources] = useState<Resource[]>([]);
  const [loading, setLoading] = useState(true);
  const [savedOnly, setSavedOnly] = useState(false);

  const q = searchParams.get('q') ?? '';
  const type = searchParams.get('type') ?? '';

  useEffect(() => {
    setLoading(true);
    let query = supabase.from('resources').select('*');
    if (type) query = query.eq('type', type);
    query
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        setResources((data as Resource[]) ?? []);
        setLoading(false);
      });
  }, [type]);

  const filtered = useMemo(() => {
    const lower = q.trim().toLowerCase();
    return resources.filter((r) => {
      if (savedOnly && !userProgress.savedResourceIds.includes(r.id)) return false;
      if (!lower) return true;
      const km = translateResource(r, 'km');
      return (
        r.name.toLowerCase().includes(lower) ||
        (r.description ?? '').toLowerCase().includes(lower) ||
        (r.category ?? '').toLowerCase().includes(lower) ||
        km.name.toLowerCase().includes(lower) ||
        km.description.toLowerCase().includes(lower) ||
        km.category.toLowerCase().includes(lower)
      );
    });
  }, [resources, q, savedOnly, userProgress.savedResourceIds]);

  function setType(tp: string) {
    const next = new URLSearchParams(searchParams);
    if (tp) next.set('type', tp);
    else next.delete('type');
    setSearchParams(next);
  }

  return (
    <div className="pt-16 min-h-screen">
      <div className="section py-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold">{t('section.latest.resources')}</h1>
            <p className="text-slate-500 dark:text-slate-400 mt-2">
              {t('feature.resources.desc')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSavedOnly((v) => !v)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border transition shrink-0 ${
              savedOnly
                ? 'bg-brand-600 text-white border-brand-600'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-brand-300'
            }`}
          >
            <Bookmark className={`w-4 h-4 ${savedOnly ? 'fill-white' : ''}`} />
            {lang === 'km' ? 'ធនធានដែលបានរក្សាទុក' : 'Saved'} ({userProgress.savedResourceIds.length})
          </button>
        </div>

        <div className="mt-6 relative max-w-xl">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
          <input
            value={q}
            onChange={(e) => {
              const next = new URLSearchParams(searchParams);
              if (e.target.value) next.set('q', e.target.value);
              else next.delete('q');
              setSearchParams(next);
            }}
            placeholder={t('common.search') + '...'}
            className="input !pl-12"
          />
        </div>

        <div className="mt-4 flex items-center gap-2 flex-wrap">
          <Filter className="w-4 h-4 text-slate-400" />
          <button
            type="button"
            onClick={() => setType('')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
              !type
                ? 'bg-brand-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {lang === 'km' ? 'ទាំងអស់' : 'All'}
          </button>
          {RESOURCE_TYPES.map((tp) => (
            <button
              key={tp}
              type="button"
              onClick={() => setType(tp)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold capitalize transition ${
                type === tp
                  ? 'bg-brand-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {translateResourceType(tp, lang)}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mt-8">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="card h-64 animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-20 text-slate-500 dark:text-slate-400">
            <p>{t('tools.noResults')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mt-8">
            {filtered.map((r) => (
              <ResourceCard key={r.id} resource={r} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
