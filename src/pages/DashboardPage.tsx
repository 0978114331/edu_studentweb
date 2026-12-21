import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coins,
  CreditCard,
  Crown,
  FileImage,
  Files,
  Gift,
  GraduationCap,
  Home,
  Image as ImageIcon,
  Loader2,
  Lock,
  LogOut,
  Menu,
  Moon,
  QrCode,
  Receipt,
  Settings,
  Shield,
  Star,
  Sun,
  Type,
  User,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { AITool, Purchase } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useTheme } from '@/context/ThemeContext';
import { useToast } from '@/components/ToastProvider';
import { getToolIcon } from '@/data/catalog';
import { isAdminRole, isTeacherOrAdmin } from '@/lib/rbac';
import { translateTool } from '@/lib/i18nCatalog';
import { mergeToolsWithCatalog } from '@/lib/toolCatalogSync';
import { useToolPermissions } from '@/lib/useToolPermissions';
import { getEmailDisplayName } from '@/lib/userAvatar';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import {
  changeWalletPassword,
  createTopUpPayment,
  fetchPaymentStatus,
  fetchWalletMe,
  fetchWalletTools,
  updateWalletSettings,
  consumeProToolApi,
  verifySandboxPayment,
  type PaymentMethod,
  type PendingPayment,
  type ServerToolItem,
  type WalletTransaction,
} from '@/lib/walletApi';
import EverydayToolDialog, {
  type EverydayToolId,
} from '@/components/everyday-tools/EverydayToolDialog';
import InvoiceModal from '@/components/InvoiceModal';
import KhqrPaymentModal from '@/components/KhqrPaymentModal';
import BankReceivingCard from '@/components/BankReceivingCard';
import { WavingFlagIcon } from '@/components/WavingFlagToggle';
import { useMobileScrollChrome } from '@/lib/useMobileScrollChrome';

type DashboardTab = 'topup' | 'account' | 'free' | 'pro' | 'settings';

const VALID_TABS = new Set<DashboardTab>(['topup', 'account', 'free', 'pro', 'settings']);
const TOP_UP_PRESETS = [5, 10, 25, 50] as const;
const PAYMENT_METHODS: readonly PaymentMethod[] = ['ABA Pay', 'KHQR', 'Wing', 'Visa'];
const PAGE_SIZE = 10;

