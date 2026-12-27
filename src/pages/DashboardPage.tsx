import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type TouchEvent as ReactTouchEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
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
import { parseTopUpCheckoutParams } from '@/lib/pricingConfig';
import { getEmailDisplayName } from '@/lib/userAvatar';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import {
  dispatchUserPaymentSubmitted,
  forceUnlockPaymentAlertAudio,
} from '@/lib/paymentSoundAlerts';
import { computeWalletAnalytics } from '@/lib/walletAnalytics';
import {
  computeInteractiveChartLayout,
  resolveNearestChartPointIndex,
} from '@/lib/chartTooltip';
import {
  changeWalletPassword,
  createTopUpPayment,
  fetchUserTelegramNotifications,
  fetchWalletMe,
  fetchWalletTools,
  updateWalletSettings,
  verifySandboxPayment,
  type PaymentMethod,
  type PendingPayment,
  type ServerToolItem,
  type UserNotificationItem,
  type WalletTransaction,
} from '@/lib/walletApi';
import { sortUserNotificationsChronological } from '@/lib/botPaymentChat';
import { subscribePaymentEventsStream } from '@/lib/paymentRealtimeClient';
import { UserPaymentChatBubble } from '@/components/BotPaymentChatMessages';
import EverydayToolDialog, {
  type EverydayToolId,
} from '@/components/everyday-tools/EverydayToolDialog';
import InvoiceModal from '@/components/InvoiceModal';
import {
  applyInvoicePurchaseOverride,
  classifyInvoicePayment,
  loadLocalInvoiceOverrides,
} from '@/lib/invoiceModel';
import KhqrPaymentModal from '@/components/KhqrPaymentModal';
import BankReceivingCard from '@/components/BankReceivingCard';
import UserAvatar from '@/components/UserAvatar';
import { WavingFlagIcon } from '@/components/WavingFlagToggle';
import { TelegramPlaneIcon } from '@/pages/TelegramBotPage';

type DashboardTab = 'topup' | 'account' | 'free' | 'pro' | 'settings';

const VALID_TABS = new Set<DashboardTab>(['topup', 'account', 'free', 'pro', 'settings']);
const TOP_UP_PRESETS = [1, 5, 10, 20] as const;
const PAYMENT_METHOD_CARDS: ReadonlyArray<{
  id: PaymentMethod;
  label: string;
  hintEn: string;
  hintKm: string;
  logoSrc: string;
}> = [
  {
    id: 'ABA Pay',
    label: 'ABA Pay',
    hintEn: 'PayWay App',
    hintKm: 'កម្មវិធី ABA',
    logoSrc: '/assets/aistudio/image_836f35b1.png',
  },
  {
    id: 'KHQR',
    label: 'KHQR',
    hintEn: 'Scan Bakong QR',
    hintKm: 'ស្កេន KHQR',
    logoSrc: '/assets/aistudio/image_e0534ad9.png',
  },
  {
    id: 'Wing',
    label: 'Wing',
    hintEn: 'Wing Bank',
    hintKm: 'ធនាគារ Wing',
    logoSrc: '/assets/aistudio/image_a4c7b7c7.png',
  },
  {
    id: 'Visa',
    label: 'Visa',
    hintEn: 'Credit / Debit Card',
    hintKm: 'កាតធនាគារ',
    logoSrc: '/assets/aistudio/image_2dbcb038.png',
  },
];
const PAGE_SIZE = 50;

