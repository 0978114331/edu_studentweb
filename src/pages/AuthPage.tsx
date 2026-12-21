import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  User,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useTheme } from '@/context/ThemeContext';
import { isSupabaseConfigured } from '@/lib/supabase';

interface AuthShellProps {
  mode: 'login' | 'signup';
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
            ux_mode?: 'popup' | 'redirect';
          }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
          prompt: () => void;
        };
      };
    };
  }
}

export default function AuthPage({ mode }: AuthShellProps) {
  const {
    session,
    loading: authLoading,
    signIn,
    signUp,
    signInWithGoogle,
    signInWithGoogleCredential,
    resetPassword,
    updatePassword,
    passwordRecovery,
    clearPasswordRecovery,
  } = useAuth();
  const { t, lang } = useLang();
  const { theme } = useTheme();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [view, setView] = useState<'auth' | 'forgot' | 'recovery'>(
    passwordRecovery ? 'recovery' : 'auth'
  );
  const [gisReady, setGisReady] = useState(false);
  const [gisFailed, setGisFailed] = useState(false);
  const googleBtnHostRef = useRef<HTMLDivElement>(null);

  const isSignup = mode === 'signup';
  const isKm = lang === 'km';
  const googleClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
  const hasValidGoogleClientId = /\.apps\.googleusercontent\.com$/i.test(googleClientId);
  const isAiStudioPreviewHost =
    typeof window !== 'undefined' && /^ais-(dev|pre)-/i.test(window.location.hostname);
  const useDirectGoogleGis = Boolean(
    isSupabaseConfigured && hasValidGoogleClientId && !isAiStudioPreviewHost && !gisFailed
  );
  const canUseGoogleSignIn = Boolean(isSupabaseConfigured || hasValidGoogleClientId);

  const gisCallbacksRef = useRef({
    signInWithGoogleCredential,
    navigate,
    t,
    isKm,
  });
  gisCallbacksRef.current = {
    signInWithGoogleCredential,
    navigate,
    t,
    isKm,
  };

  useEffect(() => {
    if (passwordRecovery) {
      setView('recovery');
      setError(null);
      setInfo(null);
    }
  }, [passwordRecovery]);

  // Direct Google Identity Services (shows App Name directly instead of Supabase domain)
  useEffect(() => {
    if (!useDirectGoogleGis || view !== 'auth') {
      setGisReady(false);
      return;
    }

    let cancelled = false;
    const mountGis = () => {
      if (cancelled || !window.google?.accounts?.id || !googleBtnHostRef.current) return;
      const hostWidth = googleBtnHostRef.current.parentElement?.clientWidth || 360;
      const buttonWidth = Math.min(400, Math.max(240, hostWidth));

      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (response) => {
          const { signInWithGoogleCredential: doGoogleCred, navigate: go, t: tr } =
            gisCallbacksRef.current;
          if (!response.credential) {
            setError(tr('auth.googleError'));
            return;
          }
          setError(null);
          setGoogleLoading(true);
          const res = await doGoogleCred(response.credential);
          if (cancelled) return;
          setGoogleLoading(false);
          if (res.error) {
            setError(res.error);
          } else {
            go('/', { replace: true });
          }
        },
        error_callback: () => {
          setGisFailed(true);
          setGisReady(false);
          setError(
            gisCallbacksRef.current.isKm
              ? 'ការចូល Google ផ្ទាល់មិនអនុញ្ញាតលើអាសយដ្ឋាននេះទេ។ សូមចុចប៊ូតុង Google ខាងក្រោមដើម្បីចូលបន្ត។'
              : 'Direct Google popup is not authorized for this origin. Please use the Google sign-in button below.'
          );
        },
        ux_mode: 'popup',
      });
      googleBtnHostRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(googleBtnHostRef.current, {
        theme: theme === 'dark' ? 'filled_black' : 'outline',
        size: 'large',
        width: buttonWidth,
        text: 'continue_with',
        shape: 'rectangular',
      });
      setGisReady(true);
    };

    if (window.google?.accounts?.id) {
      mountGis();
      return () => {
        cancelled = true;
      };
    }

    const existing = document.querySelector<HTMLScriptElement>('script[data-edu-gis="1"]');
    if (existing) {
      existing.addEventListener('load', mountGis);
      return () => {
        cancelled = true;
        existing.removeEventListener('load', mountGis);
      };
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.eduGis = '1';
    script.addEventListener('load', mountGis);
    document.head.appendChild(script);

    return () => {
      cancelled = true;
      script.removeEventListener('load', mountGis);
    };
  }, [useDirectGoogleGis, googleClientId, view, theme]);

  function switchAuthTab(nextMode: 'login' | 'signup') {
    setError(null);
    setInfo(null);
    setView('auth');
    if (nextMode !== mode) {
      navigate(nextMode === 'signup' ? '/signup' : '/login', { replace: true });
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (isSignup && !fullName.trim()) {
      setError(isKm ? 'សូមបញ្ចូលឈ្មោះរបស់អ្នក។' : 'Please enter your full name.');
      return;
    }
    setLoading(true);
    const result = isSignup
      ? await signUp(email.trim(), password, fullName.trim())
      : await signIn(email.trim(), password);
    setLoading(false);
    if (result.error) {
      const normalizedEmail = email.trim().toLowerCase();
      const isInvalidCreds = /invalid login credentials/i.test(result.error);
      const isDemoEmail =
        normalizedEmail === 'admin@edu.app' ||
        normalizedEmail === 'teacher@edu.app' ||
        normalizedEmail === 'student@edu.app';

      if (isInvalidCreds && isSupabaseConfigured && isDemoEmail) {
        setError(
          isKm
            ? 'គណនីសាកល្បង (admin@edu.app / teacher@edu.app / student@edu.app) ប្រើបានតែក្នុង Demo Mode ប៉ុណ្ណោះ។ ឥឡូវនេះប្រព័ន្ធបានភ្ជាប់ Supabase ពិត — សូមចូលដោយប្រើអ៊ីមែល Supabase ពិតរបស់អ្នក ឬចុច "បន្តជាមួយ Google"។'
            : 'Demo accounts (admin@edu.app / teacher@edu.app / student@edu.app) only work in offline Demo Mode. Live Supabase Auth is connected — please sign in with your real Supabase email and password, or click "Continue with Google".'
        );
      } else if (isInvalidCreds && !isSupabaseConfigured && isDemoEmail) {
        setError(
          isKm
            ? 'ពាក្យសម្ងាត់មិនត្រឹមត្រូវ។ ប្រសិនបើអ្នកបានប្តូរពាក្យសម្ងាត់ពីមុន សូមចុច "ភ្លេចពាក្យសម្ងាត់?" ដើម្បីកំណត់ឡើងវិញ។'
            : 'Invalid login credentials. If you previously changed this demo password, use "Forgot password?" to reset it.'
        );
      } else {
        setError(result.error);
      }
    } else {
      navigate('/', { replace: true });
    }
  }

  async function handleGoogle() {
    setError(null);
    setGoogleLoading(true);
    const result = await signInWithGoogle();
    setGoogleLoading(false);
    if (result.error) {
      setError(result.error);
    } else if (!isSupabaseConfigured) {
      navigate('/', { replace: true });
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    const result = await resetPassword(email.trim());
    setLoading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    if (!isSupabaseConfigured) {
      setInfo(
        isKm
          ? 'សូមកំណត់ពាក្យសម្ងាត់ថ្មីខាងក្រោមសម្រាប់គណនីនេះ។'
          : 'Demo mode active: enter your new password below to reset immediately.'
      );
      setPassword('');
      setConfirmPassword('');
      setView('recovery');
      return;
    }
    setInfo(t('auth.resetSent'));
  }

  async function handleUpdatePassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (password.length < 6) {
      setError(isKm ? 'ពាក្យសម្ងាត់ត្រូវមានយ៉ាងតិច ៦ តួអក្សរ។' : 'Password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError(t('auth.passwordMismatch'));
      return;
    }
    setLoading(true);
    const result = await updatePassword(password, !isSupabaseConfigured ? email.trim() : undefined);
    setLoading(false);
    if (result.error) {
      setError(result.error);
    } else {
      setInfo(t('auth.passwordUpdated'));
      setPassword('');
      setConfirmPassword('');
      setTimeout(() => {
        clearPasswordRecovery();
        setView('auth');
        navigate('/login', { replace: true });
      }, 900);
    }
  }

  if (!authLoading && session && !passwordRecovery && view !== 'recovery') {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="pt-20 pb-24 lg:pb-12 min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 bg-[radial-gradient(ellipse_at_top_left,rgba(36,117,245,0.09),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(13,148,136,0.07),transparent_50%)] dark:bg-[radial-gradient(ellipse_at_top_left,rgba(36,117,245,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(13,148,136,0.12),transparent_50%)]">
      <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl shadow-slate-900/5 dark:shadow-black/25 overflow-hidden">
          {/* Left: High-Contrast Royal EDU Brand Showcase */}
          <div className="hidden lg:flex lg:col-span-5 flex-col justify-between p-9 xl:p-10 bg-gradient-to-br from-[#1b5de0] via-[#2475f5] to-[#0d9488] text-white relative overflow-hidden">
            <div className="relative z-10">
              <Link to="/" className="inline-flex items-center gap-3 font-extrabold text-xl mb-8 w-fit">
                <span className="w-11 h-11 rounded-2xl bg-white/15 border border-white/25 grid place-items-center backdrop-blur-sm shadow-sm">
                  <img
                    src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
                    alt={isKm ? 'និមិត្តសញ្ញា EDUCATION' : 'EDUCATION Logo'}
                    className="w-7 h-7 object-contain"
                  />
                </span>
                <span className="tracking-tight text-white">EDUCATION</span>
              </Link>
              <h2 className="text-3xl font-extrabold leading-tight tracking-tight text-white text-balance">
                {isSignup ? t('auth.signup.welcome') : t('auth.login.welcome')}
              </h2>
              <p className="text-sm text-blue-50/90 mt-3 leading-relaxed">
                {t('hero.subtitle')}
              </p>
            </div>

            <ul className="relative z-10 mt-8 space-y-3 pt-6 border-t border-white/20">
              {[
                t('stats.tools'),
                t('feature.resources.title'),
                t('dashboard.title'),
                t('feature.secure.title'),
              ].map((f) => (
                <li key={f} className="flex items-center gap-2.5 text-sm font-medium text-white/95">
                  <CheckCircle2 className="w-4 h-4 text-teal-200 shrink-0" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Right: Crisp Auth Form Surface */}
          <div className="lg:col-span-7 p-6 sm:p-8 lg:p-10 bg-white dark:bg-slate-900">
            <div className="w-full max-w-[420px] mx-auto">
              {/* Compact Mobile Brand Header */}
              <div className="lg:hidden flex items-center justify-between pb-4 mb-4 border-b border-slate-100 dark:border-slate-800">
                <Link to="/" className="inline-flex items-center gap-2 font-extrabold text-lg">
                  <img
                    src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
                    alt={isKm ? 'និមិត្តសញ្ញា EDUCATION' : 'EDUCATION Logo'}
                    className="w-8 h-8 object-contain"
                  />
                  <span className="bg-gradient-to-r from-brand-600 to-accent-600 bg-clip-text text-transparent">
                    EDUCATION
                  </span>
                </Link>
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {isKm ? 'គណនីសិក្សា' : 'Student Account'}
                </span>
              </div>

            {view === 'forgot' && (
              <div>
                <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
                  {t('auth.forgotPassword').replace(/\?$/, '')}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                  {t('auth.resetDesc')}
                </p>

                <form onSubmit={handleResetPassword} className="mt-4 space-y-3.5">
                  <Field icon={Mail} label={t('auth.email')}>
                    <input
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="input !pl-10 min-h-[44px] !bg-slate-50 dark:!bg-slate-800/80 border-slate-300 dark:border-slate-700 focus:!bg-white dark:focus:!bg-slate-800"
                      placeholder={t('contact.emailPlaceholder')}
                    />
                  </Field>

                  {error && (
                    <div className="text-xs sm:text-sm text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 rounded-xl px-3.5 py-2.5">
                      {error}
                    </div>
                  )}
                  {info && (
                    <div className="text-xs sm:text-sm text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl px-3.5 py-2.5">
                      {info}
                    </div>
                  )}

                  <button type="submit" disabled={loading} className="btn-primary w-full min-h-[44px]">
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : t('auth.resetPassword')}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setView('auth');
                      setError(null);
                      setInfo(null);
                    }}
                    className="btn-ghost w-full min-h-[42px] text-xs sm:text-sm"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>{t('auth.backToLogin')}</span>
                  </button>
                </form>
              </div>
            )}

            {view === 'recovery' && (
              <div>
                <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
                  {t('auth.updatePassword')}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                  {email
                    ? email
                    : isKm
                      ? 'បញ្ចូលពាក្យសម្ងាត់ថ្មីយ៉ាងតិច ៦ តួអក្សរ។'
                      : 'Enter your new password (at least 6 characters).'}
                </p>

                <form onSubmit={handleUpdatePassword} className="mt-4 space-y-3.5">
                  <Field icon={Lock} label={t('auth.newPassword')}>
                    <input
                      required
                      type={showPassword ? 'text' : 'password'}
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="input !pl-10 !pr-11 min-h-[44px] !bg-slate-50 dark:!bg-slate-800/80 border-slate-300 dark:border-slate-700 focus:!bg-white dark:focus:!bg-slate-800"
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 grid place-items-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </Field>

                  <Field icon={Lock} label={t('auth.confirmPassword')}>
                    <input
                      required
                      type={showPassword ? 'text' : 'password'}
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="input !pl-10 min-h-[44px] !bg-slate-50 dark:!bg-slate-800/80 border-slate-300 dark:border-slate-700 focus:!bg-white dark:focus:!bg-slate-800"
                      placeholder="••••••••"
                    />
                  </Field>

                  {error && (
                    <div className="text-xs sm:text-sm text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 rounded-xl px-3.5 py-2.5">
                      {error}
                    </div>
                  )}
                  {info && (
                    <div className="text-xs sm:text-sm text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl px-3.5 py-2.5">
                      {info}
                    </div>
                  )}

                  <button type="submit" disabled={loading} className="btn-primary w-full min-h-[44px]">
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : t('auth.updatePassword')}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      clearPasswordRecovery();
                      setView('auth');
                      setError(null);
                      setInfo(null);
                    }}
                    className="btn-ghost w-full min-h-[42px] text-xs sm:text-sm"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>{t('auth.backToLogin')}</span>
                  </button>
                </form>
              </div>
            )}

            {view === 'auth' && (
              <>
                {/* Segmented Sign In / Create Account Switcher */}
                <div
                  role="tablist"
                  aria-label={isKm ? 'ជ្រើសរើសការចូលឬចុះឈ្មោះ' : 'Authentication mode'}
                  className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1 mb-5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!isSignup}
                    data-testid="auth-tab-login"
                    onClick={() => switchAuthTab('login')}
                    className={`min-h-[40px] rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold whitespace-nowrap transition ${
                      !isSignup
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {t('auth.signIn')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isSignup}
                    data-testid="auth-tab-signup"
                    onClick={() => switchAuthTab('signup')}
                    className={`min-h-[40px] rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold whitespace-nowrap transition ${
                      isSignup
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {t('auth.createAccount')}
                  </button>
                </div>

                <div>
                  <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                    {isSignup ? t('auth.signup.title') : t('auth.login.title')}
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                    {isSignup ? t('auth.signup.subtitle') : t('auth.login.subtitle')}
                  </p>
                </div>

                <form onSubmit={handleSubmit} className="mt-4 space-y-3">
                  {isSignup && (
                    <Field icon={User} label={t('auth.fullName')}>
                      <input
                        required
                        type="text"
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="input !pl-10 min-h-[44px] !bg-slate-50 dark:!bg-slate-800/80 border-slate-300 dark:border-slate-700 focus:!bg-white dark:focus:!bg-slate-800"
                        placeholder={t('auth.namePlaceholder')}
                      />
                    </Field>
                  )}

                  <Field icon={Mail} label={t('auth.email')}>
                    <input
                      required
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="input !pl-10 min-h-[44px] !bg-slate-50 dark:!bg-slate-800/80 border-slate-300 dark:border-slate-700 focus:!bg-white dark:focus:!bg-slate-800"
                      placeholder={t('contact.emailPlaceholder')}
                    />
                  </Field>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200">
                        {t('auth.password')}
                      </label>
                      {!isSignup && (
                        <button
                          type="button"
                          data-testid="auth-forgot-btn"
                          onClick={() => {
                            setError(null);
                            setInfo(null);
                            setView('forgot');
                          }}
                          className="text-xs font-medium text-brand-600 dark:text-brand-400 hover:underline whitespace-nowrap py-0.5"
                        >
                          {t('auth.forgotPassword')}
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        required
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={isSignup ? 'new-password' : 'current-password'}
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="input !pl-10 !pr-11 min-h-[44px] !bg-slate-50 dark:!bg-slate-800/80 border-slate-300 dark:border-slate-700 focus:!bg-white dark:focus:!bg-slate-800"
                        placeholder="••••••••"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 grid place-items-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {error && (
                    <div className="text-xs sm:text-sm text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 rounded-xl px-3.5 py-2.5">
                      {error}
                    </div>
                  )}

                  <button type="submit" disabled={loading} className="btn-primary w-full min-h-[44px]">
                    {loading ? (
                      <span className="flex items-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {t('common.loading')}
                      </span>
                    ) : (
                      <>
                        <span>{isSignup ? t('auth.createAccount') : t('auth.signIn')}</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>

                <div className="relative my-4">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-slate-200 dark:border-slate-800" />
                  </div>
                  <div className="relative text-center">
                    <span className="bg-white dark:bg-slate-900 px-3 text-xs text-slate-400">
                      {t('auth.orContinue')}
                    </span>
                  </div>
                </div>

                {useDirectGoogleGis && (
                  <div
                    ref={googleBtnHostRef}
                    className={`w-full flex justify-center min-h-[44px] ${gisReady ? '' : 'sr-only'}`}
                  />
                )}

                {(!useDirectGoogleGis || !gisReady) && (
                  <div>
                    <button
                      type="button"
                      data-testid="auth-google-btn"
                      onClick={handleGoogle}
                      disabled={googleLoading || !canUseGoogleSignIn}
                      aria-disabled={!canUseGoogleSignIn}
                      className="btn w-full min-h-[44px] border border-slate-300 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700/90 text-slate-800 dark:text-slate-100 font-semibold shadow-xs disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      {googleLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                        </svg>
                      )}
                      <span>{t('auth.googleEdu')}</span>
                    </button>
                    {!canUseGoogleSignIn && (
                      <p className="mt-1.5 text-center text-[11px] text-slate-400 dark:text-slate-500">
                        {isKm
                          ? 'ការចូលជាមួយ Google ត្រូវការ VITE_GOOGLE_CLIENT_ID (*.apps.googleusercontent.com)។'
                          : 'Google Sign-In requires a valid VITE_GOOGLE_CLIENT_ID (*.apps.googleusercontent.com).'}
                      </p>
                    )}
                  </div>
                )}

                {useDirectGoogleGis && gisReady && (
                  <button
                    type="button"
                    data-testid="auth-google-fallback-btn"
                    onClick={handleGoogle}
                    disabled={googleLoading}
                    className="mt-2.5 w-full text-center text-xs font-medium text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-400 transition"
                  >
                    {isKm
                      ? 'មានបញ្ហា? ចូលជាមួយ Google តាមវិធីស្តង់ដារ'
                      : 'Having trouble? Use standard Google sign-in'}
                  </button>
                )}
              </>
            )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Mail;
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 block mb-1">
        {label}
      </label>
      <div className="relative">
        <Icon className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        {children}
      </div>
    </div>
  );
}