function formatUsd(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0;
  return `$${safe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function buildSmoothSparkline(values: number[], width = 260, height = 56): { linePath: string; areaPath: string } {
  const safeValues =
    values.length >= 2
      ? values
      : [0.32, 0.36, 0.34, 0.38, 0.35, 0.44, 0.37];
  const min = Math.min(...safeValues);
  const max = Math.max(...safeValues);
  const span = max - min || 1;
  const padTop = 8;
  const padBottom = 10;
  const usableHeight = height - padTop - padBottom;
  const stepX = width / Math.max(1, safeValues.length - 1);

  const pts = safeValues.map((v, idx) => {
    const x = Number((idx * stepX).toFixed(2));
    const norm = (v - min) / span;
    const y = Number((height - padBottom - norm * usableHeight).toFixed(2));
    return { x, y };
  });

  let linePath = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const curr = pts[i];
    const next = pts[i + 1];
    const cx = Number(((curr.x + next.x) / 2).toFixed(2));
    linePath += ` C ${cx} ${curr.y}, ${cx} ${next.y}, ${next.x} ${next.y}`;
  }
  const areaPath = `${linePath} L ${pts[pts.length - 1].x} ${height} L ${pts[0].x} ${height} Z`;
  return { linePath, areaPath };
}

function SparklineCurve({
  values,
  stroke,
  gradientId,
}: {
  values: number[];
  stroke: string;
  gradientId: string;
}) {
  const { linePath, areaPath } = useMemo(() => buildSmoothSparkline(values), [values]);
  return (
    <svg
      viewBox="0 0 260 56"
      preserveAspectRatio="none"
      aria-hidden="true"
      className="h-14 w-full overflow-visible"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.18" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradientId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface BrowserFreeTool {
  id: EverydayToolId | 'qr-code';
  nameKey:
    | 'wordCounterName'
    | 'imageCompressName'
    | 'imageToPdfName'
    | 'mergePdfName'
    | 'qrCodeName';
  descKey:
    | 'wordCounterDesc'
    | 'imageCompressDesc'
    | 'imageToPdfDesc'
    | 'mergePdfDesc'
    | 'qrCodeDesc';
  icon: LucideIcon;
  tone: string;
  to?: string;
}

const BROWSER_FREE_TOOLS: BrowserFreeTool[] = [
  {
    id: 'word-counter',
    nameKey: 'wordCounterName',
    descKey: 'wordCounterDesc',
    icon: Type,
    tone: 'bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400',
  },
  {
    id: 'image-compressor',
    nameKey: 'imageCompressName',
    descKey: 'imageCompressDesc',
    icon: ImageIcon,
    tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
  },
  {
    id: 'image-to-pdf',
    nameKey: 'imageToPdfName',
    descKey: 'imageToPdfDesc',
    icon: FileImage,
    tone: 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400',
  },
  {
    id: 'merge-pdf',
    nameKey: 'mergePdfName',
    descKey: 'mergePdfDesc',
    icon: Files,
    tone: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400',
  },
  {
    id: 'qr-code',
    nameKey: 'qrCodeName',
    descKey: 'qrCodeDesc',
    icon: QrCode,
    tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/50 dark:text-brand-400',
    to: '/toolmore?tool=qr',
  },
];

export default function DashboardPage() {
  const { session, profile, loading, signOut, refreshProfile } = useAuth();
  const { lang, setLang } = useLang();
  const { theme, setTheme } = useTheme();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { isVisibleInCatalog } = useToolPermissions();

  const dict = getDashboardDict(lang);
  const userId = session?.user?.id ?? null;
  const userEmail = session?.user?.email ?? '';
  const userMetadata = (session?.user?.user_metadata as Record<string, unknown> | undefined) ?? null;
  const fallbackFullName =
    profile?.full_name ||
    (typeof userMetadata?.full_name === 'string' ? userMetadata.full_name : null);
  const derivedAccountName = getEmailDisplayName(userEmail || null, fallbackFullName);

  const authHeaders = useMemo(
    () => ({
      accessToken: session?.access_token ?? null,
      userName: derivedAccountName,
      userEmail: userEmail || null,
    }),
    [session?.access_token, derivedAccountName, userEmail]
  );

  const tabParam = searchParams.get('tab') as DashboardTab | null;
  const activeTab: DashboardTab = tabParam && VALID_TABS.has(tabParam) ? tabParam : 'account';

  const setActiveTab = useCallback(
    (tab: DashboardTab) => {
      const next = new URLSearchParams(searchParams);
      next.set('tab', tab);
      setSearchParams(next, { replace: true });
      setMobileDrawerOpen(false);
    },
    [searchParams, setSearchParams]
  );

  // Mobile drawer, scroll chrome & Sign-out modal
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [signOutModalOpen, setSignOutModalOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signOutCancelRef = useRef<HTMLButtonElement>(null);
  const { headerVisible: mobileHeaderVisible } = useMobileScrollChrome(
    mobileDrawerOpen || signOutModalOpen
  );

  // Wallet & server state
  const [walletLoading, setWalletLoading] = useState(true);
  const [accountName, setAccountName] = useState(derivedAccountName);
  const [balanceUsd, setBalanceUsd] = useState(0);
  const [credit, setCredit] = useState(0);
  const [creditPerUsd, setCreditPerUsd] = useState(100);
  const [sandboxAvailable, setSandboxAvailable] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [totalTransactions, setTotalTransactions] = useState(0);
  const [txPage, setTxPage] = useState(1);
  const [txTotalPages, setTxTotalPages] = useState(1);
  const [pendingPayments, setPendingPayments] = useState<PendingPayment[]>([]);

  // Tool catalogs (server authoritative costs + Supabase metadata for icons/routes)
  const [serverTools, setServerTools] = useState<ServerToolItem[]>([]);
  const [catalogTools, setCatalogTools] = useState<AITool[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [activeInvoice, setActiveInvoice] = useState<Purchase | null>(null);
  const [activeEverydayTool, setActiveEverydayTool] = useState<EverydayToolId | null>(null);

  // Top-up state
  const [selectedPreset, setSelectedPreset] = useState<number>(5);
  const [customUsd, setCustomUsd] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('KHQR');
  const [creatingPayment, setCreatingPayment] = useState(false);
  const [latestPendingPayment, setLatestPendingPayment] = useState<PendingPayment | null>(null);
  const [activeKhqrPayment, setActiveKhqrPayment] = useState<PendingPayment | null>(null);
  const [verifyingPaymentId, setVerifyingPaymentId] = useState<string | null>(null);

  // Pro tool usage loading
  const [busyToolSlug, setBusyToolSlug] = useState<string | null>(null);

  // Settings form state
  const [nameInput, setNameInput] = useState(derivedAccountName);
  const [savingName, setSavingName] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);

  const prefsSyncedRef = useRef(false);
  const handledReturnTranRef = useRef<string | null>(null);

  const loadWallet = useCallback(
    async (page = txPage) => {
      if (!session?.access_token) return;
      try {
        const data = await fetchWalletMe(authHeaders, page, PAGE_SIZE);
        setBalanceUsd(Number(data.balance ?? data.user?.balance ?? 0) || 0);
        setCredit(Number(data.credit ?? data.user?.credit ?? 0) || 0);
        setCreditPerUsd(Number(data.creditPerUsd ?? 100) || 100);
        setSandboxAvailable(Boolean(data.sandboxAvailable));
        setTransactions(Array.isArray(data.transactions) ? data.transactions : []);
        setTotalTransactions(Number(data.totalTransactions ?? 0) || 0);
        setTxPage(Number(data.pagination?.page ?? 1) || 1);
        setTxTotalPages(Number(data.pagination?.totalPages ?? 1) || 1);
        setPendingPayments(Array.isArray(data.pendingPayments) ? data.pendingPayments : []);
        setAccountName(data.user?.accountName || derivedAccountName);
        setNameInput(data.user?.accountName || derivedAccountName);
        setNotificationsEnabled(Boolean(data.user?.notificationsEnabled ?? true));

        if (!prefsSyncedRef.current) {
          prefsSyncedRef.current = true;
          if (localStorage.getItem('edu-lang') === null && (data.user.language === 'km' || data.user.language === 'en')) {
            setLang(data.user.language);
          }
          if (localStorage.getItem('edu-theme') === null && (data.user.theme === 'dark' || data.user.theme === 'light')) {
            setTheme(data.user.theme);
          }
        }
      } catch {
        // Keep current state cleanly without console noise
      } finally {
        setWalletLoading(false);
      }
    },
    [session?.access_token, authHeaders, txPage, derivedAccountName, setLang, setTheme]
  );

  useEffect(() => {
    if (!session?.access_token) return;
    loadWallet(txPage);
  }, [session?.access_token, txPage, loadWallet]);

  useEffect(() => {
    fetchWalletTools()
      .then((res) => {
        setServerTools(res.tools);
        if (res.creditPerUsd) setCreditPerUsd(res.creditPerUsd);
      })
      .catch(() => {
        // Catalog stays empty gracefully
      });
  }, []);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    Promise.all([
      supabase.from('ai_tools').select('*').order('category').order('name'),
      supabase
        .from('purchases')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false }),
    ]).then(([toolsRes, purchasesRes]) => {
      if (!active) return;
      if (toolsRes.data) {
        setCatalogTools(mergeToolsWithCatalog(toolsRes.data as AITool[]));
      }
      if (purchasesRes.data) {
        setPurchases(purchasesRes.data as Purchase[]);
      }
    });
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    if (!signOutModalOpen) return;
    signOutCancelRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSignOutModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [signOutModalOpen]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawerOpen]);

  const catalogBySlug = useMemo(() => {
    const map = new Map<string, AITool>();
    for (const item of catalogTools) {
      map.set(item.slug, item);
    }
    return map;
  }, [catalogTools]);

  const freeAiTools = useMemo(
    () =>
      serverTools.filter(
        (tool) => !tool.is_pro && (catalogBySlug.size === 0 || isVisibleInCatalog(tool.slug))
      ),
    [serverTools, catalogBySlug.size, isVisibleInCatalog]
  );

  const proAiTools = useMemo(
    () =>
      serverTools.filter(
        (tool) => tool.is_pro && (catalogBySlug.size === 0 || isVisibleInCatalog(tool.slug))
      ),
    [serverTools, catalogBySlug.size, isVisibleInCatalog]
  );

  const effectiveTopUpAmount = useMemo(() => {
    if (customUsd.trim() !== '') {
      const parsed = Number(customUsd);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
    return selectedPreset;
  }, [customUsd, selectedPreset]);

  const previewCredits = useMemo(
    () => Math.round(Math.max(effectiveTopUpAmount, 0) * creditPerUsd),
    [effectiveTopUpAmount, creditPerUsd]
  );

  const handleKhqrPaid = useCallback(
    (result: { balance?: number; balanceUsd?: number; credit?: number; credits?: number; creditsAdded?: number }) => {
      const nextBalance = typeof result.balanceUsd === 'number' ? result.balanceUsd : result.balance;
      const nextCredit = typeof result.credits === 'number' ? result.credits : result.credit;
      if (typeof nextBalance === 'number') setBalanceUsd(nextBalance);
      if (typeof nextCredit === 'number') setCredit(nextCredit);
      setLatestPendingPayment(null);
      setPendingPayments((prev) =>
        activeKhqrPayment
          ? prev.filter(
              (p) =>
                p.uniquePaymentId !== activeKhqrPayment.uniquePaymentId &&
                p.tran_id !== activeKhqrPayment.tran_id
            )
          : prev
      );
      const displayCredits =
        typeof result.creditsAdded === 'number' && result.creditsAdded > 0
          ? result.creditsAdded
          : (activeKhqrPayment?.credits ?? 0);
      showToast({
        title: formatTemplate(dict.topup.verifiedSuccess, {
          credits: displayCredits.toLocaleString(),
        }),
        variant: 'success',
      });
      void loadWallet(1);
    },
    [activeKhqrPayment, dict.topup.verifiedSuccess, loadWallet, showToast]
  );

  // Automatically verify payment status when returning from PayWay redirect (?tab=topup&tran_id=...)
  useEffect(() => {
    const returnTranId = searchParams.get('tran_id')?.trim() || '';
    if (!returnTranId || !session?.access_token) return;
    if (handledReturnTranRef.current === returnTranId) return;
    handledReturnTranRef.current = returnTranId;

    let cancelled = false;
    (async () => {
      try {
        const res = await fetchPaymentStatus(authHeaders, returnTranId);
        if (cancelled) return;
        const nextBalance = typeof res.balanceUsd === 'number' ? res.balanceUsd : res.balance;
        const nextCredit = typeof res.credits === 'number' ? res.credits : res.credit;
        if (typeof nextBalance === 'number') setBalanceUsd(nextBalance);
        if (typeof nextCredit === 'number') setCredit(nextCredit);

        const resolvedStatus = typeof res.status === 'string' ? res.status : res.paymentStatus;
        if (resolvedStatus === 'PAID') {
          const added =
            typeof res.creditsAdded === 'number' && res.creditsAdded > 0
              ? res.creditsAdded
              : (res.payment?.credits ?? 0);
          showToast({
            title: formatTemplate(dict.topup.verifiedSuccess, {
              credits: added.toLocaleString(),
            }),
            variant: 'success',
          });
        } else if (resolvedStatus === 'FAILED') {
          showToast({
            title: dict.topup.modalFailedTitle,
            variant: 'error',
          });
        } else if (res.message) {
          showToast({ title: res.message, variant: 'info' });
        }
        await loadWallet(1);
      } catch {
        // Leave wallet state untouched if network check fails
      } finally {
        if (!cancelled) {
          const next = new URLSearchParams(searchParams);
          next.delete('tran_id');
          next.delete('status');
          setSearchParams(next, { replace: true });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [searchParams, setSearchParams, session?.access_token, authHeaders, dict.topup.verifiedSuccess, dict.topup.modalFailedTitle, loadWallet, showToast]);

  if (loading || signingOut) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-[#0088FF]" />
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  const effectiveRole = profile?.role ?? 'user';
  const effectivePlan = profile?.plan ?? 'free';
  const isAdmin = isAdminRole(effectiveRole);
  const isTeacher = isTeacherOrAdmin(effectiveRole);
  const isProPlan = effectivePlan === 'pro' || isAdmin;
  const displayedName = accountName || derivedAccountName;

  async function handleToggleLanguage() {
    const nextLang = lang === 'km' ? 'en' : 'km';
    setLang(nextLang);
    localStorage.setItem('edu-lang', nextLang);
    try {
      await updateWalletSettings(authHeaders, { language: nextLang });
    } catch {
      // Fallback already persisted in localStorage
    }
  }

  async function handleToggleTheme() {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    localStorage.setItem('edu-theme', nextTheme);
    try {
      await updateWalletSettings(authHeaders, { theme: nextTheme });
    } catch {
      // Fallback already persisted in localStorage
    }
  }

  async function handleToggleNotifications() {
    const next = !notificationsEnabled;
    setNotificationsEnabled(next);
    try {
      await updateWalletSettings(authHeaders, { notificationsEnabled: next });
      showToast({ title: dict.settings.saveSuccess, variant: 'success' });
    } catch (err) {
      setNotificationsEnabled(!next);
      showToast({
        title: err instanceof Error ? err.message : dict.settings.saveError,
        variant: 'error',
      });
    }
  }

  async function handleSaveAccountName(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = nameInput.trim();
    if (!cleaned) {
      showToast({ title: dict.settings.nameRequired, variant: 'error' });
      return;
    }
    setSavingName(true);
    try {
      const res = await updateWalletSettings(authHeaders, { accountName: cleaned });
      setAccountName(res.user.accountName);
      setNameInput(res.user.accountName);
      if (userId) {
        await supabase.from('profiles').update({ full_name: cleaned }).eq('id', userId);
        await refreshProfile();
      }
      showToast({ title: dict.settings.saveSuccess, variant: 'success' });
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : dict.settings.saveError,
        variant: 'error',
      });
    } finally {
      setSavingName(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (!currentPassword) {
      showToast({ title: dict.settings.currentPasswordRequired, variant: 'error' });
      return;
    }
    if (newPassword.length < 6) {
      showToast({ title: dict.settings.passwordTooShort, variant: 'error' });
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast({ title: dict.settings.passwordMismatch, variant: 'error' });
      return;
    }
    setUpdatingPassword(true);
    try {
      await changeWalletPassword(authHeaders, {
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      showToast({ title: dict.settings.passwordUpdated, variant: 'success' });
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : dict.settings.passwordError,
        variant: 'error',
      });
    } finally {
      setUpdatingPassword(false);
    }
  }

  async function handleCreatePayment(e: React.FormEvent) {
    e.preventDefault();
    if (!Number.isFinite(effectiveTopUpAmount) || effectiveTopUpAmount < 0.01 || effectiveTopUpAmount > 10_000) {
      showToast({ title: dict.topup.invalidAmount, variant: 'error' });
      return;
    }
    setCreatingPayment(true);
    try {
      const res = await createTopUpPayment(authHeaders, {
        amountUsd: effectiveTopUpAmount,
        method: paymentMethod,
      });
      setLatestPendingPayment(res.payment);
      setActiveKhqrPayment(res.payment);
      setSandboxAvailable(res.sandboxAvailable);
      setBalanceUsd(res.balance);
      setCredit(res.credit);
      setPendingPayments((prev) => [res.payment, ...prev].slice(0, 5));
      showToast({
        title: dict.topup.pendingTitle,
        description: formatTemplate(dict.topup.pendingDesc, {
          paymentId: res.payment.uniquePaymentId,
          amount: formatUsd(res.payment.amountUsd),
          credits: res.payment.credits.toLocaleString(),
          method: res.payment.method,
        }),
        variant: 'info',
      });
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : dict.topup.createFailed,
        variant: 'error',
      });
    } finally {
      setCreatingPayment(false);
    }
  }

  async function handleVerifySandbox(uniquePaymentId: string) {
    setVerifyingPaymentId(uniquePaymentId);
    try {
      const res = await verifySandboxPayment(authHeaders, uniquePaymentId);
      if (typeof res.balance === 'number') setBalanceUsd(res.balance);
      if (typeof res.credit === 'number') setCredit(res.credit);

      if (res.code === 'DUPLICATE_BLOCKED') {
        showToast({ title: dict.topup.duplicateBlocked, variant: 'warning' });
      } else if (res.ok && res.code === 'CREDITED') {
        showToast({
          title: formatTemplate(dict.topup.verifiedSuccess, {
            credits: (res.creditsAdded ?? 0).toLocaleString(),
          }),
          variant: 'success',
        });
        setLatestPendingPayment(null);
        setActiveKhqrPayment(null);
      } else {
        showToast({ title: res.message, variant: 'info' });
      }
      await loadWallet(1);
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : dict.topup.createFailed,
        variant: 'error',
      });
    } finally {
      setVerifyingPaymentId(null);
    }
  }

  async function handleUseProTool(tool: ServerToolItem) {
    setBusyToolSlug(tool.slug);
    try {
      const res = await consumeProToolApi(authHeaders, tool.slug);
      if (!res.ok) {
        if (res.code === 'INSUFFICIENT_CREDIT') {
          if (typeof res.balance === 'number') setBalanceUsd(res.balance);
          if (typeof res.credit === 'number') setCredit(res.credit);
          showToast({
            title: dict.proTools.insufficientTitle,
            description: formatTemplate(dict.proTools.insufficientDesc, {
              required: res.required ?? tool.cost,
              tool: getToolDisplayName(tool),
              credit: res.credit ?? credit,
            }),
            variant: 'warning',
            durationMs: 6500,
            action: {
              label: dict.proTools.insufficientAction,
              onClick: () => setActiveTab('topup'),
            },
          });
          return;
        }
        showToast({ title: res.error || dict.proTools.errorGeneric, variant: 'error' });
        return;
      }

      setBalanceUsd(res.balance);
      setCredit(res.credit);
      showToast({
        title: formatTemplate(dict.proTools.usedSuccess, {
          cost: res.charged,
          tool: getToolDisplayName(tool),
        }),
        variant: 'success',
      });
      await loadWallet(1);
      navigate(tool.route || `/tools/${tool.slug}`);
    } catch {
      showToast({ title: dict.proTools.errorGeneric, variant: 'error' });
    } finally {
      setBusyToolSlug(null);
    }
  }

  async function handleConfirmSignOut() {
    setSigningOut(true);
    setSignOutModalOpen(false);
    try {
      navigate('/', { replace: true });
      await signOut();
    } finally {
      setSigningOut(false);
    }
  }

  function getToolDisplayName(tool: ServerToolItem): string {
    const matched = catalogBySlug.get(tool.slug);
    if (matched) return translateTool(matched, lang).name;
    return tool.name;
  }

  function getToolDisplayDesc(tool: ServerToolItem): string {
    const matched = catalogBySlug.get(tool.slug);
    if (matched) return translateTool(matched, lang).description;
    return tool.description;
  }

  const freeToolCount = BROWSER_FREE_TOOLS.length + freeAiTools.length;
  const activePendingList = latestPendingPayment
    ? [
        latestPendingPayment,
        ...pendingPayments.filter((p) => p.uniquePaymentId !== latestPendingPayment.uniquePaymentId),
      ]
    : pendingPayments;

  const navItems: Array<{
    id: DashboardTab;
    label: string;
    icon: LucideIcon;
    accent?: string;
    badge?: number;
  }> = [
    { id: 'account', label: dict.nav.account, icon: User, accent: 'text-[#0088FF]' },
    {
      id: 'topup',
      label: dict.nav.topup,
      icon: CreditCard,
      accent: 'text-sky-500',
      badge: activePendingList.length > 0 ? activePendingList.length : undefined,
    },
    {
      id: 'pro',
      label: dict.nav.proTools,
      icon: Star,
      accent: 'text-amber-500',
      badge: proAiTools.length > 0 ? proAiTools.length : undefined,
    },
    {
      id: 'free',
      label: dict.nav.freeTools,
      icon: Gift,
      accent: 'text-emerald-500',
      badge: freeToolCount,
    },
    { id: 'settings', label: dict.nav.settings, icon: Settings, accent: 'text-slate-400' },
  ];

  // Deterministic sparkline curves from real transaction ledger (calm baseline when empty)
  const sortedChronoTx = [...transactions].reverse();
  const balanceSeries =
    sortedChronoTx.length >= 2
      ? sortedChronoTx.reduce<number[]>((acc, tx) => {
          const prev = acc.length ? acc[acc.length - 1] : Math.max(0, balanceUsd);
          acc.push(Math.max(0, prev + tx.creditDelta / Math.max(1, creditPerUsd)));
          return acc;
        }, [])
      : [0.22, 0.25, 0.23, 0.24, 0.26, 0.36, 0.21];

  const creditSeries =
    sortedChronoTx.length >= 2
      ? sortedChronoTx.reduce<number[]>((acc, tx) => {
          const prev = acc.length ? acc[acc.length - 1] : Math.max(0, credit);
          acc.push(Math.max(0, prev + tx.creditDelta));
          return acc;
        }, [])
      : [0.16, 0.17, 0.18, 0.19, 0.24, 0.42, 0.2];

  const txVolumeSeries =
    sortedChronoTx.length >= 2
      ? sortedChronoTx.map((tx) => Math.max(1, Math.abs(tx.creditDelta)))
      : [0.24, 0.26, 0.18, 0.2, 0.31, 0.44, 0.22];

  const creditTarget = Math.max(1000, Math.ceil((credit + 1) / 1000) * 1000);
  const creditPercent = Math.min(100, Math.max(credit > 0 ? 8 : 3, Math.round((credit / creditTarget) * 100)));
  const balanceTarget = Math.max(10, Math.ceil((balanceUsd + 1) / 10) * 10);
  const balancePercent = Math.min(100, Math.max(balanceUsd > 0 ? 10 : 3, Math.round((balanceUsd / balanceTarget) * 100)));

  const renderSidebarLinks = () => (
    <div className="flex h-full flex-col">
      <div className="px-3 pt-4 pb-2">
        <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          {lang === 'km' ? 'ផ្ទាំងគ្រប់គ្រង' : 'CONSOLE'}
        </p>
        <nav aria-label={dict.brand} className="mt-2 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex h-9 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-[13px] font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-[#0088FF]/40 ${
                  active
                    ? 'bg-slate-100 text-slate-950 dark:bg-slate-800/80 dark:text-white'
                    : 'text-slate-600 hover:bg-slate-100/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/40 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#0088FF]' : item.accent}`} />
                  <span className="truncate whitespace-nowrap">{item.label}</span>
                </span>
                {typeof item.badge === 'number' && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-[#0088FF]/15 text-[#0088FF] dark:bg-[#0088FF]/20 dark:text-sky-300'
                        : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="px-3 pt-3 pb-2">
        <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          {lang === 'km' ? 'ផ្លូវកាត់' : 'SHORTCUTS'}
        </p>
        <div className="mt-2 space-y-1">
          {isTeacher && (
            <Link
              to="/teacher"
              className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-100/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/40 dark:hover:text-slate-100"
            >
              <GraduationCap className="h-4 w-4 shrink-0 text-[#0088FF]" />
              <span className="truncate whitespace-nowrap">{dict.nav.teacherPortal}</span>
            </Link>
          )}
          {isAdmin && (
            <Link
              to="/admin"
              className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-100/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/40 dark:hover:text-slate-100"
            >
              <Shield className="h-4 w-4 shrink-0 text-amber-500" />
              <span className="truncate whitespace-nowrap">{dict.nav.adminPanel}</span>
            </Link>
          )}
          <Link
            to="/"
            className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-100/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/40 dark:hover:text-slate-100"
          >
            <Home className="h-4 w-4 shrink-0 text-slate-400" />
            <span className="truncate whitespace-nowrap">{dict.nav.backHome}</span>
          </Link>
        </div>
      </div>

      {/* Live Balance Summary Footer */}
      <div className="mt-auto border-t border-slate-200 p-3 dark:border-slate-800/90">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-[#0D1320]">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
              {displayedName}
            </span>
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                isProPlan
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              {isProPlan ? 'PRO' : 'FREE'}
            </span>
          </div>
          <p className="mt-1.5 text-xs font-bold tabular-nums text-slate-700 dark:text-slate-300">
            {formatUsd(balanceUsd)} · {credit.toLocaleString()} {dict.header.creditUnit}
          </p>
          <button
            type="button"
            onClick={() => setActiveTab('topup')}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0088FF] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#0286F9]"
          >
            <Wallet className="h-3.5 w-3.5" />
            <span>{dict.nav.topup}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900 dark:bg-[#090D16] dark:text-slate-100">
      {/* Sticky Console Header with Facebook-style mobile scroll transition */}
      <header
        data-testid="dashboard-header"
        data-mobile-visible={mobileHeaderVisible ? 'true' : 'false'}
        className={`sticky top-0 z-40 pwa-safe-top border-b border-slate-200 bg-white/95 backdrop-blur-md transition-all duration-300 ease-out will-change-transform dark:border-slate-800/90 dark:bg-[#090D16]/95 ${
          mobileHeaderVisible
            ? 'translate-y-0 opacity-100'
            : 'max-md:-translate-y-full max-md:opacity-0 max-md:pointer-events-none md:translate-y-0 md:opacity-100'
        }`}
      >
        <div className="flex h-14 items-center justify-between gap-2 px-3 sm:px-5 lg:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label={dict.nav.menu}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0088FF]/50 md:hidden dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Menu className="h-4 w-4" />
            </button>
            <Link to="/" className="flex shrink-0 items-center gap-2">
              <img
                src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
                alt={dict.brand}
                className="h-7 w-7 shrink-0 object-contain"
              />
              <span className="hidden min-[420px]:inline truncate text-sm font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-base">
                {dict.brand}
              </span>
            </Link>
            <span className="hidden rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-500 lg:inline-flex dark:border-slate-800 dark:bg-[#0D1320] dark:text-slate-400">
              {lang === 'km' ? 'គណនី & Credit' : 'Wallet Console'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Live Credit Chip */}
            <button
              type="button"
              onClick={() => setActiveTab('topup')}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-50/90 px-2 py-1.5 text-[11px] font-bold text-amber-700 transition hover:border-amber-400/70 focus:outline-none focus:ring-2 focus:ring-amber-400/40 dark:bg-amber-500/10 dark:text-amber-300 sm:gap-1.5 sm:px-3 sm:text-xs"
            >
              <Coins className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span className="whitespace-nowrap tabular-nums">
                {formatUsd(balanceUsd)} · {credit.toLocaleString()} {dict.header.creditUnit}
              </span>
            </button>

            {/* Username Pill */}
            <button
              type="button"
              onClick={() => setActiveTab('account')}
              className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-[#0088FF]/40 focus:outline-none focus:ring-2 focus:ring-[#0088FF]/40 md:inline-flex dark:border-slate-800 dark:bg-[#0D1320] dark:text-slate-200"
            >
              <User className="h-3.5 w-3.5 shrink-0 text-[#0088FF]" />
              <span className="max-w-[130px] truncate">{displayedName}</span>
            </button>

            {/* Instant Language Toggle */}
            <button
              type="button"
              onClick={handleToggleLanguage}
              aria-label={dict.header.toggleLanguage}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-700 transition hover:border-[#0088FF]/50 focus:outline-none focus:ring-2 focus:ring-[#0088FF]/40 dark:border-slate-800 dark:bg-[#0D1320] dark:text-slate-200"
            >
              <WavingFlagIcon lang={lang} />
              <span>{lang === 'km' ? 'KH' : 'EN'}</span>
            </button>

            {/* Instant Theme Toggle */}
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={dict.header.toggleTheme}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#0088FF]/50 focus:outline-none focus:ring-2 focus:ring-[#0088FF]/40 dark:border-slate-800 dark:bg-[#0D1320] dark:text-amber-300"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Sign out button */}
            <button
              type="button"
              onClick={() => setSignOutModalOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0088FF] px-3 text-xs font-bold text-white transition hover:bg-[#0286F9] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/40"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">{dict.header.signOut}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Console Layout */}
      <div className="flex min-h-[calc(100vh-3.5rem)] w-full">
        {/* Desktop Structured Console Sidebar (>= 768px) */}
        <aside
          data-testid="dashboard-sidebar"
          className="hidden w-60 shrink-0 border-r border-slate-200 bg-white md:block lg:w-64 dark:border-slate-800/90 dark:bg-[#090D16]"
        >
          <div className="sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto">
            {renderSidebarLinks()}
          </div>
        </aside>

        {/* Mobile Drawer (< 768px) */}
        {mobileDrawerOpen && (
          <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true">
            <div
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
              onClick={() => setMobileDrawerOpen(false)}
            />
            <aside className="fixed inset-y-0 left-0 flex w-72 max-w-[82vw] flex-col border-r border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#090D16]">
              <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <img
                    src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
                    alt={dict.brand}
                    className="h-7 w-7 object-contain"
                  />
                  <span className="font-extrabold text-slate-900 dark:text-white">{dict.brand}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(false)}
                  aria-label={dict.nav.closeMenu}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto">{renderSidebarLinks()}</div>
            </aside>
          </div>
        )}

        {/* Content Area (includes safe-area clearance on mobile for pinned BottomNav dock) */}
        <main className="min-w-0 flex-1 px-4 py-5 pb-[calc(5.75rem+env(safe-area-inset-bottom,0px))] sm:px-6 lg:px-8 md:pb-10">
          {/* Mobile Quick Pill Tabs (< 768px) */}
          <div className="mb-5 flex items-center gap-1.5 overflow-x-auto pb-1 md:hidden no-scrollbar">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                    active
                      ? 'border-[#0088FF] bg-[#0088FF] text-white shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-[#0D1320] dark:text-slate-300'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* 1. TOP UP CREDIT */}
          {activeTab === 'topup' && (
            <section className="w-full space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
                    {dict.topup.title}
                  </h1>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {dict.topup.subtitle}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-[#0D1320] dark:text-slate-300">
                  <Coins className="h-3.5 w-3.5 text-amber-500" />
                  {formatTemplate(dict.topup.rateNote, { rate: creditPerUsd })}
                </span>
              </div>

              <div className="grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,0.9fr)] xl:items-start">
                <div className="space-y-6">
                  <form
                    onSubmit={handleCreatePayment}
                    className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-[#0D1320] sm:p-6"
                  >
                    <div className="space-y-5">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          {dict.topup.chooseAmount}
                        </p>
                        <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                          {TOP_UP_PRESETS.map((amount) => {
                            const isSelected = customUsd.trim() === '' && selectedPreset === amount;
                            return (
                              <button
                                key={amount}
                                type="button"
                                onClick={() => {
                                  setSelectedPreset(amount);
                                  setCustomUsd('');
                                }}
                                className={`rounded-lg px-4 py-2.5 text-sm font-bold tabular-nums transition focus:outline-none focus:ring-2 focus:ring-[#0088FF]/50 ${
                                  isSelected
                                    ? 'bg-[#0088FF] text-white shadow-sm shadow-[#0088FF]/25'
                                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0088FF]/50 dark:border-slate-800 dark:bg-[#090D16] dark:text-slate-200'
                                }`}
                              >
                                ${amount}
                              </button>
                            );
                          })}
                        </div>

                        <div className="mt-3">
                          <label htmlFor="custom-usd" className="sr-only">
                            {dict.topup.customAmountLabel}
                          </label>
                          <input
                            id="custom-usd"
                            type="number"
                            min={0.01}
                            max={10000}
                            step="0.01"
                            value={customUsd}
                            onChange={(e) => setCustomUsd(e.target.value)}
                            placeholder={dict.topup.customAmountPlaceholder}
                            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-slate-800 dark:bg-[#090D16] dark:text-white"
                          />
                          {effectiveTopUpAmount > 0 && effectiveTopUpAmount < 1 && (
                            <p className="mt-2 rounded-lg border border-amber-400/35 bg-amber-50 px-3 py-1.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                              {dict.topup.modalSubDollarWarning}
                            </p>
                          )}
                        </div>
                      </div>

                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          {dict.topup.paymentMethod}
                        </p>
                        <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                          {PAYMENT_METHODS.map((method) => {
                            const active = paymentMethod === method;
                            return (
                              <button
                                key={method}
                                type="button"
                                onClick={() => setPaymentMethod(method)}
                                className={`rounded-lg px-3.5 py-2.5 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-[#0088FF]/50 ${
                                  active
                                    ? 'bg-[#0088FF] text-white shadow-sm shadow-[#0088FF]/25'
                                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0088FF]/50 dark:border-slate-800 dark:bg-[#090D16] dark:text-slate-200'
                                }`}
                              >
                                {method}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="rounded-lg border border-amber-400/30 bg-amber-50/70 p-4 dark:bg-amber-500/10">
                        <p className="text-lg font-extrabold tabular-nums text-slate-900 dark:text-amber-300 sm:text-xl">
                          {formatTemplate(dict.topup.previewLabel, {
                            credits: previewCredits.toLocaleString(),
                          })}
                        </p>
                        <p className="mt-1 text-xs font-medium text-amber-800/80 dark:text-amber-200/80">
                          {formatTemplate(dict.topup.rateNote, { rate: creditPerUsd })}
                        </p>
                      </div>

                      <button
                        type="submit"
                        disabled={creatingPayment || effectiveTopUpAmount < 0.01}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0088FF] px-6 py-3 text-sm font-bold text-white shadow-sm shadow-[#0088FF]/25 transition hover:bg-[#0286F9] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/50 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                      >
                        {creatingPayment && <Loader2 className="h-4 w-4 animate-spin" />}
                        <span>{creatingPayment ? dict.topup.creating : dict.topup.confirmButton}</span>
                      </button>
                    </div>
                  </form>

                  {activePendingList.length > 0 && (
                    <div className="space-y-3">
                      {activePendingList.map((payment) => (
                        <div
                          key={payment.uniquePaymentId}
                          className="rounded-xl border border-amber-400/40 bg-white p-5 dark:bg-[#0D1320]"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex items-start gap-3">
                              <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
                              <div>
                                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                                  {dict.topup.pendingTitle}
                                </h2>
                                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                                  {formatTemplate(dict.topup.pendingDesc, {
                                    paymentId: payment.uniquePaymentId,
                                    amount: formatUsd(payment.amountUsd),
                                    credits: payment.credits.toLocaleString(),
                                    method: payment.method,
                                  })}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setActiveKhqrPayment(payment)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E1232E] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#c81e28] focus:outline-none focus:ring-2 focus:ring-[#E1232E]/50"
                              >
                                <QrCode className="h-3.5 w-3.5" />
                                <span>{dict.topup.showQrButton}</span>
                              </button>

                              {sandboxAvailable && (
                                <button
                                  type="button"
                                  disabled={verifyingPaymentId === payment.uniquePaymentId}
                                  onClick={() => handleVerifySandbox(payment.uniquePaymentId)}
                                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-400/50 disabled:opacity-60"
                                >
                                  {verifyingPaymentId === payment.uniquePaymentId ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  )}
                                  <span>
                                    {verifyingPaymentId === payment.uniquePaymentId
                                      ? dict.topup.verifying
                                      : dict.topup.verifySandbox}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-4">
                  <BankReceivingCard canEdit={isAdmin} />
                </div>
              </div>
            </section>
          )}

          {/* 2. ACCOUNT & ANALYTICS (OpenAI Platform Analytics console layout) */}
          {activeTab === 'account' && (
            <section className="space-y-6">
              {/* Top Analytics Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
                    {dict.account.title}
                  </h1>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:bg-[#0D1320] dark:text-slate-300">
                    <span className="text-slate-400 dark:text-slate-500">{dict.account.accountName}:</span>
                    <span className="font-bold text-slate-900 dark:text-white">{displayedName}</span>
                  </span>
                  {isProPlan && (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
                      <Crown className="h-3.5 w-3.5" />
                      {dict.account.proBadge}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('pro')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-[#0088FF]/50 hover:text-[#0088FF] dark:border-slate-800 dark:bg-[#0D1320] dark:text-slate-200"
                  >
                    <Star className="h-3.5 w-3.5 text-amber-500" />
                    <span>{dict.nav.proTools}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('topup')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0088FF] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#0286F9]"
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    <span>{dict.account.goTopUp}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* 2x2 Hairline-Divided Analytics Matrix */}
              <div
                data-testid="analytics-kpi-grid"
                className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800/90 dark:bg-[#0D1320]"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2">
                  {/* Cell 1: Wallet Balance (USD) + Blue Sparkline */}
                  <div className="border-b border-slate-200 p-5 sm:border-r dark:border-slate-800/90">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {dict.account.balance}
                      </p>
                      <span className="text-[11px] font-semibold text-[#0088FF]">USD</span>
                    </div>
                    <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
                      {walletLoading ? '—' : formatUsd(balanceUsd)}
                    </p>
                    <div className="mt-3">
                      <SparklineCurve
                        values={balanceSeries}
                        stroke="#0088FF"
                        gradientId="spark-balance"
                      />
                    </div>
                  </div>

                  {/* Cell 2: Available Credit + Purple Sparkline */}
                  <div className="border-b border-slate-200 p-5 dark:border-slate-800/90">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {dict.account.credit}
                      </p>
                      <span className="text-[11px] font-semibold text-violet-500 dark:text-violet-400">
                        $1 = {creditPerUsd} {dict.header.creditUnit}
                      </span>
                    </div>
                    <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
                      {walletLoading ? '—' : credit.toLocaleString()}
                    </p>
                    <div className="mt-3">
                      <SparklineCurve
                        values={creditSeries}
                        stroke="#8B5CF6"
                        gradientId="spark-credit"
                      />
                    </div>
                  </div>

                  {/* Cell 3: Total Transactions + Cyan Sparkline */}
                  <div className="border-b border-slate-200 p-5 sm:border-b-0 sm:border-r dark:border-slate-800/90">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {dict.account.transactions}
                      </p>
                      <span className="text-[11px] font-semibold text-cyan-600 dark:text-cyan-400">
                        {lang === 'km' ? 'សកម្មភាព' : 'Activity'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
                      {walletLoading ? '—' : totalTransactions}
                    </p>
                    <div className="mt-3">
                      <SparklineCurve
                        values={txVolumeSeries}
                        stroke="#06B6D4"
                        gradientId="spark-tx"
                      />
                    </div>
                  </div>

                  {/* Cell 4: Credit Limit & Plan Status (OpenAI Spend limit emerald gauge style) */}
                  <div className="p-5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {lang === 'km' ? 'កម្រិត Credit & គម្រោង' : 'Credit limit & plan'}
                      </p>
                      <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        {isProPlan ? dict.account.proBadge : lang === 'km' ? 'គម្រោងឥតគិតថ្លៃ' : 'Free Plan'}
                      </span>
                    </div>

                    <div className="mt-4 space-y-4">
                      <div>
                        <div className="mb-1.5 flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {lang === 'km' ? 'Credit ផ្ទាល់ខ្លួន' : 'Personal Credit'}
                          </span>
                          <span className="font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                            {credit.toLocaleString()} / {creditTarget.toLocaleString()}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                            style={{ width: `${creditPercent}%` }}
                          />
                        </div>
                      </div>

                      <div>
                        <div className="mb-1.5 flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {lang === 'km' ? 'សមតុល្យគណនី' : 'Wallet Tier'}
                          </span>
                          <span className="font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                            {formatUsd(balanceUsd)} / {formatUsd(balanceTarget)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                            style={{ width: `${balancePercent}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Paginated Credit History Table */}
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800/90 dark:bg-[#0D1320]">
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800/90">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    {dict.account.historyTitle}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('topup')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:border-[#0088FF] hover:text-[#0088FF] dark:border-slate-800 dark:bg-[#090D16] dark:text-slate-200"
                  >
                    <Wallet className="h-3.5 w-3.5 text-[#0088FF]" />
                    {dict.account.goTopUp}
                  </button>
                </div>

                {walletLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="h-6 w-6 animate-spin text-[#0088FF]" />
                  </div>
                ) : transactions.length === 0 ? (
                  <div className="px-5 py-12 text-center">
                    <Coins className="mx-auto h-9 w-9 text-slate-400/70" />
                    <p className="mt-3 text-sm font-bold text-slate-800 dark:text-slate-100">
                      {dict.account.emptyTitle}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {dict.account.emptyDesc}
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('topup')}
                      className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#0088FF] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0286F9]"
                    >
                      {dict.account.goTopUp}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[500px] text-left text-sm">
                        <thead className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800/90 dark:bg-[#090D16] dark:text-slate-400">
                          <tr>
                            <th className="px-5 py-3">{dict.account.colDate}</th>
                            <th className="px-5 py-3">{dict.account.colDescription}</th>
                            <th className="px-5 py-3 text-right">{dict.account.colCredit}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                          {transactions.map((tx) => {
                            const positive = tx.creditDelta >= 0;
                            return (
                              <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                                <td className="whitespace-nowrap px-5 py-3 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                                  {tx.createdAt.slice(0, 10)}
                                </td>
                                <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                                  {tx.description}
                                </td>
                                <td
                                  className={`whitespace-nowrap px-5 py-3 text-right font-bold tabular-nums ${
                                    positive
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-500 dark:text-rose-400'
                                  }`}
                                >
                                  {positive ? `+${tx.creditDelta}` : tx.creditDelta}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {txTotalPages > 1 && (
                      <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 text-xs dark:border-slate-800/90">
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatTemplate(dict.account.pageOf, {
                            page: txPage,
                            total: txTotalPages,
                          })}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={txPage <= 1}
                            onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-40 dark:border-slate-800 dark:text-slate-200"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" />
                            {dict.account.prevPage}
                          </button>
                          <button
                            type="button"
                            disabled={txPage >= txTotalPages}
                            onClick={() => setTxPage((p) => Math.min(txTotalPages, p + 1))}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-40 dark:border-slate-800 dark:text-slate-200"
                          >
                            {dict.account.nextPage}
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Existing Billing Invoices (preserved non-destructively) */}
              {purchases.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-[#0D1320]">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {dict.account.invoicesTitle}
                    </h2>
                    <Link
                      to="/pricing"
                      className="text-xs font-semibold text-[#0088FF] hover:underline"
                    >
                      {dict.account.viewPlans}
                    </Link>
                  </div>
                  <div className="space-y-2">
                    {purchases.slice(0, 5).map((purchase) => (
                      <div
                        key={purchase.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-4 py-3 text-sm dark:border-slate-800"
                      >
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {purchase.item_type === 'plan'
                              ? dict.account.proBadge
                              : purchase.invoice_number || purchase.item_id || dict.account.viewInvoice}
                          </p>
                          <p className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                            {purchase.created_at.slice(0, 10)} · ${Number(purchase.amount).toFixed(2)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveInvoice(purchase)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#0088FF] dark:border-slate-700 dark:text-slate-200"
                        >
                          <Receipt className="h-3.5 w-3.5" />
                          {dict.account.viewInvoice}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* 3. FREE TOOLS */}
          {activeTab === 'free' && (
            <section className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
                  {dict.freeTools.title}
                </h1>
                <span className="rounded-lg border border-emerald-500/30 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                  {formatTemplate(dict.freeTools.count, {
                    count: freeToolCount,
                  })}
                </span>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {BROWSER_FREE_TOOLS.map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <div
                      key={tool.id}
                      className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 transition hover:border-[#0088FF]/45 dark:border-slate-800/90 dark:bg-[#0D1320]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${tool.tone}`}>
                          <Icon className="h-5 w-5" />
                        </div>
                        <span className="rounded-md bg-emerald-500/10 px-2.5 py-0.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                          {dict.freeTools.badge}
                        </span>
                      </div>
                      <h2 className="mt-3.5 text-base font-bold text-slate-900 dark:text-white">
                        {dict.browserTools[tool.nameKey]}
                      </h2>
                      <p className="mt-1 flex-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                        {dict.browserTools[tool.descKey]}
                      </p>
                      <div className="mt-4">
                        {tool.to ? (
                          <Link
                            to={tool.to}
                            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-800 transition hover:border-[#0088FF] hover:text-[#0088FF] dark:border-slate-800 dark:bg-[#090D16] dark:text-slate-100"
                          >
                            {dict.freeTools.open}
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setActiveEverydayTool(tool.id as EverydayToolId)}
                            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-800 transition hover:border-[#0088FF] hover:text-[#0088FF] dark:border-slate-800 dark:bg-[#090D16] dark:text-slate-100"
                          >
                            {dict.freeTools.open}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {freeAiTools.map((tool) => {
                  const matched = catalogBySlug.get(tool.slug);
                  const Icon = getToolIcon(matched?.icon || tool.slug);
                  return (
                    <div
                      key={tool.slug}
                      className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 transition hover:border-[#0088FF]/45 dark:border-slate-800/90 dark:bg-[#0D1320]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-50 text-[#0088FF] dark:bg-[#0088FF]/15">
                          <Icon className="h-5 w-5" />
                        </div>
                        <span className="rounded-md bg-emerald-500/10 px-2.5 py-0.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                          {dict.freeTools.badge}
                        </span>
                      </div>
                      <h2 className="mt-3.5 text-base font-bold text-slate-900 dark:text-white">
                        {getToolDisplayName(tool)}
                      </h2>
                      <p className="mt-1 flex-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                        {getToolDisplayDesc(tool)}
                      </p>
                      <div className="mt-4">
                        <Link
                          to={tool.route || `/tools/${tool.slug}`}
                          className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-800 transition hover:border-[#0088FF] hover:text-[#0088FF] dark:border-slate-800 dark:bg-[#090D16] dark:text-slate-100"
                        >
                          {dict.freeTools.open}
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 4. PRO TOOLS */}
          {activeTab === 'pro' && (
            <section className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
                    {dict.proTools.title}
                  </h1>
                  {isProPlan && (
                    <span className="rounded-lg border border-amber-400/30 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                      {dict.proTools.includedInPro}
                    </span>
                  )}
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-50 px-3.5 py-1.5 text-sm font-bold tabular-nums text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                  <Coins className="h-4 w-4 text-amber-500" />
                  {formatTemplate(dict.proTools.balanceReadout, {
                    credits: credit.toLocaleString(),
                  })}
                </span>
              </div>

              {proAiTools.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800/90 dark:bg-[#0D1320]">
                  <AlertCircle className="mx-auto h-8 w-8 text-slate-400" />
                  <p className="mt-2 text-sm font-semibold text-slate-600 dark:text-slate-300">
                    {dict.proTools.empty}
                  </p>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {proAiTools.map((tool) => {
                    const matched = catalogBySlug.get(tool.slug);
                    const Icon = getToolIcon(matched?.icon || tool.slug);
                    const isBusy = busyToolSlug === tool.slug;
                    return (
                      <div
                        key={tool.slug}
                        className="flex flex-col rounded-xl border border-amber-400/35 bg-white p-5 transition hover:border-amber-400/70 dark:bg-[#0D1320]"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
                            <Icon className="h-5 w-5" />
                          </div>
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold tabular-nums text-amber-700 dark:text-amber-300">
                            <Star className="h-3 w-3" />
                            {formatTemplate(dict.proTools.creditCost, { cost: tool.cost })}
                          </span>
                        </div>
                        <h2 className="mt-3.5 text-base font-bold text-slate-900 dark:text-white">
                          {getToolDisplayName(tool)}
                        </h2>
                        <p className="mt-1 flex-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                          {getToolDisplayDesc(tool)}
                        </p>
                        <div className="mt-4">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleUseProTool(tool)}
                            className="inline-flex items-center gap-2 rounded-lg bg-[#0088FF] px-4 py-2 text-xs font-bold text-white shadow-sm shadow-[#0088FF]/25 transition hover:bg-[#0286F9] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/50 disabled:opacity-60"
                          >
                            {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            <span>{isBusy ? dict.proTools.deducting : dict.proTools.useNow}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 5. SETTINGS */}
          {activeTab === 'settings' && (
            <section className="w-full space-y-6">
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
                {dict.settings.title}
              </h1>

              <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800/90 dark:border-slate-800/90 dark:bg-[#0D1320]">
                {/* Account Name */}
                <form
                  onSubmit={handleSaveAccountName}
                  className="flex flex-wrap items-center justify-between gap-4 p-5"
                >
                  <label
                    htmlFor="settings-account-name"
                    className="text-sm font-semibold text-slate-800 dark:text-slate-100"
                  >
                    {dict.settings.accountName}
                  </label>
                  <div className="flex w-full max-w-sm items-center gap-2">
                    <input
                      id="settings-account-name"
                      type="text"
                      maxLength={80}
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-slate-800 dark:bg-[#090D16] dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={savingName}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0088FF] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#0286F9] disabled:opacity-60"
                    >
                      {savingName && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {savingName ? dict.settings.saving : dict.settings.save}
                    </button>
                  </div>
                </form>

                {/* Dark Mode Toggle */}
                <div className="flex items-center justify-between gap-4 p-5">
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {dict.settings.darkMode}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={theme === 'dark'}
                    aria-label={dict.settings.darkMode}
                    onClick={handleToggleTheme}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-[#0088FF]/50 ${
                      theme === 'dark' ? 'bg-[#0088FF]' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                        theme === 'dark' ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {/* Notifications Toggle */}
                <div className="flex items-center justify-between gap-4 p-5">
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {dict.settings.notifications}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={notificationsEnabled}
                    aria-label={dict.settings.notifications}
                    onClick={handleToggleNotifications}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-[#0088FF]/50 ${
                      notificationsEnabled ? 'bg-[#0088FF]' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                        notificationsEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {/* Language Switch */}
                <div className="flex items-center justify-between gap-4 p-5">
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {dict.settings.language}
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleLanguage}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-800 transition hover:border-[#0088FF] dark:border-slate-800 dark:bg-[#090D16] dark:text-slate-100"
                  >
                    <WavingFlagIcon lang={lang} />
                    <span>{lang === 'km' ? 'ភាសាខ្មែរ (KH)' : 'English (EN)'}</span>
                  </button>
                </div>
              </div>

              {/* Change Password Form */}
              <form
                onSubmit={handleChangePassword}
                className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-[#0D1320]"
              >
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-[#0088FF]" />
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {dict.settings.passwordSectionTitle}
                  </h2>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="pw-current"
                      className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300"
                    >
                      {dict.settings.currentPassword}
                    </label>
                    <input
                      id="pw-current"
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-slate-800 dark:bg-[#090D16] dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pw-new"
                      className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300"
                    >
                      {dict.settings.newPassword}
                    </label>
                    <input
                      id="pw-new"
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-slate-800 dark:bg-[#090D16] dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pw-confirm"
                      className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300"
                    >
                      {dict.settings.confirmPassword}
                    </label>
                    <input
                      id="pw-confirm"
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-slate-800 dark:bg-[#090D16] dark:text-white"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={updatingPassword}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0088FF] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#0286F9] disabled:opacity-60"
                >
                  {updatingPassword && <Loader2 className="h-4 w-4 animate-spin" />}
                  {updatingPassword ? dict.settings.updatingPassword : dict.settings.updatePassword}
                </button>
              </form>
            </section>
          )}
        </main>
      </div>

      {/* Sign Out Confirmation Modal */}
      {signOutModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="signout-modal-title"
          onClick={() => setSignOutModalOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0D1320]"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              id="signout-modal-title"
              className="text-lg font-extrabold text-slate-900 dark:text-white"
            >
              {dict.signOutModal.title}
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              {dict.signOutModal.description}
            </p>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                ref={signOutCancelRef}
                type="button"
                onClick={() => setSignOutModalOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0088FF]/40 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {dict.signOutModal.cancel}
              </button>
              <button
                type="button"
                disabled={signingOut}
                onClick={handleConfirmSignOut}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-rose-500 disabled:opacity-60"
              >
                {signingOut && <Loader2 className="h-4 w-4 animate-spin" />}
                {dict.signOutModal.confirm}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Existing Modals */}
      {activeEverydayTool && (
        <EverydayToolDialog
          tool={activeEverydayTool}
          onClose={() => setActiveEverydayTool(null)}
        />
      )}
      <InvoiceModal
        open={Boolean(activeInvoice)}
        purchase={activeInvoice}
        customerName={displayedName}
        customerEmail={userEmail}
        onClose={() => setActiveInvoice(null)}
      />
      <KhqrPaymentModal
        payment={activeKhqrPayment}
        authHeaders={authHeaders}
        sandboxAvailable={sandboxAvailable}
        verifyingSandbox={Boolean(
          activeKhqrPayment && verifyingPaymentId === activeKhqrPayment.uniquePaymentId
        )}
        onVerifySandbox={handleVerifySandbox}
        onPaid={handleKhqrPaid}
        onClose={() => setActiveKhqrPayment(null)}
      />
    </div>
  );
}
