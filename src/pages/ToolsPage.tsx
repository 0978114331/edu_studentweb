import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, SlidersHorizontal, Bot, Camera } from 'lucide-react';
import type { AITool } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import { TOOL_CATEGORIES } from '@/data/catalog';
import ToolCard from '@/components/ToolCard';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { translateCategory, translateTool } from '@/lib/i18nCatalog';
import { isCatalogFallbackId, mergeToolsWithCatalog } from '@/lib/toolCatalogSync';
import { useToolPermissions } from '@/lib/useToolPermissions';
import { DEFAULT_CREDITS_PER_USD } from '@/lib/pricingConfig';
import { fetchWalletTools } from '@/lib/walletApi';

type SortKey = 'rating' | 'name' | 'newest';

export default function ToolsPage() {
  const { session } = useAuth();
  const { t, lang } = useLang();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tools, setTools] = useState<AITool[]>([]);
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<SortKey>('rating');
  const [filterPro, setFilterPro] = useState<'all' | 'free' | 'pro'>('all');
  const [creditPerUsd, setCreditPerUsd] = useState(DEFAULT_CREDITS_PER_USD);
  const { isVisibleInCatalog, resolveToolPlan } = useToolPermissions();
  const canUsePhotoStudio = isVisibleInCatalog('photo-studio');

  const q = searchParams.get('q') ?? '';
  const category = searchParams.get('category') ?? '';

  useEffect(() => {
    let active = true;
    const loadTools = () => {
      setLoading(true);
      let query = supabase.from('ai_tools').select('*');
      if (category) query = query.eq('category', category);
      query
        .order(sort === 'rating' ? 'rating' : sort === 'newest' ? 'created_at' : 'name', {
          ascending: sort === 'name',
        })
        .then(({ data }) => {
          if (!active) return;
          const merged = mergeToolsWithCatalog((data as AITool[]) ?? [], {
            category,
            filterPro: 'all',
            sort,
          });
          setTools(merged);
          setLoading(false);
        });
    };

    loadTools();
    const handleSync = () => loadTools();
    window.addEventListener('edu-tool-settings-updated', handleSync);
    window.addEventListener('edu-site-content-updated', handleSync);
    return () => {
      active = false;
      window.removeEventListener('edu-tool-settings-updated', handleSync);
      window.removeEventListener('edu-site-content-updated', handleSync);
    };
  }, [category, sort]);

  useEffect(() => {
    if (!session?.user) return;
    supabase
      .from('favorites')
      .select('tool_id')
      .eq('user_id', session.user.id)
      .then(({ data }) => {
        if (data) setFavorites(new Set(data.map((d) => (d as { tool_id: string }).tool_id)));
      });
  }, [session]);

  useEffect(() => {
    let active = true;
    const syncRate = () => {
      fetchWalletTools()
        .then((res) => {
          if (active && res.creditPerUsd) {
            setCreditPerUsd(res.creditPerUsd);
          }
        })
        .catch(() => {
          // Keep default rate gracefully
        });
    };
    syncRate();
    window.addEventListener('edu-tool-settings-updated', syncRate);
    window.addEventListener('edu-site-content-updated', syncRate);
    return () => {
      active = false;
      window.removeEventListener('edu-tool-settings-updated', syncRate);
      window.removeEventListener('edu-site-content-updated', syncRate);
    };
  }, []);

  const accessibleTools = useMemo(() => {
    return tools
      .filter((item) => isVisibleInCatalog(item.slug))
      .map((item) => {
        const plan = resolveToolPlan(item, creditPerUsd);
        return {
          ...item,
          is_pro: plan.is_pro,
          price: plan.price,
        };
      })
      .filter((item) => {
        if (filterPro === 'free') return !item.is_pro;
        if (filterPro === 'pro') return item.is_pro;
        return true;
      });
  }, [tools, isVisibleInCatalog, resolveToolPlan, filterPro, creditPerUsd]);

  const filtered = useMemo(() => {
    if (!q) return accessibleTools;
    const lower = q.toLowerCase();
    return accessibleTools.filter((item) => {
      const km = translateTool(item, 'km');
      return (
        item.name.toLowerCase().includes(lower) ||
        (item.description ?? '').toLowerCase().includes(lower) ||
        item.category.toLowerCase().includes(lower) ||
        km.name.toLowerCase().includes(lower) ||
        km.description.toLowerCase().includes(lower) ||
        km.category.toLowerCase().includes(lower)
      );
    });
  }, [accessibleTools, q]);

  async function toggleFavorite(toolId: string) {
    if (!session?.user) return;
    if (favorites.has(toolId)) {
      setFavorites((prev) => {
        const next = new Set(prev);
        next.delete(toolId);
        return next;
      });
      if (!isCatalogFallbackId(toolId)) {
        await supabase
          .from('favorites')
          .delete()
          .eq('tool_id', toolId)
          .eq('user_id', session.user.id);
      }
    } else {
      setFavorites((prev) => new Set(prev).add(toolId));
      if (!isCatalogFallbackId(toolId)) {
        await supabase.from('favorites').insert({ tool_id: toolId, user_id: session.user.id });
      }
    }
  }

  function setCategory(c: string) {
    const next = new URLSearchParams(searchParams);
    if (c) next.set('category', c);
    else next.delete('category');
    setSearchParams(next);
  }

  return (
    <div className="pt-16 min-h-screen">
      <div className="section py-10">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 animate-edu-reveal">
          <div>
            <h1 className="text-3xl font-extrabold">{t('tools.title')}</h1>
            <p className="text-slate-500 dark:text-slate-400 mt-2">
              {t('tools.subtitle', { count: accessibleTools.length })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/assistant" className="btn-primary text-sm">
              <Bot className="w-4 h-4" />
              {t('nav.aiTutor')}
            </Link>
            {canUsePhotoStudio && (
              <Link to="/photo-studio" className="btn-outline text-sm">
                <Camera className="w-4 h-4" />
                {t('nav.photoStudio')}
              </Link>
            )}
          </div>
        </div>

        {/* Search + filters */}
        <div className="mt-6 flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
            <input
              value={q}
              onChange={(e) => {
                const next = new URLSearchParams(searchParams);
                if (e.target.value) next.set('q', e.target.value);
                else next.delete('q');
                setSearchParams(next);
              }}
              placeholder={t('tools.searchPlaceholder')}
              className="input !pl-12"
            />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <SlidersHorizontal className="w-4 h-4 text-slate-400 hidden sm:block" />
            <select
              aria-label={t('common.plan')}
              value={filterPro}
              onChange={(e) => setFilterPro(e.target.value as typeof filterPro)}
              className="input !w-auto"
            >
              <option value="all">{t('tools.allPlans')}</option>
              <option value="free">{t('common.free')}</option>
              <option value="pro">{t('common.pro')}</option>
            </select>
            <select
              aria-label={lang === 'km' ? 'តម្រៀបឧបករណ៍' : 'Sort tools'}
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              className="input !w-auto"
            >
              <option value="rating">{t('tools.topRated')}</option>
              <option value="newest">{t('tools.newest')}</option>
              <option value="name">{lang === 'km' ? 'ក–អ / A–Z' : 'A–Z'}</option>
            </select>
          </div>
        </div>

        {/* Category tabs */}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setCategory('')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition ${
              !category
                ? 'bg-brand-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {lang === 'km' ? 'ទាំងអស់' : 'All'}
          </button>
          {TOOL_CATEGORIES.map((c) => (
            <button
              type="button"
              key={c}
              onClick={() => setCategory(c)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                category === c
                  ? 'bg-brand-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {translateCategory(c, lang)}
            </button>
          ))}
        </div>

        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {lang === 'km'
            ? 'គាំទ្រភាសាខ្មែរ និងអង់គ្លេស · ផ្ញើរូបភាព/PDF ឬប្រើសំឡេង និងទាញយកជាឯកសារ PDF/Slides។'
            : 'Supports Khmer & English · Attach images/PDFs or voice notes, and export outputs as PDF or Slide decks.'}
        </p>

        {/* Grid */}
        {loading ? (
          <div className="grid grid-cols-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-5 mt-6">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="card p-3 sm:p-5 h-28 sm:h-56 animate-pulse flex flex-col items-center sm:items-start">
                <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-slate-200 dark:bg-slate-800" />
                <div className="h-3 sm:h-4 bg-slate-200 dark:bg-slate-800 rounded mt-2.5 sm:mt-4 w-3/4 sm:w-2/3" />
                <div className="hidden sm:block h-3 bg-slate-200 dark:bg-slate-800 rounded mt-2 w-full" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-20 text-slate-500 dark:text-slate-400">
            <Search className="w-12 h-12 mx-auto mb-3 opacity-40" />
            <p>{t('tools.noResults')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-5 mt-6 animate-edu-reveal">
            {filtered.map((item) => (
              <ToolCard
                key={item.id}
                tool={item}
                isFavorite={favorites.has(item.id)}
                onToggleFavorite={session ? toggleFavorite : undefined}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