function formatUsd(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0;
  return `$${safe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function MiniSparkline({
  values,
  labels,
  stroke,
  formatValue,
  secondaryValues,
  secondaryStroke,
  secondaryLabelPrefix,
}: {
  values: number[];
  labels?: string[];
  stroke: string;
  formatValue?: (val: number) => string;
  secondaryValues?: number[];
  secondaryStroke?: string;
  secondaryLabelPrefix?: string;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const layout = useMemo(
    () =>
      computeInteractiveChartLayout({
        values,
        secondaryValues,
        labels,
        width: 220,
        height: 44,
        baseY: 36,
        topY: 7,
        padX: 6,
      }),
    [values, secondaryValues, labels]
  );

  const handlePointer = (clientX: number, rect: DOMRect) => {
    if (rect.width <= 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    setHoveredIdx(resolveNearestChartPointIndex(layout.points, ratio, layout.width));
  };

  const activePoint = hoveredIdx !== null ? layout.points[hoveredIdx] ?? null : null;
  const lastPoint = layout.points[layout.points.length - 1] ?? null;

  return (
    <div
      data-testid="interactive-sparkline"
      className="relative mt-4 select-none"
      onMouseLeave={() => setHoveredIdx(null)}
    >
      {activePoint && (
        <div
          data-testid="chart-hover-tooltip"
          style={{ left: `${Math.min(82, Math.max(18, (activePoint.x / layout.width) * 100))}%` }}
          className="pointer-events-none absolute -top-7 z-20 -translate-x-1/2 whitespace-nowrap rounded-md border border-slate-200/90 bg-slate-900 px-2 py-0.5 text-[11px] font-mono font-semibold text-white shadow-md dark:border-white/15 dark:bg-white dark:text-slate-950"
        >
          {activePoint.label} · {formatValue ? formatValue(activePoint.value) : activePoint.value.toLocaleString()}
          {typeof activePoint.secondaryValue === 'number' && secondaryLabelPrefix
            ? ` (${secondaryLabelPrefix}+${activePoint.secondaryValue.toLocaleString()})`
            : ''}
        </div>
      )}

      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        onMouseMove={(e: ReactMouseEvent<SVGSVGElement>) =>
          handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())
        }
        onTouchStart={(e: ReactTouchEvent<SVGSVGElement>) => {
          const touch = e.touches[0];
          if (touch) handlePointer(touch.clientX, e.currentTarget.getBoundingClientRect());
        }}
        onTouchMove={(e: ReactTouchEvent<SVGSVGElement>) => {
          const touch = e.touches[0];
          if (touch) handlePointer(touch.clientX, e.currentTarget.getBoundingClientRect());
        }}
        className="h-10 w-full cursor-crosshair overflow-visible"
        role="img"
        aria-label="Interactive credit sparkline"
      >
        <line
          x1={0}
          y1={layout.baseY}
          x2={layout.width}
          y2={layout.baseY}
          stroke="currentColor"
          strokeWidth="0.75"
          className="text-slate-200/80 dark:text-white/[0.08]"
        />
        {layout.areaPath && (
          <path d={layout.areaPath} fill={stroke} fillOpacity="0.10" />
        )}
        {layout.secondaryPath && secondaryStroke && (
          <path
            d={layout.secondaryPath}
            fill="none"
            stroke={secondaryStroke}
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeOpacity="0.88"
          />
        )}
        <path
          d={layout.primaryPath}
          fill="none"
          stroke={stroke}
          strokeWidth="1.9"
          strokeLinecap="round"
        />

        {layout.hasData &&
          layout.points.map((pt, idx) =>
            pt.value > 0 || (pt.secondaryValue ?? 0) > 0 ? (
              <circle
                key={idx}
                cx={pt.x}
                cy={pt.y}
                r={hoveredIdx === idx ? 4 : 2.3}
                fill={stroke}
                fillOpacity={hoveredIdx === idx ? 1 : 0.8}
              />
            ) : null
          )}

        {layout.hasData && lastPoint && hoveredIdx === null && (
          <>
            {typeof lastPoint.secondaryY === 'number' && secondaryStroke && (
              <circle
                cx={lastPoint.x}
                cy={lastPoint.secondaryY}
                r="2.8"
                stroke={secondaryStroke}
                strokeWidth="1.6"
                className="fill-white dark:fill-[#1E1E1E]"
              />
            )}
            <circle
              cx={lastPoint.x}
              cy={lastPoint.y}
              r="3.3"
              stroke={stroke}
              strokeWidth="1.8"
              className="fill-white dark:fill-[#1E1E1E]"
            />
          </>
        )}

        {activePoint && (
          <>
            <line
              x1={activePoint.x}
              y1={3}
              x2={activePoint.x}
              y2={layout.baseY}
              stroke={stroke}
              strokeWidth="1"
              strokeDasharray="2 2"
              strokeOpacity="0.8"
            />
            <circle cx={activePoint.x} cy={activePoint.y} r="6.2" fill={stroke} fillOpacity="0.2" />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r="3.5"
              stroke={stroke}
              strokeWidth="2"
              className="fill-white dark:fill-[#1E1E1E]"
            />
          </>
        )}
      </svg>
    </div>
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

  const rawTabParam = searchParams.get('tab');
  const tabParam = rawTabParam as DashboardTab | null;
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
  const [creditPerUsd, setCreditPerUsd] = useState(20);
  const [walletPlan, setWalletPlan] = useState<'free' | 'pro' | null>(null);
  const [walletProExpiresAt, setWalletProExpiresAt] = useState<string | null>(null);
  const [creditExpiresAt, setCreditExpiresAt] = useState<string | null>(null);
  const [creditsExpired, setCreditsExpired] = useState(false);
  const [expiredCreditAmount, setExpiredCreditAmount] = useState(0);
  const [defaultCreditExpiryDays, setDefaultCreditExpiryDays] = useState(30);
  const [invoiceOverridesVersion, setInvoiceOverridesVersion] = useState(0);
  const [sandboxAvailable, setSandboxAvailable] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [totalTransactions, setTotalTransactions] = useState(0);
  const [txPage, setTxPage] = useState(1);
  const [txTotalPages, setTxTotalPages] = useState(1);
  const [pendingPayments, setPendingPayments] = useState<PendingPayment[]>([]);
  const [unreadBotNotifs, setUnreadBotNotifs] = useState(0);
  const [accountBotMessages, setAccountBotMessages] = useState<UserNotificationItem[]>([]);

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
        setBalanceUsd(Number(data.balance ?? data.user?.balance ?? 0) || 0);
        setCredit(Number(data.credit ?? data.user?.credit ?? 0) || 0);
        setCreditPerUsd(Number(data.creditPerUsd ?? 20) || 20);
        setWalletPlan(
          data.user?.plan === 'pro' || data.user?.plan === 'free' ? data.user.plan : null
        );
        setWalletProExpiresAt(data.user?.proExpiresAt ?? null);
        setCreditExpiresAt(data.creditExpiresAt ?? data.user?.creditExpiresAt ?? null);
        setCreditsExpired(Boolean(data.creditsExpired ?? data.user?.creditsExpired));
        setExpiredCreditAmount(Number(data.expiredCreditAmount ?? data.user?.expiredCreditAmount ?? 0) || 0);
        if (typeof data.defaultCreditExpiryDays === 'number' && Number.isFinite(data.defaultCreditExpiryDays)) {
          setDefaultCreditExpiryDays(Math.max(0, Math.round(data.defaultCreditExpiryDays)));
        }
        setSandboxAvailable(Boolean(data.sandboxAvailable));
        setTransactions(Array.isArray(data.transactions) ? data.transactions : []);
        setTotalTransactions(Number(data.totalTransactions ?? 0) || 0);
        setTxPage(Number(data.pagination?.page ?? 1) || 1);
        setTxTotalPages(Number(data.pagination?.totalPages ?? 1) || 1);
        setPendingPayments(Array.isArray(data.pendingPayments) ? data.pendingPayments : []);
        if (typeof data.unreadNotificationsCount === 'number') {
          setUnreadBotNotifs(Math.max(0, data.unreadNotificationsCount));
        }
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
    if (!session?.access_token) return;
    const handleWalletUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<{ credit?: number; balance?: number } | undefined>).detail;
      if (detail && typeof detail.credit === 'number') {
        setCredit(detail.credit);
      }
      if (detail && typeof detail.balance === 'number') {
        setBalanceUsd(detail.balance);
      }
      void loadWallet(1);
    };
    window.addEventListener('edu-wallet-updated', handleWalletUpdated);
    return () => window.removeEventListener('edu-wallet-updated', handleWalletUpdated);
  }, [session?.access_token, loadWallet]);

  useEffect(() => {
    const token = session?.access_token;
    if (!token) return;
    return subscribePaymentEventsStream({
      accessToken: token,
      onEvent: (evt) => {
        if (evt.type === 'wallet_updated') {
          if (typeof evt.credit === 'number') setCredit(evt.credit);
          if (typeof evt.balance === 'number') setBalanceUsd(evt.balance);
          if (typeof evt.creditPerUsd === 'number' && evt.creditPerUsd > 0) {
            setCreditPerUsd(evt.creditPerUsd);
          }
          void loadWallet(1);
          void refreshProfile();
        } else if (evt.type === 'payments_updated') {
          void loadWallet(1);
          if (userId) {
            void supabase
              .from('purchases')
              .select('*')
              .eq('user_id', userId)
              .order('created_at', { ascending: false })
              .then(({ data }) => {
                if (data) setPurchases(data as Purchase[]);
              });
          }
        } else if (evt.type === 'system_settings_updated') {
          if (typeof evt.creditPerUsd === 'number' && evt.creditPerUsd > 0) {
            setCreditPerUsd(evt.creditPerUsd);
          }
          if (typeof evt.defaultCreditExpiryDays === 'number' && evt.defaultCreditExpiryDays >= 0) {
            setDefaultCreditExpiryDays(Math.round(evt.defaultCreditExpiryDays));
          }
          window.dispatchEvent(new Event('edu-tool-settings-updated'));
          void loadWallet(1);
        } else if (evt.type === 'user_deleted' && userId && evt.userId === userId) {
          void signOut();
        }
      },
    });
  }, [session?.access_token, userId, loadWallet, refreshProfile, signOut]);

  useEffect(() => {
    if (!session?.access_token) {
      setUnreadBotNotifs(0);
      setAccountBotMessages([]);
      return;
    }
    const syncNotifCount = async () => {
      try {
        const res = await fetchUserTelegramNotifications(authHeaders);
        setUnreadBotNotifs(Math.max(0, res.unreadCount ?? 0));
        setAccountBotMessages(Array.isArray(res.notifications) ? res.notifications : []);
      } catch {
        // Keep current count silently
      }
    };
    void syncNotifCount();
    const onNotifsUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<{ unreadCount?: number } | undefined>).detail;
      if (detail && typeof detail.unreadCount === 'number') {
        setUnreadBotNotifs(Math.max(0, detail.unreadCount));
      }
      void syncNotifCount();
    };
    window.addEventListener('edu:user-notifications-updated', onNotifsUpdated);
    return () => window.removeEventListener('edu:user-notifications-updated', onNotifsUpdated);
  }, [session?.access_token, authHeaders]);

  useEffect(() => {
    let active = true;
    const loadServerTools = () => {
      fetchWalletTools()
        .then((res) => {
          if (!active) return;
          setServerTools(res.tools);
          if (res.creditPerUsd) setCreditPerUsd(res.creditPerUsd);
          if (typeof res.defaultCreditExpiryDays === 'number' && Number.isFinite(res.defaultCreditExpiryDays)) {
            setDefaultCreditExpiryDays(Math.max(0, Math.round(res.defaultCreditExpiryDays)));
          }
        })
        .catch(() => {
          // Catalog stays empty gracefully
        });
    };
    loadServerTools();
    const handleInvoiceOverridesUpdated = () => setInvoiceOverridesVersion((v) => v + 1);
    window.addEventListener('edu-tool-settings-updated', loadServerTools);
    window.addEventListener('edu-site-content-updated', loadServerTools);
    window.addEventListener('edu-invoice-overrides-updated', handleInvoiceOverridesUpdated);
    return () => {
      active = false;
      window.removeEventListener('edu-tool-settings-updated', loadServerTools);
      window.removeEventListener('edu-site-content-updated', loadServerTools);
      window.removeEventListener('edu-invoice-overrides-updated', handleInvoiceOverridesUpdated);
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
      <div className="flex min-h-screen items-center justify-center bg-transparent">
        <Loader2 className="h-8 w-8 animate-spin text-brand-600" />
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  if (rawTabParam === 'analytics') {
    return <Navigate to="/analytics" replace />;
  }

  const isAdmin = isAdminRole(profile?.role);
  const isTeacher = isTeacherOrAdmin(profile?.role);
  const resolvedPlan = walletPlan ?? profile?.plan ?? 'free';
  const resolvedExpiry = walletProExpiresAt ?? profile?.pro_expires_at ?? null;
  const resolvedExpiryMs = resolvedExpiry ? Date.parse(resolvedExpiry) : NaN;
  const isPlanExpired = resolvedPlan === 'pro' && Number.isFinite(resolvedExpiryMs) && resolvedExpiryMs <= Date.now();
  const isProPlan = (resolvedPlan === 'pro' && !isPlanExpired) || isAdmin;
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
    void forceUnlockPaymentAlertAudio();
    if (!Number.isFinite(effectiveTopUpAmount) || effectiveTopUpAmount < 0.01 || effectiveTopUpAmount > 10_000) {
      showToast({ title: dict.topup.invalidAmount, variant: 'error' });
      return;
    }
    setCreatingPayment(true);
    try {
      const matchingProBillingCycle =
        checkoutIntent.billingCycle &&
        checkoutIntent.amountUsd !== null &&
        Math.abs(effectiveTopUpAmount - checkoutIntent.amountUsd) < 0.01
          ? checkoutIntent.billingCycle
          : undefined;
      const res = await createTopUpPayment(authHeaders, {
        amountUsd: effectiveTopUpAmount,
        method: paymentMethod,
        ...(matchingProBillingCycle ? { billingCycle: matchingProBillingCycle } : {}),
      });
      setLatestPendingPayment(res.payment);
      setActiveKhqrPayment(res.payment);
      setSandboxAvailable(res.sandboxAvailable);
      setBalanceUsd(res.balance);
      setCredit(res.credit);
      setPendingPayments((prev) => [res.payment, ...prev].slice(0, 5));
      dispatchUserPaymentSubmitted(res.payment.tran_id || res.payment.uniquePaymentId);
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

  function handleUseProTool(tool: ServerToolItem) {
    // Navigating to or previewing a Pro tool never deducts credits;
    // credits are deducted on the server only after AI generates an output.
    navigate(tool.route || `/tools/${tool.slug}`);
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
      id: string;
      tab?: DashboardTab;
      to?: string;
      label: string;
      icon: LucideIcon;
      iconClassName?: string;
    }>;
  }> = [
    {
      groupLabel: isKm ? 'គណនី & ការទូទាត់' : 'Billing & Usage',
      items: [
        { id: 'account', tab: 'account', label: dict.nav.account, icon: User },
        {
          id: 'analytics',
          to: '/analytics',
          label: isKm ? 'វិភាគទិន្នន័យ (Analysis)' : 'Analytics',
          icon: BarChart3,
          iconClassName: 'text-[#0088FF]',
        },
        { id: 'topup', tab: 'topup', label: dict.nav.topup, icon: CreditCard },
      ],
    },
    {
      groupLabel: isKm ? 'ឧបករណ៍សិក្សា' : 'Workspace Tools',
      items: [
        { id: 'free', tab: 'free', label: dict.nav.freeTools, icon: Gift },
        { id: 'pro', tab: 'pro', label: dict.nav.proTools, icon: Star },
      ],
    },
    {
      groupLabel: isKm ? 'ប្រព័ន្ធ' : 'System',
      items: [
        {
          id: 'telegram-bot',
          to: '/telegram-bot',
          label: 'Telegram Bot',
          icon: TelegramPlaneIcon as unknown as LucideIcon,
          iconClassName: 'text-[#229ED9]',
        },
        { id: 'settings', tab: 'settings', label: dict.nav.settings, icon: Settings },
      ],
    },
  ];

  const renderSidebarLinks = () => (
    <div className="flex h-full flex-col">
      <nav aria-label={dict.brand} className="space-y-5 px-3 py-5">
        {navGroups.map((group) => (
          <div key={group.groupLabel}>
            <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500/90 dark:text-slate-400/80">
              {group.groupLabel}
            </p>
            <div className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                if (item.to) {
                  return (
                    <Link
                      key={item.id}
                      to={item.to}
                      data-testid={item.id === 'telegram-bot' ? 'dashboard-sidebar-telegram-btn' : undefined}
                      onClick={() => setMobileDrawerOpen(false)}
                      className="group flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-slate-700 transition-all duration-150 ease-out hover:translate-x-1 hover:bg-white hover:text-[#0066CC] hover:shadow-sm active:scale-[0.98] dark:text-slate-300 dark:hover:bg-[#263246] dark:hover:text-white"
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 transition-transform duration-150 group-hover:scale-110 ${item.iconClassName ?? 'text-[#0088FF]'}`}
                      />
                      <span className="truncate flex-1">{item.label}</span>
                      {item.id === 'telegram-bot' && unreadBotNotifs > 0 && (
                        <span
                          data-testid="dashboard-telegram-unread-badge"
                          className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white tabular-nums"
                        >
                          {unreadBotNotifs > 99 ? '99+' : unreadBotNotifs}
                        </span>
                      )}
                    </Link>
                  );
                }
                const targetTab = item.tab!;
                const active = activeTab === targetTab;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(targetTab)}
                    aria-current={active ? 'page' : undefined}
                    className={`group flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13px] font-medium transition-all duration-150 ease-out active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0088FF]/40 ${
                      active
                        ? 'bg-white text-[#0066CC] font-semibold shadow-sm ring-1 ring-slate-200/80 dark:bg-[#273549] dark:text-white dark:ring-[#3B82F6]/35'
                        : 'text-slate-700 hover:translate-x-1 hover:bg-white/90 hover:text-slate-950 hover:shadow-sm dark:text-slate-300 dark:hover:bg-[#263246] dark:hover:text-white'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`h-4 w-4 shrink-0 transition-transform duration-150 group-hover:scale-110 ${
                          active
                            ? 'text-[#0088FF] dark:text-sky-400'
                            : 'text-slate-500 group-hover:text-[#0088FF] dark:text-slate-400 dark:group-hover:text-sky-300'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {active && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#0088FF] dark:bg-sky-400" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="mt-auto space-y-1 border-t border-slate-200/90 px-3 py-4 dark:border-slate-800/80">
        {isTeacher && (
          <Link
            to="/teacher"
            onClick={() => setMobileDrawerOpen(false)}
            className="group flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-slate-700 transition-all duration-150 hover:translate-x-1 hover:bg-white hover:text-slate-950 hover:shadow-sm active:scale-[0.98] dark:text-slate-300 dark:hover:bg-[#263246] dark:hover:text-white"
          >
            <GraduationCap className="h-4 w-4 shrink-0 text-brand-500 transition-transform duration-150 group-hover:scale-110" />
            <span className="truncate">{dict.nav.teacherPortal}</span>
          </Link>
        )}
        {isAdmin && (
          <Link
            to="/admin"
            onClick={() => setMobileDrawerOpen(false)}
            className="group flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-slate-700 transition-all duration-150 hover:translate-x-1 hover:bg-white hover:text-slate-950 hover:shadow-sm active:scale-[0.98] dark:text-slate-300 dark:hover:bg-[#263246] dark:hover:text-white"
          >
            <Shield className="h-4 w-4 shrink-0 text-emerald-500 transition-transform duration-150 group-hover:scale-110" />
            <span className="truncate">{dict.nav.adminPanel}</span>
          </Link>
        )}
        <button
          type="button"
          onClick={handleToggleTheme}
          className="group flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-slate-700 transition-all duration-150 hover:translate-x-1 hover:bg-white hover:text-slate-950 hover:shadow-sm active:scale-[0.98] dark:text-slate-300 dark:hover:bg-[#263246] dark:hover:text-white"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="h-4 w-4 shrink-0 text-amber-400 transition-transform duration-150 group-hover:scale-110" />
              <span className="truncate">{isKm ? 'ស្បែកភ្លឺ' : 'Light Mode'}</span>
            </>
          ) : (
            <>
              <Moon className="h-4 w-4 shrink-0 text-slate-500 transition-transform duration-150 group-hover:scale-110" />
              <span className="truncate">{isKm ? 'ស្បែកងងឹត' : 'Dark Mode'}</span>
            </>
          )}
        </button>
        <Link
          to="/"
          onClick={() => setMobileDrawerOpen(false)}
          className="group flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-slate-700 transition-all duration-150 hover:translate-x-1 hover:bg-white hover:text-slate-950 hover:shadow-sm active:scale-[0.98] dark:text-slate-300 dark:hover:bg-[#263246] dark:hover:text-white"
        >
          <Home className="h-4 w-4 shrink-0 text-slate-500 transition-transform duration-150 group-hover:scale-110 dark:text-slate-400" />
          <span className="truncate">{dict.nav.backHome}</span>
        </Link>
        <button
          type="button"
          data-testid="dashboard-sidebar-signout-btn"
          onClick={() => {
            setMobileDrawerOpen(false);
            setSignOutModalOpen(true);
          }}
          className="group flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-semibold text-rose-600 transition-all duration-150 hover:translate-x-1 hover:bg-rose-50 active:scale-[0.98] dark:text-rose-400 dark:hover:bg-rose-500/15"
        >
          <LogOut className="h-4 w-4 shrink-0 transition-transform duration-150 group-hover:scale-110" />
          <span className="truncate">{dict.header.signOut}</span>
        </button>
      </div>
    </div>
  );

  const activePendingList = latestPendingPayment
    ? [
        latestPendingPayment,
        ...pendingPayments.filter((p) => p.uniquePaymentId !== latestPendingPayment.uniquePaymentId),
      ]
    : pendingPayments;

  const chartPoints = walletAnalytics.points;
  const sparkDateLabels = chartPoints.map((pt) => pt.dateLabel);
  const sparkBalanceValues = chartPoints.map((pt) => Math.max(0, pt.runningNet));
  const sparkAddedValues = chartPoints.map((pt) => pt.added);
  const sparkTxActivityValues = chartPoints.map((pt) => pt.added + pt.spent);

  const creditGoal = credit > 200 ? Math.ceil(credit / 200) * 200 : 200;
  const creditBarPercent = Math.min(100, Math.round((Math.max(0, credit) / creditGoal) * 100));
  const usdGoal = balanceUsd > 10 ? Math.ceil(balanceUsd / 10) * 10 : 10;
  const usdBarPercent = Math.min(100, Math.round((Math.max(0, balanceUsd) / usdGoal) * 100));

  const subTabs: Array<{ id: DashboardTab; label: string }> = [
    { id: 'account', label: isKm ? 'ទិដ្ឋភាពទូទៅ' : 'Overview' },
    { id: 'topup', label: dict.nav.topup },
    { id: 'pro', label: dict.nav.proTools },
    { id: 'free', label: dict.nav.freeTools },
    { id: 'settings', label: dict.nav.settings },
  ];

  const activeTabHeading =
    activeTab === 'account'
      ? dict.account.title
      : activeTab === 'topup'
        ? dict.topup.title
        : activeTab === 'pro'
          ? dict.proTools.title
          : activeTab === 'free'
            ? dict.freeTools.title
            : dict.settings.title;

  const scrollToHistory = () => {
    const el = document.getElementById('credit-history-section');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="min-h-screen bg-transparent font-sans text-slate-900 dark:text-zinc-100">
      {/* Minimal Clean Top Header: Logo + Brand, Plain Flag Toggle, Own Account */}
      <header
        data-testid="dashboard-top-header"
        className="sticky top-0 z-40 pwa-safe-top border-b border-slate-200/80 bg-white dark:bg-[#040711] md:bg-white/85 md:dark:bg-[#040711]/80 md:backdrop-blur-xl dark:border-white/[0.08]"
      >
        <div className="flex h-14 md:h-16 w-full items-center justify-between gap-2 sm:gap-4 px-3 sm:px-6">
          <div className="flex min-w-0 shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label={dict.nav.menu}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-700 transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0088FF]/40 min-[760px]:hidden dark:text-zinc-200 dark:hover:bg-white/[0.06]"
            >
              <Menu className="h-5 w-5" />
            </button>
            <Link to="/" className="flex items-center gap-2 sm:gap-2.5 font-extrabold whitespace-nowrap shrink-0 min-w-0">
              <img
                src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
                alt={lang === 'km' ? 'និមិត្តសញ្ញា EDU' : 'EDU Logo'}
                className="w-10 h-10 md:w-11 md:h-11 shrink-0 object-contain"
              />
              <span className="text-brand-600 dark:text-brand-400 tracking-tight text-base sm:text-lg">
                EDU
              </span>
            </Link>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {/* Plain Waving Flag Language Toggle (no box/panel border) */}
            <button
              type="button"
              data-testid="dashboard-lang-flag-btn"
              onClick={handleToggleLanguage}
              aria-label={dict.header.toggleLanguage}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-transparent px-2 text-xs font-bold tracking-wide text-slate-700 transition hover:bg-slate-100/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0088FF]/40 dark:text-zinc-200 dark:hover:bg-white/[0.06]"
            >
              <WavingFlagIcon lang={lang} />
              <span>{lang === 'km' ? 'KH' : 'EN'}</span>
            </button>

            {/* Own Account Trigger */}
            <button
              type="button"
              data-testid="dashboard-header-account-btn"
              onClick={() => setActiveTab('account')}
              className="inline-flex items-center gap-1.5 sm:gap-2 rounded-lg px-1.5 sm:px-2 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0088FF]/40 dark:text-zinc-200 dark:hover:bg-white/[0.06]"
            >
              <UserAvatar
                email={userEmail || null}
                fullName={displayedName}
                profileAvatarUrl={profile?.avatar_url}
                userMetadata={userMetadata}
                size="xs"
              />
              <span className="max-w-[92px] sm:max-w-[120px] truncate">{displayedName}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Layout: Independent Left Sidebar (flush left edge) & Right Content Viewport on Desktop/iPad */}
      <div className="flex w-full min-h-[calc(100vh-3.5rem)] min-[760px]:h-[calc(100vh-4rem)] min-[760px]:overflow-hidden">
        {/* Desktop Sidebar (>= 760px) — Calm Slate Surface distinct from main canvas */}
        <aside
          data-testid="dashboard-desktop-sidebar"
          className="hidden w-60 shrink-0 border-r border-slate-200/90 bg-slate-100/90 min-[760px]:block min-[760px]:h-full overflow-y-auto dark:border-slate-800/90 dark:bg-[#1B2230]"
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
            <aside className="fixed inset-y-0 left-0 flex w-72 max-w-[82vw] flex-col pwa-safe-top border-r border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#040711]">
              <div className="flex h-14 items-center justify-between border-b border-slate-200 px-3 dark:border-white/[0.08]">
                <Link
                  to="/"
                  onClick={() => setMobileDrawerOpen(false)}
                  className="flex items-center gap-2 font-extrabold"
                >
                  <img
                    src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
                    alt={lang === 'km' ? 'និមិត្តសញ្ញា EDU' : 'EDU Logo'}
                    className="h-10 w-10 shrink-0 object-contain"
                  />
                  <span className="text-brand-600 dark:text-brand-400 tracking-tight text-base">
                    EDU
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(false)}
                  aria-label={dict.nav.closeMenu}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-white/[0.06]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto bg-slate-50/70 dark:bg-[#1B2230]">{renderSidebarLinks()}</div>
            </aside>
          </div>
        )}

        {/* Content Area (independent scroll on desktop; extra bottom padding on mobile so BottomNav never overlaps) */}
        <main
          data-testid="dashboard-main-pane"
          className="min-w-0 flex-1 min-[760px]:h-full min-[760px]:overflow-y-auto px-4 pt-6 pb-24 sm:px-6 lg:px-10 min-[760px]:pb-12"
        >
          {/* Console Section Header + Clean Horizontal Underline Sub-Tabs */}
          <div className="mx-auto max-w-5xl mb-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
                {activeTabHeading}
              </h1>
              <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                <span>
                  {formatUsd(balanceUsd)} · {credit.toLocaleString()} {dict.header.creditUnit}
                </span>
              </div>
            </div>

            <nav
              aria-label={isKm ? 'ផ្នែកផ្ទាំងគ្រប់គ្រង' : 'Dashboard sections'}
              data-testid="dashboard-subtab-bar"
              className="mt-4 flex items-center gap-5 overflow-x-auto border-b border-slate-200/80 dark:border-white/[0.08]"
            >
              {subTabs.map((subTab) => {
                const isActive = activeTab === subTab.id;
                return (
                  <button
                    key={subTab.id}
                    type="button"
                    onClick={() => setActiveTab(subTab.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`whitespace-nowrap pb-2.5 text-xs sm:text-[13px] font-medium transition border-b-2 -mb-px focus:outline-none ${
                      isActive
                        ? 'border-slate-900 text-slate-900 font-semibold dark:border-white dark:text-white'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                    }`}
                  >
                    {subTab.label}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* 1. TOP UP CREDIT */}
          {activeTab === 'topup' && (
            <section className="mx-auto max-w-5xl space-y-6">
              <p className="text-sm text-slate-500 dark:text-zinc-400">
                {dict.topup.subtitle}
              </p>

              {checkoutIntent.amountUsd !== null && (
                <div
                  data-testid="dashboard-selected-plan-banner"
                  className="rounded-xl border border-brand-200 dark:border-brand-800/70 bg-brand-50/70 dark:bg-brand-950/35 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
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
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-white dark:bg-[#262626] border border-brand-200 dark:border-white/[0.1] px-2.5 py-1 text-xs font-bold text-brand-700 dark:text-brand-300 tabular-nums">
                    <QrCode className="w-3.5 h-3.5" />
                    Pay QR
                  </span>
                </div>
              )}

              <form
                onSubmit={handleCreatePayment}
                className="rounded-xl border border-slate-200/80 bg-white p-5 dark:border-white/[0.08] dark:bg-[#1E1E1E] sm:p-6"
              >
                <div className="space-y-5">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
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
                            className={`rounded-xl px-4 py-2.5 text-sm font-bold font-mono tabular-nums transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0088FF]/40 ${
                              isSelected
                                ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-950'
                                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 dark:border-white/[0.08] dark:bg-[#171717] dark:text-zinc-200 dark:hover:border-white/20'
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
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-mono tabular-nums text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-white/[0.08] dark:bg-[#171717] dark:text-white"
                      />
                      {effectiveTopUpAmount > 0 && effectiveTopUpAmount < 1 && (
                        <p className="mt-2 rounded-lg border border-amber-400/35 bg-amber-50 px-3 py-1.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                          {dict.topup.modalSubDollarWarning}
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                      {dict.topup.paymentMethod}
                    </p>
                    <div
                      data-testid="payment-method-grid"
                      className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4"
                    >
                      {PAYMENT_METHOD_CARDS.map((card) => {
                        const active = paymentMethod === card.id;
                        return (
                          <button
                            key={card.id}
                            type="button"
                            data-testid={`payment-method-${card.id.toLowerCase().replace(/\s+/g, '-')}`}
                            aria-pressed={active}
                            onClick={() => setPaymentMethod(card.id)}
                            className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0088FF]/50 border ${
                              active
                                ? 'border-[#0088FF] bg-[#0088FF]/10 text-slate-900 ring-1 ring-[#0088FF]/40 dark:bg-[#0088FF]/15 dark:text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 dark:border-white/[0.08] dark:bg-[#171717] dark:text-zinc-200 dark:hover:border-white/20'
                            }`}
                          >
                            <img
                              src={card.logoSrc}
                              alt={`${card.label} logo`}
                              referrerPolicy="no-referrer"
                              className="h-8 w-8 rounded-lg object-cover shrink-0 bg-white ring-1 ring-black/10 dark:ring-white/10"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs sm:text-sm font-bold leading-tight truncate">
                                {card.label}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                                {isKm ? card.hintKm : card.hintEn}
                              </div>
                            </div>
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
                      className="rounded-xl border border-amber-400/40 bg-white p-5 dark:bg-[#1E1E1E]"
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

          {/* 2. ACCOUNT & ANALYTICS (Calm OpenAI Console Layout) */}
          {activeTab === 'account' && (
            <section className="mx-auto max-w-5xl space-y-7">
              {/* Unboxed Hero Balance Summary */}
              <div data-testid="account-hero-summary" className="space-y-4">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600 dark:text-zinc-300">
                  {isProPlan && <Crown className="h-3.5 w-3.5 text-emerald-500" />}
                  <span>
                    {isProPlan
                      ? dict.account.proBadge
                      : isKm
                        ? 'គម្រោងឥតគិតថ្លៃ'
                        : 'Free plan'}
                  </span>
                  <span className="text-slate-300 dark:text-zinc-600">·</span>
                  <span className="text-slate-500 dark:text-zinc-400">
                    {isKm ? 'គណនី៖ ' : 'Account: '}
                    {displayedName}
                  </span>
                </div>

                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                      {dict.account.balance} & {dict.account.credit}
                    </p>
                    <div className="mt-1 flex flex-wrap items-baseline gap-3">
                      <span className="text-3xl sm:text-4xl font-semibold tracking-tight font-mono tabular-nums text-slate-900 dark:text-white">
                        {walletLoading ? '—' : formatUsd(balanceUsd)}
                      </span>
                      <span className="text-sm font-medium font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                        · {walletLoading ? '—' : credit.toLocaleString()} {dict.header.creditUnit}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={scrollToHistory}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-white/[0.12] dark:bg-[#1E1E1E] dark:text-zinc-200 dark:hover:bg-[#262626]"
                  >
                    <span>{dict.account.historyTitle}</span>
                  </button>
                </div>

                {/* Subtle Rate & Status Strip */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-xs dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                  <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-zinc-300">
                    <span className="inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                    <span className="font-medium">
                      {formatTemplate(dict.topup.rateNote, { rate: creditPerUsd })}
                    </span>
                    {userEmail && (
                      <span className="hidden sm:inline text-slate-400 dark:text-zinc-500">
                        · {userEmail}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                    {isProPlan ? dict.account.proBadge : isKm ? 'គម្រោងឥតគិតថ្លៃ' : 'Free plan'}
                  </span>
                </div>

                {/* Credit Expiry Policy Note */}
                {(() => {
                  const expMs = creditExpiresAt ? Date.parse(creditExpiresAt) : NaN;
                  const hasValidExp = Number.isFinite(expMs);
                  const formattedExpDate = hasValidExp ? new Date(expMs).toISOString().slice(0, 10) : null;
                  const daysLeft = hasValidExp ? Math.max(0, Math.ceil((expMs - Date.now()) / 86_400_000)) : null;

                  if (creditsExpired) {
                    return (
                      <div
                        data-testid="credit-expiry-note"
                        className="flex items-start gap-2.5 rounded-xl border border-rose-200/90 bg-rose-50/80 px-4 py-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500 dark:text-rose-400" />
                        <div className="space-y-0.5">
                          <p className="font-semibold">
                            {isKm
                              ? `Credit ដែលនៅសល់បានផុតកំណត់${formattedExpDate ? ` ថ្ងៃ ${formattedExpDate}` : ''}${expiredCreditAmount > 0 ? ` (${expiredCreditAmount.toLocaleString('en-US')} CR)` : ''}`
                              : `Unused credits expired${formattedExpDate ? ` on ${formattedExpDate}` : ''}${expiredCreditAmount > 0 ? ` (${expiredCreditAmount.toLocaleString('en-US')} CR)` : ''}`}
                          </p>
                          <p className="text-[11px] opacity-90">
                            {isKm
                              ? 'សូមបញ្ចូល Credit បន្ថែមដើម្បីបន្តប្រើប្រាស់ Tool Pro។ Credit ថ្មីនឹងមានសុពលភាពតាមកំណត់របស់ Admin។'
                              : 'Top up credits to continue using Pro tools. Newly added credits follow the Admin validity period.'}
                          </p>
                        </div>
                      </div>
                    );
                  }

                  if (hasValidExp && formattedExpDate && daysLeft !== null) {
                    const expiringSoon = daysLeft <= 7;
                    return (
                      <div
                        data-testid="credit-expiry-note"
                        className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs ${
                          expiringSoon
                            ? 'border-amber-200/90 bg-amber-50/80 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200'
                            : 'border-slate-200/80 bg-slate-50/80 text-slate-700 dark:border-white/[0.08] dark:bg-[#1E1E1E] dark:text-zinc-300'
                        }`}
                      >
                        <Clock
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            expiringSoon ? 'text-amber-500 dark:text-amber-400' : 'text-slate-400 dark:text-zinc-400'
                          }`}
                        />
                        <div className="space-y-0.5">
                          <p className="font-semibold">
                            {isKm
                              ? `សុពលភាព Credit៖ ផុតកំណត់ថ្ងៃ ${formattedExpDate} (នៅសល់ ${daysLeft} ថ្ងៃ)`
                              : `Credit validity: expires ${formattedExpDate} (${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left)`}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                            {isKm
                              ? 'ចំណាំ៖ ទោះនៅសល់ Credit ក៏ដោយ វានឹងផុតកំណត់ដោយស្វ័យប្រវត្តិតាមកាលបរិច្ឆេទខាងលើ។ បើប្រើអស់មុនថ្ងៃផុតកំណត់ គឺអស់តាមការប្រើប្រាស់ជាក់ស្ដែង។'
                              : 'Note: Remaining unused credits expire automatically on the date above. If you use them faster, they run out normally before expiry.'}
                          </p>
                        </div>
                      </div>
                    );
                  }

                  if (defaultCreditExpiryDays === 0) {
                    return (
                      <div
                        data-testid="credit-expiry-note"
                        className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-2.5 text-[11px] text-slate-600 dark:border-white/[0.08] dark:bg-[#1E1E1E] dark:text-zinc-400"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        <span>
                          {isKm
                            ? 'ចំណាំ៖ Credit របស់អ្នកមិនមានថ្ងៃផុតកំណត់ទេ (ប្រើបានរហូតដល់អស់)។'
                            : 'Note: Your credits do not expire (valid until fully used).'}
                        </span>
                      </div>
                    );
                  }

                  return (
                    <div
                      data-testid="credit-expiry-note"
                      className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-2.5 text-[11px] text-slate-600 dark:border-white/[0.08] dark:bg-[#1E1E1E] dark:text-zinc-400"
                    >
                      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-zinc-500" />
                      <span>
                        {isKm
                          ? `ចំណាំ៖ Credit មានសុពលភាព ${defaultCreditExpiryDays} ថ្ងៃតាមការកំណត់របស់ Admin។ ទោះនៅសល់ក៏ផុតកំណត់ពេលដល់ថ្ងៃកំណត់ ឬអស់មុនបើប្រើប្រាស់អស់។`
                          : `Note: Credits remain valid for ${defaultCreditExpiryDays} days as set by Admin. Unused balance expires on the due date, or sooner if fully used.`}
                      </span>
                    </div>
                  );
                })()}

                {/* Focused Action Buttons (View Plan & Analysis, avoiding redundant Navbar duplicates) */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    to="/pricing"
                    data-testid="account-view-plan-btn"
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs sm:text-sm font-semibold text-white transition hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    <Crown className="h-3.5 w-3.5 text-emerald-400 dark:text-emerald-600" />
                    <span>{isKm ? 'មើលគម្រោង (View Plan)' : 'View Plan'}</span>
                  </Link>
                  <Link
                    to="/analytics"
                    data-testid="account-open-analytics-btn"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100/80 px-4 py-2 text-xs sm:text-sm font-medium text-slate-800 transition hover:bg-slate-200/70 dark:border-white/[0.1] dark:bg-[#262626] dark:text-zinc-200 dark:hover:bg-[#303030]"
                  >
                    <BarChart3 className="h-3.5 w-3.5 text-[#0088FF]" />
                    <span>{isKm ? 'វិភាគទិន្នន័យ (Analysis)' : 'Analytics'}</span>
                  </Link>
                </div>

                {/* Additive Bot Credit & Payment Message Chat Card in User Account */}
                <div
                  data-testid="account-bot-payment-messages-card"
                  className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs dark:border-white/[0.08] dark:bg-[#1E1E1E]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3 dark:border-white/[0.08]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[#229ED9]/15 text-[#229ED9]">
                        <TelegramPlaneIcon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                            {isKm ? 'សារ Credit & ការទូទាត់ពី Bot' : 'Bot Credit & Payment Messages'}
                          </h3>
                          {unreadBotNotifs > 0 && (
                            <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white tabular-nums">
                              {unreadBotNotifs > 99 ? '99+' : unreadBotNotifs}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                          {isKm
                            ? 'សារបញ្ជាក់នៅពេល Admin អនុម័តការទូទាត់ & បញ្ចូល Credit'
                            : 'Live credit approval and payment confirmation chat updates'}
                        </p>
                      </div>
                    </div>
                    <Link
                      to="/telegram-bot"
                      className="inline-flex items-center gap-1 rounded-lg bg-[#229ED9]/12 px-2.5 py-1.5 text-[11px] font-semibold text-[#229ED9] transition hover:bg-[#229ED9] hover:text-white"
                    >
                      <span>{isKm ? 'បើកឆាត Bot' : 'Open Bot Chat'}</span>
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>

                  {accountBotMessages.length === 0 ? (
                    <p className="px-4 py-5 text-center text-xs text-slate-500 dark:text-zinc-400">
                      {isKm
                        ? 'មិនទាន់មានសារបញ្ជាក់ Credit ឬការទូទាត់នៅឡើយទេ។'
                        : 'No credit or payment chat messages yet.'}
                    </p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto bg-[#EBF3FA] p-3.5 space-y-2.5 dark:bg-[#0E1621]">
                      {sortUserNotificationsChronological(accountBotMessages.slice(0, 12)).map((notif) => (
                        <UserPaymentChatBubble
                          key={notif.id}
                          item={notif}
                          isKm={isKm}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Unified 3x2 Hairline Sparkline & Capacity Grid */}
              <div
                data-testid="account-metrics-grid"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px rounded-xl border border-slate-200/80 bg-slate-200/80 dark:border-white/[0.08] dark:bg-white/[0.08] overflow-hidden"
              >
                {/* Cell 1: Balance USD + Sparkline */}
                <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[146px]">
                  <div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('topup')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                    >
                      <span>{dict.account.balance}</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                    <p className="mt-1.5 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      {walletLoading ? '—' : formatUsd(balanceUsd)}
                    </p>
                  </div>
                  <MiniSparkline
                    values={sparkBalanceValues}
                    labels={sparkDateLabels}
                    stroke="#F97316"
                    formatValue={(v) => `${v.toLocaleString()} Credit`}
                    secondaryValues={sparkAddedValues}
                    secondaryStroke="#EC4899"
                    secondaryLabelPrefix="Topup "
                  />
                </div>

                {/* Cell 2: Credit Balance + Sparkline */}
                <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[146px]">
                  <div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('topup')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                    >
                      <span>{dict.account.credit}</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                    <p className="mt-1.5 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      {walletLoading ? '—' : credit.toLocaleString()}
                    </p>
                  </div>
                  <MiniSparkline
                    values={sparkBalanceValues}
                    labels={sparkDateLabels}
                    stroke="#8B5CF6"
                    formatValue={(v) => `${v.toLocaleString()} Credit`}
                  />
                </div>

                {/* Cell 3: Total Transactions + Sparkline */}
                <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[146px]">
                  <div>
                    <button
                      type="button"
                      onClick={scrollToHistory}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                    >
                      <span>{dict.account.transactions}</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                    <p className="mt-1.5 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      {walletLoading ? '—' : totalTransactions}
                    </p>
                  </div>
                  <MiniSparkline
                    values={sparkTxActivityValues}
                    labels={sparkDateLabels}
                    stroke="#8B5CF6"
                    formatValue={(v) => `${v.toLocaleString()} Credit`}
                  />
                </div>

                {/* Cell 4: Credit Activity Flow + Emerald Sparkline */}
                <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[146px]">
                  <div>
                    <button
                      type="button"
                      onClick={scrollToHistory}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                    >
                      <span>{isKm ? 'ចរន្ត Credit សកម្ម' : 'Credit activity'}</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                    <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
                      <span className="text-xl sm:text-2xl font-semibold text-slate-900 dark:text-white">
                        +{walletAnalytics.totalAddedCredits.toLocaleString()}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-zinc-400">
                        /-{walletAnalytics.totalSpentCredits.toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <MiniSparkline
                    values={sparkTxActivityValues}
                    labels={sparkDateLabels}
                    stroke="#10B981"
                    formatValue={(v) => `${v.toLocaleString()} Credit`}
                  />
                </div>

                {/* Cell 5: Dual Green Usage / Plan Meters */}
                <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[146px]">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('settings')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                    >
                      <span>{isKm ? 'កម្រិតប្រើប្រាស់ & គម្រោង' : 'Usage & capacity'}</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('settings')}
                      aria-label={dict.nav.settings}
                      className="text-slate-400 hover:text-slate-700 dark:text-zinc-500 dark:hover:text-zinc-200"
                    >
                      <Settings className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="mt-3 space-y-3">
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="text-slate-700 dark:text-zinc-200">
                          {isKm ? 'Credit ផ្ទាល់ខ្លួន' : 'Personal credit'}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                          {credit.toLocaleString()} / {creditGoal.toLocaleString()}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/[0.08]">
                        <div
                          className="h-full rounded-full bg-[#22C55E] transition-all duration-500"
                          style={{ width: `${Math.max(credit > 0 ? 4 : 0, creditBarPercent)}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="text-slate-700 dark:text-zinc-200">
                          {isKm ? 'សមតុល្យគណនី' : 'Account balance'}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                          {formatUsd(balanceUsd)} / {formatUsd(usdGoal)}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/[0.08]">
                        <div
                          className="h-full rounded-full bg-[#22C55E] transition-all duration-500"
                          style={{ width: `${Math.max(balanceUsd > 0 ? 4 : 0, usdBarPercent)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Cell 6: Credit Balance + Outlined Add Credits Button */}
                <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[146px]">
                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                      {isKm ? 'សមតុល្យ Credit' : 'Credit balance'}
                    </p>
                    <p className="mt-1.5 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      {walletLoading ? '—' : formatUsd(balanceUsd)}
                    </p>
                    <p className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                      {credit.toLocaleString()} {dict.header.creditUnit}
                    </p>
                  </div>
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => setActiveTab('topup')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-transparent px-3 py-1.5 text-xs font-medium text-slate-800 transition hover:bg-slate-100/80 dark:border-white/[0.15] dark:text-zinc-100 dark:hover:bg-white/[0.06]"
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      <span>{dict.account.goTopUp}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Paginated Transactions Table */}
              <div
                id="credit-history-section"
                className="overflow-hidden rounded-xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1E1E1E]"
              >
                <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-white/[0.08]">
                  <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                    {dict.account.historyTitle}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('topup')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-white/[0.12] dark:bg-[#262626] dark:text-zinc-200 dark:hover:bg-[#303030]"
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
                    <Coins className="mx-auto h-8 w-8 text-slate-400/70 dark:text-zinc-500" />
                    <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-zinc-100">
                      {dict.account.emptyTitle}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                      {dict.account.emptyDesc}
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('topup')}
                      className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                    >
                      {dict.account.goTopUp}
                    </button>
                  </div>
                ) : (
                  <>
                    <div
                      data-testid="credit-history-scroll-container"
                      className="max-h-[420px] overflow-x-auto overflow-y-auto"
                    >
                      <table className="w-full min-w-[580px] text-left text-sm">
                        <thead className="sticky top-0 z-10 border-b border-slate-200/80 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-white/[0.08] dark:bg-[#171717] dark:text-zinc-400">
                          <tr>
                            <th className="px-5 py-3">{dict.account.colDate}</th>
                            <th className="px-5 py-3">{dict.account.colDescription}</th>
                            <th className="px-5 py-3 text-right">
                              {isKm ? 'ទឹកប្រាក់ (USD)' : 'Amount (USD)'}
                            </th>
                            <th className="px-5 py-3 text-right">{dict.account.colCredit}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                          {transactions.map((tx) => {
                            const positive = tx.creditDelta >= 0;
                            const hasUsd =
                              typeof tx.amountUsd === 'number' &&
                              Number.isFinite(tx.amountUsd) &&
                              tx.amountUsd > 0;
                            return (
                              <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]">
                                <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-500 dark:text-zinc-400 tabular-nums">
                                  {tx.createdAt.slice(0, 10)}
                                </td>
                                <td className="px-5 py-3 font-medium text-slate-900 dark:text-zinc-100">
                                  {tx.description}
                                </td>
                                <td className="whitespace-nowrap px-5 py-3 text-right font-mono text-xs font-semibold text-slate-700 dark:text-zinc-200 tabular-nums">
                                  {hasUsd ? formatUsd(tx.amountUsd) : '—'}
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
                      <div className="flex items-center justify-between border-t border-slate-200/80 px-5 py-3 text-xs dark:border-white/[0.08]">
                        <span className="font-mono tabular-nums text-slate-500 dark:text-zinc-400">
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
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-40 dark:border-white/[0.12] dark:text-zinc-200"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" />
                            {dict.account.prevPage}
                          </button>
                          <button
                            type="button"
                            disabled={txPage >= txTotalPages}
                            onClick={() => setTxPage((p) => Math.min(txTotalPages, p + 1))}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-40 dark:border-white/[0.12] dark:text-zinc-200"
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
                <div className="rounded-xl border border-slate-200/80 bg-white p-5 dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                      {dict.account.invoicesTitle}
                    </h2>
                    <Link
                      to="/pricing"
                      className="text-xs font-medium text-slate-700 dark:text-zinc-300 hover:underline"
                    >
                      {dict.account.viewPlans}
                    </Link>
                  </div>
                  <div
                    data-testid="billing-invoices-scroll-container"
                    className="max-h-[300px] space-y-2 overflow-y-auto pr-1"
                    data-override-version={invoiceOverridesVersion}
                  >
                    {(() => {
                      const localOverrides = loadLocalInvoiceOverrides();
                      return purchases.map((rawPurchase) => {
                        const purchase = applyInvoicePurchaseOverride(
                          rawPurchase,
                          localOverrides[rawPurchase.id] ?? null
                        );
                        const paymentInfo = classifyInvoicePayment(
                          purchase.payment_method,
                          purchase.card_last4,
                          lang
                        );
                        const badgeClass =
                          paymentInfo.kind === 'prepaid'
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : paymentInfo.kind === 'aba'
                              ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                              : paymentInfo.kind === 'manual'
                                ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                : 'bg-slate-500/10 text-slate-700 dark:text-zinc-300';
                        return (
                          <div
                            key={rawPurchase.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 px-4 py-3 text-sm dark:border-white/[0.08]"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-semibold text-slate-900 dark:text-white">
                                  {purchase.item_type === 'plan'
                                    ? dict.account.proBadge
                                    : purchase.invoice_number || purchase.item_id || dict.account.viewInvoice}
                                </p>
                                <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold ${badgeClass}`}>
                                  {paymentInfo.badgeLabel}
                                </span>
                              </div>
                              <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                                {purchase.created_at.slice(0, 10)} · ${Number(purchase.amount).toFixed(2)}
                                {purchase.expires_at ? ` · ${isKm ? 'ផុតកំណត់' : 'Exp'} ${purchase.expires_at.slice(0, 10)}` : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveInvoice(rawPurchase)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/[0.12] dark:text-zinc-200 dark:hover:bg-white/[0.05]"
                            >
                              <Receipt className="h-3.5 w-3.5" />
                              {dict.account.viewInvoice}
                            </button>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* 3. FREE TOOLS — Compact website-matched cards */}
          {activeTab === 'free' && (
            <section data-testid="dashboard-free-tools-section" className="mx-auto max-w-5xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400">
                  {isKm ? 'ឧបករណ៍សិក្សា និង AI ឥតគិតថ្លៃប្រចាំថ្ងៃ' : 'Everyday free utilities & AI tools'}
                </p>
                <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatTemplate(dict.freeTools.count, {
                    count: BROWSER_FREE_TOOLS.length + freeAiTools.length,
                  })}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4">
                {BROWSER_FREE_TOOLS.map((tool) => {
                  const Icon = tool.icon;
                  const cardContent = (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${tool.tone}`}>
                          <Icon className="h-4 w-4" />
                        </div>
                        <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                          {dict.freeTools.badge}
                        </span>
                      </div>
                      <div className="mt-2.5 flex-1">
                        <h2 className="text-xs sm:text-sm font-bold leading-snug text-slate-900 dark:text-white line-clamp-2">
                          {dict.browserTools[tool.nameKey]}
                        </h2>
                        <p className="mt-1 hidden sm:line-clamp-2 text-[11px] leading-relaxed text-slate-500 dark:text-zinc-400">
                          {dict.browserTools[tool.descKey]}
                        </p>
                      </div>
                      <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] font-semibold text-brand-600 group-hover:text-brand-700 dark:border-white/[0.06] dark:text-brand-400">
                        <span>{dict.freeTools.open}</span>
                        <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
                      </div>
                    </>
                  );

                  return tool.to ? (
                    <Link
                      key={tool.id}
                      to={tool.to}
                      className="group flex flex-col rounded-2xl border border-slate-200/80 bg-white p-3 sm:p-4 text-left shadow-sm transition hover:border-brand-400 dark:border-white/[0.08] dark:bg-[#1E1E1E] dark:hover:border-brand-500/50"
                    >
                      {cardContent}
                    </Link>
                  ) : (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => setActiveEverydayTool(tool.id as EverydayToolId)}
                      className="group flex flex-col rounded-2xl border border-slate-200/80 bg-white p-3 sm:p-4 text-left shadow-sm transition hover:border-brand-400 dark:border-white/[0.08] dark:bg-[#1E1E1E] dark:hover:border-brand-500/50"
                    >
                      {cardContent}
                    </button>
                  );
                })}

                {freeAiTools.map((tool) => {
                  const matched = catalogBySlug.get(tool.slug);
                  const Icon = getToolIcon(matched?.icon || tool.slug);
                  return (
                    <Link
                      key={tool.slug}
                      to={tool.route || `/tools/${tool.slug}`}
                      className="group flex flex-col rounded-2xl border border-slate-200/80 bg-white p-3 sm:p-4 shadow-sm transition hover:border-brand-400 dark:border-white/[0.08] dark:bg-[#1E1E1E] dark:hover:border-brand-500/50"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
                          <Icon className="h-4 w-4" />
                        </div>
                        <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                          {dict.freeTools.badge}
                        </span>
                      </div>
                      <div className="mt-2.5 flex-1">
                        <h2 className="text-xs sm:text-sm font-bold leading-snug text-slate-900 dark:text-white line-clamp-2">
                          {getToolDisplayName(tool)}
                        </h2>
                        <p className="mt-1 hidden sm:line-clamp-2 text-[11px] leading-relaxed text-slate-500 dark:text-zinc-400">
                          {getToolDisplayDesc(tool)}
                        </p>
                      </div>
                      <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] font-semibold text-brand-600 group-hover:text-brand-700 dark:border-white/[0.06] dark:text-brand-400">
                        <span>{dict.freeTools.open}</span>
                        <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {/* 4. PRO TOOLS — Compact website-matched cards */}
          {activeTab === 'pro' && (
            <section data-testid="dashboard-pro-tools-section" className="mx-auto max-w-5xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400">
                  {isProPlan
                    ? dict.proTools.includedInPro
                    : isKm
                      ? 'ប្រើប្រាស់ឧបករណ៍ AI កម្រិត Pro ដោយប្រើ Credit'
                      : 'Credit-powered Pro AI workspace tools'}
                </p>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold font-mono tabular-nums text-amber-600 dark:border-white/[0.08] dark:bg-[#1E1E1E] dark:text-amber-300">
                  <Coins className="h-3.5 w-3.5 text-amber-500" />
                  {formatTemplate(dict.proTools.balanceReadout, {
                    credits: credit.toLocaleString(),
                  })}
                </span>
              </div>

              {proAiTools.length === 0 ? (
                <div className="rounded-xl border border-slate-200/80 bg-white px-6 py-10 text-center dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                  <AlertCircle className="mx-auto h-7 w-7 text-slate-400 dark:text-zinc-500" />
                  <p className="mt-2 text-xs sm:text-sm font-semibold text-slate-600 dark:text-zinc-300">
                    {dict.proTools.empty}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4">
                  {proAiTools.map((tool) => {
                    const matched = catalogBySlug.get(tool.slug);
                    const Icon = getToolIcon(matched?.icon || tool.slug);
                    const usdCost = tool.cost / Math.max(1, creditPerUsd);
                    return (
                      <div
                        key={tool.slug}
                        className="group flex flex-col rounded-2xl border border-slate-200/80 bg-white p-3 sm:p-4 shadow-sm transition hover:border-brand-400 dark:border-white/[0.08] dark:bg-[#1E1E1E] dark:hover:border-amber-400/50"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
                            <Icon className="h-4 w-4" />
                          </div>
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-600 dark:text-amber-300 tabular-nums">
                            <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                            {formatTemplate(dict.proTools.creditCost, { cost: tool.cost })} · ${usdCost.toFixed(2)}
                          </span>
                        </div>
                        <div className="mt-2.5 flex-1">
                          <h2 className="text-xs sm:text-sm font-bold leading-snug text-slate-900 dark:text-white line-clamp-2">
                            {getToolDisplayName(tool)}
                          </h2>
                          <p className="mt-1 hidden sm:line-clamp-2 text-[11px] leading-relaxed text-slate-500 dark:text-zinc-400">
                            {getToolDisplayDesc(tool)}
                          </p>
                        </div>
                        <div className="mt-3 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
                          <button
                            type="button"
                            onClick={() => handleUseProTool(tool)}
                            className="inline-flex w-full items-center justify-between gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/50 dark:bg-white dark:text-zinc-950 dark:hover:bg-brand-500 dark:hover:text-white"
                          >
                            <span className="inline-flex items-center gap-1 truncate">
                              <Lock className="h-3 w-3 shrink-0" />
                              <span className="truncate">{dict.proTools.useNow}</span>
                            </span>
                            <ArrowRight className="h-3 w-3 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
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
            <section className="mx-auto max-w-5xl space-y-6">
              <div className="divide-y divide-slate-200/80 rounded-xl border border-slate-200/80 bg-white dark:divide-white/[0.08] dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                {/* Account Name */}
                <form
                  onSubmit={handleSaveAccountName}
                  className="flex flex-wrap items-center justify-between gap-4 p-5"
                >
                  <label
                    htmlFor="settings-account-name"
                    className="text-sm font-semibold text-slate-800 dark:text-zinc-100"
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
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-white/[0.1] dark:bg-[#171717] dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={savingName}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                    >
                      {savingName && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {savingName ? dict.settings.saving : dict.settings.save}
                    </button>
                  </div>
                </form>

                {/* Dark Mode Toggle */}
                <div className="flex items-center justify-between gap-4 p-5">
                  <span className="text-sm font-semibold text-slate-800 dark:text-zinc-100">
                    {dict.settings.darkMode}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={theme === 'dark'}
                    aria-label={dict.settings.darkMode}
                    onClick={handleToggleTheme}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-brand-500/50 ${
                      theme === 'dark' ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-zinc-700'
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
                  <span className="text-sm font-semibold text-slate-800 dark:text-zinc-100">
                    {dict.settings.notifications}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={notificationsEnabled}
                    aria-label={dict.settings.notifications}
                    onClick={handleToggleNotifications}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-brand-500/50 ${
                      notificationsEnabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-zinc-700'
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
                  <span className="text-sm font-semibold text-slate-800 dark:text-zinc-100">
                    {dict.settings.language}
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleLanguage}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-100 dark:border-white/[0.12] dark:bg-[#262626] dark:text-zinc-100 dark:hover:bg-[#303030]"
                  >
                    {dict.settings.languageSwitch}
                  </button>
                </div>
              </div>

              {/* Change Password Form */}
              <form
                onSubmit={handleChangePassword}
                className="space-y-4 rounded-xl border border-slate-200/80 bg-white p-5 dark:border-white/[0.08] dark:bg-[#1E1E1E]"
              >
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-slate-500 dark:text-zinc-400" />
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    {dict.settings.passwordSectionTitle}
                  </h2>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="pw-current"
                      className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-zinc-300"
                    >
                      {dict.settings.currentPassword}
                    </label>
                    <input
                      id="pw-current"
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-white/[0.1] dark:bg-[#171717] dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pw-new"
                      className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-zinc-300"
                    >
                      {dict.settings.newPassword}
                    </label>
                    <input
                      id="pw-new"
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-white/[0.1] dark:bg-[#171717] dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pw-confirm"
                      className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-zinc-300"
                    >
                      {dict.settings.confirmPassword}
                    </label>
                    <input
                      id="pw-confirm"
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0088FF] focus:outline-none focus:ring-2 focus:ring-[#0088FF]/30 dark:border-white/[0.1] dark:bg-[#171717] dark:text-white"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={updatingPassword}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="signout-modal-title"
          onClick={() => setSignOutModalOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-white/[0.1] dark:bg-[#1E1E1E]"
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
        defaultCreditExpiryDays={defaultCreditExpiryDays}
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
