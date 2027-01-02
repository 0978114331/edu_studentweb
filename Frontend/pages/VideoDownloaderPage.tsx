import { Link, useNavigate } from 'react-router-dom';
import { Lock } from 'lucide-react';
import FloatingWorkspaceBar from '@/components/FloatingWorkspaceBar';
import VideoDownloaderStudio from '@/components/VideoDownloaderStudio';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useToolPermissions } from '@/lib/useToolPermissions';
import { useWindowFloatingBar } from '@/lib/useWindowFloatingBar';

export default function VideoDownloaderPage() {
  const navigate = useNavigate();
  const { lang } = useLang();
  const { profile } = useAuth();
  const { canAccessTool, resolveToolPlan, getQuotaParamsForTool } = useToolPermissions();
  const isKm = lang === 'km';
  const floatingVisible = useWindowFloatingBar(true);

  const isAllowed = canAccessTool('video-downloader');
  const quota = getQuotaParamsForTool('video-downloader');
  const effectiveLimit = quota.adminToolLimit ?? quota.adminDefaultLimit;
  const blockedByLimit = effectiveLimit === 0 && profile?.role !== 'admin';
  const plan = resolveToolPlan({ slug: 'video-downloader', is_pro: false, price: 0 });
  const isPrivileged = profile?.plan === 'pro' || profile?.role === 'admin';
  const blockedByPro = plan.is_pro && !isPrivileged;

  return (
    <div className="min-h-screen bg-transparent pt-16 pb-20 md:pb-10">
      <FloatingWorkspaceBar
        visible={floatingVisible}
        onBack={() => {
          const histIdx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
          if (histIdx > 0) {
            navigate(-1);
          } else {
            navigate('/toolmore');
          }
        }}
        backLabel={isKm ? 'ត្រឡប់' : 'Back'}
        backAriaLabel={isKm ? 'ត្រឡប់ក្រោយ' : 'Go back'}
      />
      <section className="section pt-14 pb-10 sm:pt-16 sm:pb-14">
        {!isAllowed || blockedByLimit ? (
          <div className="mx-auto max-w-lg rounded-2xl border border-slate-200/80 bg-white/95 p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900/95">
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
              {isKm ? 'ឧបករណ៍នេះត្រូវបានបិទបណ្តោះអាសន្ន' : 'Tool Currently Unavailable'}
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {isKm
                ? 'អ្នកគ្រប់គ្រងបានបិទ ឬកំណត់កម្រិតប្រើប្រាស់ឧបករណ៍នេះ។ សូមសាកល្បងឧបករណ៍ផ្សេងទៀត។'
                : 'This tool has been disabled or paused by an administrator.'}
            </p>
            <Link to="/toolmore" className="btn-primary mt-5 inline-flex">
              {isKm ? 'ទៅកាន់ឧបករណ៍ប្រចាំថ្ងៃ' : 'Browse Everyday Tools'}
            </Link>
          </div>
        ) : blockedByPro ? (
          <div className="mx-auto max-w-lg rounded-2xl border border-amber-200/80 bg-white/95 p-6 text-center shadow-sm dark:border-amber-800/50 dark:bg-slate-900/95">
            <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
              <Lock className="h-6 w-6" />
            </div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
              {isKm ? 'ឧបករណ៍នេះសម្រាប់សមាជិក Pro' : 'Pro Plan Required'}
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {isKm
                ? 'សូមដំឡើងគណនីទៅជា Pro ដើម្បីប្រើប្រាស់ឧបករណ៍ទាញយកវីដេអូ & ចម្រៀង។'
                : 'Upgrade to a Pro plan to unlock Video & Audio Link Extraction and Downloads.'}
            </p>
            <Link to={profile ? '/dashboard?tab=topup' : '/login'} className="btn-primary mt-5 inline-flex">
              {profile ? (isKm ? 'ដំឡើងទៅ Pro' : 'Upgrade to Pro') : isKm ? 'ចូលគណនី' : 'Sign in'}
            </Link>
          </div>
        ) : (
          <VideoDownloaderStudio />
        )}
      </section>
    </div>
  );
}
