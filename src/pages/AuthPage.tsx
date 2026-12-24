import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  Eye,
  EyeOff,
  Layers,
  Loader2,
  Lock,
  Mail,
  User,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { sanitizeInternalRedirect } from '@/lib/pricingConfig';
import { isSupabaseConfigured } from '@/lib/supabase';
import { parseOAuthCallbackError } from '@/lib/authRedirect';
import { forceUnlockPaymentAlertAudio } from '@/lib/paymentSoundAlerts';

const POST_LOGIN_REDIRECT_KEY = 'edu_post_login_redirect';

interface AuthShellProps {
  mode: 'login' | 'signup';
}

export default function AuthPage({ mode }: AuthShellProps) {
  const {
    session,
    loading: authLoading,
    signIn,
    signUp,
    signInWithGoogle,
    resetPassword,
    updatePassword,
    passwordRecovery,
    clearPasswordRecovery,
  } = useAuth();
  const { t, lang } = useLang();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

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

  const isSignup = mode === 'signup';
  const isKm = lang === 'km';
  const queryRedirect = sanitizeInternalRedirect(searchParams.get('redirect'));
  const storedRedirect = (() => {
    try {
      return sanitizeInternalRedirect(sessionStorage.getItem(POST_LOGIN_REDIRECT_KEY));
    } catch {
      return null;
    }
  })();
  const postLoginTarget = queryRedirect || storedRedirect || '/';

  useEffect(() => {
    if (!queryRedirect) return;
    try {
      sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, queryRedirect);
    } catch {
      // ignore storage errors
    }
  }, [queryRedirect]);

  function consumePostLoginTarget(): string {
    try {
      sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
    } catch {
      // ignore storage errors
    }
    return postLoginTarget;
  }

  useEffect(() => {
    if (passwordRecovery) {
      setView('recovery');
      setError(null);
      setInfo(null);
    }
  }, [passwordRecovery]);

  useEffect(() => {
    const callbackError = parseOAuthCallbackError(
      window.location.search,
      window.location.hash,
      lang
    );
    if (callbackError) {
      setError(callbackError);
    }
  }, [lang]);

  function switchAuthTab(nextMode: 'login' | 'signup') {
    setError(null);
    setInfo(null);
    setView('auth');
    if (nextMode !== mode) {
      const nextBase = nextMode === 'signup' ? '/signup' : '/login';
      const nextUrl = queryRedirect
        ? `${nextBase}?redirect=${encodeURIComponent(queryRedirect)}`
        : nextBase;
      navigate(nextUrl, { replace: true });
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void forceUnlockPaymentAlertAudio();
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
      navigate(consumePostLoginTarget(), { replace: true });
    }
  }

  async function handleGoogle() {
    setError(null);
    setGoogleLoading(true);
    if (queryRedirect) {
      try {
        sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, queryRedirect);
      } catch {
        // ignore storage errors
      }
    }
    const result = await signInWithGoogle();
    setGoogleLoading(false);
    if (result.error) {
      setError(result.error);
    } else if (!isSupabaseConfigured) {
      navigate(consumePostLoginTarget(), { replace: true });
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

  if (!authLoading && !loading && !googleLoading && session && !passwordRecovery && view !== 'recovery') {
    return <Navigate to={consumePostLoginTarget()} replace />;
  }

  return (
    <div className="pt-20 pb-24 lg:pb-12 min-h-screen flex items-center justify-center bg-transparent">
      <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 rounded-3xl border border-slate-200/80 dark:border-slate-700/60 bg-white/90 dark:bg-slate-900/75 backdrop-blur-md shadow-[0_8px_30px_rgba(15,23,42,0.06)] dark:shadow-black/40 overflow-hidden">
          {/* Left: Crisp White Auth Form Surface */}
          <div className="lg:col-span-6 p-6 sm:p-8 lg:p-10 bg-white/70 dark:bg-slate-900/55 flex flex-col justify-center">
            <div className="w-full max-w-[400px] mx-auto">
              {/* Brand Header */}
              <div className="flex items-center justify-between pb-5 mb-5 border-b border-slate-100 dark:border-slate-800 lg:border-0 lg:pb-2 lg:mb-4">
                <Link to="/" className="inline-flex items-center gap-2 font-extrabold text-lg">
                  <img
                    src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
                    alt={isKm ? 'និមិត្តសញ្ញា EDU' : 'EDU Logo'}
                    className="w-8 h-8 object-contain"
                  />
                  <span className="text-brand-600 dark:text-brand-400 tracking-tight">EDU</span>
                </Link>
                <span className="text-xs font-semibold text-brand-600 dark:text-brand-400">
                  {isKm ? 'គណនី' : 'Account'}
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
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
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
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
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

                <div>
                  <button
                    type="button"
                    data-testid="auth-google-btn"
                    onClick={handleGoogle}
                    disabled={googleLoading}
                    className="btn w-full min-h-[44px] border border-slate-300 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700/90 text-slate-800 dark:text-slate-100 font-semibold shadow-xs disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {googleLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                      </svg>
                    )}
                    <span>{t('auth.googleEdu')}</span>
                  </button>
                </div>
              </>
            )}
            </div>
          </div>

          {/* Right: Solid EDU Blue Showcase Panel (GoAgri-inspired) */}
          <div className="hidden lg:flex lg:col-span-6 flex-col justify-between p-9 xl:p-11 bg-brand-600 dark:bg-brand-700 text-white relative overflow-hidden">
            <div className="relative z-10 flex items-center justify-between gap-3">
              <div className="inline-flex items-center gap-2 text-sm font-extrabold tracking-tight text-white">
                <span className="w-8 h-8 rounded-xl bg-white/15 grid place-items-center">
                  <BookOpen className="w-4 h-4 text-white" />
                </span>
                <span>EDU Platform</span>
              </div>
              <span className="text-xs font-semibold text-blue-100 tabular-nums">24/7 AI</span>
            </div>

            <div className="relative z-10 my-8 rounded-3xl bg-white text-slate-900 p-5 shadow-[0_20px_50px_rgba(15,23,42,0.22)]">
              <div className="rounded-2xl overflow-hidden bg-brand-50 aspect-[16/9]">
                <img
                  src="/assets/aistudio/image_f1d7f28c.png"
                  alt={isKm ? 'បច្ចេកវិទ្យាអប់រំ EDU Technology' : 'EDU Technology Innovation'}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2.5">
                <div className="rounded-2xl bg-brand-600 text-white p-3">
                  <Layers className="w-4 h-4 text-blue-100 mb-1.5" />
                  <div className="text-xl font-extrabold tabular-nums leading-none">19+</div>
                  <div className="text-[11px] font-medium text-blue-100 mt-1">
                    {isKm ? 'ឧបករណ៍ AI' : 'AI Tools'}
                  </div>
                </div>
                <div className="rounded-2xl bg-[#F4F6FA] p-3">
                  <Bot className="w-4 h-4 text-brand-600 mb-1.5" />
                  <div className="text-xl font-extrabold tabular-nums text-slate-900 leading-none">24/7</div>
                  <div className="text-[11px] font-medium text-slate-500 mt-1">
                    {isKm ? 'AI ជំនួយ' : 'AI Tutor'}
                  </div>
                </div>
                <div className="rounded-2xl bg-[#F4F6FA] p-3">
                  <BookOpen className="w-4 h-4 text-sky-600 mb-1.5" />
                  <div className="text-xl font-extrabold tabular-nums text-slate-900 leading-none">KHQR</div>
                  <div className="text-[11px] font-medium text-slate-500 mt-1">
                    {isKm ? 'ទូទាត់លឿន' : 'Fast Pay'}
                  </div>
                </div>
              </div>
            </div>

            <div className="relative z-10">
              <h2 className="text-2xl xl:text-3xl font-extrabold leading-tight tracking-tight text-white text-balance">
                {isSignup ? t('auth.signup.welcome') : t('auth.login.welcome')}
              </h2>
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
