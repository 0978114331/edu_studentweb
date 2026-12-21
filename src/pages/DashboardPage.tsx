import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowUpRight,
  BarChart3,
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
  Languages,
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
  TrendingUp,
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
import { parseTopUpCheckoutParams } from '@/lib/pricingConfig';
import { getEmailDisplayName } from '@/lib/userAvatar';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import { computeWalletAnalytics } from '@/lib/walletAnalytics';
import {
  changeWalletPassword,
  createTopUpPayment,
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

type DashboardTab = 'topup' | 'account' | 'free' | 'pro' | 'settings';

const VALID_TABS = new Set<DashboardTab>(['topup', 'account', 'free', 'pro', 'settings']);
const TOP_UP_PRESETS = [5, 10, 25, 50] as const;
const PAYMENT_METHODS: readonly PaymentMethod[] = ['ABA Pay', 'KHQR', 'Wing', 'Visa'];
const PAGE_SIZE = 10;

function formatUsd(value: number): string {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
  const isKm = lang === 'km';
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

  // Mobile drawer & Sign-out modal
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [signOutModalOpen, setSignOutModalOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signOutCancelRef = useRef<HTMLButtonElement>(null);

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
  const checkoutIntent = useMemo(() => parseTopUpCheckoutParams(searchParams), [searchParams]);
  const appliedCheckoutKeyRef = useRef<string | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<number>(5);
  const [customUsd, setCustomUsd] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('KHQR');
  const [creatingPayment, setCreatingPayment] = useState(false);
  const [latestPendingPayment, setLatestPendingPayment] = useState<PendingPayment | null>(null);
  const [activeKhqrPayment, setActiveKhqrPayment] = useState<PendingPayment | null>(null);
  const [verifyingPaymentId, setVerifyingPaymentId] = useState<string | null>(null);

  useEffect(() => {
    if (activeTab !== 'topup' || checkoutIntent.amountUsd === null) return;
    const intentKey = `${checkoutIntent.amountUsd}|${checkoutIntent.billingCycle ?? ''}|${checkoutIntent.planName ?? ''}`;
    if (appliedCheckoutKeyRef.current === intentKey) return;
    appliedCheckoutKeyRef.current = intentKey;

    const matchedPreset = TOP_UP_PRESETS.find((preset) => preset === checkoutIntent.amountUsd);
    if (matchedPreset) {
      setSelectedPreset(matchedPreset);
      setCustomUsd('');
    } else {
      setCustomUsd(String(checkoutIntent.amountUsd));
    }
    setPaymentMethod('KHQR');
  }, [activeTab, checkoutIntent]);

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

  const loadWallet = useCallback(
    async (page = txPage) => {
      if (!session?.access_token) return;
      try {
        const data = await fetchWalletMe(authHeaders, page, PAGE_SIZE);
        setBalanceUsd(data.balance);
        setCredit(data.credit);
        setCreditPerUsd(data.creditPerUsd);
        setSandboxAvailable(data.sandboxAvailable);
        setTransactions(data.transactions);
        setTotalTransactions(data.totalTransactions);
        setTxPage(data.pagination.page);
        setTxTotalPages(data.pagination.totalPages);
        setPendingPayments(data.pendingPayments);
        setAccountName(data.user.accountName || derivedAccountName);
        setNameInput(data.user.accountName || derivedAccountName);
        setNotificationsEnabled(data.user.notificationsEnabled);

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
    let active = true;
    const loadServerTools = () => {
      fetchWalletTools()
        .then((res) => {
          if (!active) return;
          setServerTools(res.tools);
          if (res.creditPerUsd) setCreditPerUsd(res.creditPerUsd);
        })
        .catch(() => {
          // Catalog stays empty gracefully
        });
    };
    loadServerTools();
    window.addEventListener('edu-tool-settings-updated', loadServerTools);
    window.addEventListener('edu-site-content-updated', loadServerTools);
    return () => {
      active = false;
      window.removeEventListener('edu-tool-settings-updated', loadServerTools);
      window.removeEventListener('edu-site-content-updated', loadServerTools);
    };
  }, []);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    const loadUserCatalogAndPurchases = () => {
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
    };
    loadUserCatalogAndPurchases();
    window.addEventListener('edu-tool-settings-updated', loadUserCatalogAndPurchases);
    window.addEventListener('edu-site-content-updated', loadUserCatalogAndPurchases);
    return () => {
      active = false;
      window.removeEventListener('edu-tool-settings-updated', loadUserCatalogAndPurchases);
      window.removeEventListener('edu-site-content-updated', loadUserCatalogAndPurchases);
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

  const walletAnalytics = useMemo(
    () => computeWalletAnalytics(transactions, credit),
    [transactions, credit]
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
      showToast({
        title: formatTemplate(dict.topup.verifiedSuccess, {
          credits: (result.creditsAdded ?? activeKhqrPayment?.credits ?? 0).toLocaleString(),
        }),
        variant: 'success',
      });
      window.dispatchEvent(new Event('edu-wallet-updated'));
      void refreshProfile();
      void loadWallet(1);
    },
    [activeKhqrPayment, dict.topup.verifiedSuccess, loadWallet, refreshProfile, showToast]
  );

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-brand-600" />
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  const isAdmin = isAdminRole(profile?.role);
  const isTeacher = isTeacherOrAdmin(profile?.role);
  const isProPlan = profile?.plan === 'pro' || isAdmin;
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
        window.dispatchEvent(new Event('edu-wallet-updated'));
        void refreshProfile();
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
    try {
      await signOut();
      navigate('/', { replace: true });
    } finally {
      setSigningOut(false);
      setSignOutModalOpen(false);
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

  const navGroups: Array<{
    groupLabel: string;
    items: Array<{
      id: DashboardTab;
      label: string;
      icon: LucideIcon;
    }>;
  }> = [
    {
      groupLabel: isKm ? 'គណនី & ការទូទាត់' : 'Billing & Usage',
      items: [
        { id: 'account', label: dict.nav.account, icon: User },
        { id: 'topup', label: dict.nav.topup, icon: CreditCard },
      ],
    },
    {
      groupLabel: isKm ? 'ឧបករណ៍សិក្សា' : 'Workspace Tools',
      items: [
        { id: 'free', label: dict.nav.freeTools, icon: Gift },
        { id: 'pro', label: dict.nav.proTools, icon: Star },
      ],
    },
    {
      groupLabel: isKm ? 'ប្រព័ន្ធ' : 'System',
      items: [{ id: 'settings', label: dict.nav.settings, icon: Settings }],
    },
  ];

  const renderSidebarLinks = () => (
    <div className="flex h-full flex-col">
      <nav aria-label={dict.brand} className="space-y-5 px-3 py-5">
        {navGroups.map((group) => (
          <div key={group.groupLabel}>
            <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              {group.groupLabel}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition focus:outline-none focus:ring-2 focus:ring-brand-500/40 ${
                      active
                        ? 'bg-slate-900/[0.06] text-slate-900 font-semibold dark:bg-white/[0.08] dark:text-white'
                        : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        active ? 'text-brand-600 dark:text-brand-400' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="mt-auto space-y-0.5 border-t border-slate-200/80 px-3 py-4 dark:border-slate-800">
        {isTeacher && (
          <Link
            to="/teacher"
            className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium text-slate-600 transition hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/60"
          >
            <GraduationCap className="h-4 w-4 shrink-0 text-brand-500" />
            <span className="truncate">{dict.nav.teacherPortal}</span>
          </Link>
        )}
        {isAdmin && (
          <Link
            to="/admin"
            className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium text-slate-600 transition hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/60"
          >
            <Shield className="h-4 w-4 shrink-0 text-emerald-500" />
            <span className="truncate">{dict.nav.adminPanel}</span>
          </Link>
        )}
        <Link
          to="/"
          className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium text-slate-600 transition hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/60"
        >
          <Home className="h-4 w-4 shrink-0 text-slate-400" />
          <span className="truncate">{dict.nav.backHome}</span>
        </Link>
      </div>
    </div>
  );

  const activePendingList = latestPendingPayment
    ? [
        latestPendingPayment,
        ...pendingPayments.filter((p) => p.uniquePaymentId !== latestPendingPayment.uniquePaymentId),
      ]
    : pendingPayments;

  // Build normalized SVG polyline & area paths solely from live walletAnalytics.points
  const chartWidth = 420;
  const chartHeight = 112;
  const chartPoints = walletAnalytics.points;
  const maxAbsVal = Math.max(
    10,
    ...chartPoints.map((pt) => Math.max(Math.abs(pt.runningNet), pt.added, pt.spent))
  );
  const lineCoords = chartPoints.map((pt, idx) => {
    const x =
      chartPoints.length === 1
        ? chartWidth / 2
        : 16 + (idx / (chartPoints.length - 1)) * (chartWidth - 32);
    const ratio = Math.max(0, pt.runningNet) / maxAbsVal;
    const y = chartHeight - 14 - ratio * (chartHeight - 28);
    return { x, y, pt };
  });
  const polylinePath = lineCoords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    lineCoords.length > 0
      ? `${polylinePath} L ${lineCoords[lineCoords.length - 1].x.toFixed(1)} ${chartHeight - 10} L ${lineCoords[0].x.toFixed(1)} ${chartHeight - 10} Z`
      : '';

  return (
    <div className="min-h-screen bg-slate-50/70 font-sans text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-40 pwa-safe-top border-b border-slate-200/80 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95">
        <div className="flex h-14 sm:h-16 items-center justify-between gap-2 px-3 sm:px-5 lg:px-6">
          <div className="flex min-w-0 shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label={dict.nav.menu}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500/40 min-[760px]:hidden dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <Link to="/" className="flex shrink-0 items-center gap-2">
              <img
                src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
                alt={dict.brand}
                className="h-7 w-7 sm:h-8 sm:w-8 shrink-0 object-contain"
              />
              <span className="hidden min-[430px]:inline text-sm sm:text-base font-extrabold tracking-tight text-slate-900 dark:text-white">
                {dict.brand}
              </span>
            </Link>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Live Credit Telemetry Readout */}
            <button
              type="button"
              onClick={() => setActiveTab('topup')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold font-mono tabular-nums text-slate-800 transition hover:border-brand-500/50 hover:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-brand-500/50 sm:px-3"
            >
              <Coins className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span className="whitespace-nowrap sm:hidden">
                {credit.toLocaleString()} {dict.header.creditUnit}
              </span>
              <span className="hidden whitespace-nowrap sm:inline">
                {formatUsd(balanceUsd)} · {credit.toLocaleString()} {dict.header.creditUnit}
              </span>
            </button>

            {/* Account trigger */}
            <button
              type="button"
              onClick={() => setActiveTab('account')}
              className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-500/40 md:inline-flex dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
            >
              <User className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="max-w-[120px] truncate">{displayedName}</span>
            </button>

            {/* Instant Language Toggle */}
            <button
              type="button"
              onClick={handleToggleLanguage}
              aria-label={dict.header.toggleLanguage}
              className="inline-flex h-8 sm:h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500/40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Languages className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              <span>{lang === 'km' ? dict.header.switchToEn : dict.header.switchToKm}</span>
            </button>

            {/* Instant Theme Toggle */}
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={dict.header.toggleTheme}
              className="inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand-500/40 dark:border-slate-800 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Sign out button */}
            <button
              type="button"
              onClick={() => setSignOutModalOpen(true)}
              className="inline-flex h-8 sm:h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 sm:px-3.5 text-xs font-semibold text-white transition hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-500/40 dark:bg-brand-600 dark:hover:bg-brand-500"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">{dict.header.signOut}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Layout: Independent Left Sidebar & Right Content Viewport on Desktop */}
      <div className="mx-auto flex min-h-[calc(100vh-3.5rem)] sm:min-h-[calc(100vh-4rem)] min-[760px]:h-[calc(100vh-4rem)] min-[760px]:overflow-hidden max-w-[1440px]">
        {/* Desktop Sidebar (>= 760px) */}
        <aside
          data-testid="dashboard-desktop-sidebar"
          className="hidden w-60 shrink-0 border-r border-slate-200/80 bg-white min-[760px]:block min-[760px]:h-full overflow-y-auto dark:border-slate-800 dark:bg-slate-950"
        >
          {renderSidebarLinks()}
        </aside>

        {/* Mobile Drawer (< 760px) */}
        {mobileDrawerOpen && (
          <div className="fixed inset-0 z-50 min-[760px]:hidden" role="dialog" aria-modal="true">
            <div
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
              onClick={() => setMobileDrawerOpen(false)}
            />
            <aside className="fixed inset-y-0 left-0 flex w-72 max-w-[82vw] flex-col border-r border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950">
              <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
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

        {/* Content Area (independent scroll on desktop; extra bottom padding on mobile so BottomNav never overlaps) */}
        <main
          data-testid="dashboard-main-pane"
          className="min-w-0 flex-1 min-[760px]:h-full min-[760px]:overflow-y-auto px-4 pt-6 pb-24 sm:px-6 lg:px-8 min-[760px]:pb-10"
        >
          {/* 1. TOP UP CREDIT */}
          {activeTab === 'topup' && (
            <section className="mx-auto max-w-3xl space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {dict.topup.title}
                  </h1>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {dict.topup.subtitle}
                  </p>
                </div>
                <div className="text-right text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {formatUsd(balanceUsd)} · {credit.toLocaleString()} {dict.header.creditUnit}
                </div>
              </div>

              {checkoutIntent.amountUsd !== null && (
                <div
                  data-testid="dashboard-selected-plan-banner"
                  className="rounded-2xl border border-brand-200 dark:border-brand-800/70 bg-brand-50/70 dark:bg-brand-950/35 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-brand-700 dark:text-brand-300">
                      {checkoutIntent.planName ||
                        (isKm ? 'ផែនការដែលបានជ្រើសរើស' : 'Selected Plan Checkout')}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
                      {isKm
                        ? `ទឹកប្រាក់ $${checkoutIntent.amountUsd.toFixed(2)} · ទទួលបាន +${(checkoutIntent.credits ?? previewCredits).toLocaleString()} Credits · បង់តាម Pay QR`
                        : `Amount $${checkoutIntent.amountUsd.toFixed(2)} · +${(checkoutIntent.credits ?? previewCredits).toLocaleString()} Credits · Ready for Pay QR`}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-white dark:bg-slate-900 border border-brand-200 dark:border-brand-800 px-2.5 py-1 text-xs font-bold text-brand-700 dark:text-brand-300 tabular-nums">
                    <QrCode className="w-3.5 h-3.5" />
                    Pay QR
                  </span>
                </div>
              )}

              <form
                onSubmit={handleCreatePayment}
                className="rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6"
              >
                <div className="space-y-5">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {dict.topup.chooseAmount}
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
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
                            className={`rounded-xl px-5 py-2.5 text-sm font-bold font-mono tabular-nums transition focus:outline-none focus:ring-2 focus:ring-brand-500/40 ${
                              isSelected
                                ? 'bg-slate-900 text-white dark:bg-brand-600'
                                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-500/50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200'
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
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-mono tabular-nums text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                      />
                      {effectiveTopUpAmount > 0 && effectiveTopUpAmount < 1 && (
                        <p className="mt-2 rounded-lg border border-amber-400/35 bg-amber-50 px-3 py-1.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                          {dict.topup.modalSubDollarWarning}
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {dict.topup.paymentMethod}
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {PAYMENT_METHODS.map((method) => {
                        const active = paymentMethod === method;
                        return (
                          <button
                            key={method}
                            type="button"
                            onClick={() => setPaymentMethod(method)}
                            className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-brand-500/40 ${
                              active
                                ? 'bg-slate-900 text-white dark:bg-brand-600'
                                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-500/50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200'
                            }`}
                          >
                            {method}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-xl border border-emerald-500/25 bg-emerald-50/70 p-4 dark:bg-emerald-500/10">
                    <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-emerald-300">
                      {formatTemplate(dict.topup.previewLabel, {
                        credits: previewCredits.toLocaleString(),
                      })}
                    </p>
                    <p className="mt-1 text-xs font-medium text-emerald-800/80 dark:text-emerald-200/80">
                      {formatTemplate(dict.topup.rateNote, { rate: creditPerUsd })}
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={creatingPayment || effectiveTopUpAmount < 0.01}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-6 py-3 text-sm font-semibold text-white transition hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500/50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {creatingPayment && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>{creatingPayment ? dict.topup.creating : dict.topup.confirmButton}</span>
                  </button>
                </div>
              </form>

              <BankReceivingCard canEdit={isAdmin} />

              {activePendingList.length > 0 && (
                <div className="space-y-3">
                  {activePendingList.map((payment) => (
                    <div
                      key={payment.uniquePaymentId}
                      className="rounded-2xl border border-amber-400/40 bg-white p-5 dark:bg-slate-900"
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
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#E1232E] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#c81e28] focus:outline-none focus:ring-2 focus:ring-[#E1232E]/50"
                          >
                            <QrCode className="h-3.5 w-3.5" />
                            <span>{dict.topup.showQrButton}</span>
                          </button>

                          {sandboxAvailable && (
                            <button
                              type="button"
                              disabled={verifyingPaymentId === payment.uniquePaymentId}
                              onClick={() => handleVerifySandbox(payment.uniquePaymentId)}
                              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-400/50 disabled:opacity-60"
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
            </section>
          )}

          {/* 2. ACCOUNT & ANALYTICS */}
          {activeTab === 'account' && (
            <section className="mx-auto max-w-6xl space-y-6">
              {/* Executive Workspace Header */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {dict.account.title}
                  </h1>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {displayedName}
                    {userEmail ? ` · ${userEmail}` : ''}
                    {' · '}
                    <span className={isProPlan ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                      {isProPlan ? dict.account.proBadge : isKm ? 'ផែនការឥតគិតថ្លៃ' : 'Free Plan'}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {isProPlan && (
                    <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-300 mr-1">
                      <Crown className="h-3.5 w-3.5" />
                      {dict.account.proBadge}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('topup')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-700"
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    <span>{dict.account.goTopUp}</span>
                  </button>
                </div>
              </div>

              {/* Unified 4-Metric Telemetry Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200/80 dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
                <div className="bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {dict.account.accountName}
                  </p>
                  <p className="mt-1.5 truncate text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                    {displayedName}
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {dict.account.balance}
                  </p>
                  <p className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {walletLoading ? '—' : formatUsd(balanceUsd)}
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {dict.account.credit}
                  </p>
                  <p className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {walletLoading ? '—' : credit.toLocaleString()}
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {dict.account.transactions}
                  </p>
                  <p className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {walletLoading ? '—' : totalTransactions}
                  </p>
                </div>
              </div>

              {/* OpenAI-Inspired 2-Column Billing & Usage Analytics Grid (Real Data Only) */}
              <div className="grid gap-4 lg:grid-cols-12">
                {/* Left Card: Live Credit Flow Chart */}
                <div className="lg:col-span-7 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 flex flex-col justify-between">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <TrendingUp className="h-3.5 w-3.5 text-brand-500" />
                        <span>{isKm ? 'ចរន្ត Credit សកម្ម' : 'Credit Activity'}</span>
                      </div>
                      <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                        {walletLoading ? '—' : formatUsd(balanceUsd)}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                      {walletAnalytics.dateRangeLabel ||
                        (isKm ? 'ទិន្នន័យគណនីផ្ទាល់' : 'Live wallet feed')}
                    </span>
                  </div>

                  <div className="mt-4">
                    <svg
                      viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                      className="w-full h-28 overflow-visible"
                      role="img"
                      aria-label={isKm ? 'ក្រាហ្វិកសកម្មភាព Credit' : 'Credit activity chart'}
                    >
                      <defs>
                        <linearGradient id="eduWalletGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#10b981" stopOpacity="0.24" />
                          <stop offset="100%" stopColor="#10b981" stopOpacity="0.01" />
                        </linearGradient>
                      </defs>
                      {[20, 60, chartHeight - 10].map((yPos) => (
                        <line
                          key={yPos}
                          x1="12"
                          x2={chartWidth - 12}
                          y1={yPos}
                          y2={yPos}
                          stroke="currentColor"
                          className="text-slate-200 dark:text-slate-800"
                          strokeDasharray="3 3"
                          strokeWidth="1"
                        />
                      ))}

                      {lineCoords.length > 0 ? (
                        <>
                          <path d={areaPath} fill="url(#eduWalletGrad)" />
                          <path
                            d={polylinePath}
                            fill="none"
                            stroke="#10b981"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          {lineCoords.map((c) => (
                            <circle
                              key={c.pt.id}
                              cx={c.x}
                              cy={c.y}
                              r="3.5"
                              fill="#10b981"
                              className="stroke-white dark:stroke-slate-900"
                              strokeWidth="1.5"
                            >
                              <title>{`${c.pt.dateLabel}: ${c.pt.net >= 0 ? '+' : ''}${c.pt.net} Credit`}</title>
                            </circle>
                          ))}
                        </>
                      ) : (
                        <line
                          x1="12"
                          x2={chartWidth - 12}
                          y1={chartHeight - 10}
                          y2={chartHeight - 10}
                          stroke="#10b981"
                          strokeWidth="2"
                          strokeOpacity="0.45"
                        />
                      )}
                    </svg>

                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                      <span>{chartPoints[0]?.dateLabel ?? '0'}</span>
                      <span>
                        {chartPoints.length === 0
                          ? isKm
                            ? 'មិនទាន់មានប្រតិបត្តិការ'
                            : 'No activity recorded yet'
                          : `${chartPoints.length} ${isKm ? 'ប្រតិបត្តិការ' : 'entries'}`}
                      </span>
                      <span>{chartPoints[chartPoints.length - 1]?.dateLabel ?? '0'}</span>
                    </div>
                  </div>
                </div>

                {/* Right Card: Credit Capacity Bar & Pro Tools Quick Access */}
                <div className="lg:col-span-5 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <BarChart3 className="h-3.5 w-3.5 text-emerald-500" />
                        <span>{isKm ? 'សមត្ថភាព Credit' : 'Credit Capacity'}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('pro')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                      >
                        <span>{dict.nav.proTools}</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                        {walletLoading ? '—' : `${credit.toLocaleString()} ${dict.header.creditUnit}`}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {walletAnalytics.remainingPercent}% {isKm ? 'នៅសល់' : 'available'}
                      </span>
                    </div>

                    <div
                      className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
                      role="progressbar"
                      aria-valuenow={walletAnalytics.remainingPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                        style={{ width: `${walletAnalytics.remainingPercent}%` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {isKm ? 'បានបញ្ចូលសរុប' : 'Credited'}
                      </p>
                      <p className="mt-0.5 text-sm font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        +{walletAnalytics.totalAddedCredits.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {isKm ? 'បានប្រើប្រាស់សរុប' : 'Used'}
                      </p>
                      <p className="mt-0.5 text-sm font-bold font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        -{walletAnalytics.totalSpentCredits.toLocaleString()}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Paginated Transactions Table */}
              <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-slate-800">
                  <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    {dict.account.historyTitle}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('topup')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-brand-500/50 hover:text-brand-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    {dict.account.goTopUp}
                  </button>
                </div>

                {walletLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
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
                      className="mt-4 inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-700"
                    >
                      {dict.account.goTopUp}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[500px] text-left text-sm">
                        <thead className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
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
                                <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                  {tx.createdAt.slice(0, 10)}
                                </td>
                                <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                                  {tx.description}
                                </td>
                                <td
                                  className={`whitespace-nowrap px-5 py-3 text-right font-mono font-bold tabular-nums ${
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
                      <div className="flex items-center justify-between border-t border-slate-200/80 px-5 py-3 text-xs dark:border-slate-800">
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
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
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" />
                            {dict.account.prevPage}
                          </button>
                          <button
                            type="button"
                            disabled={txPage >= txTotalPages}
                            onClick={() => setTxPage((p) => Math.min(txTotalPages, p + 1))}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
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
                <div className="rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      {dict.account.invoicesTitle}
                    </h2>
                    <Link
                      to="/pricing"
                      className="text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                    >
                      {dict.account.viewPlans}
                    </Link>
                  </div>
                  <div className="space-y-2">
                    {purchases.slice(0, 5).map((purchase) => (
                      <div
                        key={purchase.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 px-4 py-3 text-sm dark:border-slate-800"
                      >
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {purchase.item_type === 'plan'
                              ? dict.account.proBadge
                              : purchase.invoice_number || purchase.item_id || dict.account.viewInvoice}
                          </p>
                          <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {purchase.created_at.slice(0, 10)} · ${Number(purchase.amount).toFixed(2)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveInvoice(purchase)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-brand-500 dark:border-slate-700 dark:text-slate-200"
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
            <section className="mx-auto max-w-6xl space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  {dict.freeTools.title}
                </h1>
                <span className="text-xs font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatTemplate(dict.freeTools.count, {
                    count: BROWSER_FREE_TOOLS.length + freeAiTools.length,
                  })}
                </span>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {BROWSER_FREE_TOOLS.map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <div
                      key={tool.id}
                      className="flex flex-col rounded-2xl border border-slate-200/80 bg-white p-5 transition hover:border-brand-500/40 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${tool.tone}`}>
                          <Icon className="h-5 w-5" />
                        </div>
                        <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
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
                            className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition hover:border-brand-500 hover:text-brand-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          >
                            {dict.freeTools.open}
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setActiveEverydayTool(tool.id as EverydayToolId)}
                            className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition hover:border-brand-500 hover:text-brand-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                      className="flex flex-col rounded-2xl border border-slate-200/80 bg-white p-5 transition hover:border-brand-500/40 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
                          <Icon className="h-5 w-5" />
                        </div>
                        <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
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
                          className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition hover:border-brand-500 hover:text-brand-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
            <section className="mx-auto max-w-6xl space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {dict.proTools.title}
                  </h1>
                  {isProPlan && (
                    <p className="mt-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      {dict.proTools.includedInPro}
                    </p>
                  )}
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs sm:text-sm font-semibold font-mono tabular-nums text-amber-600 dark:border-slate-800 dark:bg-slate-900 dark:text-amber-300">
                  <Coins className="h-4 w-4 text-amber-500" />
                  {formatTemplate(dict.proTools.balanceReadout, {
                    credits: credit.toLocaleString(),
                  })}
                </span>
              </div>

              {proAiTools.length === 0 ? (
                <div className="rounded-2xl border border-slate-200/80 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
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
                        className="flex flex-col rounded-2xl border border-slate-200/80 bg-white p-5 transition hover:border-amber-400/60 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
                            <Icon className="h-5 w-5" />
                          </div>
                          <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-amber-600 dark:text-amber-300 tabular-nums">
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
                            className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500/50 disabled:opacity-60"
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
            <section className="mx-auto max-w-3xl space-y-6">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                {dict.settings.title}
              </h1>

              <div className="divide-y divide-slate-200/80 rounded-2xl border border-slate-200/80 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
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
                      className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={savingName}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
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
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-brand-500/50 ${
                      theme === 'dark' ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-700'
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
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-brand-500/50 ${
                      notificationsEnabled ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-700'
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
                    className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-800 transition hover:border-brand-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {dict.settings.languageSwitch}
                  </button>
                </div>
              </div>

              {/* Change Password Form */}
              <form
                onSubmit={handleChangePassword}
                className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-brand-500" />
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
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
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
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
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
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={updatingPassword}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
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
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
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
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0088FF]/40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {dict.signOutModal.cancel}
              </button>
              <button
                type="button"
                disabled={signingOut}
                onClick={handleConfirmSignOut}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-rose-500 disabled:opacity-60"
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
