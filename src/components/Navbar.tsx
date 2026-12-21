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
import { translateRoleLabel } from '@/lib/i18nCatalog';
import { useMobileScrollChrome } from '@/lib/useMobileScrollChrome';
import { TelegramPlaneIcon } from '@/pages/TelegramBotPage';

export default function Navbar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session, profile, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { lang, toggleLang, t } = useLang();
  const { notifications, unreadNotificationsCount, markNotificationsRead } = useEducation();
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [dropdownNotifOpen, setDropdownNotifOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const { scrolled, headerVisible: mobileHeaderVisible } = useMobileScrollChrome(
    profileOpen || notifOpen
  );

  const isKm = lang === 'km';
  const isAdmin = isAdminRole(profile?.role);
  const isTeacher = isTeacherOrAdmin(profile?.role);
  const userEmail = session?.user?.email ?? null;
  const userMetadata = (session?.user?.user_metadata as Record<string, unknown> | undefined) ?? null;
  const fullName =
    profile?.full_name ||
    (typeof userMetadata?.full_name === 'string' ? userMetadata.full_name : null);
  const displayName = getEmailDisplayName(userEmail, fullName);

  const navLinks = [
    { label: t('nav.home'), to: '/' },
    { label: t('nav.courses'), to: '/courses' },
    { label: t('nav.toolAI'), to: '/toolai' },
    { label: t('nav.community'), to: '/community' },
    { label: t('nav.toolMore'), to: '/toolmore' },
    { label: t('nav.pricing'), to: '/pricing' },
  ];

  useEffect(() => {
    setProfileOpen(false);
    setNotifOpen(false);
    setDropdownNotifOpen(false);
  }, [pathname]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
        setDropdownNotifOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setProfileOpen(false);
        setNotifOpen(false);
        setDropdownNotifOpen(false);
      }
    }
    if (profileOpen || notifOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      document.addEventListener('keydown', handleKeyDown);
      return () => {
        document.removeEventListener('mousedown', handleOutsideClick);
        document.removeEventListener('keydown', handleKeyDown);
      };
    }
  }, [profileOpen, notifOpen]);

  async function handleSignOut() {
    setProfileOpen(false);
    setDropdownNotifOpen(false);
    await signOut();
    navigate('/', { replace: true });
  }

  const renderDropdownPreferences = () => (
    <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
      <button
        type="button"
        onClick={() => setDropdownNotifOpen((prev) => !prev)}
        aria-expanded={dropdownNotifOpen}
        className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
      >
        <span className="flex items-center gap-2.5">
          <Bell className="w-4 h-4 text-brand-500" />
          <span>{t('nav.notifications')}</span>
        </span>
        {unreadNotificationsCount > 0 && (
          <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-none tabular-nums">
            {unreadNotificationsCount}
          </span>
        )}
      </button>

      {dropdownNotifOpen && (
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70 dark:border-slate-800">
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
          <div className="space-y-1 max-h-48 overflow-y-auto">
            {notifications.map((n) => (
              <Link
                key={n.id}
                to={n.to}
                onClick={() => {
                  markNotificationsRead();
                  setDropdownNotifOpen(false);
                  setProfileOpen(false);
                }}
                className={`block p-2 rounded-lg transition hover:bg-white dark:hover:bg-slate-800/80 ${
                  !n.read ? 'bg-brand-50/80 dark:bg-brand-950/40' : ''
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {isKm ? n.titleKm : n.titleEn}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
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
          className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          aria-label="Toggle language"
        >
          <WavingFlagIcon lang={lang} />
          <span>{lang === 'en' ? 'EN → KH' : 'KH → EN'}</span>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          aria-label="Toggle theme"
        >
          {theme === 'light' ? (
            <>
              <Moon className="w-3.5 h-3.5 text-slate-600" />
              <span>{isKm ? 'ងងឹត' : 'Dark'}</span>
            </>
          ) : (
            <>
              <Sun className="w-3.5 h-3.5 text-amber-400" />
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
      data-mobile-visible={mobileHeaderVisible ? 'true' : 'false'}
      className={`fixed top-0 inset-x-0 z-50 pwa-safe-top transition-all duration-300 ease-out will-change-transform ${
        mobileHeaderVisible
          ? 'translate-y-0 opacity-100'
          : '-translate-y-full opacity-0 pointer-events-none md:translate-y-0 md:opacity-100 md:pointer-events-auto'
      } ${
        scrolled
          ? 'glass-strong shadow-soft'
          : 'bg-white/95 dark:bg-slate-950/90 backdrop-blur-md border-b border-slate-200/50 dark:border-slate-800/50'
      }`}
    >
      <nav className="section flex items-center justify-between gap-1.5 sm:gap-4 h-14 md:h-16">
        <Link to="/" className="flex items-center gap-1.5 sm:gap-2 font-extrabold whitespace-nowrap shrink-0 min-w-0">
          <img
            src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
            alt={isKm ? 'និមិត្តសញ្ញា EDU' : 'EDU Logo'}
            className="w-7 h-7 sm:w-9 sm:h-9 md:w-10 md:h-10 object-contain shrink-0"
          />
          <span className="bg-gradient-to-r from-brand-600 to-accent-600 bg-clip-text text-transparent tracking-tight text-[13px] min-[390px]:text-sm sm:text-lg">
            EDUCATION
          </span>
        </Link>

        <ul className="hidden md:flex items-center gap-0.5 lg:gap-1 min-w-0">
          {navLinks.map((l) => {
            const active =
              pathname === l.to ||
              (l.to !== '/' && pathname.startsWith(l.to)) ||
              (l.to === '/toolai' && (pathname === '/tools' || pathname.startsWith('/tools/')));
            return (
              <li key={l.to} className="shrink-0">
                <Link
                  to={l.to}
                  className={`px-2.5 lg:px-3 py-2 rounded-lg text-[13px] lg:text-sm font-semibold whitespace-nowrap shrink-0 transition ${
                    active
                      ? 'text-white bg-brand-600 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-brand-600 dark:hover:text-brand-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {l.label}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 pr-0.5 sm:pr-0">
          <div className="hidden lg:block">
            <PWAInstallButton compact />
          </div>

          {/* Header Role CTA: Dashboard for standard Users, Admin for Admins */}
          {session && !isAdmin && (
            <Link
              to="/dashboard"
              data-testid="header-dashboard-btn"
              className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg text-[12px] sm:text-sm font-semibold whitespace-nowrap shrink-0 transition ${
                pathname.startsWith('/dashboard')
                  ? 'text-brand-600 dark:text-brand-400'
                  : 'text-slate-600 dark:text-slate-300 hover:text-brand-600 dark:hover:text-brand-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
              }`}
            >
              <LayoutDashboard className="w-3.5 h-3.5 shrink-0" />
              <span>{t('nav.dashboard')}</span>
            </Link>
          )}

          {session && isAdmin && (
            <Link
              to="/admin"
              data-testid="header-admin-btn"
              className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg text-[12px] sm:text-sm font-semibold whitespace-nowrap shrink-0 transition ${
                pathname.startsWith('/admin')
                  ? 'text-accent-600 dark:text-accent-400'
                  : 'text-slate-600 dark:text-slate-300 hover:text-accent-600 dark:hover:text-accent-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
              }`}
            >
              <Shield className="w-3.5 h-3.5 shrink-0" />
              <span>{t('nav.admin')}</span>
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

          <button
            type="button"
            onClick={toggleTheme}
            className="md:hidden btn-ghost !p-1.5 sm:!p-2 min-h-[36px] sm:min-h-[38px] shrink-0"
            aria-label="Toggle theme"
          >
            {theme === 'light' ? (
              <Moon className="w-4 h-4" />
            ) : (
              <Sun className="w-4 h-4" />
            )}
          </button>

          {/* Mobile-only Notifications Bell */}
          <div ref={notifRef} className="md:hidden relative">
            <button
              type="button"
              onClick={() => {
                setNotifOpen((o) => !o);
                setProfileOpen(false);
              }}
              aria-label={t('nav.notifications')}
              aria-expanded={notifOpen}
              className="relative btn-ghost !p-1.5 sm:!p-2 min-h-[36px] sm:min-h-[38px] shrink-0"
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] font-bold grid place-items-center">
                  {unreadNotificationsCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 mt-2 w-72 sm:w-80 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-3 z-50 animate-fade-in">
                <div className="flex items-center justify-between pb-2.5 mb-2 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    {t('nav.notifications')}
                  </span>
                  {unreadNotificationsCount > 0 && (
                    <button
                      type="button"
                      onClick={markNotificationsRead}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      {t('nav.markAllRead')}
                    </button>
                  )}
                </div>
                <div className="space-y-1.5 max-h-72 overflow-y-auto">
                  {notifications.map((n) => (
                    <Link
                      key={n.id}
                      to={n.to}
                      onClick={() => {
                        markNotificationsRead();
                        setNotifOpen(false);
                      }}
                      className={`block p-2.5 rounded-xl transition hover:bg-slate-50 dark:hover:bg-slate-800/70 ${
                        !n.read ? 'bg-brand-50/70 dark:bg-brand-950/30' : ''
                      }`}
                    >
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        {isKm ? n.titleKm : n.titleEn}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                        {isKm ? n.bodyKm : n.bodyEn}
                      </p>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>

          {session ? (
            <div ref={dropdownRef} className="hidden md:block relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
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
                <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-3 z-50 animate-fade-in">
                  <div className="flex items-center gap-3 pb-3 mb-2 border-b border-slate-100 dark:border-slate-800">
                    <UserAvatar
                      email={userEmail}
                      fullName={fullName}
                      profileAvatarUrl={profile?.avatar_url}
                      userMetadata={userMetadata}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                        {displayName}
                      </div>
                      {userEmail && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {userEmail}
                        </div>
                      )}
                      <div className="text-[11px] font-medium text-brand-600 dark:text-brand-400 mt-0.5">
                        {profile?.plan === 'pro'
                          ? t('dashboard.proMember')
                          : isKm
                            ? 'ផែនការឥតគិតថ្លៃ'
                            : 'Free Plan'}
                        {` · ${translateRoleLabel(profile?.role, lang)}`}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    {isAdmin && (
                      <Link
                        to="/dashboard"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                      >
                        <LayoutDashboard className="w-4 h-4 text-brand-500" />
                        {isKm ? 'ផ្ទាំងគ្រប់គ្រងសិស្ស' : 'Student Dashboard'}
                      </Link>
                    )}
                    <Link
                      to="/telegram-bot"
                      data-testid="account-menu-telegram-btn"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                    >
                      <TelegramPlaneIcon className="w-4 h-4 text-[#229ED9]" />
                      Telegram Bot
                    </Link>
                    <Link
                      to="/resources"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                    >
                      <BookOpen className="w-4 h-4 text-brand-500" />
                      {t('nav.resources')}
                    </Link>
                    {isTeacher && (
                      <Link
                        to="/teacher"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-brand-700 dark:text-brand-300 bg-brand-50/70 dark:bg-brand-950/40 hover:bg-brand-100/70 transition"
                      >
                        <GraduationCap className="w-4 h-4" />
                        {t('nav.teacher')}
                      </Link>
                    )}
                    {isAdmin && (
                      <Link
                        to="/admin"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-semibold text-accent-700 dark:text-accent-300 bg-accent-50/80 dark:bg-accent-950/40 hover:bg-accent-100/80 dark:hover:bg-accent-900/50 transition"
                      >
                        <Shield className="w-4 h-4" />
                        {isKm ? 'ផ្ទាំងគ្រប់គ្រងអេដមីន' : 'Admin Dashboard'}
                      </Link>
                    )}
                  </div>

                  {renderDropdownPreferences()}

                  <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
                    >
                      <LogOut className="w-4 h-4" />
                      {t('nav.signout')}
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
                    setNotifOpen(false);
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
                  <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-3 z-50 animate-fade-in">
                    <div className="space-y-1">
                      <Link
                        to="/telegram-bot"
                        data-testid="account-menu-telegram-btn"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                      >
                        <TelegramPlaneIcon className="w-4 h-4 text-[#229ED9]" />
                        Telegram Bot
                      </Link>
                      <Link
                        to="/resources"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                      >
                        <BookOpen className="w-4 h-4 text-brand-500" />
                        {t('nav.resources')}
                      </Link>
                      <Link
                        to="/teacher"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                      >
                        <GraduationCap className="w-4 h-4 text-slate-500" />
                        {t('nav.teacher')}
                      </Link>
                      <Link
                        to="/login"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                      >
                        <User className="w-4 h-4 text-slate-500" />
                        {t('nav.signin')}
                      </Link>
                      <Link
                        to="/signup"
                        onClick={() => setProfileOpen(false)}
                        className="btn-primary w-full !py-2 mt-1 text-xs"
                      >
                        {t('nav.signup')}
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
