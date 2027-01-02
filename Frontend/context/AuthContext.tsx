import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase, type Profile } from '@/lib/supabase';
import { isSubscriptionExpired } from '@/lib/subscriptionEngine';
import { getOAuthRedirectUrl } from '@/lib/authRedirect';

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
  syncProfileFromWallet: (patch: {
    plan?: 'free' | 'pro';
    proExpiresAt?: string | null;
    fullName?: string | null;
  }) => void;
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

  const walletSyncOverrideRef = useRef<{
    userId: string;
    plan?: 'free' | 'pro';
    proExpiresAt?: string | null;
    fullName?: string | null;
  } | null>(null);
  const walletFetchInFlightRef = useRef<{
    token: string;
    promise: Promise<{
      plan?: 'free' | 'pro';
      proExpiresAt?: string | null;
      accountName?: string | null;
    } | null>;
  } | null>(null);
  const lastWalletSyncRef = useRef<{
    userId: string;
    fetchedAt: number;
    data: {
      plan?: 'free' | 'pro';
      proExpiresAt?: string | null;
      accountName?: string | null;
    } | null;
  } | null>(null);

  const loadProfile = useCallback(async (user: User, accessToken?: string | null, forceWalletSync = false) => {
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
      let nextProfile = loaded ?? buildFallbackProfile(user);

      // Sync authoritative plan/proExpiresAt/name from backend wallet store whenever authenticated
      let walletUser: {
        plan?: 'free' | 'pro';
        proExpiresAt?: string | null;
        accountName?: string | null;
      } | null = null;

      if (accessToken) {
        const cached = lastWalletSyncRef.current;
        if (!forceWalletSync && cached && cached.userId === user.id && Date.now() - cached.fetchedAt < 4000) {
          walletUser = cached.data;
        } else {
          try {
            let promise =
              walletFetchInFlightRef.current?.token === accessToken
                ? walletFetchInFlightRef.current.promise
                : null;

            if (!promise) {
              promise = fetch('/api/wallet/me?page=1&pageSize=1&reconcile=0', {
                cache: 'no-store',
                headers: { Authorization: `Bearer ${accessToken}` },
              })
                .then(async (res) => {
                  if (!res.ok) return null;
                  const walletData = (await res.json()) as {
                    user?: { plan?: 'free' | 'pro'; proExpiresAt?: string | null; accountName?: string | null };
                  };
                  return walletData?.user ?? null;
                })
                .catch(() => null)
                .finally(() => {
                  if (walletFetchInFlightRef.current?.token === accessToken) {
                    walletFetchInFlightRef.current = null;
                  }
                });
              walletFetchInFlightRef.current = { token: accessToken, promise };
            }

            walletUser = await promise;
            if (walletUser) {
              lastWalletSyncRef.current = {
                userId: user.id,
                fetchedAt: Date.now(),
                data: walletUser,
              };
            }
          } catch {
            // Ignore if offline
          }
        }
      }

      if (walletUser) {
        if (walletUser.plan === 'pro' || walletUser.plan === 'free') {
          nextProfile = {
            ...nextProfile,
            plan: walletUser.plan,
            pro_expires_at:
              walletUser.proExpiresAt !== undefined
                ? walletUser.proExpiresAt
                : nextProfile.pro_expires_at,
          };
        }
        if (
          walletUser.accountName &&
          walletUser.accountName.trim() &&
          walletUser.accountName.trim() !== 'Student'
        ) {
          nextProfile = {
            ...nextProfile,
            full_name: walletUser.accountName.trim(),
          };
        }
        walletSyncOverrideRef.current = {
          userId: user.id,
          plan: walletUser.plan,
          proExpiresAt: walletUser.proExpiresAt,
          fullName: walletUser.accountName,
        };
      } else if (walletSyncOverrideRef.current?.userId === user.id) {
        const override = walletSyncOverrideRef.current;
        if (override.plan === 'pro' || override.plan === 'free') {
          nextProfile = {
            ...nextProfile,
            plan: override.plan,
            pro_expires_at:
              override.proExpiresAt !== undefined ? override.proExpiresAt : nextProfile.pro_expires_at,
          };
        }
        if (override.fullName && override.fullName.trim() && override.fullName.trim() !== 'Student') {
          nextProfile = {
            ...nextProfile,
            full_name: override.fullName.trim(),
          };
        }
      }

      setProfile(nextProfile);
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
        loadProfile(data.session.user, data.session.access_token).finally(() => {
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
        loadProfile(newSession.user, newSession.access_token).finally(() => {
          if (active) setLoading(false);
        });
      } else {
        walletSyncOverrideRef.current = null;
        lastWalletSyncRef.current = null;
        walletFetchInFlightRef.current = null;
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
    if (session?.user) await loadProfile(session.user, session.access_token, true);
  }, [session?.user, session?.access_token, loadProfile]);

  const syncProfileFromWallet = useCallback(
    (patch: { plan?: 'free' | 'pro'; proExpiresAt?: string | null; fullName?: string | null }) => {
      lastWalletSyncRef.current = null;
      setProfile((prev) => {
        if (!prev) return prev;
        walletSyncOverrideRef.current = {
          userId: prev.id,
          plan: patch.plan ?? walletSyncOverrideRef.current?.plan,
          proExpiresAt:
            patch.proExpiresAt !== undefined
              ? patch.proExpiresAt
              : walletSyncOverrideRef.current?.proExpiresAt,
          fullName:
            patch.fullName !== undefined ? patch.fullName : walletSyncOverrideRef.current?.fullName,
        };
        const nextPlan = patch.plan ?? prev.plan;
        const nextExpiry =
          patch.proExpiresAt !== undefined ? patch.proExpiresAt : prev.pro_expires_at;
        const nextName =
          patch.fullName && patch.fullName.trim() && patch.fullName !== 'Student'
            ? patch.fullName.trim()
            : prev.full_name;
        if (
          nextPlan === prev.plan &&
          nextExpiry === prev.pro_expires_at &&
          nextName === prev.full_name
        ) {
          return prev;
        }
        return {
          ...prev,
          plan: nextPlan,
          pro_expires_at: nextExpiry,
          full_name: nextName,
        };
      });
    },
    []
  );

  useEffect(() => {
    if (!session?.user) return;
    const handleWalletSync = () => {
      void loadProfile(session.user, session.access_token, true);
    };
    window.addEventListener('edu-wallet-updated', handleWalletSync);
    return () => window.removeEventListener('edu-wallet-updated', handleWalletSync);
  }, [session?.user, session?.access_token, loadProfile]);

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
    walletSyncOverrideRef.current = null;
    lastWalletSyncRef.current = null;
    walletFetchInFlightRef.current = null;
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
        syncProfileFromWallet,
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
