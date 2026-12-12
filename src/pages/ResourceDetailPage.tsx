import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Star,
  Lock,
  BookOpen,
  Play,
  Download,
  ExternalLink,
  CheckCircle2,
  Bookmark,
  Bot,
  FileDown,
} from 'lucide-react';
import type { Resource } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import { getResourceFallbackCover } from '@/data/catalog';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useEducation } from '@/context/EducationContext';
import { exportMarkdownAsPdf } from '@/lib/pdfExport';
import { translateResource } from '@/lib/i18nCatalog';

const TYPE_ICON: Record<string, typeof BookOpen> = {
  course: BookOpen,
  ebook: BookOpen,
  document: BookOpen,
  video: Play,
  tutorial: Play,
  exercise: Download,
};

export default function ResourceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { session, profile } = useAuth();
  const { t, lang } = useLang();
  const { userProgress, toggleSaveResource } = useEducation();
  const [resource, setResource] = useState<Resource | null>(null);
  const [loading, setLoading] = useState(true);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    setImgFailed(false);
    supabase
      .from('resources')
      .select('*')
      .eq('id', id)
      .maybeSingle()
      .then(({ data }) => {
        setResource(data as Resource | null);
        setLoading(false);
      });
  }, [id]);

  if (loading) {
    return (
      <div className="pt-16 section py-20">
        <div className="card p-8 h-96 animate-pulse" />
      </div>
    );
  }

  if (!resource) {
    return (
      <div className="pt-16 section py-20 text-center">
        <p className="text-slate-500">
          {lang === 'km' ? 'រកមិនឃើញធនធាននេះទេ។' : 'Resource not found.'}
        </p>
        <Link to="/resources" className="btn-primary mt-4">
          {lang === 'km' ? 'ត្រឡប់ទៅធនធាន' : 'Back to Resources'}
        </Link>
      </div>
    );
  }

  const Icon = TYPE_ICON[resource.type] ?? BookOpen;
  const tr = translateResource(resource, lang);
  const isPro = profile?.plan === 'pro' || profile?.role === 'admin' || profile?.role === 'teacher';
  const canAccess = !resource.is_premium || isPro;
  const hasContent = !!resource.content_url;
  const isSaved = userProgress.savedResourceIds.includes(resource.id);
  const fallbackCover = getResourceFallbackCover(resource.category);
  const coverSrc = !imgFailed && resource.image_url ? resource.image_url : fallbackCover;

  async function handleExportGuide() {
    if (!resource) return;
    const md = [
      `# ${tr.name}`,
      `${lang === 'km' ? 'ប្រភេទ' : 'Category'}: ${tr.category || (lang === 'km' ? 'ទូទៅ' : 'General')} | ${tr.type}`,
      '',
      `## ${lang === 'km' ? 'ទិដ្ឋភាពទូទៅ' : 'Overview'}`,
      tr.description,
      '',
      `## ${lang === 'km' ? 'បញ្ជីត្រួតពិនិត្យការសិក្សា' : 'Key Study Checklist'}`,
      lang === 'km'
        ? '- រំលឹកគោលគំនិតសំខាន់ៗ និងនិយមន័យតាមជំហាន។'
        : '- Review foundational concepts and definitions step by step.',
      lang === 'km'
        ? '- អនុវត្តលំហាត់ដោយប្រើ EDU AI Quiz Generator ឬ Flashcards។'
        : '- Practice active recall using EDU AI Quiz Generator or Flashcards.',
      lang === 'km'
        ? '- សួរ EDU AI Tutor ដើម្បីទទួលបានឧទាហរណ៍បន្ថែមប្រសិនបើមានចម្ងល់។'
        : '- Ask the EDU AI Tutor for extra worked examples if anything is unclear.',
    ].join('\n');
    await exportMarkdownAsPdf(tr.name, md);
  }

  return (
    <div className="pt-16 min-h-screen">
      <div className="section py-10 max-w-4xl">
        <Link to="/resources" className="btn-ghost !pl-0 mb-6 inline-flex items-center gap-2">
          <ArrowLeft className="w-4 h-4" />
          {lang === 'km' ? 'ត្រឡប់ទៅធនធាន' : 'Back to Resources'}
        </Link>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Left: cover + meta */}
          <div className="lg:col-span-1">
            <div className="card overflow-hidden sticky top-24">
              <div className="relative h-48 overflow-hidden bg-slate-100 dark:bg-slate-800">
                <img
                  src={coverSrc}
                  alt={tr.name}
                  onError={() => {
                    if (!imgFailed) setImgFailed(true);
                  }}
                  className="w-full h-full object-cover"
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
              </div>
              <div className="p-5 space-y-3">
                <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                  <Icon className="w-4 h-4" />
                  <span className="capitalize">{tr.type}</span>
                  {tr.category && (
                    <>
                      <span>·</span>
                      <span>{tr.category}</span>
                    </>
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1 text-sm">
                    <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                    <span className="font-medium">{Number(resource.rating).toFixed(1)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleSaveResource(resource.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                      isSaved
                        ? 'bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300 border-brand-200 dark:border-brand-800'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Bookmark className={`w-3.5 h-3.5 ${isSaved ? 'fill-brand-600 text-brand-600' : ''}`} />
                    {isSaved
                      ? lang === 'km'
                        ? 'បានរក្សាទុក'
                        : 'Saved'
                      : lang === 'km'
                        ? 'រក្សាទុក'
                        : 'Save'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right: content */}
          <div className="lg:col-span-2">
            <div className="card p-6">
              <h1 className="text-2xl font-extrabold">{tr.name}</h1>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-3 leading-relaxed">
                {tr.description}
              </p>

              <div className="mt-6 flex flex-wrap gap-3">
                {canAccess ? (
                  <>
                    {hasContent && (
                      <a
                        href={resource.content_url ?? '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-primary"
                      >
                        <ExternalLink className="w-4 h-4" />
                        {lang === 'km' ? 'បើកធនធាន' : 'Open Resource'}
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={handleExportGuide}
                      className="btn-outline inline-flex items-center gap-2"
                    >
                      <FileDown className="w-4 h-4" />
                      {lang === 'km' ? 'ទាញយក PDF សង្ខេប' : 'Download Study Guide PDF'}
                    </button>
                    <Link
                      to={`/assistant?prompt=${encodeURIComponent(
                        `Help me study and practice "${resource.name}" (${resource.category ?? resource.type}). Explain key ideas step by step and give me 3 practice questions.`
                      )}`}
                      className="btn-primary inline-flex items-center gap-2"
                    >
                      <Bot className="w-4 h-4" />
                      {lang === 'km' ? 'រៀនជាមួយ AI Tutor' : 'Study with AI Tutor'}
                    </Link>
                  </>
                ) : (
                  <div className="w-full p-4 rounded-xl bg-brand-50 dark:bg-brand-950/40">
                    <div className="flex items-center gap-2 text-brand-700 dark:text-brand-300 font-medium">
                      <Lock className="w-4 h-4" />
                      {t('tool.upgradeToPro')}
                    </div>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                      {t('tool.signUpToUse')}
                    </p>
                    {session ? (
                      <Link to="/pricing" className="btn-primary mt-3 inline-flex">
                        {t('tool.upgradeToPro')}
                      </Link>
                    ) : (
                      <Link to="/signup" className="btn-primary mt-3 inline-flex">
                        {t('tool.signUpToUse')}
                      </Link>
                    )}
                  </div>
                )}
              </div>

              {canAccess && (
                <div className="mt-6 p-4 rounded-xl glass">
                  <div className="flex items-center gap-2 text-sm font-semibold mb-2">
                    <CheckCircle2 className="w-4 h-4 text-accent-500" />
                    {lang === 'km' ? 'ការណែនាំសិក្សា' : 'Study Guidance'}
                  </div>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {hasContent
                      ? resource.type === 'video' || resource.type === 'tutorial'
                        ? lang === 'km'
                          ? 'ចុចប៊ូតុងខាងលើដើម្បីទស្សនាវីដេអូ ឬទាញយកសៀវភៅណែនាំ PDF។'
                          : 'Click Open Resource to watch the tutorial, or study interactively with the AI Tutor.'
                        : lang === 'km'
                          ? 'ចុចប៊ូតុងខាងលើដើម្បីចូលប្រើឯកសារពេញ ឬសាកល្បងលំហាត់ជាមួយ AI Tutor។'
                          : 'Open the resource file directly or generate practice questions with AI Tutor.'
                      : lang === 'km'
                        ? 'អ្នកអាចទាញយកសៀវភៅសង្ខេប PDF ឬសួរ AI Tutor ដើម្បីពន្យល់មេរៀននេះជាជំហានៗ។'
                        : 'Download the printable Study Guide PDF or launch AI Tutor for step-by-step explanations and practice.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
