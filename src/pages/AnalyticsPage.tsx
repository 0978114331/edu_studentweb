import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ArrowLeft, Bell, CheckCheck, ChevronDown, LayoutDashboard, Loader2, Moon, Sun } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useTheme } from '@/context/ThemeContext';
import { useEducation } from '@/context/EducationContext';
import DashboardAnalyticsView, {
  type SystemHealthSummary,
} from '@/components/DashboardAnalyticsView';
import UserAvatar from '@/components/UserAvatar';
import { WavingFlagIcon } from '@/components/WavingFlagToggle';
import { getEmailDisplayName } from '@/lib/userAvatar';
import {
  fetchWalletMe,
  type PendingPayment,
  type WalletTransaction,
} from '@/lib/walletApi';

export default function AnalyticsPage() {
  const { session, profile, loading } = useAuth();
  const { lang, toggleLang } = useLang();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const { notifications, unreadNotificationsCount, markNotificationsRead } = useEducation();
  const [accountOpen, setAccountOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);

  const isKm = lang === 'km';
  const userEmail = session?.user?.email ?? '';
  const userMetadata =
    (session?.user?.user_metadata as Record<string, unknown> | undefined) ?? null;
  const fallbackFullName =
    profile?.full_name ||
    (typeof userMetadata?.full_name === 'string' ? userMetadata.full_name : null);
  const displayedName = getEmailDisplayName(userEmail || null, fallbackFullName);
  const isProPlan = profile?.plan === 'pro';

  const [balanceUsd, setBalanceUsd] = useState(0);
  const [credit, setCredit] = useState(0);
  const [creditPerUsd, setCreditPerUsd] = useState(20);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [pendingPayments, setPendingPayments] = useState<PendingPayment[]>([]);
  const [health, setHealth] = useState<SystemHealthSummary | null>(null);
  const [walletLoading, setWalletLoading] = useState(true);

  useEffect(() => {
    if (!accountOpen) return;
    function handleOutside(e: MouseEvent) {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
        setNotifOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [accountOpen]);

  const loadTelemetry = useCallback(async () => {
    if (!session) return;
    setWalletLoading(true);
    try {
      const [walletData, healthResp] = await Promise.all([
        fetchWalletMe(
          {
            userName: displayedName,
            userEmail,
            accessToken: session.access_token,
          },
          1,
          100
        ),
        fetch('/api/health').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);

      setBalanceUsd(Number(walletData.balance) || 0);
      setCredit(Number(walletData.credit) || 0);
      setCreditPerUsd(Number(walletData.creditPerUsd) || 20);
      setTransactions(Array.isArray(walletData.transactions) ? walletData.transactions : []);
      setPendingPayments(Array.isArray(walletData.pendingPayments) ? walletData.pendingPayments : []);
      if (healthResp && typeof healthResp === 'object') {
        setHealth(healthResp as SystemHealthSummary);
      }
    } catch {
      // keep existing state cleanly on transient failures
    } finally {
      setWalletLoading(false);
    }
  }, [session, displayedName, userEmail]);

  useEffect(() => {
    loadTelemetry();
  }, [loadTelemetry]);

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-transparent">
        <Loader2 className="h-8 w-8 animate-spin text-[#0088FF]" />
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login?redirect=%2Fanalytics" replace />;
  }

  return (
    <div
      data-testid="standalone-analytics-page"
      className="min-h-screen bg-transparent font-sans text-slate-900 dark:text-zinc-100"
    >
      {/* Unified EDU Top Header + Compact Dashboard Back Link */}
      <header
        data-testid="analytics-top-header"
        style={{
          paddingLeft: 'env(safe-area-inset-left, 0px)',
          paddingRight: 'env(safe-area-inset-right, 0px)',
        }}
        className="sticky top-0 z-40 pwa-safe-top border-b border-slate-200/80 bg-white dark:bg-[#040711] md:bg-white/85 md:dark:bg-[#040711]/80 md:backdrop-blur-xl dark:border-white/[0.08]"
      >
        <div className="mx-auto flex min-h-[3.5rem] md:min-h-[4rem] h-14 md:h-16 max-w-6xl items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6 overflow-visible">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Link to="/" className="flex items-center gap-2 sm:gap-2.5 font-extrabold whitespace-nowrap shrink-0 min-w-0">
              <img
                src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
                alt={isKm ? 'និមិត្តសញ្ញា EDU' : 'EDU Logo'}
                className="block w-8 h-8 sm:w-9 sm:h-9 md:w-10 md:h-10 object-contain shrink-0"
              />
              <span className="text-brand-600 dark:text-brand-400 tracking-tight text-base sm:text-lg leading-normal">
                EDU
              </span>
            </Link>

            <Link
              to="/dashboard"
              data-testid="analytics-back-dashboard-btn"
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50 px-2 sm:px-2.5 py-1.5 text-xs font-semibold leading-normal text-slate-700 transition hover:bg-slate-100 dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-zinc-200 dark:hover:bg-[#262626] whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden leading-normal">{isKm ? 'ផ្ទាំង' : 'Back'}</span>
              <span className="hidden sm:inline leading-normal">{isKm ? 'ត្រឡប់ទៅផ្ទាំងគ្រប់គ្រង' : 'Back to project'}</span>
            </Link>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              aria-label={isKm ? 'ប្តូរភាសា' : 'Toggle language'}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-bold leading-normal text-slate-700 transition hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-white/[0.06]"
            >
              <WavingFlagIcon lang={lang} />
              <span className="leading-normal">{lang === 'km' ? 'KH' : 'EN'}</span>
            </button>

            <div ref={accountRef} className="relative">
              <button
                type="button"
                onClick={() => setAccountOpen((prev) => !prev)}
                aria-expanded={accountOpen}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-2 py-1 text-xs font-semibold text-slate-700 transition hover:border-brand-500/40 dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-zinc-200"
              >
                <UserAvatar
                  email={userEmail || null}
                  fullName={displayedName}
                  profileAvatarUrl={profile?.avatar_url}
                  userMetadata={userMetadata}
                  size="xs"
                />
                <span className="hidden sm:inline max-w-[110px] truncate">{displayedName}</span>
                {unreadNotificationsCount > 0 && (
                  <span className="inline-grid place-items-center min-w-[16px] h-[16px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-none tabular-nums">
                    {unreadNotificationsCount}
                  </span>
                )}
                <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${accountOpen ? 'rotate-180' : ''}`} />
              </button>

              {accountOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-2xl border border-slate-200 bg-white p-2 shadow-2xl z-50 dark:border-white/[0.1] dark:bg-[#1E1E1E] space-y-1">
                  <Link
                    to="/dashboard"
                    onClick={() => setAccountOpen(false)}
                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-white/[0.06] whitespace-nowrap"
                  >
                    <LayoutDashboard className="h-4 w-4 text-[#0088FF] shrink-0" />
                    <span>{isKm ? 'ផ្ទាំងគ្រប់គ្រងសិស្ស' : 'Student Dashboard'}</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => setNotifOpen((prev) => !prev)}
                    className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-white/[0.06] whitespace-nowrap"
                  >
                    <span className="flex items-center gap-2">
                      <Bell className="h-4 w-4 text-brand-500 shrink-0" />
                      <span>{isKm ? 'ការជូនដំណឹង' : 'Notifications'}</span>
                    </span>
                    {unreadNotificationsCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-none tabular-nums">
                        {unreadNotificationsCount}
                      </span>
                    )}
                  </button>
                  {notifOpen && (
                    <div className="rounded-lg border border-slate-200/80 dark:border-white/[0.08] p-2 space-y-1 max-h-40 overflow-y-auto">
                      {unreadNotificationsCount > 0 && (
                        <button
                          type="button"
                          onClick={markNotificationsRead}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-500 hover:underline"
                        >
                          <CheckCheck className="h-3 w-3" />
                          <span>{isKm ? 'អានទាំងអស់' : 'Mark all read'}</span>
                        </button>
                      )}
                      {notifications.map((n) => (
                        <Link
                          key={n.id}
                          to={n.to}
                          onClick={() => {
                            markNotificationsRead();
                            setAccountOpen(false);
                          }}
                          className="block rounded-md p-1.5 text-xs hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                        >
                          <div className="font-semibold truncate">{isKm ? n.titleKm : n.titleEn}</div>
                        </Link>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={toggleTheme}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-white/[0.06] whitespace-nowrap"
                  >
                    {theme === 'dark' ? (
                      <>
                        <Sun className="h-4 w-4 text-amber-400 shrink-0" />
                        <span>{isKm ? 'ម៉ូដភ្លឺ' : 'Light Mode'}</span>
                      </>
                    ) : (
                      <>
                        <Moon className="h-4 w-4 text-slate-600 shrink-0" />
                        <span>{isKm ? 'ម៉ូដងងឹត' : 'Dark Mode'}</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-6 pb-24 sm:px-6 lg:px-8 md:pb-12">
        <DashboardAnalyticsView
          isKm={isKm}
          isProPlan={isProPlan}
          balanceUsd={balanceUsd}
          credit={credit}
          creditPerUsd={creditPerUsd}
          transactions={transactions}
          pendingPayments={pendingPayments}
          loading={walletLoading}
          health={health}
          onRefresh={loadTelemetry}
          onOpenTopUp={() => navigate('/dashboard?tab=topup')}
          onOpenProTools={() => navigate('/dashboard?tab=pro')}
        />
      </main>
    </div>
  );
}
