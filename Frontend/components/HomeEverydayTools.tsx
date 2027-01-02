import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowUpRight,
  Download,
  FileImage,
  Files,
  Image,
  Lock,
  QrCode,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useToolPermissions } from '@/lib/useToolPermissions';
import { EVERYDAY_TOOLS_CATALOG } from '@/lib/everydayToolsCatalog';
import EverydayToolDialog, { type EverydayToolId } from '@/components/everyday-tools/EverydayToolDialog';
import MoreEverydayTools from '@/components/everyday-tools/MoreEverydayTools';

type EverydayTool = {
  id: EverydayToolId | 'qr-code' | 'video-downloader';
  titleEn: string;
  titleKm: string;
  descriptionEn: string;
  descriptionKm: string;
  icon: LucideIcon;
  tone: string;
  to?: string;
};

const EVERYDAY_TOOLS: EverydayTool[] = [
  {
    id: 'video-downloader',
    titleEn: 'Video & Audio Downloader',
    titleKm: 'ទាញយកវីដេអូ & ចម្រៀង',
    descriptionEn: 'Save study clips, music, or cover artwork from YouTube, Facebook, TikTok, Instagram & Spotify.',
    descriptionKm: 'ទាញយកវីដេអូមេរៀន ចម្រៀង ឬរូបភាព Cover ពី YouTube, Facebook, TikTok, Instagram និង Spotify។',
    icon: Download,
    tone: 'bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400',
    to: '/video-downloader',
  },
  {
    id: 'qr-code',
    titleEn: 'QR Code Maker',
    titleKm: 'បង្កើត QR Code',
    descriptionEn: 'Create a QR code for a link, message, or Wi-Fi and customize its colors.',
    descriptionKm: 'បង្កើត QR code សម្រាប់តំណភ្ជាប់ សារ ឬ Wi-Fi និងកែពណ៌តាមចិត្ត។',
    icon: QrCode,
    tone: 'bg-cyan-50 text-cyan-600 dark:bg-cyan-950/50 dark:text-cyan-400',
    to: '/toolmore#qr-code-studio',
  },
  {
    id: 'image-to-pdf',
    titleEn: 'Image to PDF',
    titleKm: 'រូបភាពទៅជា PDF',
    descriptionEn: 'Combine photos into a PDF and choose a file name that is easy to find.',
    descriptionKm: 'បញ្ចូលរូបភាពជាមួយគ្នាទៅជា PDF និងដាក់ឈ្មោះឯកសារងាយស្រួលស្វែងរក។',
    icon: FileImage,
    tone: 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400',
  },
  {
    id: 'merge-pdf',
    titleEn: 'Merge PDF Files',
    titleKm: 'បញ្ចូលឯកសារ PDF',
    descriptionEn: 'Bring class notes and handouts together in one organized document.',
    descriptionKm: 'បញ្ចូលកំណត់ត្រា និងឯកសារមេរៀនទៅក្នុងឯកសារតែមួយ។',
    icon: Files,
    tone: 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400',
  },
  {
    id: 'image-compressor',
    titleEn: 'Image Compressor',
    titleKm: 'បង្រួមទំហំរូបភាព',
    descriptionEn: 'Make image files smaller for sharing, uploading, or saving space.',
    descriptionKm: 'បង្រួមទំហំរូបភាពសម្រាប់ចែករំលែក ផ្ទុកឡើង ឬសន្សំទំហំ។',
    icon: Image,
    tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
  },
  {
    id: 'word-counter',
    titleEn: 'Word Counter',
    titleKm: 'រាប់ចំនួនពាក្យ',
    descriptionEn: 'Quickly check words and characters in an essay or assignment.',
    descriptionKm: 'ពិនិត្យចំនួនពាក្យ និងតួអក្សរក្នុងអត្ថបទ ឬកិច្ចការរបស់អ្នក។',
    icon: Type,
    tone: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400',
  },
];

const DIALOG_TOOL_IDS = new Set<EverydayToolId>([
  'image-to-pdf',
  'merge-pdf',
  'image-compressor',
  'word-counter',
]);

