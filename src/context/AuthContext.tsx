import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase, type Profile } from '@/lib/supabase';
import { isSubscriptionExpired } from '@/lib/subscriptionEngine';
import { getOAuthRedirectUrl } from '@/lib/authRedirect';
import { WALLET_UPDATED_EVENT, type WalletUpdatedEventDetail } from '@/lib/paymentSoundAlerts';

interface AuthContextValue {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  passwordRecovery: boolean;
  clearPasswordRecovery: () => void;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, fullName: string) => Promise<{ error: string | null }>;
  signInWithGoogle: () => Promise<{ error: string | null }>;
  signInWithGoogleCredential: (idToken: string) => Promise<{ error: string | null }>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (newPassword: string, emailOverride?: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function buildFallbackProfile(user: User): Profile {
  const meta = (user.user_metadata as Record<string, unknown> | undefined) ?? {};
  return {
    id: user.id,
    email: user.email ?? null,
    full_name:
      typeof meta.full_name === 'string'
        ? meta.full_name
        : typeof meta.name === 'string'
          ? meta.name
          : null,
    avatar_url:
      typeof meta.avatar_url === 'string'
        ? meta.avatar_url
        : typeof meta.picture === 'string'
          ? meta.picture
          : null,
    plan: 'free',
    role: 'user',
    created_at: user.created_at ?? new Date().toISOString(),
  };
}

function notifyNewSignupAlert(params: {
  email?: string | null;
  fullName?: string | null;
  provider?: string;
  accessToken?: string | null;
  userId?: string | null;
}): void {
  const email = typeof params.email === 'string' ? params.email.trim().toLowerCase() : '';
  if (!email) return;
  if (typeof window !== 'undefined') {
    const dedupeToken = params.userId || email;
    const key = `edu-signup-alerted-${dedupeToken}`;
    try {
      if (window.localStorage.getItem(key)) return;
      window.localStorage.setItem(key, '1');
    } catch {
      // ignore storage errors
    }
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.accessToken) {
    headers.Authorization = `Bearer ${params.accessToken}`;
  }
  void fetch('/api/alerts/event', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      eventType: 'signup',
      email,
      fullName: params.fullName || undefined,
      provider: params.provider || 'Email',
    }),
  }).catch(() => undefined);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [passwordRecovery, setPasswordRecovery] = useState(() =>
    typeof window !== 'undefined' && window.location.hash.includes('type=recovery')
  );

  const loadProfile = useCallback(async (user: User) => {
    try {
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();
      let loaded = data as Profile | null;
      if (loaded && isSubscriptionExpired(loaded)) {
        await supabase.from('profiles').update({ plan: 'free' }).eq('id', user.id);
        loaded = { ...loaded, plan: 'free' };
      }
      setProfile(loaded ?? buildFallbackProfile(user));
    } catch {
      setProfile((prev) => prev ?? buildFallbackProfile(user));
    }
  }, []);

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      if (data.session?.user) {
        setProfile((prev) => (prev?.id === data.session!.user.id ? prev : buildFallbackProfile(data.session!.user)));
        loadProfile(data.session.user).finally(() => {
          if (active) setLoading(false);
        });
      } else {
        setLoading(false);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true);
      }
      setSession(newSession);
      if (newSession?.user) {
        if (event === 'SIGNED_IN') {
          // Only notify on genuinely brand-new signups (e.g. fresh OAuth registrations), never repeat logins
          const createdAtMs = Date.parse(newSession.user.created_at || '');
          const isBrandNewUser =
            Number.isFinite(createdAtMs) && Math.abs(Date.now() - createdAtMs) < 180_000;
          if (isBrandNewUser) {
            const meta = (newSession.user.user_metadata as Record<string, unknown> | undefined) ?? {};
            const appMeta = (newSession.user.app_metadata as Record<string, unknown> | undefined) ?? {};
            notifyNewSignupAlert({
              email: newSession.user.email,
              fullName:
                typeof meta.full_name === 'string'
                  ? meta.full_name
                  : typeof meta.name === 'string'
                    ? meta.name
                    : null,
              provider: typeof appMeta.provider === 'string' ? appMeta.provider : 'Email',
              accessToken: newSession.access_token,
              userId: newSession.user.id,
            });
          }
        }
        setProfile((prev) => (prev?.id === newSession.user.id ? prev : buildFallbackProfile(newSession.user)));
        loadProfile(newSession.user).finally(() => {
          if (active) setLoading(false);
        });
      } else {
        setProfile(null);
        setLoading(false);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const refreshProfile = useCallback(async () => {
    if (session?.user) await loadProfile(session.user);
  }, [session?.user, loadProfile]);

  useEffect(() => {
    if (typeof window === 'undefined' || !session?.user) return;
    const handleWalletUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<WalletUpdatedEventDetail | undefined>).detail;
      if (detail && (detail.plan || detail.proExpiresAt !== undefined)) {
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                ...(detail.plan ? { plan: detail.plan } : {}),
                ...(detail.proExpiresAt !== undefined
                  ? { pro_expires_at: detail.proExpiresAt }
                  : {}),
              }
            : prev
        );
      }
      void loadProfile(session.user);
    };
    window.addEventListener(WALLET_UPDATED_EVENT, handleWalletUpdated);
    return () => window.removeEventListener(WALLET_UPDATED_EVENT, handleWalletUpdated);
  }, [session?.user, loadProfile]);

  const clearPasswordRecovery = useCallback(() => {
    setPasswordRecovery(false);
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error?.message ?? null };
  }, []);

  const signUp = useCallback(async (email: string, password: string, fullName: string) => {
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName.trim() } },
    });
    if (!error) {
      notifyNewSignupAlert({
        email,
        fullName: fullName.trim(),
        provider: 'Email',
      });
    }
    return { error: error?.message ?? null };
  }, []);

  const signInWithGoogleCredential = useCallback(async (idToken: string) => {
    const { error } = await supabase.auth.signInWithIdToken({
      provider: 'google',
      token: idToken,
    });
    return { error: error?.message ?? null };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: getOAuthRedirectUrl(),
        queryParams: { prompt: 'select_account' },
      },
    });
    return { error: error?.message ?? null };
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    const base = getOAuthRedirectUrl().replace(/\/$/, '');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${base}/login`,
    });
    return { error: error?.message ?? null };
  }, []);

  const updatePassword = useCallback(async (newPassword: string, emailOverride?: string) => {
    const payload = emailOverride
      ? ({ password: newPassword, email: emailOverride } as { password: string; email?: string })
      : { password: newPassword };
    const { error } = await supabase.auth.updateUser(payload);
    if (!error) {
      setPasswordRecovery(false);
    }
    return { error: error?.message ?? null };
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setProfile(null);
    setPasswordRecovery(false);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        profile,
        loading,
        passwordRecovery,
        clearPasswordRecovery,
        signIn,
        signUp,
        signInWithGoogle,
        signInWithGoogleCredential,
        resetPassword,
        updatePassword,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
