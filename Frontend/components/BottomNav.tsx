import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Home,
  Bot,
  BookOpen,
  User,
  X,
  LayoutDashboard,
  Shield,
  Wrench,
  CreditCard,
  Sun,
  Moon,
  LogOut,
  LogIn,
  UserPlus,
  ChevronRight,
  Camera,
  GraduationCap,
  FolderOpen,
  Sparkles,
  Bell,
  CheckCheck,
  Users,
  Crown,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { useLang } from '@/context/LanguageContext';
import { useEducation } from '@/context/EducationContext';
import UserAvatar from '@/components/UserAvatar';
import { PWAInstallButton } from '@/components/PWAControls';
import { WavingFlagIcon } from '@/components/WavingFlagToggle';
import { getEmailDisplayName } from '@/lib/userAvatar';
import { isAdminRole, isTeacherOrAdmin } from '@/lib/rbac';
import { isSubscriptionExpired } from '@/lib/subscriptionEngine';
import { translateRoleLabel } from '@/lib/i18nCatalog';
import { useToolPermissions } from '@/lib/useToolPermissions';
import { useMobileScrollChrome } from '@/lib/useMobileScrollChrome';
import { TelegramPlaneIcon } from '@/components/TelegramPlaneIcon';

export default function BottomNav() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session, profile, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { lang, toggleLang, t } = useLang();
  const { notifications, unreadNotificationsCount, markNotificationsRead } = useEducation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheetNotifOpen, setSheetNotifOpen] = useState(false);
  const isDashboardRoute = pathname === '/dashboard' || pathname.startsWith('/dashboard/');
  const { footerVisible: scrollFooterVisible } = useMobileScrollChrome(
    menuOpen || isDashboardRoute
  );
  const mobileFooterVisible = isDashboardRoute || menuOpen || scrollFooterVisible;
  const { isVisibleInCatalog } = useToolPermissions();
  const canUsePhotoStudio = isVisibleInCatalog('photo-studio');

  // Never cover or interfere with AI chat, CV builder, or tool workspaces
  const isWorkspaceRoute =
    pathname === '/assistant' ||
    pathname === '/cv-builder' ||
    pathname.startsWith('/tools/');
  if (isWorkspaceRoute) return null;

  const userEmail = session?.user?.email ?? null;
  const userMetadata = (session?.user?.user_metadata as Record<string, unknown> | undefined) ?? null;
  const fullName =
    profile?.full_name ||
    (typeof userMetadata?.full_name === 'string' ? userMetadata.full_name : null);
  const displayName = getEmailDisplayName(userEmail, fullName);
  const isAdmin = isAdminRole(profile?.role);
  const isTeacher = isTeacherOrAdmin(profile?.role);
  const isProMember = profile?.plan === 'pro' && !isSubscriptionExpired(profile);

  const tabs = [
    { to: '/', label: t('nav.home'), icon: Home, active: pathname === '/' },
    {
      to: '/toolai',
      label: t('nav.toolAI'),
      icon: Sparkles,
      active: pathname === '/toolai' || pathname === '/tools',
    },
    {
      to: session ? '/dashboard' : '/login',
      label: lang === 'km' ? 'ផ្ទាំង' : 'Dashboard',
      icon: LayoutDashboard,
      active: pathname.startsWith('/dashboard'),
      featured: true,
    },
    {
      to: '/toolmore',
      label: t('nav.toolMore'),
      icon: Wrench,
      active: pathname.startsWith('/toolmore'),
    },
  ];

  return (
    <>
      {/* Mobile App Bottom Dock matching iPhone reference with staggered Facebook scroll transition */}
      <nav
        data-testid="mobile-bottom-nav"
        data-mobile-visible={mobileFooterVisible ? 'true' : 'false'}
        aria-label={lang === 'km' ? 'របាររុករកខាងក្រោម' : 'Bottom Navigation'}
        className={`md:hidden fixed bottom-0 inset-x-0 z-40 pb-[env(safe-area-inset-bottom,0px)] bg-white/95 dark:bg-slate-950/95 backdrop-blur-xl border-t border-slate-200/80 dark:border-slate-800/80 shadow-[0_-8px_28px_rgba(15,23,42,0.08)] dark:shadow-[0_-8px_28px_rgba(0,0,0,0.45)] transition-all duration-300 ease-out delay-75 will-change-transform ${
          mobileFooterVisible
            ? 'translate-y-0 opacity-100'
            : 'translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="grid grid-cols-5 items-center h-16 px-1">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <Link
                key={tab.to}
                to={tab.to}
                onClick={() => setMenuOpen(false)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors ${
                  tab.active
                    ? 'text-brand-600 dark:text-brand-400'
                    : tab.featured
                      ? 'text-brand-600 dark:text-brand-300'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span
                  className={`grid place-items-center transition-all ${
                    tab.featured
                      ? tab.active
                        ? 'w-11 h-7 rounded-xl bg-gradient-to-r from-[#0088FF] to-brand-600 text-white shadow-sm shadow-[#0088FF]/30'
                        : 'w-11 h-7 rounded-xl bg-gradient-to-r from-[#0088FF]/15 to-brand-500/15 ring-1 ring-[#0088FF]/30 text-[#0088FF] dark:text-sky-300'
                      : `w-9 h-6 rounded-full ${tab.active ? 'bg-brand-500/12 dark:bg-brand-500/20' : ''}`
                  }`}
                >
                  <Icon className={tab.featured ? 'w-[18px] h-[18px]' : 'w-[19px] h-[19px]'} />
                </span>
                <span
                  className={`text-[10px] leading-tight truncate max-w-[68px] ${
                    tab.featured ? 'font-bold' : 'font-semibold'
                  }`}
                >
                  {tab.label}
                </span>
              </Link>
            );
          })}

          <button
            type="button"
            data-testid="mobile-account-dock-btn"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-label={t('nav.account')}
            className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors ${
              menuOpen
                ? 'text-brand-600 dark:text-brand-400'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {session ? (
              <UserAvatar
                email={userEmail}
                fullName={fullName}
                profileAvatarUrl={profile?.avatar_url}
                userMetadata={userMetadata}
                size="xs"
                className="!w-6 !h-6 !text-[10px]"
              />
            ) : (
              <span className="grid place-items-center w-9 h-6 rounded-full">
                {menuOpen ? <X className="w-[19px] h-[19px]" /> : <User className="w-[19px] h-[19px]" />}
              </span>
            )}
            {unreadNotificationsCount > 0 && (
              <span className="absolute top-1 right-3.5 min-w-[14px] h-[14px] px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold grid place-items-center leading-none">
                {unreadNotificationsCount}
              </span>
            )}
            <span className="text-[10px] font-semibold leading-tight truncate max-w-[68px]">
              {t('nav.account')}
            </span>
          </button>
        </div>
      </nav>

      {/* Bottom Sheet Account & Quick Tools Drawer */}
      {menuOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end">
          <button
            type="button"
            aria-label={lang === 'km' ? 'បិទម៉ឺនុយ' : 'Close menu'}
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 bg-slate-950/55"
          />

          <div
            role="dialog"
            aria-label={t('nav.account')}
            className="relative flex flex-col bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 rounded-t-3xl pt-2.5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-2xl max-h-[85vh] overflow-hidden"
          >
            <div className="shrink-0 px-4">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-2.5" />

              <div className="flex items-center justify-between mb-2.5">
                <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {session ? t('nav.profile') : t('nav.account')}
                </span>
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  aria-label={lang === 'km' ? 'បិទ' : 'Close'}
                  className="min-w-[34px] min-h-[34px] grid place-items-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4">
            {session ? (
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 p-3 mb-2.5">
                <div className="flex items-center gap-3">
                  <UserAvatar
                    email={userEmail}
                    fullName={fullName}
                    profileAvatarUrl={profile?.avatar_url}
                    userMetadata={userMetadata}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="flex flex-wrap items-center gap-1.5 font-bold text-sm text-slate-900 dark:text-slate-100">
                      <span className="truncate">{displayName}</span>
                      {isProMember && (
                        <span
                          data-testid="bottomnav-pro-member-badge"
                          className="badge-pro inline-flex items-center gap-1 !text-[10px] !px-1.5 !py-0.5 shrink-0"
                        >
                          <Crown className="w-2.5 h-2.5" />
                          <span>{lang === 'km' ? 'សមាជិក Pro' : 'PRO MEMBER'}</span>
                        </span>
                      )}
                    </div>
                    {userEmail && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {userEmail}
                      </div>
                    )}
                    <div className="text-[11px] font-medium text-brand-600 dark:text-brand-400 mt-0.5 truncate">
                      {isProMember
                        ? t('dashboard.proMember')
                        : lang === 'km'
                          ? 'ផែនការឥតគិតថ្លៃ'
                          : 'Free Plan'}
                      {` · ${translateRoleLabel(profile?.role, lang)}`}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 mt-2.5">
                  <Link
                    to="/dashboard"
                    onClick={() => setMenuOpen(false)}
                    className="btn-primary !py-2 !px-2.5 text-xs whitespace-nowrap"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5" />
                    {lang === 'km' ? 'ផ្ទាំង' : 'Dashboard'}
                  </Link>
                  {isAdmin ? (
                    <Link
                      to="/admin"
                      onClick={() => setMenuOpen(false)}
                      className="btn-dark !py-2 !px-2.5 text-xs whitespace-nowrap"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      {lang === 'km' ? 'អេដមីន' : 'Admin'}
                    </Link>
                  ) : isTeacher ? (
                    <Link
                      to="/teacher"
                      onClick={() => setMenuOpen(false)}
                      className="btn-outline !py-2 !px-2.5 text-xs whitespace-nowrap"
                    >
                      <GraduationCap className="w-3.5 h-3.5" />
                      {t('nav.teacher')}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        setMenuOpen(false);
                        navigate('/', { replace: true });
                        await signOut();
                      }}
                      className="btn-outline !py-2 !px-2.5 text-xs whitespace-nowrap"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      {t('nav.signout')}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 mb-2.5">
                <Link
                  to="/login"
                  onClick={() => setMenuOpen(false)}
                  className="btn-outline !py-2 text-xs whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  {t('nav.signin')}
                </Link>
                <Link
                  to="/signup"
                  onClick={() => setMenuOpen(false)}
                  className="btn-primary !py-2 text-xs whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {t('nav.signup')}
                </Link>
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden mb-2.5">
              <SheetLink
                to="/courses"
                icon={BookOpen}
                label={t('nav.courses')}
                onSelect={() => setMenuOpen(false)}
              />
              <SheetLink
                to="/community"
                icon={Users}
                label={t('nav.community')}
                onSelect={() => setMenuOpen(false)}
              />
              <SheetLink
                to="/assistant"
                icon={Bot}
                label="AI Tutor"
                onSelect={() => setMenuOpen(false)}
              />
              <SheetLink
                to="/resources"
                icon={FolderOpen}
                label={t('nav.resources')}
                onSelect={() => setMenuOpen(false)}
              />
              {canUsePhotoStudio && (
                <SheetLink
                  to="/photo-studio"
                  icon={Camera}
                  label={t('nav.photoStudio')}
                  onSelect={() => setMenuOpen(false)}
                />
              )}
              <SheetLink
                to="/teacher"
                icon={GraduationCap}
                label={t('nav.teacher')}
                onSelect={() => setMenuOpen(false)}
              />
              <SheetLink
                to="/telegram-bot"
                icon={TelegramPlaneIcon as unknown as typeof BookOpen}
                label="Telegram Bot"
                onSelect={() => setMenuOpen(false)}
              />
              <SheetLink
                to="/pricing"
                icon={CreditCard}
                label={t('nav.pricing')}
                onSelect={() => setMenuOpen(false)}
              />
              {session && (isAdmin || isTeacher) && (
                <button
                  type="button"
                  onClick={async () => {
                    setMenuOpen(false);
                    navigate('/', { replace: true });
                    await signOut();
                  }}
                  className="w-full min-h-[40px] px-3.5 flex items-center justify-between text-[13px] font-medium text-rose-600 dark:text-rose-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition whitespace-nowrap"
                >
                  <span className="flex items-center gap-2.5">
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span>{t('nav.signout')}</span>
                  </span>
                </button>
              )}
            </div>

            {/* Notifications & Preferences inside Account Sheet */}
            <div className="mb-2.5 space-y-1.5">
              <button
                type="button"
                data-testid="mobile-account-notifications-btn"
                onClick={() => setSheetNotifOpen((prev) => !prev)}
                aria-expanded={sheetNotifOpen}
                className="w-full min-h-[40px] px-3.5 flex items-center justify-between rounded-xl border border-slate-200/80 dark:border-slate-800 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition whitespace-nowrap"
              >
                <span className="flex items-center gap-2.5">
                  <Bell className="w-4 h-4 text-brand-500 shrink-0" />
                  <span>{t('nav.notifications')}</span>
                </span>
                {unreadNotificationsCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-none tabular-nums">
                    {unreadNotificationsCount}
                  </span>
                )}
              </button>

              {sheetNotifOpen && (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between pb-1 border-b border-slate-200/70 dark:border-slate-800">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {t('nav.notifications')}
                    </span>
                    {unreadNotificationsCount > 0 && (
                      <button
                        type="button"
                        onClick={markNotificationsRead}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                      >
                        <CheckCheck className="w-3 h-3" />
                        {t('nav.markAllRead')}
                      </button>
                    )}
                  </div>
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {notifications.map((n) => (
                      <Link
                        key={n.id}
                        to={n.to}
                        onClick={() => {
                          markNotificationsRead();
                          setSheetNotifOpen(false);
                          setMenuOpen(false);
                        }}
                        className={`block p-2 rounded-lg transition hover:bg-white dark:hover:bg-slate-800/80 ${
                          !n.read ? 'bg-brand-50/80 dark:bg-brand-950/40' : ''
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                          {lang === 'km' ? n.titleKm : n.titleEn}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 leading-snug">
                          {lang === 'km' ? n.bodyKm : n.bodyEn}
                        </p>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={toggleLang}
                  className="btn-outline !py-2 text-xs whitespace-nowrap"
                >
                  <WavingFlagIcon lang={lang} />
                  <span>{lang === 'en' ? 'English (EN)' : 'ភាសាខ្មែរ (KH)'}</span>
                </button>
                <button
                  type="button"
                  data-testid="mobile-account-theme-btn"
                  onClick={toggleTheme}
                  className="btn-outline !py-2 text-xs whitespace-nowrap"
                >
                  {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5 text-amber-400" />}
                  {theme === 'light'
                    ? lang === 'km'
                      ? 'ម៉ូដងងឹត'
                      : 'Dark Mode'
                    : lang === 'km'
                      ? 'ម៉ូដភ្លឺ'
                      : 'Light Mode'}
                </button>
              </div>
            </div>

            <div className="flex justify-center">
              <PWAInstallButton />
            </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function SheetLink({
  to,
  icon: Icon,
  label,
  onSelect,
}: {
  to: string;
  icon: typeof BookOpen;
  label: string;
  onSelect: () => void;
}) {
  return (
    <Link
      to={to}
      onClick={onSelect}
      className="min-h-[40px] px-3.5 flex items-center justify-between text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition whitespace-nowrap"
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <Icon className="w-4 h-4 text-brand-500 shrink-0" />
        <span className="truncate">{label}</span>
      </span>
      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
    </Link>
  );
}