export default function HomeEverydayTools() {
  const { lang } = useLang();
  const { profile } = useAuth();
  const { isVisibleInCatalog, canAccessTool, resolveToolPlan, getQuotaParamsForTool } = useToolPermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const isKm = lang === 'km';
  const [activeTool, setActiveTool] = useState<EverydayToolId | null>(null);
  const [accessNotice, setAccessNotice] = useState<string | null>(null);

  const visiblePrimaryTools = useMemo(
    () => EVERYDAY_TOOLS.filter((tool) => isVisibleInCatalog(tool.id)),
    [isVisibleInCatalog]
  );

  const totalVisibleTools = useMemo(
    () => EVERYDAY_TOOLS_CATALOG.filter((tool) => isVisibleInCatalog(tool.slug)).length,
    [isVisibleInCatalog]
  );

  const isPrivilegedUser = profile?.plan === 'pro' || profile?.role === 'admin';

  const checkToolLaunchAllowed = (slug: string): boolean => {
    setAccessNotice(null);
    if (!canAccessTool(slug)) {
      setAccessNotice(
        isKm
          ? 'ឧបករណ៍នេះត្រូវបានបិទបណ្តោះអាសន្នដោយ Admin។'
          : 'This tool is currently disabled by Admin.'
      );
      return false;
    }
    const quota = getQuotaParamsForTool(slug);
    const effectiveLimit = quota.adminToolLimit ?? quota.adminDefaultLimit;
    if (effectiveLimit === 0 && profile?.role !== 'admin') {
      setAccessNotice(
        isKm
          ? 'ឧបករណ៍នេះត្រូវបានកំណត់កម្រិតប្រើប្រាស់ប្រចាំថ្ងៃស្មើ 0 ដោយ Admin។'
          : 'Daily usage limit for this tool is currently set to 0 by Admin.'
      );
      return false;
    }
    const plan = resolveToolPlan({ slug, is_pro: false, price: 0 });
    if (plan.is_pro && !isPrivilegedUser) {
      setAccessNotice(
        isKm
          ? 'ឧបករណ៍នេះត្រូវការគម្រោង Pro។ សូមដំឡើងទៅ Pro ឬទាក់ទង Admin។'
          : 'This tool requires a Pro plan. Upgrade to Pro in your Dashboard to unlock it.'
      );
      return false;
    }
    return true;
  };

  useEffect(() => {
    const requested = searchParams.get('open') as EverydayToolId | null;
    if (!requested || !DIALOG_TOOL_IDS.has(requested)) return;
    if (!isVisibleInCatalog(requested)) return;
    if (checkToolLaunchAllowed(requested)) {
      setActiveTool(requested);
    }
  }, [searchParams, isVisibleInCatalog]);

  const handleCloseDialog = () => {
    setActiveTool(null);
    if (searchParams.has('open')) {
      const next = new URLSearchParams(searchParams);
      next.delete('open');
      setSearchParams(next, { replace: true });
    }
  };

  return (
    <>
      <section className="py-10 sm:py-14">
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400">
              {isKm ? 'ឧបករណ៍ប្រើប្រាស់ប្រចាំថ្ងៃ' : 'Useful every day'}
            </div>
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              {isKm ? 'ឧបករណ៍រហ័សសម្រាប់អ្នក' : 'Everyday tools, all in one place'}
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-slate-500 dark:text-slate-400 sm:text-base">
              {isKm
                ? 'ឧបករណ៍ងាយៗសម្រាប់ការសិក្សា ឯកសារ និងការចែករំលែក។'
                : 'Simple helpers for studying, handling documents, and sharing your work.'}
            </p>
          </div>
          <span className="w-fit rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 tabular-nums">
            {isKm ? `${totalVisibleTools} ឧបករណ៍` : `${totalVisibleTools} tools`}
          </span>
        </div>

        {accessNotice && (
          <div
            role="status"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
          >
            <span>{accessNotice}</span>
            <Link
              to={profile ? '/dashboard?tab=topup' : '/login'}
              className="rounded-lg bg-brand-600 px-3 py-1.5 text-white hover:bg-brand-700 transition"
            >
              {profile ? (isKm ? 'ដំឡើង Pro' : 'Upgrade to Pro') : isKm ? 'ចូលគណនី' : 'Sign in'}
            </Link>
          </div>
        )}

        {visiblePrimaryTools.length > 0 && (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5 sm:gap-3">
            {visiblePrimaryTools.map((tool) => {
              const Icon = tool.icon;
              const plan = resolveToolPlan({ slug: tool.id, is_pro: false, price: 0 });
              const content = (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl sm:h-11 sm:w-11 sm:rounded-2xl ${tool.tone}`}>
                      <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
                    </div>
                    {plan.is_pro ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                        <Lock className="h-2.5 w-2.5" />
                        PRO
                      </span>
                    ) : tool.to ? (
                      <ArrowUpRight className="h-4 w-4 text-slate-400 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand-600" />
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                        {isKm ? 'ប្រើឥឡូវនេះ' : 'Ready to use'}
                      </span>
                    )}
                  </div>
                  <div className="mt-3 sm:mt-4">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 sm:text-base">
                      {isKm ? tool.titleKm : tool.titleEn}
                    </h3>
                    <p className="mt-1.5 hidden text-xs leading-relaxed text-slate-500 dark:text-slate-400 sm:block">
                      {isKm ? tool.descriptionKm : tool.descriptionEn}
                    </p>
                  </div>
                  <span className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-brand-600 dark:text-brand-400 sm:mt-4">
                    {tool.to ? (isKm ? 'បើកឧបករណ៍' : 'Open tool') : (isKm ? 'ប្រើឧបករណ៍' : 'Use tool')}
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </span>
                </>
              );
              const className =
                'group flex min-h-32 flex-col rounded-2xl border border-slate-200/80 bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-brand-700 sm:min-h-40 sm:p-4';

              if (tool.to && (!plan.is_pro || isPrivilegedUser)) {
                return (
                  <Link key={tool.id} to={tool.to} className={className}>
                    {content}
                  </Link>
                );
              }

              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => {
                    if (!checkToolLaunchAllowed(tool.id)) return;
                    if (tool.id !== 'qr-code' && tool.id !== 'video-downloader') {
                      setActiveTool(tool.id);
                    }
                  }}
                  className={`${className} text-left`}
                >
                  {content}
                </button>
              );
            })}
          </div>
        )}
        <MoreEverydayTools />
      </section>
      {activeTool && <EverydayToolDialog tool={activeTool} onClose={handleCloseDialog} />}
    </>
  );
}

