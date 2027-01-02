import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Sun,
  Moon,
  LayoutDashboard,
  LogOut,
  User,
  Shield,
  ChevronDown,
  Bell,
  GraduationCap,
  CheckCheck,
  BookOpen,
  Home,
  Sparkles,
  Users,
  CreditCard,
  Wrench,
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
import { useMobileScrollChrome } from '@/lib/useMobileScrollChrome';
import { TelegramPlaneIcon } from '@/components/TelegramPlaneIcon';

export default function Navbar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session, profile, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { lang, toggleLang, t } = useLang();
  const { notifications, unreadNotificationsCount, markNotificationsRead } = useEducation();
  const [profileOpen, setProfileOpen] = useState(false);
  const [dropdownNotifOpen, setDropdownNotifOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { scrolled } = useMobileScrollChrome(true, pathname);

  const isKm = lang === 'km';
  const isAdmin = isAdminRole(profile?.role);
  const isTeacher = isTeacherOrAdmin(profile?.role);
  const isProMember = profile?.plan === 'pro' && !isSubscriptionExpired(profile);
  const userEmail = session?.user?.email ?? null;
  const userMetadata = (session?.user?.user_metadata as Record<string, unknown> | undefined) ?? null;
  const fullName =
    profile?.full_name ||
    (typeof userMetadata?.full_name === 'string' ? userMetadata.full_name : null);
  const displayName = getEmailDisplayName(userEmail, fullName);

  const navLinks = [
    { label: t('nav.home'), to: '/', icon: Home },
    { label: t('nav.courses'), to: '/courses', icon: BookOpen },
    { label: t('nav.toolAI'), to: '/toolai', icon: Sparkles },
    { label: t('nav.community'), to: '/community', icon: Users },
    { label: t('nav.pricing'), to: '/pricing', icon: CreditCard },
  ];

  useEffect(() => {
    setProfileOpen(false);
    setDropdownNotifOpen(false);
  }, [pathname]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
        setDropdownNotifOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setProfileOpen(false);
        setDropdownNotifOpen(false);
      }
    }
    if (profileOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      document.addEventListener('keydown', handleKeyDown);
      return () => {
        document.removeEventListener('mousedown', handleOutsideClick);
        document.removeEventListener('keydown', handleKeyDown);
      };
    }
  }, [profileOpen]);

  async function handleSignOut() {
    setProfileOpen(false);
    setDropdownNotifOpen(false);
    await signOut();
    navigate('/', { replace: true });
  }

  const renderDropdownPreferences = () => (
    <div className="mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1">
      <button
        type="button"
        data-testid="account-menu-notifications-btn"
        onClick={() => setDropdownNotifOpen((prev) => !prev)}
        aria-expanded={dropdownNotifOpen}
        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap"
      >
        <span className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-brand-500 shrink-0" />
          <span>{t('nav.notifications')}</span>
        </span>
        {unreadNotificationsCount > 0 && (
          <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-none tabular-nums">
            {unreadNotificationsCount}
          </span>
        )}
      </button>

      {dropdownNotifOpen && (
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-2 space-y-1">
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
          <div className="space-y-1 max-h-44 overflow-y-auto">
            {notifications.map((n) => (
              <Link
                key={n.id}
                to={n.to}
                onClick={() => {
                  markNotificationsRead();
                  setDropdownNotifOpen(false);
                  setProfileOpen(false);
                }}
                className={`block p-1.5 rounded-lg transition hover:bg-white dark:hover:bg-slate-800/80 ${
                  !n.read ? 'bg-brand-50/80 dark:bg-brand-950/40' : ''
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                  {isKm ? n.titleKm : n.titleEn}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 leading-snug">
                  {isKm ? n.bodyKm : n.bodyEn}
                </p>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={toggleLang}
          className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap"
          aria-label="Toggle language"
        >
          <WavingFlagIcon lang={lang} />
          <span>{lang === 'en' ? 'EN → KH' : 'KH → EN'}</span>
        </button>

        <button
          type="button"
          data-testid="account-menu-theme-btn"
          onClick={toggleTheme}
          className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap"
          aria-label="Toggle theme"
        >
          {theme === 'light' ? (
            <>
              <Moon className="w-3.5 h-3.5 text-slate-600 shrink-0" />
              <span>{isKm ? 'ងងឹត' : 'Dark'}</span>
            </>
          ) : (
            <>
              <Sun className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{isKm ? 'ភ្លឺ' : 'Light'}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <header
      data-testid="top-navbar"
      data-mobile-visible="true"
      className={`fixed top-0 inset-x-0 z-50 pwa-safe-top transition-colors duration-200 ${
        scrolled
          ? 'bg-white/95 dark:bg-[#040711]/95 md:bg-white/90 md:dark:bg-[#040711]/85 md:backdrop-blur-xl border-b border-slate-200/80 dark:border-slate-800/75 shadow-soft'
          : 'bg-white dark:bg-[#040711] md:bg-white/80 md:dark:bg-[#040711]/65 md:backdrop-blur-md border-b border-slate-200/50 dark:border-white/[0.06]'
      }`}
    >
      <nav className="w-full px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-1.5 sm:gap-4 h-14 md:h-16">
        <Link to="/" className="flex items-center gap-2 sm:gap-2.5 font-extrabold whitespace-nowrap shrink-0 min-w-0">
          <img
            src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
            alt={isKm ? 'និមិត្តសញ្ញា EDU' : 'EDU Logo'}
            className="w-10 h-10 md:w-11 md:h-11 object-contain shrink-0"
          />
          <span className="text-brand-600 dark:text-brand-400 tracking-tight text-base sm:text-lg">
            EDU
          </span>
        </Link>

        <ul className="hidden md:flex items-center gap-1 min-w-0">
          {navLinks.map((l) => {
            const Icon = l.icon;
            const active =
              pathname === l.to ||
              (l.to !== '/' && pathname.startsWith(l.to)) ||
              (l.to === '/toolai' && (pathname === '/tools' || pathname.startsWith('/tools/') || pathname.startsWith('/toolmore')));
            return (
              <li key={l.to} className="shrink-0">
                <Link
                  to={l.to}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-[13px] lg:text-sm font-semibold whitespace-nowrap shrink-0 transition-all duration-150 ${
                    active
                      ? 'text-white bg-brand-600 shadow-sm shadow-brand-600/25'
                      : 'text-slate-600 dark:text-slate-300 hover:text-brand-600 dark:hover:text-brand-400 hover:bg-brand-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{l.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 pr-0.5 sm:pr-0">
          <div className="hidden lg:block">
            <PWAInstallButton compact />
          </div>

          {/* Header Role CTA: concise icon + single-word Dashboard / Admin */}
          {session && !isAdmin && (
            <Link
              to="/dashboard"
              data-testid="header-dashboard-btn"
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-[12px] sm:text-sm font-semibold whitespace-nowrap shrink-0 transition ${
                pathname.startsWith('/dashboard')
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'bg-brand-50 text-brand-700 hover:bg-brand-100 dark:bg-brand-950/60 dark:text-brand-300 dark:hover:bg-brand-900/60'
              }`}
            >
              <LayoutDashboard className="w-4 h-4 shrink-0" />
              <span>{isKm ? 'ផ្ទាំង' : 'Dashboard'}</span>
            </Link>
          )}

          {session && isAdmin && (
            <Link
              to="/admin"
              data-testid="header-admin-btn"
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-[12px] sm:text-sm font-semibold whitespace-nowrap shrink-0 transition ${
                pathname.startsWith('/admin')
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'bg-brand-50 text-brand-700 hover:bg-brand-100 dark:bg-brand-950/60 dark:text-brand-300 dark:hover:bg-brand-900/60'
              }`}
            >
              <Shield className="w-4 h-4 shrink-0" />
              <span>{isKm ? 'អេដមីន' : 'Admin'}</span>
            </Link>
          )}

          {/* Header Language Flag Toggle (Plain, unboxed style for Guest, User, and Admin) */}
          <button
            type="button"
            data-testid="header-lang-flag-btn"
            onClick={toggleLang}
            className="inline-flex items-center gap-1.5 px-1.5 sm:px-2 py-1.5 min-h-[34px] sm:min-h-[36px] rounded-lg bg-transparent hover:bg-slate-100/70 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-100 transition whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
            aria-label={isKm ? 'ប្តូរភាសាទៅជាអង់គ្លេស' : 'Switch language to Khmer'}
            title={lang === 'en' ? 'ប្តូរទៅភាសាខ្មែរ' : 'Switch to English'}
          >
            <WavingFlagIcon lang={lang} />
            <span className="text-xs font-bold tracking-wide">
              {lang === 'km' ? 'KH' : 'EN'}
            </span>
          </button>

          {session ? (
            <div ref={dropdownRef} className="hidden md:block relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                }}
                aria-expanded={profileOpen}
                aria-label={t('nav.profile')}
                className="relative flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700/80 hover:border-brand-500/40 transition shadow-sm"
              >
                <UserAvatar
                  email={userEmail}
                  fullName={fullName}
                  profileAvatarUrl={profile?.avatar_url}
                  userMetadata={userMetadata}
                  size="xs"
                />
                <span className="hidden xl:inline text-xs font-semibold text-slate-700 dark:text-slate-200 max-w-[110px] truncate">
                  {displayName}
                </span>
                {isProMember && (
                  <span
                    data-testid="navbar-pro-badge"
                    className="badge-pro inline-flex items-center gap-1 !text-[10px] !px-1.5 !py-0.5 shrink-0 whitespace-nowrap"
                  >
                    <Crown className="w-2.5 h-2.5" />
                    <span>{isKm ? 'សមាជិក Pro' : 'PRO MEMBER'}</span>
                  </span>
                )}
                {unreadNotificationsCount > 0 && (
                  <span
                    aria-label={`${unreadNotificationsCount} unread notifications`}
                    className="inline-grid place-items-center min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-none tabular-nums"
                  >
                    {unreadNotificationsCount}
                  </span>
                )}
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                    profileOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-2.5 z-50 animate-fade-in">
                  <div className="flex items-center gap-2.5 pb-2 mb-1.5 border-b border-slate-100 dark:border-slate-800">
                    <UserAvatar
                      email={userEmail}
                      fullName={fullName}
                      profileAvatarUrl={profile?.avatar_url}
                      userMetadata={userMetadata}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="flex items-center gap-1.5 font-bold text-[13px] text-slate-900 dark:text-slate-100">
                        <span className="truncate">{displayName}</span>
                        {isProMember && (
                          <span
                            data-testid="navbar-pro-member-badge"
                            className="badge-pro inline-flex items-center gap-1 !text-[10px] !px-1.5 !py-0.5 shrink-0"
                          >
                            <Crown className="w-2.5 h-2.5" />
                            <span>{isKm ? 'សមាជិក Pro' : 'PRO MEMBER'}</span>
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
                          : isKm
                            ? 'ផែនការឥតគិតថ្លៃ'
                            : 'Free Plan'}
                        {` · ${translateRoleLabel(profile?.role, lang)}`}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-0.5">
                    {isAdmin && (
                      <Link
                        to="/dashboard"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-slate-800 transition whitespace-nowrap"
                      >
                        <LayoutDashboard className="w-4 h-4 text-brand-600 shrink-0" />
                        <span>{isKm ? 'ផ្ទាំង' : 'Dashboard'}</span>
                      </Link>
                    )}
                    <Link
                      to="/toolmore"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-slate-800 transition whitespace-nowrap"
                    >
                      <Wrench className="w-4 h-4 text-brand-600 shrink-0" />
                      <span>{t('nav.toolMore')}</span>
                    </Link>
                    <Link
                      to="/telegram-bot"
                      data-testid="account-menu-telegram-btn"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-slate-800 transition whitespace-nowrap"
                    >
                      <TelegramPlaneIcon className="w-4 h-4 text-brand-600 shrink-0" />
                      <span>Telegram Bot</span>
                    </Link>
                    <Link
                      to="/resources"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-slate-800 transition whitespace-nowrap"
                    >
                      <BookOpen className="w-4 h-4 text-brand-600 shrink-0" />
                      <span>{t('nav.resources')}</span>
                    </Link>
                    {isTeacher && (
                      <Link
                        to="/teacher"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-brand-700 dark:text-brand-300 bg-brand-50/80 dark:bg-brand-950/40 hover:bg-brand-100/80 transition whitespace-nowrap"
                      >
                        <GraduationCap className="w-4 h-4 shrink-0" />
                        <span>{t('nav.teacher')}</span>
                      </Link>
                    )}
                  </div>

                  {renderDropdownPreferences()}

                  <div className="mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition whitespace-nowrap"
                    >
                      <LogOut className="w-4 h-4 shrink-0" />
                      <span>{t('nav.signout')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="hidden md:flex items-center gap-1.5">
              <div ref={dropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen((o) => !o);
                  }}
                  aria-expanded={profileOpen}
                  aria-label={t('nav.profile')}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700/80 hover:border-brand-500/40 transition shadow-sm text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <User className="w-4 h-4 text-brand-500" />
                  <span className="hidden sm:inline">{t('nav.profile')}</span>
                  {unreadNotificationsCount > 0 && (
                    <span className="inline-grid place-items-center min-w-[16px] h-[16px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-none tabular-nums">
                      {unreadNotificationsCount}
                    </span>
                  )}
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                      profileOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {profileOpen && (
                  <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-2.5 z-50 animate-fade-in">
                    <div className="space-y-0.5">
                      <Link
                        to="/toolmore"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-slate-800 transition whitespace-nowrap"
                      >
                        <Wrench className="w-4 h-4 text-brand-600 shrink-0" />
                        <span>{t('nav.toolMore')}</span>
                      </Link>
                      <Link
                        to="/telegram-bot"
                        data-testid="account-menu-telegram-btn"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-slate-800 transition whitespace-nowrap"
                      >
                        <TelegramPlaneIcon className="w-4 h-4 text-brand-600 shrink-0" />
                        <span>Telegram Bot</span>
                      </Link>
                      <Link
                        to="/resources"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-slate-800 transition whitespace-nowrap"
                      >
                        <BookOpen className="w-4 h-4 text-brand-600 shrink-0" />
                        <span>{t('nav.resources')}</span>
                      </Link>
                      <Link
                        to="/teacher"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-slate-800 transition whitespace-nowrap"
                      >
                        <GraduationCap className="w-4 h-4 text-brand-600 shrink-0" />
                        <span>{t('nav.teacher')}</span>
                      </Link>
                      <Link
                        to="/login"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-semibold text-brand-700 dark:text-brand-300 hover:bg-brand-50 dark:hover:bg-slate-800 transition whitespace-nowrap"
                      >
                        <User className="w-4 h-4 text-brand-600 shrink-0" />
                        <span>{t('nav.signin')}</span>
                      </Link>
                    </div>

                    {renderDropdownPreferences()}
                  </div>
                )}
              </div>
              <Link to="/signup" className="hidden lg:inline-flex btn-primary whitespace-nowrap shrink-0 !py-2 !px-3.5 text-xs">
                {t('nav.signup')}
              </Link>
            </div>
          )}
        </div>
      </nav>
    </header>
  );
}
