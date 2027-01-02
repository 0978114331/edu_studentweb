import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import {
  Shield,
  LayoutGrid,
  Wrench,
  BookOpen,
  Users,
  ShoppingCart,
  Plus,
  Pencil,
  Trash2,
  X,
  TrendingUp,
  Loader2,
  Star,
  FileText,
  Save,
  GraduationCap,
  Flag,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  CheckCircle2,
  Search,
  Database,
  Copy,
  Check,
  LayoutDashboard,
  Sparkles,
  Calendar,
  Receipt,
  Coins,
  QrCode,
  Shirt,
  Home,
  RotateCcw,
  RefreshCw,
  Menu,
  Send,
  ChevronRight,
  Gift,
  AlertTriangle,
  Crown,
} from 'lucide-react';
import type { AITool, Resource, Profile, Purchase, Testimonial, SiteContentRow, Role, UsageLog } from '@/lib/supabase';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import {
  computeAdminAnalytics,
  computeMeteredUsageBreakdown,
  filterLogsByMonth,
  filterPurchasesByMonth,
  getMonthKey,
  rolloverMonthlyArchives,
  type MonthlyAnalyticsArchive,
} from '@/lib/adminAnalytics';
import {
  analyzeUserCohorts,
  computeDaysRemaining,
  computeProExpiryIso,
  type UserCohort,
} from '@/lib/subscriptionEngine';
import AdminOverviewAnalytics from '@/components/AdminOverviewAnalytics';
import AdminPaymentsAuditPanel, { AdminPaymentAlertsBell } from '@/components/AdminPaymentsAuditPanel';
import BankReceivingCard from '@/components/BankReceivingCard';
import AdminPricingPlansEditor from '@/components/AdminPricingPlansEditor';
import InvoiceModal, { type InvoiceOptionItem } from '@/components/InvoiceModal';
import AdminSignaturePad from '@/components/AdminSignaturePad';
import AdminInvoiceEditModal from '@/components/AdminInvoiceEditModal';
import StudioTemplatesManagerCard from '@/components/StudioTemplatesManagerCard';
import AdminTelegramBotManager from '@/components/AdminTelegramBotManager';
import {
  applyInvoicePurchaseOverride,
  classifyInvoicePayment,
  loadLocalInvoiceOverrides,
  resolveInvoiceConfig,
  sanitizeSignatureDataUrl,
} from '@/lib/invoiceModel';
import {
  DEFAULT_HOME_TOOL_SLUGS,
  findMissingCatalogTools,
  isBuiltInCatalogSlug,
  isCatalogFallbackId,
} from '@/lib/toolCatalogSync';
import {
  isEverydayToolSlug,
  mergeAdminManageableTools,
} from '@/lib/everydayToolsCatalog';
import {
  normalizeAdminToolSettings,
  parseAdminSettingsFromJson,
  resolveEffectiveToolPlan,
  type AdminPlatformSettings,
  type AiEngineId,
  type GlobalAiEngineSetting,
  type ToolAiEngineSetting,
} from '@/lib/toolPermissions';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import { useEducation } from '@/context/EducationContext';
import { TOOL_CATEGORIES, RESOURCE_TYPES, getToolIcon, TOOL_ICONS } from '@/data/catalog';
import { SUBJECTS } from '@/data/lmsCatalog';
import type { CourseItem, GradeLevel, SubjectSlug } from '@/lib/lmsEngine';
import {
  translateCategory,
  translateCreator,
  translateResource,
  translateResourceType,
  translateRoleLabel,
  translateSubjectSlug,
  translateTool,
} from '@/lib/i18nCatalog';
import { DEFAULT_CREDITS_PER_USD } from '@/lib/pricingConfig';
import { subscribePaymentEventsStream } from '@/lib/paymentRealtimeClient';
import {
  computeAdminPaymentsSummary,
  upsertSingleAdminPayment,
} from '@/lib/adminPaymentIncremental';
import {
  appendDeletionHistory,
  buildAllPurchaseIds,
  collectPurchaseDeletionKeys,
  creditsToUsdInput,
  filterUserAccounts,
  resolvePurchaseDeletionTargets,
  resolveUserAccountPlanStatus,
  usdToCreditsInput,
  type DeletionHistoryEntry,
  type UsersPlanFilter,
  type UsersRoleFilter,
} from '@/lib/adminPurchaseControls';
import {
  adminManageUserProAndCredits,
  confirmAdminPurchaseApi,
  deleteAdminCreditGrantApi,
  deleteAdminPaymentsApi,
  deleteAdminPurchasesApi,
  deleteAdminUserApi,
  fetchAdminCreditGrants,
  fetchAdminPaymentRecord,
  fetchAdminPayments,
  fetchAdminUserWallets,
  updateAdminCreditExpiry,
  updateAdminCreditRate,
  type AdminCreditGrantItem,
  type AdminManageUserResponse,
  type AdminPaymentRow,
  type AdminUserWalletItem,
} from '@/lib/walletApi';

const MONTHLY_ARCHIVES_LS_KEY = 'edu_admin_monthly_archives_v1';
const DELETION_HISTORY_LS_KEY = 'edu_admin_deletion_history_v1';

function loadLocalDeletionHistory(): DeletionHistoryEntry[] {
  try {
    const raw = localStorage.getItem(DELETION_HISTORY_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DeletionHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function loadLocalArchives(): MonthlyAnalyticsArchive[] {
  try {
    const raw = localStorage.getItem(MONTHLY_ARCHIVES_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MonthlyAnalyticsArchive[]) : [];
  } catch {
    return [];
  }
}

function saveLocalArchives(archives: MonthlyAnalyticsArchive[]) {
  try {
    localStorage.setItem(MONTHLY_ARCHIVES_LS_KEY, JSON.stringify(archives));
  } catch {
    // ignore storage errors
  }
}

type Tab =
  | 'overview'
  | 'tools'
  | 'studio'
  | 'resources'
  | 'courses'
  | 'users'
  | 'purchases'
  | 'pricing'
  | 'moderation'
  | 'testimonials'
  | 'content'
  | 'telegram'
  | 'system';

type PurchasesSubTab =
  | 'invoices'
  | 'audit'
  | 'benefits'
  | 'credit_audit'
  | 'bank'
  | 'invoice_settings';

export default function AdminDashboardPage() {
  const { session, profile, loading } = useAuth();
  const { t, lang } = useLang();
  const [searchParams] = useSearchParams();
  const {
    courses,
    posts,
    reports,
    supabaseSyncStatus,
    createCourse,
    updateCourse,
    deleteCourse,
    deletePost,
    setPostStatus,
    resolveReport,
  } = useEducation();
  const initialTabParam = searchParams.get('tab');
  const [tab, setTab] = useState<Tab>(() =>
    initialTabParam === 'telegram'
      ? 'telegram'
      : initialTabParam === 'purchases' || initialTabParam === 'payments'
        ? 'purchases'
        : 'overview'
  );
  const [purchasesBadgeCount, setPurchasesBadgeCount] = useState<number>(0);
  const [purchasesSubTab, setPurchasesSubTab] = useState<PurchasesSubTab>(() =>
    initialTabParam === 'payments' ? 'audit' : 'invoices'
  );
  const [adminDrawerOpen, setAdminDrawerOpen] = useState(false);
  const [tools, setTools] = useState<AITool[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [users, setUsers] = useState<Profile[]>([]);
  const [usageLogs, setUsageLogs] = useState<UsageLog[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [adminPayments, setAdminPayments] = useState<AdminPaymentRow[]>([]);
  const [invoiceOverridesVersion, setInvoiceOverridesVersion] = useState<number>(0);
  const [testimonials, setTestimonials] = useState<Testimonial[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  useEffect(() => {
    const param = searchParams.get('tab');
    if (param === 'payments') {
      setPurchasesSubTab('audit');
      setTab('purchases');
    } else if (param === 'purchases') {
      setTab('purchases');
    } else if (param === 'telegram') {
      setTab('telegram');
    }
  }, [searchParams]);

  useEffect(() => {
    if (!session?.access_token) {
      setPurchasesBadgeCount(0);
      return;
    }
    let active = true;
    const computeBadge = (summary?: {
      actionableCount?: number;
      pendingCount?: number;
      openManualCasesCount?: number;
      unreadAlertsCount?: number;
    }) => {
      if (!summary) return 0;
      const actionable =
        typeof summary.actionableCount === 'number'
          ? summary.actionableCount
          : (summary.pendingCount ?? 0) + (summary.openManualCasesCount ?? 0);
      const unread = summary.unreadAlertsCount ?? 0;
      return Math.max(actionable, unread);
    };

    const refreshPurchasesBadge = async () => {
      try {
        const res = await fetchAdminPayments(
          { accessToken: session.access_token },
          { reconcile: false }
        );
        if (active) {
          setPurchasesBadgeCount(computeBadge(res.summary));
          setAdminPayments(Array.isArray(res.payments) ? res.payments : []);
        }
      } catch {
        // Keep current badge count silently
      }
    };

    void refreshPurchasesBadge();

    const onUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<{
        actionableCount?: number;
        pendingCount?: number;
        openManualCasesCount?: number;
        unreadAlertsCount?: number;
        tranId?: string | null;
        caseId?: string | null;
        paymentId?: string | null;
        userId?: string | null;
        deletedKeys?: string[];
      } | undefined>).detail;

      if (detail && (
        typeof detail.actionableCount === 'number' ||
        typeof detail.pendingCount === 'number' ||
        typeof detail.openManualCasesCount === 'number' ||
        typeof detail.unreadAlertsCount === 'number'
      )) {
        setPurchasesBadgeCount(computeBadge(detail));
      }

      if (detail?.deletedKeys && detail.deletedKeys.length > 0) {
        const keySet = new Set(detail.deletedKeys.map((k) => String(k || '').trim()).filter(Boolean));
        if (keySet.size > 0) {
          setAdminPayments((prev) => {
            const next = prev.filter(
              (ap) =>
                !keySet.has(ap.id) &&
                !(ap.uniquePaymentId && keySet.has(ap.uniquePaymentId)) &&
                !(ap.tran_id && keySet.has(ap.tran_id)) &&
                !(ap.invoiceNumber && keySet.has(ap.invoiceNumber))
            );
            if (
              !detail ||
              (typeof detail.actionableCount !== 'number' &&
                typeof detail.pendingCount !== 'number')
            ) {
              setPurchasesBadgeCount(computeBadge(computeAdminPaymentsSummary(next, [])));
            }
            return next;
          });
        }
        return;
      }

      if (detail?.tranId || detail?.caseId || detail?.paymentId || detail?.userId) {
        void fetchAdminPaymentRecord(
          { accessToken: session.access_token },
          {
            tranId: detail.tranId ?? undefined,
            caseId: detail.caseId ?? undefined,
            paymentId: detail.paymentId ?? undefined,
            userId: detail.userId ?? undefined,
          }
        )
          .then((res) => {
            if (!active) return;
            const walletUser = res.walletUser;
            if (walletUser) {
              setUserWallets((prev) => ({
                ...prev,
                [walletUser.userId]: {
                  ...(prev[walletUser.userId] ?? {}),
                  ...walletUser,
                },
              }));
            }
            if (res.payment) {
              const nextPay = res.payment;
              setAdminPayments((prev) => {
                const next = upsertSingleAdminPayment(prev, nextPay);
                if (
                  typeof detail.actionableCount !== 'number' &&
                  typeof detail.pendingCount !== 'number'
                ) {
                  setPurchasesBadgeCount(computeBadge(computeAdminPaymentsSummary(next, [])));
                }
                return next;
              });
            }
          })
          .catch(() => undefined);
      }
    };
    const onOverridesUpdated = () => setInvoiceOverridesVersion((v) => v + 1);
    window.addEventListener('edu:admin-payments-updated', onUpdated);
    window.addEventListener('edu-invoice-overrides-updated', onOverridesUpdated);
    return () => {
      active = false;
      window.removeEventListener('edu:admin-payments-updated', onUpdated);
      window.removeEventListener('edu-invoice-overrides-updated', onOverridesUpdated);
    };
  }, [session?.access_token]);

  useEffect(() => {
    if (!adminDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAdminDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [adminDrawerOpen]);

  // Admin code verification (persisted for current browser tab session)
  const [codeVerified, setCodeVerified] = useState(() => {
    try {
      return typeof window !== 'undefined' && sessionStorage.getItem('edu_admin_code_verified') === '1';
    } catch {
      return false;
    }
  });
  const [codeInput, setCodeInput] = useState('');
  const [showCodeInput, setShowCodeInput] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeVerifying, setCodeVerifying] = useState(false);

  // Change admin code
  const [newCode, setNewCode] = useState('');
  const [codeChangeMsg, setCodeChangeMsg] = useState<string | null>(null);

  // Edit modals
  const [editingTool, setEditingTool] = useState<AITool | null>(null);
  const [showToolModal, setShowToolModal] = useState(false);
  const [editingResource, setEditingResource] = useState<Resource | null>(null);
  const [showResourceModal, setShowResourceModal] = useState(false);
  const [editingTestimonial, setEditingTestimonial] = useState<Testimonial | null>(null);
  const [showTestimonialModal, setShowTestimonialModal] = useState(false);
  const [editingCourse, setEditingCourse] = useState<CourseItem | null>(null);
  const [showCourseModal, setShowCourseModal] = useState(false);
  const [editingUser, setEditingUser] = useState<Profile | null>(null);
  const [userModalMode, setUserModalMode] = useState<'account' | 'purchase'>('account');
  const [showUserModal, setShowUserModal] = useState(false);
  const [pendingDeleteUser, setPendingDeleteUser] = useState<Profile | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const [deleteUserError, setDeleteUserError] = useState<string | null>(null);
  const [confirmingPurchaseId, setConfirmingPurchaseId] = useState<string | null>(null);
  const [updatingPlanUserId, setUpdatingPlanUserId] = useState<string | null>(null);
  const [purchaseActionNotice, setPurchaseActionNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [courseSearch, setCourseSearch] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [usersRoleFilter, setUsersRoleFilter] = useState<UsersRoleFilter>('all');
  const [usersPlanFilter, setUsersPlanFilter] = useState<UsersPlanFilter>('all');
  const [toolSearch, setToolSearch] = useState('');
  const [toolScopeFilter, setToolScopeFilter] = useState<'all' | 'ai' | 'everyday'>('all');
  const [resourceSearch, setResourceSearch] = useState('');
  const [userCohort, setUserCohort] = useState<UserCohort>('all');
  const [purchaseBenefitsView, setPurchaseBenefitsView] = useState<'all' | 'grant_form' | 'subscribers'>('all');
  const [sqlCopied, setSqlCopied] = useState(false);
  const [userWallets, setUserWallets] = useState<Record<string, AdminUserWalletItem>>({});
  const [walletRate, setWalletRate] = useState<number>(DEFAULT_CREDITS_PER_USD);
  const [verifiedAdminCode, setVerifiedAdminCode] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined' ? sessionStorage.getItem('edu_admin_code_value') : null;
    } catch {
      return null;
    }
  });
  const [adminEmailInput, setAdminEmailInput] = useState('');
  const [adminCreditMode, setAdminCreditMode] = useState<'add' | 'deduct' | 'set' | 'none'>('add');
  const [adminCreditInput, setAdminCreditInput] = useState('20');
  const [adminUsdInput, setAdminUsdInput] = useState(() =>
    creditsToUsdInput('20', DEFAULT_CREDITS_PER_USD)
  );
  const adminLastCreditFieldRef = useRef<'credit' | 'usd'>('credit');
  const [adminProDuration, setAdminProDuration] = useState<
    'none' | '1m' | '1y' | 'permanent' | 'custom' | 'clear'
  >('1m');
  const [adminCustomProExpiry, setAdminCustomProExpiry] = useState('');
  const [adminDailyLimitInput, setAdminDailyLimitInput] = useState('');
  const [adminClearDailyLimit, setAdminClearDailyLimit] = useState(false);
  const [adminCreditExpiryDate, setAdminCreditExpiryDate] = useState('');
  const [adminManageNote, setAdminManageNote] = useState('');
  const [adminPreserveUsd, setAdminPreserveUsd] = useState(false);
  const [adminManageSaving, setAdminManageSaving] = useState(false);
  const [adminManageStatus, setAdminManageStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [adminRateInput, setAdminRateInput] = useState<string>(() =>
    String(DEFAULT_CREDITS_PER_USD)
  );
  const [adminRateSaving, setAdminRateSaving] = useState(false);
  const [adminRateNotice, setAdminRateNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [creditExpiryDays, setCreditExpiryDays] = useState<number>(30);
  const [adminExpiryInput, setAdminExpiryInput] = useState<string>('30');
  const [adminExpirySaving, setAdminExpirySaving] = useState(false);
  const [adminExpiryNotice, setAdminExpiryNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [creditGrants, setCreditGrants] = useState<AdminCreditGrantItem[]>([]);
  const [creditGrantsLoading, setCreditGrantsLoading] = useState(false);
  const [creditGrantSearch, setCreditGrantSearch] = useState('');
  const [deletingGrantId, setDeletingGrantId] = useState<string | null>(null);
  const [creditGrantNotice, setCreditGrantNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [deletionHistory, setDeletionHistory] = useState<DeletionHistoryEntry[]>(() =>
    loadLocalDeletionHistory()
  );
  const deletedPurchaseKeysRef = useRef<Set<string>>(new Set());
  const deletedGrantIdsRef = useRef<Set<string>>(new Set());

  function recordDeletionHistory(entries: DeletionHistoryEntry[]) {
    if (entries.length === 0) return;
    setDeletionHistory((prev) => {
      const next = appendDeletionHistory(prev, entries);
      try {
        localStorage.setItem(DELETION_HISTORY_LS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  const adminCreditPairRef = useRef({ credit: '20', usd: creditsToUsdInput('20', DEFAULT_CREDITS_PER_USD) });

  function handleAdminCreditInputChange(nextCreditRaw: string) {
    adminLastCreditFieldRef.current = 'credit';
    const nextUsd = creditsToUsdInput(nextCreditRaw, walletRate);
    adminCreditPairRef.current = { credit: nextCreditRaw, usd: nextUsd };
    setAdminCreditInput(nextCreditRaw);
    setAdminUsdInput(nextUsd);
  }

  function handleAdminUsdInputChange(nextUsdRaw: string) {
    adminLastCreditFieldRef.current = 'usd';
    const nextCredit = usdToCreditsInput(nextUsdRaw, walletRate);
    adminCreditPairRef.current = { credit: nextCredit, usd: nextUsdRaw };
    setAdminUsdInput(nextUsdRaw);
    setAdminCreditInput(nextCredit);
    if (adminPreserveUsd) {
      setAdminPreserveUsd(false);
    }
  }

  useEffect(() => {
    if (adminLastCreditFieldRef.current === 'usd') {
      const nextCredit = usdToCreditsInput(adminCreditPairRef.current.usd, walletRate);
      adminCreditPairRef.current.credit = nextCredit;
      setAdminCreditInput(nextCredit);
    } else {
      const nextUsd = creditsToUsdInput(adminCreditPairRef.current.credit, walletRate);
      adminCreditPairRef.current.usd = nextUsd;
      setAdminUsdInput(nextUsd);
    }
  }, [walletRate]);

  useEffect(() => {
    const onRecorded = (event: Event) => {
      const custom = event as CustomEvent<DeletionHistoryEntry[]>;
      if (Array.isArray(custom.detail) && custom.detail.length > 0) {
        recordDeletionHistory(custom.detail);
      }
    };
    window.addEventListener('edu:admin-deletion-recorded', onRecorded);
    return () => window.removeEventListener('edu:admin-deletion-recorded', onRecorded);
  }, []);

  // Analytics rollover, hover tooltips, and invoices
  const currentMonthKey = getMonthKey();
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthKey);
  const [monthlyArchives, setMonthlyArchives] = useState<MonthlyAnalyticsArchive[]>(() => loadLocalArchives());
  const [invoicePurchase, setInvoicePurchase] = useState<Purchase | null>(null);
  const [editingInvoicePurchase, setEditingInvoicePurchase] = useState<Purchase | null>(null);

  // Content management
  const { content, refresh: refreshContent } = useSiteContent();
  const [contentSaving, setContentSaving] = useState(false);
  const [contentMsg, setContentMsg] = useState<string | null>(null);
  const [contentSection, setContentSection] = useState<string>('hero');
  const [toolSettings, setToolSettings] = useState<AdminPlatformSettings>(() =>
    parseAdminSettingsFromJson(content['admin.tool_settings']?.value_en)
  );
  const lastLocalToolSettingsAtRef = useRef<number>(0);
  const [defaultLimitInput, setDefaultLimitInput] = useState<string>('');
  const [toolSettingsSaving, setToolSettingsSaving] = useState(false);
  const [toolSettingsNotice, setToolSettingsNotice] = useState<string | null>(null);

  useEffect(() => {
    const parsed = parseAdminSettingsFromJson(content['admin.tool_settings']?.value_en);
    const nextTs = parsed.updatedAt ? Date.parse(parsed.updatedAt) : 0;
    if (
      lastLocalToolSettingsAtRef.current > 0 &&
      (!Number.isFinite(nextTs) || nextTs < lastLocalToolSettingsAtRef.current)
    ) {
      return;
    }
    setToolSettings(parsed);
    setDefaultLimitInput(
      parsed.defaultDailyLimit !== null && parsed.defaultDailyLimit !== undefined
        ? String(parsed.defaultDailyLimit)
        : ''
    );
  }, [content]);

  async function saveToolSettings(nextRaw: AdminPlatformSettings) {
    const normalized = normalizeAdminToolSettings({
      ...nextRaw,
      updatedAt: new Date().toISOString(),
    });
    lastLocalToolSettingsAtRef.current = Date.parse(normalized.updatedAt) || Date.now();
    setToolSettings(normalized);
    setToolSettingsSaving(true);
    const serialized = JSON.stringify(normalized);
    const { error } = await supabase.from('site_content').upsert(
      {
        section: 'admin',
        key: 'tool_settings',
        value_en: serialized,
        value_km: serialized,
        updated_at: normalized.updatedAt,
      },
      { onConflict: 'section,key' }
    );

    let apiOk = false;
    let apiErrorMsg: string | null = null;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
      if (verifiedAdminCode) {
        headers['x-admin-code'] = verifiedAdminCode;
      }
      if (accessToken || verifiedAdminCode) {
        const res = await fetch('/api/admin/tool-settings', {
          method: 'POST',
          headers,
          body: serialized,
        });
        if (res.ok) {
          apiOk = true;
        } else {
          const payload = (await res.json().catch(() => null)) as { error?: string } | null;
          apiErrorMsg = payload?.error || `HTTP ${res.status}`;
        }
      }
    } catch {
      // Serverless deployments read directly from Supabase site_content
    }

    setToolSettingsSaving(false);
    if (error && !apiOk) {
      setToolSettingsNotice(`Error: ${apiErrorMsg || error.message}`);
    } else {
      window.dispatchEvent(new Event('edu-tool-settings-updated'));
      refreshContent();
      setToolSettingsNotice(lang === 'km' ? 'បានរក្សាទុកការកំណត់ឧបករណ៍' : 'Tool settings saved');
    }
    setTimeout(() => setToolSettingsNotice(null), 2500);
  }

  async function handleToggleToolPlan(tool: AITool) {
    const rate = Math.max(1, Math.round(walletRate || DEFAULT_CREDITS_PER_USD));
    const effective = resolveEffectiveToolPlan(tool, toolSettings, rate);
    const existingOverride = toolSettings.toolPlanOverrides?.[tool.slug];
    const nextIsPro = !effective.is_pro;
    const nextCost = nextIsPro
      ? typeof existingOverride?.cost === 'number' && existingOverride.cost > 0
        ? Math.round(existingOverride.cost)
        : effective.creditCost > 0
          ? effective.creditCost
          : 1
      : 0;
    const nextPrice = nextIsPro
      ? Math.round((nextCost / rate) * 100) / 100
      : 0;

    setTools((prev) =>
      prev.map((item) =>
        item.slug === tool.slug ? { ...item, is_pro: nextIsPro, price: nextPrice } : item
      )
    );

    if (!isCatalogFallbackId(tool.id)) {
      await supabase
        .from('ai_tools')
        .update({ is_pro: nextIsPro, price: nextPrice })
        .eq('id', tool.id);
    }

    await saveToolSettings({
      ...toolSettings,
      toolPlanOverrides: {
        ...(toolSettings.toolPlanOverrides ?? {}),
        [tool.slug]: { is_pro: nextIsPro, price: nextPrice, cost: nextCost },
      },
    });
    window.dispatchEvent(new Event('edu-site-content-updated'));
  }

  async function handleUpdateToolCreditCost(tool: AITool, rawCredits: number) {
    const rate = Math.max(1, Math.round(walletRate || DEFAULT_CREDITS_PER_USD));
    const effective = resolveEffectiveToolPlan(tool, toolSettings, rate);
    if (!effective.is_pro) return;
    const nextCost = Math.max(1, Math.min(1000, Math.round(rawCredits || 1)));
    if (nextCost === effective.creditCost && toolSettings.toolPlanOverrides?.[tool.slug]?.cost === nextCost) {
      return;
    }
    const nextPrice = Math.round((nextCost / rate) * 100) / 100;

    setTools((prev) =>
      prev.map((item) => (item.slug === tool.slug ? { ...item, price: nextPrice } : item))
    );

    if (!isCatalogFallbackId(tool.id)) {
      await supabase
        .from('ai_tools')
        .update({ is_pro: true, price: nextPrice })
        .eq('id', tool.id);
    }

    await saveToolSettings({
      ...toolSettings,
      toolPlanOverrides: {
        ...(toolSettings.toolPlanOverrides ?? {}),
        [tool.slug]: { is_pro: true, price: nextPrice, cost: nextCost },
      },
    });
    window.dispatchEvent(new Event('edu-site-content-updated'));
  }

  async function handleUpdateProFreeTrials(tool: AITool, rawTrials: number) {
    const cleanTrials = Number.isFinite(rawTrials)
      ? Math.max(0, Math.min(100, Math.floor(rawTrials)))
      : 0;
    const prevTrials = toolSettings.proToolFreeTrials?.[tool.slug] ?? 0;
    if (cleanTrials === prevTrials) return;
    const nextTrials = { ...(toolSettings.proToolFreeTrials ?? {}) };
    if (cleanTrials > 0) {
      nextTrials[tool.slug] = cleanTrials;
    } else {
      delete nextTrials[tool.slug];
    }
    await saveToolSettings({
      ...toolSettings,
      proToolFreeTrials: nextTrials,
    });
    window.dispatchEvent(new Event('edu-site-content-updated'));
  }

  const walletByEmailIndex = useMemo(() => {
    const map = new Map<string, AdminUserWalletItem>();
    for (const item of Object.values(userWallets)) {
      const em = (item.email || '').trim().toLowerCase();
      if (em) map.set(em, item);
    }
    return map;
  }, [userWallets]);

  function findWalletForProfile(u: Profile): AdminUserWalletItem | undefined {
    return (
      userWallets[u.id] ??
      (u.email ? walletByEmailIndex.get(u.email.trim().toLowerCase()) : undefined)
    );
  }
  const [healthStatus, setHealthStatus] = useState<{
    aiConfigured: boolean;
    geminiConfigured: boolean;
    openAiConfigured: boolean;
    anthropicConfigured: boolean;
  } | null>(null);

  useEffect(() => {
    if (!codeVerified) return;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data === 'object') {
          setHealthStatus({
            aiConfigured: Boolean(data.aiConfigured),
            geminiConfigured: Boolean(data.geminiConfigured),
            openAiConfigured: Boolean(data.openAiConfigured),
            anthropicConfigured: Boolean(data.anthropicConfigured),
          });
        }
      })
      .catch(() => {
        setHealthStatus(null);
      });
  }, [codeVerified]);

  useEffect(() => {
    if (!session?.user || profile?.role !== 'admin') return;
    setDataLoading(true);
    Promise.all([
      supabase.from('ai_tools').select('*').order('created_at', { ascending: false }),
      supabase.from('resources').select('*').order('created_at', { ascending: false }),
      supabase.from('profiles').select('*').order('created_at', { ascending: false }),
      supabase.rpc('get_admin_users'),
      supabase.from('purchases').select('*').order('created_at', { ascending: false }),
      supabase.from('testimonials').select('*').order('created_at', { ascending: false }),
      supabase.from('usage_logs').select('*').order('created_at', { ascending: false }).limit(2000),
      supabase
        .from('site_content')
        .select('value_en')
        .eq('section', 'admin')
        .eq('key', 'tool_settings')
        .maybeSingle(),
    ]).then(async ([toolsRes, resRes, usersRes, adminUsersRpcRes, purRes, testRes, usageRes, settingsRes]) => {
      let loadedTools = (toolsRes.data as AITool[]) ?? [];
      const remoteSettings = parseAdminSettingsFromJson(
        (settingsRes.data as { value_en?: string | null } | null)?.value_en ??
          content['admin.tool_settings']?.value_en
      );
      const deletedSlugSet = new Set(remoteSettings.deletedTools ?? []);
      const missingCatalogTools = findMissingCatalogTools(loadedTools).filter(
        (tl) => !deletedSlugSet.has(tl.slug)
      );
      if (missingCatalogTools.length > 0 && loadedTools.length > 0) {
        const rowsToSeed = missingCatalogTools.map((tool) => ({
          name: tool.name,
          slug: tool.slug,
          description: tool.description,
          icon: tool.icon,
          category: tool.category,
          is_pro: tool.is_pro,
          usage_limit_free: tool.usage_limit_free,
          price: tool.price,
          rating: tool.rating,
          reviews_count: tool.reviews_count,
        }));
        const { data: insertedTools } = await supabase
          .from('ai_tools')
          .insert(rowsToSeed)
          .select();
        if (insertedTools && insertedTools.length > 0) {
          loadedTools = [...(insertedTools as AITool[]), ...loadedTools];
        }
      }
      setTools(mergeAdminManageableTools(loadedTools, remoteSettings.deletedTools ?? []));
      setResources((resRes.data as Resource[]) ?? []);
      const loadedUsers =
        !adminUsersRpcRes.error && Array.isArray(adminUsersRpcRes.data) && adminUsersRpcRes.data.length > 0
          ? (adminUsersRpcRes.data as Profile[])
          : ((usersRes.data as Profile[]) ?? []);
      setUsers(loadedUsers);
      setPurchases((purRes.data as Purchase[]) ?? []);
      setTestimonials((testRes.data as Testimonial[]) ?? []);
      setUsageLogs((usageRes.data as UsageLog[]) ?? []);
      setDataLoading(false);
    });
  }, [session, profile]);

  useEffect(() => {
    const token = session?.access_token;
    if (!token || profile?.role !== 'admin') return;
    let active = true;

    const authPayload = {
      accessToken: token,
      userEmail: profile.email,
      userName: profile.full_name,
      adminCode: verifiedAdminCode,
    };

    const syncSingleAdminRecord = async (params: {
      tranId?: string | null;
      caseId?: string | null;
      paymentId?: string | null;
      userId?: string | null;
      syncPurchaseRow?: boolean;
    }) => {
      if (!params.tranId && !params.caseId && !params.paymentId && !params.userId) return;
      try {
        const res = await fetchAdminPaymentRecord(authPayload, {
          tranId: params.tranId ?? undefined,
          caseId: params.caseId ?? undefined,
          paymentId: params.paymentId ?? undefined,
          userId: params.userId ?? undefined,
        });
        if (!active) return;

        if (res.walletUser) {
          const w = res.walletUser;
          setUserWallets((prev) => ({
            ...prev,
            [w.userId]: {
              ...(prev[w.userId] ?? {}),
              ...w,
            },
          }));
          setUsers((prev) =>
            prev.map((u) =>
              u.id === w.userId
                ? {
                    ...u,
                    ...(w.plan ? { plan: w.plan } : {}),
                    ...(w.role ? { role: w.role } : {}),
                    ...(w.accountName ? { full_name: w.accountName } : {}),
                    ...(w.pro_expires_at !== undefined ? { pro_expires_at: w.pro_expires_at } : {}),
                  }
                : u
            )
          );
        }

        if (res.payment) {
          const nextPay = res.payment;
          const deleted = deletedPurchaseKeysRef.current;
          const isDeleted =
            deleted.has(nextPay.id) ||
            Boolean(nextPay.uniquePaymentId && deleted.has(nextPay.uniquePaymentId)) ||
            Boolean(nextPay.tran_id && deleted.has(nextPay.tran_id)) ||
            Boolean(nextPay.invoiceNumber && deleted.has(nextPay.invoiceNumber));
          if (!isDeleted) {
            setAdminPayments((prev) => {
              const next = upsertSingleAdminPayment(prev, nextPay);
              const nextSummary = computeAdminPaymentsSummary(next, []);
              setPurchasesBadgeCount(
                Math.max(nextSummary.actionableCount ?? 0, nextSummary.unreadAlertsCount ?? 0)
              );
              return next;
            });
          }
        }

        if (params.syncPurchaseRow && params.tranId && isSupabaseConfigured) {
          const safeTran = params.tranId.replace(/[,()]/g, '');
          if (safeTran) {
            void supabase
              .from('purchases')
              .select('*')
              .or(`id.eq.${safeTran},invoice_number.eq.${safeTran}`)
              .limit(1)
              .then(({ data }) => {
                if (!active || !data || data.length === 0) return;
                const row = data[0] as Purchase;
                const deleted = deletedPurchaseKeysRef.current;
                if (
                  deleted.has(row.id) ||
                  (row.invoice_number && deleted.has(row.invoice_number))
                ) {
                  return;
                }
                setPurchases((prev) => {
                  const idx = prev.findIndex((p) => p.id === row.id);
                  if (idx >= 0) {
                    const next = [...prev];
                    next[idx] = row;
                    return next;
                  }
                  return [row, ...prev];
                });
              });
          }
        }
      } catch {
        // Keep current dashboard state on transient lookup failures
      }
    };

    return (() => {
      const stop = subscribePaymentEventsStream({
        accessToken: token,
        userEmail: profile.email ?? null,
        userId: session.user?.id ?? null,
        isAdmin: true,
        adminCode: verifiedAdminCode,
        onEvent: (evt) => {
          if (evt.type === 'wallet_updated') {
            const targetId = typeof evt.userId === 'string' ? evt.userId : null;
            if (targetId) {
              const nextPlan = evt.plan === 'pro' || evt.plan === 'free' ? evt.plan : undefined;
              const nextRole =
                evt.role === 'admin' || evt.role === 'teacher' || evt.role === 'user'
                  ? evt.role
                  : undefined;
              const nextName =
                typeof evt.fullName === 'string' && evt.fullName.trim()
                  ? evt.fullName
                  : undefined;
              const nextProExpiry =
                typeof evt.proExpiresAt === 'string' || evt.proExpiresAt === null
                  ? evt.proExpiresAt
                  : undefined;
              const nextCredit = typeof evt.credit === 'number' ? evt.credit : undefined;
              const nextBalance = typeof evt.balance === 'number' ? evt.balance : undefined;

              setUsers((prev) =>
                prev.map((u) =>
                  u.id === targetId
                    ? {
                        ...u,
                        ...(nextPlan !== undefined ? { plan: nextPlan } : {}),
                        ...(nextRole !== undefined ? { role: nextRole } : {}),
                        ...(nextName !== undefined ? { full_name: nextName } : {}),
                        ...(nextProExpiry !== undefined ? { pro_expires_at: nextProExpiry } : {}),
                      }
                    : u
                )
              );

              if (nextCredit !== undefined || nextBalance !== undefined || nextPlan !== undefined) {
                setUserWallets((prev) => {
                  const existing = prev[targetId];
                  if (!existing) return prev;
                  return {
                    ...prev,
                    [targetId]: {
                      ...existing,
                      ...(nextCredit !== undefined ? { credit: nextCredit } : {}),
                      ...(nextBalance !== undefined ? { balance: nextBalance } : {}),
                      ...(nextPlan !== undefined ? { plan: nextPlan } : {}),
                      ...(nextRole !== undefined ? { role: nextRole } : {}),
                      ...(nextName !== undefined ? { accountName: nextName } : {}),
                      ...(nextProExpiry !== undefined ? { pro_expires_at: nextProExpiry } : {}),
                      updatedAt: new Date().toISOString(),
                    },
                  };
                });
              }

              if (nextCredit === undefined) {
                void syncSingleAdminRecord({ userId: targetId });
              }
            }
          } else if (evt.type === 'user_deleted') {
            const targetId = typeof evt.userId === 'string' ? evt.userId : null;
            const targetEmail =
              typeof evt.email === 'string' && evt.email.trim()
                ? evt.email.trim().toLowerCase()
                : null;
            if (targetId || targetEmail) {
              const matchesDeleted = (uid?: string | null, em?: string | null) =>
                Boolean(targetId && uid === targetId) ||
                Boolean(targetEmail && em && em.trim().toLowerCase() === targetEmail);
              setUsers((prev) => prev.filter((u) => !matchesDeleted(u.id, u.email)));
              setUserWallets((prev) => {
                const next: Record<string, AdminUserWalletItem> = {};
                for (const [k, v] of Object.entries(prev)) {
                  if (!matchesDeleted(k, v.email) && !matchesDeleted(v.userId, v.email)) {
                    next[k] = v;
                  }
                }
                return next;
              });
              setPurchases((prev) => prev.filter((p) => !matchesDeleted(p.user_id, null)));
              setAdminPayments((prev) =>
                prev.filter((ap) => !matchesDeleted(ap.userId, ap.userEmail))
              );
              setCreditGrants((prev) => prev.filter((g) => !matchesDeleted(g.userId, g.email)));
              setUsageLogs((prev) => prev.filter((l) => !matchesDeleted(l.user_id, null)));
            }
          } else if (
            evt.type === 'pending_purchase_created' ||
            evt.type === 'manual_case_created' ||
            evt.type === 'manual_case_resolved' ||
            evt.type === 'payment_approved' ||
            evt.type === 'payment_rejected' ||
            evt.type === 'payments_updated'
          ) {
            if (
              evt.type === 'payments_updated' &&
              (evt.action === 'deleted' || evt.action === 'purchases_deleted')
            ) {
              const ids = Array.isArray(evt.ids) ? evt.ids.map((v) => String(v)) : [];
              const keySet = new Set(
                [typeof evt.tranId === 'string' ? evt.tranId : '', ...ids].filter(Boolean)
              );
              if (keySet.size > 0) {
                setPurchases((prev) =>
                  prev.filter(
                    (p) =>
                      !keySet.has(p.id) &&
                      !(p.invoice_number && keySet.has(p.invoice_number))
                  )
                );
                setAdminPayments((prev) => {
                  const next = prev.filter(
                    (ap) =>
                      !keySet.has(ap.id) &&
                      !(ap.uniquePaymentId && keySet.has(ap.uniquePaymentId)) &&
                      !(ap.tran_id && keySet.has(ap.tran_id)) &&
                      !(ap.invoiceNumber && keySet.has(ap.invoiceNumber))
                  );
                  const nextSummary = computeAdminPaymentsSummary(next, []);
                  setPurchasesBadgeCount(
                    Math.max(nextSummary.actionableCount ?? 0, nextSummary.unreadAlertsCount ?? 0)
                  );
                  return next;
                });
              }
              return;
            }

            const tranId = typeof evt.tranId === 'string' ? evt.tranId : null;
            const caseId = typeof evt.caseId === 'string' ? evt.caseId : null;
            const userId = typeof evt.userId === 'string' ? evt.userId : null;

            if (tranId && evt.type === 'payment_approved') {
              setPurchases((prev) =>
                prev.map((p) =>
                  p.id === tranId || p.invoice_number === tranId
                    ? { ...p, status: 'completed' }
                    : p
                )
              );
              setInvoicePurchase((prev) =>
                prev && (prev.id === tranId || prev.invoice_number === tranId)
                  ? { ...prev, status: 'completed' }
                  : prev
              );
            }

            void syncSingleAdminRecord({
              tranId,
              caseId,
              userId,
              syncPurchaseRow:
                evt.type === 'payment_approved' ||
                evt.type === 'manual_case_resolved' ||
                evt.type === 'payments_updated',
            });
          } else if (evt.type === 'system_settings_updated') {
            if (typeof evt.creditPerUsd === 'number' && evt.creditPerUsd > 0) {
              setWalletRate(evt.creditPerUsd);
              setAdminRateInput(String(evt.creditPerUsd));
            }
            if (
              typeof evt.defaultCreditExpiryDays === 'number' &&
              evt.defaultCreditExpiryDays >= 0
            ) {
              setCreditExpiryDays(evt.defaultCreditExpiryDays);
              setAdminExpiryInput(String(evt.defaultCreditExpiryDays));
            }
            refreshContent();
            window.dispatchEvent(new Event('edu-tool-settings-updated'));
          }
        },
      });
      return () => {
        active = false;
        stop();
      };
    })();
  }, [session?.access_token, session?.user?.id, profile?.role, profile?.email, profile?.full_name, verifiedAdminCode]);

  async function refreshCreditGrants() {
    if (!session?.user || profile?.role !== 'admin') return;
    setCreditGrantsLoading(true);
    try {
      const res = await fetchAdminCreditGrants(
        {
          accessToken: session.access_token,
          userEmail: profile.email,
          userName: profile.full_name,
          adminCode: verifiedAdminCode,
        },
        150
      );
      const deletedGrants = deletedGrantIdsRef.current;
      setCreditGrants(
        Array.isArray(res.grants)
          ? res.grants.filter((g) => !deletedGrants.has(g.id))
          : []
      );
    } catch {
      // Credit grants endpoint unavailable in purely static mode
    } finally {
      setCreditGrantsLoading(false);
    }
  }

  async function refreshUserWallets() {
    if (!session?.user || profile?.role !== 'admin') return;
    const authPayload = {
      accessToken: session.access_token,
      userEmail: profile.email,
      userName: profile.full_name,
      adminCode: verifiedAdminCode,
    };
    const [walletsRes, paymentsRes] = await Promise.allSettled([
      fetchAdminUserWallets(authPayload),
      fetchAdminPayments(authPayload, { reconcile: false }),
    ]);
    if (walletsRes.status === 'fulfilled') {
      const res = walletsRes.value;
      if (typeof res.creditPerUsd === 'number' && res.creditPerUsd > 0) {
        setWalletRate(res.creditPerUsd);
        setAdminRateInput(String(res.creditPerUsd));
      }
      if (typeof res.defaultCreditExpiryDays === 'number' && res.defaultCreditExpiryDays >= 0) {
        setCreditExpiryDays(res.defaultCreditExpiryDays);
        setAdminExpiryInput(String(res.defaultCreditExpiryDays));
      }
      const nextMap: Record<string, AdminUserWalletItem> = {};
      if (Array.isArray(res?.users)) {
        for (const item of res.users) {
          nextMap[item.userId] = item;
        }
      }
      setUserWallets(nextMap);
    }
    if (paymentsRes.status === 'fulfilled') {
      const deleted = deletedPurchaseKeysRef.current;
      setAdminPayments(
        Array.isArray(paymentsRes.value.payments)
          ? paymentsRes.value.payments.filter(
              (ap) =>
                !deleted.has(ap.id) &&
                !(ap.uniquePaymentId && deleted.has(ap.uniquePaymentId)) &&
                !(ap.tran_id && deleted.has(ap.tran_id)) &&
                !(ap.invoiceNumber && deleted.has(ap.invoiceNumber))
            )
          : []
      );
    }
    void refreshCreditGrants();
  }

  async function handleDeleteCreditGrant(grant: AdminCreditGrantItem) {
    if (deletingGrantId) return;
    deletedGrantIdsRef.current.add(grant.id);
    setDeletingGrantId(grant.id);
    setCreditGrantNotice(null);
    setCreditGrants((prev) => prev.filter((item) => item.id !== grant.id));
    try {
      const res = await deleteAdminCreditGrantApi(
        {
          accessToken: session?.access_token,
          userEmail: profile?.email,
          userName: profile?.full_name,
          adminCode: verifiedAdminCode,
        },
        {
          transactionId: grant.id,
          userId: grant.userId,
          createdAt: grant.createdAt,
          creditDelta: grant.creditDelta,
        }
      );
      setUserWallets((prev) => ({
        ...prev,
        [res.user.userId]: res.user,
      }));
      const targetEmail = (res.user.email || grant.email || '').trim().toLowerCase();
      setUsers((prev) =>
        prev.map((u) => {
          const emailMatches =
            targetEmail.length > 0 && (u.email || '').trim().toLowerCase() === targetEmail;
          if (u.id !== res.user.userId && !emailMatches) return u;
          return {
            ...u,
            plan: res.user.plan ?? u.plan,
          };
        })
      );
      recordDeletionHistory([
        {
          id: `grant:${grant.id}:${new Date().toISOString()}`,
          recordType: 'credit_grant',
          label: grant.description || (grant.type === 'topup' ? 'Top-Up' : 'Credit Adjustment'),
          userEmail: res.user.email || grant.email || '',
          userName: res.user.accountName || grant.accountName || 'Student',
          amountUsd: grant.amountUsd ?? null,
          creditDelta: grant.creditDelta,
          deletedAt: new Date().toISOString(),
        },
      ]);
      setCreditGrantNotice({
        ok: true,
        text:
          lang === 'km'
            ? `បានលុបប្រតិបត្តិការសម្រាប់ ${res.user.email || grant.email || grant.userId} · សមតុល្យថ្មី៖ ${res.user.credit.toLocaleString()} Credit ($${res.user.balance.toFixed(2)})`
            : `Deleted grant for ${res.user.email || grant.email || grant.userId} · New balance: ${res.user.credit.toLocaleString()} Credits ($${res.user.balance.toFixed(2)})`,
      });
      void refreshCreditGrants();
    } catch (err) {
      setCreditGrantNotice({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : lang === 'km'
              ? 'មិនអាចលុបប្រតិបត្តិការ Credit នេះបានទេ។'
              : 'Unable to delete credit grant record.',
      });
    } finally {
      setDeletingGrantId(null);
    }
  }

  async function handleSaveAdminCreditExpiry(targetDays: number | null) {
    setAdminExpirySaving(true);
    setAdminExpiryNotice(null);
    try {
      const res = await updateAdminCreditExpiry(
        {
          accessToken: session?.access_token,
          userEmail: profile?.email,
          userName: profile?.full_name,
          adminCode: verifiedAdminCode,
        },
        targetDays
      );
      setCreditExpiryDays(res.defaultCreditExpiryDays);
      setAdminExpiryInput(String(res.defaultCreditExpiryDays));
      window.dispatchEvent(new Event('edu-tool-settings-updated'));
      setAdminExpiryNotice({
        ok: true,
        text:
          res.defaultCreditExpiryDays === 0
            ? lang === 'km'
              ? 'បានកំណត់៖ Credit មិនផុតកំណត់ទេ (0 ថ្ងៃ)។'
              : 'Updated: Credits never expire (0 days).'
            : lang === 'km'
              ? `បានកំណត់សុពលភាព Credit ថ្មី៖ ${res.defaultCreditExpiryDays} ថ្ងៃ (ផុតកំណត់ស្វ័យប្រវត្តិទោះសល់ Credit)`
              : `Default credit validity updated to ${res.defaultCreditExpiryDays} days (auto-expires unused credits).`,
      });
    } catch (err) {
      setAdminExpiryNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to update credit expiry policy.',
      });
    } finally {
      setAdminExpirySaving(false);
    }
  }

  async function handleSaveAdminCreditRate(targetRate: number | null) {
    setAdminRateSaving(true);
    setAdminRateNotice(null);
    try {
      const res = await updateAdminCreditRate(
        {
          accessToken: session?.access_token,
          userEmail: profile?.email,
          userName: profile?.full_name,
          adminCode: verifiedAdminCode,
        },
        targetRate
      );
      setWalletRate(res.creditPerUsd);
      setAdminRateInput(String(res.creditPerUsd));
      window.dispatchEvent(new Event('edu-tool-settings-updated'));
      await refreshUserWallets();
      setAdminRateNotice({
        ok: true,
        text:
          lang === 'km'
            ? `បានកំណត់អត្រាថ្មី៖ $1.00 = ${res.creditPerUsd} Credit (លំនាំដើមប្រព័ន្ធ = ${res.defaultCreditPerUsd} Credit)`
            : `Active rate updated to $1.00 = ${res.creditPerUsd} Credits (System default: ${res.defaultCreditPerUsd} Credits)`,
      });
    } catch (err) {
      setAdminRateNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to update credit rate.',
      });
    } finally {
      setAdminRateSaving(false);
    }
  }

  async function handleDeletePurchases(ids: string[]) {
    if (ids.length === 0) return;
    const authPayload = {
      accessToken: session?.access_token,
      userEmail: profile?.email,
      userName: profile?.full_name,
      adminCode: verifiedAdminCode,
    };
    const targets = resolvePurchaseDeletionTargets(ids, purchases, adminPayments);
    const allDeletionKeys = collectPurchaseDeletionKeys(ids, purchases, adminPayments);
    const removedKeySet = new Set(allDeletionKeys);
    for (const k of allDeletionKeys) {
      deletedPurchaseKeysRef.current.add(k);
    }

    const nowIso = new Date().toISOString();
    const deletedEntries: DeletionHistoryEntry[] = [];
    for (const row of mergedPurchases) {
      if (
        !removedKeySet.has(row.id) &&
        !(row.invoice_number && removedKeySet.has(row.invoice_number))
      ) {
        continue;
      }
      const matchedUser = users.find((u) => u.id === row.user_id);
      const matchedWallet = userWallets[row.user_id];
      const matchedPayment = adminPayments.find(
        (ap) =>
          ap.id === row.id ||
          (row.invoice_number &&
            (ap.invoiceNumber === row.invoice_number || ap.tran_id === row.invoice_number))
      );
      deletedEntries.push({
        id: `purchase:${row.id}:${nowIso}`,
        recordType: 'purchase',
        label: row.invoice_number || row.payment_method || row.id,
        userEmail: matchedUser?.email || matchedWallet?.email || matchedPayment?.userEmail || '',
        userName:
          matchedUser?.full_name ||
          matchedWallet?.accountName ||
          matchedPayment?.userName ||
          'Student',
        amountUsd: Number(row.amount || 0),
        creditDelta: Number(matchedPayment?.credits || 0) || null,
        deletedAt: nowIso,
      });
    }

    // Optimistically remove immediately on the first click so UI never bounces or stalls
    setPurchases((prev) =>
      prev.filter(
        (item) =>
          !removedKeySet.has(item.id) &&
          !(item.invoice_number && removedKeySet.has(item.invoice_number))
      )
    );
    setAdminPayments((prev) =>
      prev.filter(
        (item) =>
          !removedKeySet.has(item.id) &&
          !(item.uniquePaymentId && removedKeySet.has(item.uniquePaymentId)) &&
          !(item.tran_id && removedKeySet.has(item.tran_id)) &&
          !(item.invoiceNumber && removedKeySet.has(item.invoiceNumber))
      )
    );
    if (invoicePurchase && removedKeySet.has(invoicePurchase.id)) {
      setInvoicePurchase(null);
    }
    if (editingInvoicePurchase && removedKeySet.has(editingInvoicePurchase.id)) {
      setEditingInvoicePurchase(null);
    }
    recordDeletionHistory(deletedEntries);

    const invoiceTargets = Array.from(
      new Set(
        allDeletionKeys.filter(
          (k) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)
        )
      )
    );
    const uuidTargets = Array.from(
      new Set(
        allDeletionKeys.filter((k) =>
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)
        )
      )
    );

    const ops: Promise<unknown>[] = [];
    if (allDeletionKeys.length > 0) {
      ops.push(deleteAdminPurchasesApi(authPayload, allDeletionKeys));
    }
    if (isSupabaseConfigured) {
      if (uuidTargets.length > 0) {
        ops.push(
          Promise.resolve(
            supabase.from('purchases').delete().in('id', uuidTargets)
          ).catch(() => undefined)
        );
      }
      if (invoiceTargets.length > 0) {
        ops.push(
          Promise.resolve(
            supabase.from('purchases').delete().in('invoice_number', invoiceTargets)
          ).catch(() => undefined)
        );
      }
    }
    if (targets.paymentIds.length > 0) {
      ops.push(deleteAdminPaymentsApi(authPayload, Array.from(new Set([...targets.paymentIds, ...allDeletionKeys]))));
    }
    await Promise.all(ops);

    try {
      const rawOverrides = window.localStorage.getItem('edu-invoice-overrides-v1');
      if (rawOverrides) {
        const parsed = JSON.parse(rawOverrides) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object') {
          let changed = false;
          for (const id of removedKeySet) {
            if (id in parsed) {
              delete parsed[id];
              changed = true;
            }
          }
          if (changed) {
            window.localStorage.setItem('edu-invoice-overrides-v1', JSON.stringify(parsed));
          }
        }
      }
    } catch {
      // Ignore storage cleanup errors
    }
    window.dispatchEvent(
      new CustomEvent('edu:admin-payments-updated', {
        detail: { deletedKeys: allDeletionKeys },
      })
    );
  }

  async function handleConfirmPurchase(p: Purchase) {
    if (!p?.id || confirmingPurchaseId) return;
    setConfirmingPurchaseId(p.id);
    setPurchaseActionNotice(null);
    try {
      const authPayload = {
        accessToken: session?.access_token,
        userEmail: profile?.email,
        userName: profile?.full_name,
        adminCode: verifiedAdminCode,
      };
      if (session?.access_token) {
        const res = await confirmAdminPurchaseApi(authPayload, {
          purchaseId: p.id,
          invoiceNumber: p.invoice_number ?? null,
        });
        if (isSupabaseConfigured) {
          await Promise.resolve(
            supabase
              .from('purchases')
              .update({
                status: 'completed',
                ...(res.proExpiresAt ? { expires_at: res.proExpiresAt } : {}),
              })
              .eq('id', p.id)
          ).catch(() => undefined);
        }
        setPurchaseActionNotice({
          ok: true,
          text: res.alreadyProcessed
            ? lang === 'km'
              ? `វិក្កយបត្រ ${p.invoice_number || p.id.slice(0, 8)} ត្រូវបានបញ្ជាក់រួចហើយ។`
              : `Purchase ${p.invoice_number || p.id.slice(0, 8)} was already confirmed.`
            : lang === 'km'
              ? `បានបញ្ជាក់វិក្កយបត្រ ${p.invoice_number || p.id.slice(0, 8)} (+${res.creditsAdded.toLocaleString()} Credit) ជោគជ័យ!`
              : `Confirmed purchase ${p.invoice_number || p.id.slice(0, 8)} (+${res.creditsAdded.toLocaleString()} Credits)!`,
        });
      } else if (isSupabaseConfigured) {
        const { error } = await supabase
          .from('purchases')
          .update({ status: 'completed' })
          .eq('id', p.id);
        if (error) throw new Error(error.message);
      }

      const nextStatusPurchase: Purchase = { ...p, status: 'completed' };
      setPurchases((prev) => prev.map((item) => (item.id === p.id ? nextStatusPurchase : item)));
      setAdminPayments((prev) =>
        prev.map((ap) =>
          ap.id === p.id ||
          ap.tran_id === p.id ||
          ap.uniquePaymentId === p.id ||
          (p.invoice_number && (ap.invoiceNumber === p.invoice_number || ap.tran_id === p.invoice_number))
            ? { ...ap, status: 'paid', isExpired: false, webhookVerifiedAt: new Date().toISOString() }
            : ap
        )
      );
      if (invoicePurchase?.id === p.id) {
        setInvoicePurchase(nextStatusPurchase);
      }
      if (session?.access_token) {
        void fetchAdminPaymentRecord(authPayload, {
          tranId: p.invoice_number || p.id,
          userId: p.user_id,
        })
          .then((recordRes) => {
            if (recordRes.walletUser) {
              const w = recordRes.walletUser;
              setUserWallets((prev) => ({
                ...prev,
                [w.userId]: { ...(prev[w.userId] ?? {}), ...w },
              }));
            }
            if (recordRes.payment) {
              const nextPay = recordRes.payment;
              setAdminPayments((prev) => upsertSingleAdminPayment(prev, nextPay));
            }
          })
          .catch(() => undefined);
      }
      window.dispatchEvent(
        new CustomEvent('edu:admin-payments-updated', {
          detail: {
            tranId: p.invoice_number || p.id,
            userId: p.user_id,
          },
        })
      );
      window.dispatchEvent(new Event('edu:user-notifications-updated'));
      window.dispatchEvent(new Event('edu-wallet-updated'));
    } catch (err) {
      setPurchaseActionNotice({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : lang === 'km'
              ? 'មិនអាចបញ្ជាក់ការទិញនេះបានទេ។'
              : 'Failed to confirm purchase.',
      });
    } finally {
      setConfirmingPurchaseId(null);
    }
  }

  useEffect(() => {
    if (!session?.user || profile?.role !== 'admin' || !codeVerified) return;
    void refreshUserWallets();
  }, [session?.access_token, session?.user?.id, profile?.role, codeVerified, verifiedAdminCode]);

  function applyManagedUserResult(result: AdminManageUserResponse) {
    if (typeof result.creditPerUsd === 'number' && result.creditPerUsd > 0) {
      setWalletRate(result.creditPerUsd);
      setAdminRateInput(String(result.creditPerUsd));
    }
    setUserWallets((prev) => ({
      ...prev,
      [result.user.userId]: result.user,
    }));
    const targetEmail = (result.user.email || '').trim().toLowerCase();
    setUsers((prev) =>
      prev.map((u) => {
        const emailMatches =
          targetEmail.length > 0 && (u.email || '').trim().toLowerCase() === targetEmail;
        if (u.id !== result.user.userId && !emailMatches) return u;
        return {
          ...u,
          full_name: result.user.accountName || u.full_name,
          plan: result.user.plan ?? u.plan,
          pro_expires_at:
            result.user.pro_expires_at !== undefined
              ? result.user.pro_expires_at
              : u.pro_expires_at,
          pro_daily_limit:
            result.user.pro_daily_limit !== undefined
              ? result.user.pro_daily_limit
              : u.pro_daily_limit,
          role: result.user.role ?? u.role,
        };
      })
    );
    void refreshCreditGrants();
  }

  const mergedPurchases = useMemo(() => {
    void invoiceOverridesVersion;
    const overrides = loadLocalInvoiceOverrides();
    const deletedKeys = deletedPurchaseKeysRef.current;
    const list: Purchase[] = [];
    const seenIds = new Set<string>();
    const seenInvoices = new Set<string>();

    for (const rawP of purchases) {
      if (
        deletedKeys.has(rawP.id) ||
        (rawP.invoice_number && deletedKeys.has(rawP.invoice_number))
      ) {
        continue;
      }
      const applied = applyInvoicePurchaseOverride(rawP, overrides[rawP.id]);
      list.push(applied);
      seenIds.add(applied.id);
      if (applied.invoice_number) {
        seenInvoices.add(applied.invoice_number.trim().toLowerCase());
      }
    }

    for (const ap of adminPayments) {
      const canonicalTran = (ap.tran_id || ap.uniquePaymentId || ap.id || '').trim();
      const canonicalInv = (ap.invoiceNumber || canonicalTran).trim();
      const invLower = canonicalInv.toLowerCase();
      if (
        deletedKeys.has(ap.id) ||
        (ap.uniquePaymentId && deletedKeys.has(ap.uniquePaymentId)) ||
        (ap.tran_id && deletedKeys.has(ap.tran_id)) ||
        (ap.invoiceNumber && deletedKeys.has(ap.invoiceNumber)) ||
        (canonicalTran && deletedKeys.has(canonicalTran)) ||
        (canonicalInv && deletedKeys.has(canonicalInv))
      ) {
        continue;
      }
      if (
        seenIds.has(ap.id) ||
        (canonicalTran && seenIds.has(canonicalTran)) ||
        (invLower && seenInvoices.has(invLower))
      ) {
        continue;
      }
      const rawUsd =
        ap.currency === 'KHR'
          ? Math.round((Number(ap.amountUsd || 0) / 4000) * 100) / 100
          : Number(ap.amountUsd || 0);
      const mappedStatus: Purchase['status'] =
        ap.status === 'paid' || ap.status === 'credited'
          ? 'completed'
          : ap.status === 'failed'
            ? 'failed'
            : 'pending';
      const synthetic: Purchase = {
        id: ap.id,
        user_id: ap.userId,
        item_type: ap.billingCycle ? 'plan' : 'tool',
        item_id: null,
        amount: rawUsd,
        currency: 'USD',
        payment_method: ap.method || 'KHQR',
        status: mappedStatus,
        card_last4: null,
        billing_cycle: ap.billingCycle ?? null,
        plan_months: ap.billingCycle === '1y' ? 12 : ap.billingCycle === '1m' ? 1 : null,
        invoice_number: canonicalInv || null,
        expires_at: ap.expiresAt ?? null,
        note: ap.adminNote ?? null,
        created_at: ap.webhookVerifiedAt || ap.createdAt,
      };
      const applied = applyInvoicePurchaseOverride(synthetic, overrides[synthetic.id]);
      list.push(applied);
      seenIds.add(applied.id);
      if (canonicalTran) seenIds.add(canonicalTran);
      if (invLower) seenInvoices.add(invLower);
    }

    return list.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  }, [purchases, adminPayments, invoiceOverridesVersion]);

  const adminInvoiceOptions = useMemo<InvoiceOptionItem[]>(() => {
    const rate = Math.max(1, walletRate || DEFAULT_CREDITS_PER_USD);
    const items: InvoiceOptionItem[] = mergedPurchases.slice(0, 80).map((p) => {
      const exactPay = adminPayments.find(
        (ap) =>
          ap.id === p.id ||
          (p.invoice_number &&
            (ap.invoiceNumber === p.invoice_number || ap.tran_id === p.invoice_number))
      );
      const matchedUser = users.find((u) => u.id === p.user_id);
      const matchedWallet = userWallets[p.user_id];
      const matchedTool = p.item_type === 'tool' ? tools.find((tl) => tl.id === p.item_id) : undefined;
      const amt = Number(p.amount) || 0;
      const creditsVal = exactPay?.credits ?? Math.round(amt * rate);
      const invCode = p.invoice_number || `INV-${p.id.slice(0, 8).toUpperCase()}`;
      const ownerLabel =
        matchedUser?.email ??
        matchedWallet?.email ??
        exactPay?.userEmail ??
        matchedUser?.full_name ??
        p.user_id.slice(0, 8);
      return {
        purchase: p,
        credits: creditsVal,
        itemName: matchedTool ? translateTool(matchedTool, lang).name : undefined,
        label: `#${invCode} · ${ownerLabel} · $${amt.toFixed(2)} · ${creditsVal.toLocaleString()} CR`,
      };
    });
    return items;
  }, [adminPayments, lang, mergedPurchases, tools, userWallets, users, walletRate]);

  const purchaseTotalUsdByUserId = useMemo(() => {
    const totals = new Map<string, number>();
    for (const p of mergedPurchases) {
      if (p.status !== 'completed') continue;
      totals.set(p.user_id, Number(((totals.get(p.user_id) ?? 0) + (Number(p.amount) || 0)).toFixed(2)));
    }
    return totals;
  }, [mergedPurchases]);

  function handleManagePurchaseCustomer(p: Purchase) {
    setUserModalMode('purchase');
    const matchedProfile = users.find((u) => u.id === p.user_id);
    if (matchedProfile) {
      setEditingUser(matchedProfile);
      setShowUserModal(true);
      return;
    }
    const wallet = userWallets[p.user_id];
    const ap = adminPayments.find((item) => item.id === p.id || item.userId === p.user_id);
    const resolvedEmail = wallet?.email || ap?.userEmail || null;
    const byEmail = resolvedEmail
      ? users.find((u) => (u.email || '').trim().toLowerCase() === resolvedEmail.trim().toLowerCase())
      : undefined;
    if (byEmail) {
      setEditingUser(byEmail);
      setShowUserModal(true);
      return;
    }
    setEditingUser({
      id: p.user_id,
      email: resolvedEmail,
      full_name: wallet?.accountName || ap?.userName || null,
      avatar_url: null,
      plan: wallet?.plan ?? 'free',
      role: wallet?.role ?? 'user',
      pro_expires_at: wallet?.pro_expires_at ?? null,
      pro_daily_limit: wallet?.pro_daily_limit ?? null,
      created_at: p.created_at,
    });
    setShowUserModal(true);
  }

  // Sync archived months from site_content and auto-rollover past months
  useEffect(() => {
    if (dataLoading) return;
    let seedArchives = loadLocalArchives();
    const remoteRaw = content['analytics.monthlyArchives']?.value_en;
    if (remoteRaw) {
      try {
        const parsed = JSON.parse(remoteRaw);
        if (Array.isArray(parsed) && parsed.length > seedArchives.length) {
          seedArchives = parsed as MonthlyAnalyticsArchive[];
        }
      } catch {
        // ignore invalid remote JSON
      }
    }

    const rolled = rolloverMonthlyArchives({
      usageLogs,
      purchases: mergedPurchases,
      tools,
      existingArchives: seedArchives,
      currentMonthKey,
    });
    setMonthlyArchives(rolled.archives);
    if (rolled.changed || rolled.archives.length > seedArchives.length) {
      saveLocalArchives(rolled.archives);
      if (profile?.role === 'admin' && codeVerified) {
        const json = JSON.stringify(rolled.archives);
        void (async () => {
          try {
            await supabase.from('site_content').upsert(
              {
                section: 'analytics',
                key: 'monthlyArchives',
                value_en: json,
                value_km: json,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'section,key' }
            );
          } catch {
            // ignore optional cloud sync failure
          }
        })();
      }
    }
  }, [dataLoading, usageLogs, mergedPurchases, tools, content, currentMonthKey, profile?.role, codeVerified]);

  if (loading) {
    return (
      <div className="pt-16 section py-20">
        <div className="card p-8 h-96 animate-pulse" />
      </div>
    );
  }
  if (!session) return <Navigate to="/login" replace />;
  if (profile?.role !== 'admin') {
    return (
      <div className="px-4 pt-20 pb-24 min-h-screen flex items-center justify-center">
        <div className="card p-8 text-center max-w-md w-full">
          <Shield className="w-12 h-12 text-rose-500 mx-auto mb-3" />
          <h2 className="text-xl font-bold">{t('admin.accessDenied')}</h2>
          <Link to="/dashboard" className="btn-primary mt-4">
            {t('nav.dashboard')}
          </Link>
        </div>
      </div>
    );
  }

  // Admin code verification gate
  if (!codeVerified) {
    return (
      <div className="px-4 pt-20 pb-24 min-h-screen flex items-center justify-center">
        <div data-testid="admin-code-gate" className="card p-8 max-w-md w-full">
          <div className="grid place-items-center w-16 h-16 rounded-2xl bg-slate-100/90 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/[0.08] p-2.5 mx-auto mb-4 shadow-sm">
            <img
              src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
              alt="EDUCATION"
              className="w-full h-full object-contain"
            />
          </div>
          <h2 className="text-xl font-bold text-center">{t('admin.code.title')}</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 text-center mt-1">{t('admin.code.desc')}</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setCodeVerifying(true);
              setCodeError(null);
              const { data } = await supabase.rpc('verify_admin_code', { input_code: codeInput });
              setCodeVerifying(false);
              if (data) {
                const trimmedCode = codeInput.trim();
                try {
                  sessionStorage.setItem('edu_admin_code_verified', '1');
                  if (trimmedCode) {
                    sessionStorage.setItem('edu_admin_code_value', trimmedCode);
                  }
                } catch {
                  // ignore storage errors
                }
                if (trimmedCode) setVerifiedAdminCode(trimmedCode);
                setCodeVerified(true);
              } else {
                setCodeError(t('admin.code.invalid'));
              }
            }}
            className="mt-6 space-y-4"
          >
            <div className="relative">
              <input
                required
                type={showCodeInput ? 'text' : 'password'}
                autoComplete="current-password"
                data-testid="admin-code-input"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                placeholder={t('admin.code.placeholder')}
                className="input text-center font-mono px-11"
                autoFocus
              />
              <button
                type="button"
                data-testid="admin-code-toggle-btn"
                onClick={() => setShowCodeInput((prev) => !prev)}
                aria-label={
                  showCodeInput
                    ? lang === 'km'
                      ? 'លាក់លេខកូដ'
                      : 'Hide code'
                    : lang === 'km'
                      ? 'បង្ហាញលេខកូដ'
                      : 'Show code'
                }
                title={
                  showCodeInput
                    ? lang === 'km'
                      ? 'បិទ (Hide)'
                      : 'Hide'
                    : lang === 'km'
                      ? 'បង្ហាញ (Show)'
                      : 'Show'
                }
                className="absolute right-2.5 top-1/2 -translate-y-1/2 grid place-items-center h-8 w-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-white/[0.08] transition"
              >
                {showCodeInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {codeError && (
              <div className="text-sm text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-3 text-center">
                {codeError}
              </div>
            )}
            <button type="submit" disabled={codeVerifying} className="btn-primary w-full">
              {codeVerifying ? <Loader2 className="w-4 h-4 animate-spin" /> : t('admin.code.verify')}
            </button>
          </form>
          <Link to="/dashboard" className="btn-ghost w-full mt-2">
            {t('nav.dashboard')}
          </Link>
        </div>
      </div>
    );
  }

  const overviewLogs =
    selectedMonth === 'all' ? usageLogs : filterLogsByMonth(usageLogs, selectedMonth);
  const overviewPurchases =
    selectedMonth === 'all' ? mergedPurchases : filterPurchasesByMonth(mergedPurchases, selectedMonth);

  const analytics = computeAdminAnalytics({
    usageLogs: overviewLogs,
    tools,
    profiles: users,
    courses,
    posts,
  });

  const meteredBreakdown = computeMeteredUsageBreakdown(overviewLogs, tools);
  const userCohortAnalysis = analyzeUserCohorts({
    profiles: users,
    usageLogs,
    purchases: mergedPurchases,
  });

  const availableArchiveMonths = Array.from(
    new Set<string>([
      currentMonthKey,
      ...monthlyArchives.map((a) => a.monthKey),
      ...usageLogs.map((l) => getMonthKey(l.created_at)),
      ...mergedPurchases.map((p) => getMonthKey(p.created_at)),
    ])
  ).sort((a, b) => b.localeCompare(a));

  async function archiveSelectedMonth() {
    const targetMonth = selectedMonth === 'all' ? currentMonthKey : selectedMonth;
    const monthLogs = filterLogsByMonth(usageLogs, targetMonth);
    const monthPurchases = filterPurchasesByMonth(mergedPurchases, targetMonth).filter(
      (p) => p.status === 'completed'
    );
    const monthMetered = computeMeteredUsageBreakdown(monthLogs, tools);
    const monthAnalytics = computeAdminAnalytics({
      usageLogs: monthLogs,
      tools,
      profiles: users,
      courses,
      posts,
    });
    const activeUsers = new Set(monthLogs.map((l) => l.user_id));

    const snapshot: MonthlyAnalyticsArchive = {
      monthKey: targetMonth,
      archivedAt: new Date().toISOString(),
      totalUsage: monthLogs.length,
      revenue: monthPurchases.reduce((s, p) => s + Number(p.amount || 0), 0),
      purchasesCount: monthPurchases.length,
      activeUsersCount: activeUsers.size,
      meteredRuns: monthMetered.totalMeteredRuns,
      topToolName: monthAnalytics.mostReachedTool?.name ?? null,
    };

    const next = [
      snapshot,
      ...monthlyArchives.filter((a) => a.monthKey !== targetMonth),
    ].sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    setMonthlyArchives(next);
    saveLocalArchives(next);
    const json = JSON.stringify(next);
    try {
      await supabase.from('site_content').upsert(
        {
          section: 'analytics',
          key: 'monthlyArchives',
          value_en: json,
          value_km: json,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'section,key' }
      );
      refreshContent();
    } catch {
      // ignore if site_content isn't synced
    }
  }

  const tabs: { key: Tab; label: string; icon: typeof Shield }[] = [
    { key: 'overview', label: t('admin.overview'), icon: LayoutGrid },
    { key: 'tools', label: t('admin.tools'), icon: Wrench },
    { key: 'studio', label: lang === 'km' ? 'ស្ទូឌីយោ 4×6' : '4×6 Studio', icon: Shirt },
    { key: 'resources', label: t('admin.resources'), icon: BookOpen },
    { key: 'courses', label: t('admin.courses'), icon: GraduationCap },
    { key: 'purchases', label: t('admin.purchases'), icon: ShoppingCart },
    { key: 'users', label: t('admin.users'), icon: Users },
    { key: 'pricing', label: lang === 'km' ? 'កែតម្លៃ & Credit' : 'Pricing & Credits', icon: Coins },
    { key: 'moderation', label: t('admin.moderation'), icon: Flag },
    { key: 'testimonials', label: t('admin.testimonials'), icon: Star },
    { key: 'content', label: t('admin.content'), icon: FileText },
    { key: 'telegram', label: 'Telegram Bot', icon: Send },
    { key: 'system', label: t('admin.system'), icon: Cpu },
  ];

  async function deleteTool(id: string) {
    if (!confirm(t('admin.confirmDelete'))) return;
    const targetTool = tools.find((tl) => tl.id === id);
    if (!isCatalogFallbackId(id)) {
      await supabase.from('ai_tools').delete().eq('id', id);
    }
    setTools((prev) => prev.filter((tl) => tl.id !== id));
    if (targetTool?.slug) {
      const nextDeleted = Array.from(
        new Set([...(toolSettings.deletedTools ?? []), targetTool.slug])
      );
      const nextHome = Array.isArray(toolSettings.homeToolSlugs)
        ? toolSettings.homeToolSlugs.filter((s) => s !== targetTool.slug)
        : toolSettings.homeToolSlugs ?? null;
      await saveToolSettings({
        ...toolSettings,
        deletedTools: nextDeleted,
        homeToolSlugs: nextHome,
      });
    } else {
      window.dispatchEvent(new Event('edu-tool-settings-updated'));
    }
    window.dispatchEvent(new Event('edu-site-content-updated'));
  }

  async function deleteResource(id: string) {
    if (!confirm(t('admin.confirmDelete'))) return;
    await supabase.from('resources').delete().eq('id', id);
    setResources((prev) => prev.filter((r) => r.id !== id));
  }

  async function updateUserPlan(uid: string, plan: 'free' | 'pro') {
    if (updatingPlanUserId === uid) return;
    setUpdatingPlanUserId(uid);
    setPurchaseActionNotice(null);
    const targetUser = users.find((u) => u.id === uid);
    try {
      const managed = await adminManageUserProAndCredits(
        {
          accessToken: session?.access_token,
          userEmail: profile?.email,
          userName: profile?.full_name,
          adminCode: verifiedAdminCode,
        },
        {
          userId: uid,
          email: targetUser?.email || undefined,
          creditMode: 'none',
          plan,
          proDuration: plan === 'free' ? 'clear' : 'permanent',
          proExpiresAt: null,
        }
      );
      const patch =
        plan === 'free' ? { plan, pro_expires_at: null } : { plan, pro_expires_at: null };
      const { error } = await supabase.from('profiles').update(patch).eq('id', uid);
      if (error) {
        await supabase.from('profiles').update({ plan }).eq('id', uid);
      }
      applyManagedUserResult(managed);
      setPurchaseActionNotice({
        ok: true,
        text:
          lang === 'km'
            ? plan === 'pro'
              ? 'បានដំឡើងអ្នកប្រើប្រាស់ទៅ Pro ដោយជោគជ័យ។'
              : 'បានបន្ទាបអ្នកប្រើប្រាស់ទៅ Free ដោយជោគជ័យ។'
            : plan === 'pro'
              ? 'User upgraded to Pro successfully.'
              : 'User downgraded to Free successfully.',
      });
    } catch (err) {
      setPurchaseActionNotice({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : lang === 'km'
              ? 'មិនអាចកែប្រែស្ថានភាព Pro បានទេ។'
              : 'Failed to update user membership status.',
      });
    } finally {
      setUpdatingPlanUserId(null);
    }
  }

  async function extendUserPro(user: Profile, cycle: '1m' | '1y') {
    if (updatingPlanUserId === user.id) return;
    setUpdatingPlanUserId(user.id);
    setPurchaseActionNotice(null);
    const nextExpiry = computeProExpiryIso(cycle, new Date(), user.pro_expires_at);
    try {
      const managed = await adminManageUserProAndCredits(
        {
          accessToken: session?.access_token,
          userEmail: profile?.email,
          userName: profile?.full_name,
          adminCode: verifiedAdminCode,
        },
        {
          userId: user.id,
          email: user.email || undefined,
          creditMode: 'none',
          plan: 'pro',
          proDuration: cycle,
        }
      );
      const { error } = await supabase
        .from('profiles')
        .update({ plan: 'pro', pro_expires_at: nextExpiry })
        .eq('id', user.id);
      if (error) {
        await supabase.from('profiles').update({ plan: 'pro' }).eq('id', user.id);
      }
      applyManagedUserResult(managed);
    } catch (err) {
      setPurchaseActionNotice({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : lang === 'km'
              ? 'មិនអាចបន្ថែមរយៈពេល Pro បានទេ។'
              : 'Failed to extend Pro membership.',
      });
    } finally {
      setUpdatingPlanUserId(null);
    }
  }

  async function updateUserRole(uid: string, role: Role) {
    const target = users.find((u) => u.id === uid);
    await supabase.from('profiles').update({ role }).eq('id', uid);
    setUsers((prev) => prev.map((u) => (u.id === uid ? { ...u, role } : u)));
    try {
      await adminManageUserProAndCredits(
        {
          accessToken: session?.access_token,
          userEmail: profile?.email,
          userName: profile?.full_name,
          adminCode: verifiedAdminCode,
        },
        {
          userId: uid,
          email: target?.email || undefined,
          role,
          creditMode: 'none',
        }
      );
    } catch {
      // Supabase update already applied; ignore server mirror failure
    }
  }

  async function handleConfirmDeleteUser() {
    if (!pendingDeleteUser) return;
    const targetId = pendingDeleteUser.id;
    const targetEmail = (pendingDeleteUser.email || '').trim().toLowerCase();
    setDeletingUserId(targetId);
    setDeleteUserError(null);
    try {
      const res = await deleteAdminUserApi(
        {
          accessToken: session?.access_token,
          userEmail: profile?.email,
          userName: profile?.full_name,
          adminCode: verifiedAdminCode,
        },
        { userId: targetId, email: targetEmail || undefined }
      );

      if (!res.supabaseDeleted && isSupabaseConfigured && !targetId.startsWith('email:')) {
        await Promise.all([
          Promise.resolve(supabase.from('purchases').delete().eq('user_id', targetId)).catch(() => undefined),
          Promise.resolve(supabase.from('usage_logs').delete().eq('user_id', targetId)).catch(() => undefined),
          Promise.resolve(supabase.from('profiles').delete().eq('id', targetId)).catch(() => undefined),
        ]);
      }

      const deletedIds = new Set<string>([targetId, res.deletedUserId].filter(Boolean));
      const deletedEmailClean = (res.deletedEmail || targetEmail || '').trim().toLowerCase();
      if (deletedEmailClean) deletedIds.add(`email:${deletedEmailClean}`);

      const matchesDeletedUser = (uid?: string | null, email?: string | null) =>
        Boolean(uid && deletedIds.has(uid)) ||
        Boolean(deletedEmailClean && email && email.trim().toLowerCase() === deletedEmailClean);

      const removedPurchaseIds = new Set<string>();
      for (const p of purchases) {
        if (matchesDeletedUser(p.user_id, null)) removedPurchaseIds.add(p.id);
      }
      for (const ap of adminPayments) {
        if (matchesDeletedUser(ap.userId, ap.userEmail)) removedPurchaseIds.add(ap.id);
      }

      setUsers((prev) => prev.filter((u) => !matchesDeletedUser(u.id, u.email)));
      setUserWallets((prev) => {
        const next: Record<string, AdminUserWalletItem> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (!matchesDeletedUser(k, v.email) && !matchesDeletedUser(v.userId, v.email)) {
            next[k] = v;
          }
        }
        return next;
      });
      setPurchases((prev) => prev.filter((p) => !matchesDeletedUser(p.user_id, null)));
      setAdminPayments((prev) => prev.filter((ap) => !matchesDeletedUser(ap.userId, ap.userEmail)));
      setCreditGrants((prev) => prev.filter((g) => !matchesDeletedUser(g.userId, g.email)));
      setUsageLogs((prev) => prev.filter((l) => !matchesDeletedUser(l.user_id, null)));

      if (invoicePurchase && matchesDeletedUser(invoicePurchase.user_id, null)) {
        setInvoicePurchase(null);
      }
      if (editingInvoicePurchase && matchesDeletedUser(editingInvoicePurchase.user_id, null)) {
        setEditingInvoicePurchase(null);
      }

      if (removedPurchaseIds.size > 0) {
        try {
          const rawOverrides = window.localStorage.getItem('edu-invoice-overrides-v1');
          if (rawOverrides) {
            const parsed = JSON.parse(rawOverrides) as Record<string, unknown>;
            if (parsed && typeof parsed === 'object') {
              let changed = false;
              for (const rid of removedPurchaseIds) {
                if (rid in parsed) {
                  delete parsed[rid];
                  changed = true;
                }
              }
              if (changed) {
                window.localStorage.setItem('edu-invoice-overrides-v1', JSON.stringify(parsed));
              }
            }
          }
        } catch {
          // Ignore storage cleanup errors
        }
      }

      setPendingDeleteUser(null);
      setDeleteUserError(null);
      window.dispatchEvent(
        new CustomEvent('edu:admin-payments-updated', {
          detail: {
            userId: targetId,
            deletedKeys: Array.from(removedPurchaseIds),
          },
        })
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : lang === 'km'
            ? 'មិនអាចលុបអ្នកប្រើនេះបានទេ។'
            : 'Unable to delete user.';
      setDeleteUserError(msg);
      setAdminManageStatus({
        ok: false,
        text: msg,
      });
    } finally {
      setDeletingUserId(null);
    }
  }

  async function handleQuickEmailManage(e: React.FormEvent) {
    e.preventDefault();
    const normalizedEmail = adminEmailInput.trim().toLowerCase();
    if (!normalizedEmail) {
      setAdminManageStatus({
        ok: false,
        text: lang === 'km' ? 'សូមបញ្ចូលអ៊ីមែលអ្នកប្រើជាមុន' : 'Please enter a user email address.',
      });
      return;
    }

    const parsedNumeric = Math.floor(Math.abs(Number(adminCreditInput) || 0));
    const serverCreditMode: 'none' | 'add' | 'set' =
      adminCreditMode === 'none' ? 'none' : adminCreditMode === 'set' ? 'set' : 'add';
    const serverCreditAmount =
      adminCreditMode === 'deduct'
        ? -parsedNumeric
        : adminCreditMode === 'none'
          ? 0
          : parsedNumeric;

    const trimmedLimit = adminDailyLimitInput.trim();
    const numericLimit = Number(trimmedLimit);
    const hasDailyLimitChange =
      adminClearDailyLimit ||
      (trimmedLimit !== '' && Number.isFinite(numericLimit) && numericLimit >= 0);
    const parsedDailyLimit: number | null | undefined = adminClearDailyLimit
      ? null
      : trimmedLimit !== '' && Number.isFinite(numericLimit) && numericLimit >= 0
        ? Math.floor(numericLimit)
        : undefined;

    const trimmedCreditExpiry = adminCreditExpiryDate.trim();
    const trimmedCustomProExpiry = adminCustomProExpiry.trim();

    if (adminProDuration === 'custom' && !trimmedCustomProExpiry) {
      setAdminManageStatus({
        ok: false,
        text:
          lang === 'km'
            ? 'សូមជ្រើសរើសថ្ងៃផុតកំណត់ Pro'
            : 'Please pick a custom Pro expiration date.',
      });
      return;
    }

    if (
      adminCreditMode === 'none' &&
      adminProDuration === 'none' &&
      !hasDailyLimitChange &&
      !trimmedCreditExpiry
    ) {
      setAdminManageStatus({
        ok: false,
        text:
          lang === 'km'
            ? 'សូមជ្រើសរើសការកំណត់ Credit, Pro ឬកម្រិតប្រើប្រាស់'
            : 'Select a credit change, Pro plan action, or usage limit.',
      });
      return;
    }

    const matchedProfile = users.find(
      (u) => (u.email || '').trim().toLowerCase() === normalizedEmail
    );

    setAdminManageSaving(true);
    setAdminManageStatus(null);
    try {
      const customProIso =
        adminProDuration === 'custom' && trimmedCustomProExpiry
          ? new Date(`${trimmedCustomProExpiry}T23:59:59.000Z`).toISOString()
          : undefined;
      const res = await adminManageUserProAndCredits(
        {
          accessToken: session?.access_token,
          userEmail: profile?.email,
          userName: profile?.full_name,
          adminCode: verifiedAdminCode,
        },
        {
          userId: matchedProfile?.id,
          email: normalizedEmail,
          fullName: matchedProfile?.full_name || undefined,
          creditMode: serverCreditMode,
          creditAmount: serverCreditAmount,
          preserveUsd: adminPreserveUsd,
          creditExpiryMode: trimmedCreditExpiry
            ? 'custom'
            : serverCreditMode !== 'none'
              ? 'default'
              : 'keep',
          creditExpiresAt: trimmedCreditExpiry || undefined,
          proDuration: adminProDuration,
          ...(customProIso ? { proExpiresAt: customProIso } : {}),
          ...(parsedDailyLimit !== undefined ? { proDailyLimit: parsedDailyLimit } : {}),
          note: adminManageNote.trim() || undefined,
        }
      );

      // Keep Supabase client profile & userDailyLimits in sync as well if matched locally
      if (matchedProfile) {
        const profileUpdate: Record<string, unknown> = {
          credit: res.user.credit,
          balance: res.user.balance,
        };
        if (adminProDuration !== 'none') {
          profileUpdate.plan = adminProDuration === 'clear' ? 'free' : 'pro';
          profileUpdate.pro_expires_at =
            adminProDuration === 'custom'
              ? (customProIso ?? null)
              : adminProDuration === '1m' || adminProDuration === '1y'
                ? computeProExpiryIso(adminProDuration, new Date(), matchedProfile.pro_expires_at)
                : null;
        }
        if (parsedDailyLimit !== undefined) {
          profileUpdate.pro_daily_limit = parsedDailyLimit;
        }
        await supabase.from('profiles').update(profileUpdate).eq('id', matchedProfile.id);

        if (parsedDailyLimit !== undefined) {
          const currentCap = toolSettings.userDailyLimits[matchedProfile.id] ?? null;
          if (parsedDailyLimit !== currentCap) {
            const nextUserLimits = { ...toolSettings.userDailyLimits };
            if (parsedDailyLimit === null) {
              delete nextUserLimits[matchedProfile.id];
            } else {
              nextUserLimits[matchedProfile.id] = parsedDailyLimit;
            }
            await saveToolSettings({
              ...toolSettings,
              userDailyLimits: nextUserLimits,
            });
          }
        }
      }

      applyManagedUserResult(res);
      setAdminManageNote('');
      setAdminClearDailyLimit(false);
      setAdminDailyLimitInput('');
      setAdminManageStatus({
        ok: true,
        text:
          lang === 'km'
            ? `បានធ្វើបច្ចុប្បន្នភាព ${res.user.email || normalizedEmail} ជោគជ័យ · សមតុល្យថ្មី៖ ${res.user.credit.toLocaleString()} Credit ($${res.user.balance.toFixed(2)})`
            : `Updated ${res.user.email || normalizedEmail} · New balance: ${res.user.credit.toLocaleString()} Credits ($${res.user.balance.toFixed(2)})`,
      });
    } catch (err) {
      setAdminManageStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to update buyer benefits or limits.',
      });
    } finally {
      setAdminManageSaving(false);
    }
  }

  async function deleteTestimonial(id: string) {
    if (!confirm(t('admin.confirmDelete'))) return;
    await supabase.from('testimonials').delete().eq('id', id);
    setTestimonials((prev) => prev.filter((tm) => tm.id !== id));
  }

  async function changeAdminCode() {
    if (!newCode.trim()) return;
    const { error } = await supabase.rpc('update_admin_code', { new_code: newCode });
    if (error) {
      setCodeChangeMsg('Error: ' + error.message);
    } else {
      setCodeChangeMsg(t('admin.codeChanged'));
      setNewCode('');
    }
    setTimeout(() => setCodeChangeMsg(null), 4000);
  }

  async function saveContentRow(row: SiteContentRow, valueEn: string, valueKm: string) {
    setContentSaving(true);
    const { error } = await supabase
      .from('site_content')
      .update({ value_en: valueEn, value_km: valueKm, updated_at: new Date().toISOString() })
      .eq('id', row.id);
    setContentSaving(false);
    if (error) {
      setContentMsg('Error: ' + error.message);
    } else {
      setContentMsg(t('admin.codeChanged'));
      refreshContent();
      window.dispatchEvent(new Event('edu-site-content-updated'));
    }
    setTimeout(() => setContentMsg(null), 3000);
  }

  async function addContentKey(section: string, key: string, valueEn: string, valueKm: string) {
    setContentSaving(true);
    const { error } = await supabase.from('site_content').upsert(
      {
        section: section.trim(),
        key: key.trim(),
        value_en: valueEn,
        value_km: valueKm,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'section,key' }
    );
    setContentSaving(false);
    if (error) {
      setContentMsg('Error: ' + error.message);
      return false;
    }
    setContentMsg(t('admin.codeChanged'));
    setContentSection(section.trim());
    refreshContent();
    window.dispatchEvent(new Event('edu-site-content-updated'));
    setTimeout(() => setContentMsg(null), 3000);
    return true;
  }

  const sidebarGroups: { titleEn: string; titleKm: string; keys: Tab[] }[] = [
    { titleEn: 'Workspace', titleKm: 'ទិដ្ឋភាពទូទៅ', keys: ['overview'] },
    { titleEn: 'AI & Studio', titleKm: 'ឧបករណ៍ AI & ស្ទូឌីយោ', keys: ['tools', 'studio'] },
    {
      titleEn: 'Learning & Community',
      titleKm: 'មេរៀន និងសហគមន៍',
      keys: ['resources', 'courses', 'moderation', 'testimonials'],
    },
    {
      titleEn: 'Billing, Users & Pricing',
      titleKm: 'ការទូទាត់ អ្នកប្រើ និងតម្លៃ',
      keys: ['purchases', 'users', 'pricing'],
    },
    { titleEn: 'Platform & CMS', titleKm: 'ខ្លឹមសារ និងប្រព័ន្ធ', keys: ['content', 'telegram', 'system'] },
  ];

  const activeTabItem = tabs.find((item) => item.key === tab) ?? tabs[0];

  function selectAdminTab(nextTab: Tab) {
    setTab(nextTab);
    setAdminDrawerOpen(false);
  }

  const renderSidebarNavigation = () => (
    <div className="flex min-h-full flex-col justify-between p-4 pb-24 md:pb-4">
      <div className="space-y-5">
        <div className="flex items-center gap-3 px-2 pt-1 pb-3.5 border-b border-slate-200/80 dark:border-slate-800/80">
          <div className="grid place-items-center w-9 h-9 rounded-xl bg-gradient-to-br from-brand-500 to-accent-500 text-white shadow-xs shrink-0">
            <Shield className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400">
              {t('nav.admin')}
            </div>
            <div className="text-sm font-extrabold text-slate-900 dark:text-slate-100 truncate">
              {t('admin.title')}
            </div>
          </div>
        </div>

        <nav aria-label="Admin sections" className="space-y-4">
          {sidebarGroups.map((group) => (
            <div key={group.titleEn}>
              <div className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500/85 dark:text-slate-400/80">
                {lang === 'km' ? group.titleKm : group.titleEn}
              </div>
              <div className="space-y-1">
                {group.keys.map((key) => {
                  const tb = tabs.find((item) => item.key === key);
                  if (!tb) return null;
                  const active = tab === tb.key;
                  return (
                    <button
                      key={tb.key}
                      type="button"
                      data-testid={`admin-tab-${tb.key}`}
                      onClick={() => selectAdminTab(tb.key)}
                      className={`group w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-medium transition-all duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 ${
                        active
                          ? 'bg-white text-brand-700 font-semibold shadow-xs ring-1 ring-brand-500/20 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-1 dark:ring-brand-400/30'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-xs hover:translate-x-0.5 dark:text-slate-300 dark:hover:bg-slate-800/85 dark:hover:text-white'
                      }`}
                    >
                      <span
                        className={`grid place-items-center w-7 h-7 rounded-lg shrink-0 transition-all duration-150 ${
                          active
                            ? 'bg-brand-50 text-brand-600 dark:bg-brand-500/25 dark:text-brand-300'
                            : 'bg-slate-200/65 text-slate-500 group-hover:bg-brand-50 group-hover:text-brand-600 group-hover:scale-105 dark:bg-slate-800/90 dark:text-slate-400 dark:group-hover:bg-slate-700/80 dark:group-hover:text-brand-300'
                        }`}
                      >
                        <tb.icon className="w-4 h-4" />
                      </span>
                      <span className="truncate flex-1">{tb.label}</span>
                      {tb.key === 'purchases' && purchasesBadgeCount > 0 && (
                        <span
                          data-testid="admin-purchases-badge"
                          className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white tabular-nums"
                        >
                          {purchasesBadgeCount > 99 ? '99+' : purchasesBadgeCount}
                        </span>
                      )}
                      <ChevronRight
                        className={`w-3.5 h-3.5 shrink-0 transition-all duration-150 ${
                          active
                            ? 'opacity-90 translate-x-0 text-brand-500 dark:text-brand-300'
                            : 'opacity-0 -translate-x-1 text-slate-400 group-hover:opacity-75 group-hover:translate-x-0'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      <div className="mt-6 pt-4 border-t border-slate-200/80 dark:border-slate-800/80 space-y-1.5">
        <Link
          to="/dashboard"
          className="group flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-xs hover:translate-x-0.5 active:scale-[0.98] dark:text-slate-300 dark:hover:bg-slate-800/85 dark:hover:text-white transition-all duration-150"
        >
          <span className="grid place-items-center w-6 h-6 rounded-lg bg-slate-200/60 text-brand-600 dark:bg-slate-800 dark:text-brand-400 shrink-0 transition-transform duration-150 group-hover:scale-105">
            <LayoutDashboard className="w-3.5 h-3.5" />
          </span>
          <span className="truncate">{lang === 'km' ? 'ផ្ទាំងគ្រប់គ្រងសិស្ស' : 'Student View'}</span>
        </Link>
        <Link
          to="/teacher"
          className="group flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-xs hover:translate-x-0.5 active:scale-[0.98] dark:text-slate-300 dark:hover:bg-slate-800/85 dark:hover:text-white transition-all duration-150"
        >
          <span className="grid place-items-center w-6 h-6 rounded-lg bg-slate-200/60 text-accent-600 dark:bg-slate-800 dark:text-accent-400 shrink-0 transition-transform duration-150 group-hover:scale-105">
            <GraduationCap className="w-3.5 h-3.5" />
          </span>
          <span className="truncate">{t('nav.teacher')}</span>
        </Link>
        <Link
          to="/"
          className="group flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-xs hover:translate-x-0.5 active:scale-[0.98] dark:text-slate-300 dark:hover:bg-slate-800/85 dark:hover:text-white transition-all duration-150"
        >
          <span className="grid place-items-center w-6 h-6 rounded-lg bg-slate-200/60 text-slate-500 dark:bg-slate-800 dark:text-slate-400 shrink-0 transition-transform duration-150 group-hover:scale-105">
            <Home className="w-3.5 h-3.5" />
          </span>
          <span className="truncate">{t('nav.home')}</span>
        </Link>
      </div>
    </div>
  );

  return (
    <div className="pt-14 md:pt-16 min-h-screen bg-transparent overflow-x-hidden">
      {/* Left-Edge Pinned Admin Sidebar (Desktop, iPad, Large Phones >=600px, Zoom-In & Zoom-Out Proof) */}
      <aside
        data-testid="admin-desktop-sidebar"
        className="hidden min-[600px]:block fixed left-0 top-14 md:top-16 bottom-0 z-30 w-52 lg:w-64 overflow-y-auto border-r border-slate-200/80 bg-white/80 backdrop-blur-xl dark:border-slate-800/75 dark:bg-[#060b18]/80"
      >
        {renderSidebarNavigation()}
      </aside>

      {/* Mobile Sidebar Drawer (<600px) */}
      {adminDrawerOpen && (
        <div className="fixed inset-0 z-50 min-[600px]:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={() => setAdminDrawerOpen(false)}
          />
          <aside
            data-testid="admin-mobile-drawer"
            className="relative z-10 w-72 max-w-[82vw] h-full overflow-y-auto bg-slate-50 dark:bg-[#0B1120] border-r border-slate-200 dark:border-slate-800"
          >
            <div className="flex items-center justify-end px-3 pt-3">
              <button
                type="button"
                onClick={() => setAdminDrawerOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-white hover:text-slate-900 active:scale-95 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white transition-all duration-150"
                aria-label="Close navigation menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebarNavigation()}
          </aside>
        </div>
      )}

      {/* Main Content Pane offset cleanly by the left-pinned sidebar */}
      <main
        data-testid="admin-main-pane"
        className="min-w-0 w-full min-[600px]:pl-52 lg:pl-64"
      >
        <div className="px-3.5 pt-5 pb-24 sm:px-6 lg:px-8 min-[600px]:pb-10">
          <div className="max-w-7xl mx-auto min-w-0">
            {/* Compact Top Workspace Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-5 mb-6 border-b border-slate-200/80 dark:border-slate-800">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  data-testid="admin-mobile-drawer-btn"
                  onClick={() => setAdminDrawerOpen(true)}
                  className="min-[600px]:hidden grid place-items-center w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 active:scale-95 transition-all duration-150 shrink-0"
                  aria-label="Open admin navigation"
                >
                  <Menu className="w-5 h-5" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-accent-600 dark:text-accent-400">
                    <activeTabItem.icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{activeTabItem.label}</span>
                  </div>
                  <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-slate-100 truncate">
                    {t('admin.title')}
                  </h1>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <AdminPaymentAlertsBell
                  onOpenAudit={() => {
                    setPurchasesSubTab('audit');
                    setTab('purchases');
                  }}
                />
                <button
                  type="button"
                  data-testid="admin-header-invoice-btn"
                  onClick={() => {
                    if (mergedPurchases.length > 0) {
                      setInvoicePurchase(mergedPurchases[0]);
                    } else {
                      const days = creditExpiryDays > 0 ? creditExpiryDays : 30;
                      const rate = Math.max(1, walletRate || DEFAULT_CREDITS_PER_USD);
                      const fallbackAmt = 5;
                      setInvoicePurchase({
                        id: 'admin-preview-inv-1',
                        user_id: session?.user?.id ?? 'admin-preview',
                        item_type: 'tool',
                        item_id: null,
                        amount: fallbackAmt,
                        currency: 'USD',
                        payment_method: 'khqr',
                        card_last4: null,
                        status: 'completed',
                        billing_cycle: null,
                        plan_months: null,
                        invoice_number: `INV-${new Date().getFullYear()}-${rate}CR`,
                        expires_at: new Date(Date.now() + days * 86400 * 1000).toISOString(),
                        created_at: new Date().toISOString(),
                      });
                    }
                  }}
                  className="btn-outline !py-2 !px-3 text-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-brand-400 active:scale-[0.98]"
                >
                  <Receipt className="w-4 h-4 text-brand-500" />
                  <span>Invoice</span>
                </button>
                <Link
                  to="/dashboard"
                  className="btn-outline !py-2 !px-3 text-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-brand-400 active:scale-[0.98]"
                >
                  <LayoutDashboard className="w-4 h-4 text-brand-500" />
                  <span className="hidden sm:inline">
                    {lang === 'km' ? 'មើលផ្ទាំងសិស្ស' : 'Student View'}
                  </span>
                </Link>
                <Link
                  to="/teacher"
                  className="btn-outline !py-2 !px-3 text-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-accent-400 active:scale-[0.98]"
                >
                  <GraduationCap className="w-4 h-4 text-accent-500" />
                  <span className="hidden sm:inline">{t('nav.teacher')}</span>
                </Link>
              </div>
            </div>

            {dataLoading ? (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
              </div>
            ) : (
          <>
            {/* Overview & Usage Analytics */}
            {tab === 'overview' && (
              <div className="space-y-6">
                <AdminOverviewAnalytics
                  lang={lang}
                  users={users}
                  tools={tools}
                  courses={courses}
                  allUsageLogs={usageLogs}
                  overviewLogs={overviewLogs}
                  allPurchases={mergedPurchases}
                  analytics={analytics}
                  meteredBreakdown={meteredBreakdown}
                  selectedMonth={selectedMonth}
                  currentMonthKey={currentMonthKey}
                  availableArchiveMonths={availableArchiveMonths}
                  monthlyArchives={monthlyArchives}
                  onSelectMonth={setSelectedMonth}
                  onArchiveSelectedMonth={archiveSelectedMonth}
                />

                <div className="card p-6">
                  <h3 className="font-bold mb-4 flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-brand-500" />
                    {t('admin.purchases')}
                  </h3>
                  <PurchaseTable
                    purchases={overviewPurchases.slice(0, 10)}
                    tools={tools}
                    users={users}
                    userWallets={userWallets}
                    adminPayments={adminPayments}
                    confirmingPurchaseId={confirmingPurchaseId}
                    onConfirmPurchase={handleConfirmPurchase}
                    onViewInvoice={(p) => setInvoicePurchase(p)}
                    onEditInvoice={(p) => setEditingInvoicePurchase(p)}
                    onManageCustomer={handleManagePurchaseCustomer}
                  />
                </div>
                <div className="card p-6">
                  <h3 className="font-bold mb-4 flex items-center gap-2">
                    <Shield className="w-5 h-5 text-accent-500" />
                    {t('admin.changeCode')}
                  </h3>
                  <div className="flex gap-2">
                    <input
                      value={newCode}
                      onChange={(e) => setNewCode(e.target.value)}
                      placeholder={t('admin.newCode')}
                      className="input"
                    />
                    <button onClick={changeAdminCode} className="btn-accent whitespace-nowrap">
                      {t('common.save')}
                    </button>
                  </div>
                  {codeChangeMsg && (
                    <div className="text-sm text-accent-600 dark:text-accent-400 mt-2">{codeChangeMsg}</div>
                  )}
                </div>
              </div>
            )}

            {/* Tools */}
            {tab === 'tools' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="text-xl font-bold">
                    {t('admin.tools')} ({tools.length})
                  </h2>
                  <button
                    onClick={() => { setEditingTool(null); setShowToolModal(true); }}
                    className="btn-primary text-sm"
                  >
                    <Plus className="w-4 h-4" /> {t('admin.addTool')}
                  </button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 mb-4">
                  {/* Compact Free Daily Cap Card */}
                  <div className="card p-4 lg:col-span-4 flex flex-col justify-between gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {lang === 'km' ? 'កម្រិតប្រើប្រាស់ Free / ថ្ងៃ' : 'Free Daily Limit'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {lang === 'km' ? 'ទំនេរ = ឥតកំណត់ · 0 = បិទ' : 'Blank = Unlimited · 0 = Block'}
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                        {defaultLimitInput.trim() === ''
                          ? lang === 'km' ? 'ឥតកំណត់' : 'Auto'
                          : defaultLimitInput.trim() === '0'
                            ? lang === 'km' ? 'បិទ (0)' : 'Off (0)'
                            : `${defaultLimitInput}/d`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        data-testid="admin-default-daily-limit-input"
                        value={defaultLimitInput}
                        onChange={(e) => setDefaultLimitInput(e.target.value)}
                        placeholder={lang === 'km' ? '0=បិទ ឬទំនេរ' : '0=Off / Auto'}
                        className="input flex-1 !py-1.5 text-xs tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={toolSettingsSaving}
                        data-testid="admin-save-default-limit-btn"
                        onClick={() => {
                          const parsed = Number(defaultLimitInput);
                          const cleanLimit =
                            defaultLimitInput.trim() !== '' && Number.isFinite(parsed) && parsed >= 0
                              ? Math.floor(parsed)
                              : null;
                          void saveToolSettings({
                            ...toolSettings,
                            defaultDailyLimit: cleanLimit,
                          });
                        }}
                        className="btn-primary !py-1.5 !px-3.5 text-xs whitespace-nowrap shrink-0"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {lang === 'km' ? 'រក្សាទុក' : 'Save'}
                      </button>
                    </div>
                  </div>

                  {/* Compact AI Engine Routing & Auto-Failover Card */}
                  <div
                    data-testid="admin-ai-engine-controls"
                    className="card p-4 lg:col-span-8 flex flex-col justify-between gap-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                        <Cpu className="w-4 h-4 text-brand-500 shrink-0" />
                        <span>{lang === 'km' ? 'ប្រព័ន្ធ AI & Auto-Failover' : 'AI Engines & Auto-Failover'}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Global Default AI Engine"
                          data-testid="admin-default-ai-engine-select"
                          disabled={toolSettingsSaving}
                          value={toolSettings.defaultAiEngine}
                          onChange={(e) => {
                            const val = e.target.value as GlobalAiEngineSetting;
                            void saveToolSettings({
                              ...toolSettings,
                              defaultAiEngine: val,
                            });
                          }}
                          className="input !w-auto !py-1.5 !px-2.5 text-xs font-semibold"
                        >
                          <option value="auto">{lang === 'km' ? 'Auto (Smart Routing)' : 'Auto (Smart Routing)'}</option>
                          <option value="gemini">Gemini</option>
                          <option value="openai">OpenAI (GPT-4o)</option>
                          <option value="anthropic">Claude (Anthropic)</option>
                        </select>
                        <button
                          type="button"
                          disabled={toolSettingsSaving}
                          data-testid="admin-toggle-auto-failover"
                          onClick={() =>
                            void saveToolSettings({
                              ...toolSettings,
                              autoFailover: !toolSettings.autoFailover,
                            })
                          }
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
                            toolSettings.autoFailover
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                          }`}
                        >
                          {toolSettings.autoFailover
                            ? lang === 'km'
                              ? 'Failover: បើក'
                              : 'Failover: ON'
                            : lang === 'km'
                              ? 'Failover: បិទ'
                              : 'Failover: OFF'}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {([
                        {
                          id: 'gemini' as AiEngineId,
                          label: 'Gemini',
                          configured: healthStatus?.geminiConfigured,
                        },
                        {
                          id: 'openai' as AiEngineId,
                          label: 'OpenAI GPT-4o',
                          configured: healthStatus?.openAiConfigured,
                        },
                        {
                          id: 'anthropic' as AiEngineId,
                          label: 'Claude',
                          configured: healthStatus?.anthropicConfigured,
                        },
                      ]).map((eng) => {
                        const isEnabled = toolSettings.enabledEngines[eng.id] !== false;
                        const enabledCount = Object.values(toolSettings.enabledEngines).filter(Boolean).length;
                        return (
                          <div
                            key={eng.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                                {eng.label}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {eng.configured === undefined
                                  ? '...'
                                  : eng.configured
                                    ? lang === 'km'
                                      ? 'Key រួចរាល់'
                                      : 'Key Ready'
                                    : lang === 'km'
                                      ? 'គ្មាន Key'
                                      : 'No Key'}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={toolSettingsSaving}
                              data-testid={`admin-toggle-engine-${eng.id}`}
                              onClick={() => {
                                if (isEnabled && enabledCount <= 1) {
                                  setToolSettingsNotice(
                                    lang === 'km'
                                      ? 'ត្រូវបើកប្រព័ន្ធ AI យ៉ាងតិច ១'
                                      : 'At least 1 AI engine must remain enabled.'
                                  );
                                  setTimeout(() => setToolSettingsNotice(null), 2500);
                                  return;
                                }
                                void saveToolSettings({
                                  ...toolSettings,
                                  enabledEngines: {
                                    ...toolSettings.enabledEngines,
                                    [eng.id]: !isEnabled,
                                  },
                                });
                              }}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition shrink-0 ${
                                isEnabled
                                  ? 'bg-brand-600 text-white shadow-xs'
                                  : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                              }`}
                            >
                              {isEnabled
                                ? lang === 'km'
                                  ? 'បើក'
                                  : 'On'
                                : lang === 'km'
                                  ? 'បិទ'
                                  : 'Off'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {toolSettingsNotice && (
                  <div className="mb-3 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    {toolSettingsNotice}
                  </div>
                )}

                {(() => {
                  const deletedSet = new Set(toolSettings.deletedTools ?? []);
                  const activeTools = tools.filter(
                    (tl) => !deletedSet.has(tl.slug) && !toolSettings.disabledTools.includes(tl.slug)
                  );
                  const customSlugs = activeTools
                    .filter((tl) => !isBuiltInCatalogSlug(tl.slug) && !isEverydayToolSlug(tl.slug))
                    .map((tl) => tl.slug);
                  const effectiveHomeSlugs =
                    toolSettings.homeToolSlugs ?? [...DEFAULT_HOME_TOOL_SLUGS, ...customSlugs];
                  const homeSet = new Set(effectiveHomeSlugs);
                  return (
                    <div
                      data-testid="admin-home-tools-manager"
                      className="card p-4 mb-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                          <Home className="w-4 h-4 text-brand-500 shrink-0" />
                          <span>
                            {lang === 'km' ? 'បង្ហាញលើទំព័រដើម (Home)' : 'Home Featured Tools'}
                          </span>
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                            · {activeTools.filter((tl) => homeSet.has(tl.slug)).length}/{activeTools.length}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={toolSettingsSaving || toolSettings.homeToolSlugs === null}
                          onClick={() =>
                            void saveToolSettings({
                              ...toolSettings,
                              homeToolSlugs: null,
                            })
                          }
                          className="btn-outline !py-1 !px-2.5 text-xs whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{lang === 'km' ? 'លំនាំដើម' : 'Reset'}</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                        {activeTools.map((tl) => {
                          const Icon = getToolIcon(tl.icon);
                          const trTool = translateTool(tl, lang);
                          const selected = homeSet.has(tl.slug);
                          return (
                            <button
                              key={`home-toggle-${tl.slug}`}
                              type="button"
                              disabled={toolSettingsSaving}
                              data-testid={`admin-home-toggle-${tl.slug}`}
                              onClick={() => {
                                const nextSlugs = selected
                                  ? effectiveHomeSlugs.filter((s) => s !== tl.slug)
                                  : Array.from(new Set([...effectiveHomeSlugs, tl.slug]));
                                void saveToolSettings({
                                  ...toolSettings,
                                  homeToolSlugs: nextSlugs,
                                });
                              }}
                              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition ${
                                selected
                                  ? 'bg-brand-600 text-white border-brand-600 shadow-xs'
                                  : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-brand-400'
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate max-w-[160px]">{trTool.name}</span>
                              {selected && <Check className="w-3 h-3 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {(toolSettings.deletedTools?.length ?? 0) > 0 && (
                  <div className="mb-4 rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/30 px-3.5 py-2.5 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                      {lang === 'km' ? 'ឧបករណ៍ដែលបានលុប:' : 'Deleted tools:'}
                    </span>
                    {(toolSettings.deletedTools ?? []).map((deletedSlug) => (
                      <button
                        key={`restore-deleted-${deletedSlug}`}
                        type="button"
                        disabled={toolSettingsSaving}
                        onClick={async () => {
                          const nextDeleted = (toolSettings.deletedTools ?? []).filter((s) => s !== deletedSlug);
                          await saveToolSettings({
                            ...toolSettings,
                            deletedTools: nextDeleted,
                          });
                          setTools((prev) => mergeAdminManageableTools(prev, nextDeleted));
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-brand-500 transition"
                      >
                        <RotateCcw className="w-3 h-3 text-brand-600" />
                        <span>{deletedSlug}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2.5 mb-4">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      value={toolSearch}
                      onChange={(e) => setToolSearch(e.target.value)}
                      placeholder={
                        lang === 'km'
                          ? 'ស្វែងរកឧបករណ៍តាមឈ្មោះ ឬប្រភេទ...'
                          : 'Filter AI & everyday tools by name or category...'
                      }
                      className="input !pl-10"
                    />
                  </div>
                  <div
                    role="group"
                    aria-label={lang === 'km' ? 'ប្រភេទឧបករណ៍' : 'Tool group filter'}
                    className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-1 shrink-0"
                  >
                    {(
                      [
                        { id: 'all', labelEn: 'All', labelKm: 'ទាំងអស់' },
                        { id: 'ai', labelEn: 'AI Tools', labelKm: 'AI Tools' },
                        { id: 'everyday', labelEn: 'Everyday', labelKm: 'ប្រចាំថ្ងៃ' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`admin-tools-filter-${opt.id}`}
                        onClick={() => setToolScopeFilter(opt.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                          toolScopeFilter === opt.id
                            ? 'bg-white dark:bg-slate-800 text-brand-700 dark:text-brand-300 shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {lang === 'km' ? opt.labelKm : opt.labelEn}
                      </button>
                    ))}
                  </div>
                </div>

                {(() => {
                  const filteredTools = tools.filter((tool) => {
                    const isEveryday = isEverydayToolSlug(tool.slug);
                    if (toolScopeFilter === 'ai' && isEveryday) return false;
                    if (toolScopeFilter === 'everyday' && !isEveryday) return false;
                    const q = toolSearch.trim().toLowerCase();
                    if (!q) return true;
                    const trTool = translateTool(tool, lang);
                    return (
                      trTool.name.toLowerCase().includes(q) ||
                      trTool.category.toLowerCase().includes(q) ||
                      tool.slug.toLowerCase().includes(q)
                    );
                  });
                  return (
                    <div className="card overflow-hidden">
                      <div
                        data-testid="admin-tools-scrollbox"
                        className="max-h-[460px] overflow-y-auto overflow-x-auto"
                      >
                        <table className="hidden md:table edu-excel-table">
                          <thead>
                            <tr>
                              <th className="w-11 text-center">#</th>
                              <th>{t('common.name')}</th>
                              <th>{t('common.category')}</th>
                              <th>{t('common.plan')}</th>
                              <th>{lang === 'km' ? 'ស្ថានភាព / កម្រិតថ្ងៃ' : 'Access / Daily Cap'}</th>
                              <th>{lang === 'km' ? 'ប្រព័ន្ធ AI' : 'AI Engine'}</th>
                              <th>{lang === 'km' ? 'កាត់ Credit / ដង' : 'Credit / Use'}</th>
                              <th>{lang === 'km' ? 'សាកល្បង Free' : 'Free Trials'}</th>
                              <th>{t('common.actions')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredTools.map((tool, rowIdx) => {
                              const Icon = getToolIcon(tool.icon);
                              const trTool = translateTool(tool, lang);
                              const isDisabled = toolSettings.disabledTools.includes(tool.slug);
                              const toolCap = toolSettings.toolDailyLimits[tool.slug] ?? null;
                              const trialCount = toolSettings.proToolFreeTrials?.[tool.slug] ?? 0;
                              const effectivePlan = resolveEffectiveToolPlan(
                                tool,
                                toolSettings,
                                walletRate || DEFAULT_CREDITS_PER_USD
                              );
                              const effectiveDefaultHint =
                                toolSettings.defaultDailyLimit !== null &&
                                toolSettings.defaultDailyLimit !== undefined
                                  ? lang === 'km'
                                    ? `${toolSettings.defaultDailyLimit}/ថ្ងៃ`
                                    : `${toolSettings.defaultDailyLimit}/d`
                                  : lang === 'km'
                                    ? 'ឥតកំណត់'
                                    : 'Unlim';
                              return (
                                <tr key={tool.id}>
                                  <td className="text-center font-mono text-[11px] text-slate-400 tabular-nums">
                                    {rowIdx + 1}
                                  </td>
                                  <td>
                                    <div className="flex items-center gap-2">
                                      <div className="grid place-items-center w-8 h-8 rounded-lg bg-brand-500/10 text-brand-600 dark:text-brand-400 shrink-0">
                                        <Icon className="w-4 h-4" />
                                      </div>
                                      <span className="font-medium">{trTool.name}</span>
                                    </div>
                                  </td>
                                  <td className="p-3 text-slate-500">{trTool.category}</td>
                                  <td className="p-3">
                                    <button
                                      type="button"
                                      disabled={toolSettingsSaving}
                                      data-testid={`admin-toggle-plan-${tool.slug}`}
                                      onClick={() => void handleToggleToolPlan(tool)}
                                      title={
                                        lang === 'km'
                                          ? 'ចុចដើម្បីប្តូរ Free / Pro'
                                          : 'Click to switch Free / Pro'
                                      }
                                      className="inline-flex items-center gap-1 rounded-full transition hover:opacity-80 cursor-pointer"
                                    >
                                      {effectivePlan.is_pro ? (
                                        <span className="badge-pro">{t('common.pro')}</span>
                                      ) : (
                                        <span className="badge-free">{t('common.free')}</span>
                                      )}
                                    </button>
                                  </td>
                                  <td className="p-3">
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        data-testid={`admin-toggle-tool-${tool.slug}`}
                                        onClick={() => {
                                          const nextDisabled = isDisabled
                                            ? toolSettings.disabledTools.filter((s) => s !== tool.slug)
                                            : [...toolSettings.disabledTools, tool.slug];
                                          void saveToolSettings({
                                            ...toolSettings,
                                            disabledTools: nextDisabled,
                                          });
                                        }}
                                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition whitespace-nowrap ${
                                          isDisabled
                                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                            : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                        }`}
                                      >
                                        {isDisabled
                                          ? lang === 'km'
                                            ? 'បានបិទ'
                                            : 'Disabled'
                                          : lang === 'km'
                                            ? 'បើកដំណើរការ'
                                            : 'Enabled'}
                                      </button>
                                      <input
                                        type="number"
                                        min={0}
                                        key={`${tool.slug}-${toolCap ?? 'none'}`}
                                        defaultValue={toolCap ?? ''}
                                        placeholder={effectiveDefaultHint}
                                        title={
                                          lang === 'km'
                                            ? `កម្រិតប្រើប្រាស់ប្រចាំថ្ងៃ (0 = បិទ, ទំនេរ = ${effectiveDefaultHint})`
                                            : `Daily limit (0 = Block, Blank = ${effectiveDefaultHint})`
                                        }
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.currentTarget.blur();
                                          }
                                        }}
                                        onBlur={async (e) => {
                                          const raw = e.target.value.trim();
                                          const parsed = Number(raw);
                                          const nextVal =
                                            raw !== '' && Number.isFinite(parsed) && parsed >= 0
                                              ? Math.floor(parsed)
                                              : null;
                                          if (nextVal === toolCap) return;
                                          const nextLimits = { ...toolSettings.toolDailyLimits };
                                          if (nextVal === null) {
                                            delete nextLimits[tool.slug];
                                          } else {
                                            nextLimits[tool.slug] = nextVal;
                                          }
                                          const dbLimit = nextVal ?? toolSettings.defaultDailyLimit ?? 30;
                                          setTools((prev) =>
                                            prev.map((item) =>
                                              item.slug === tool.slug
                                                ? { ...item, usage_limit_free: dbLimit }
                                                : item
                                            )
                                          );
                                          if (!isCatalogFallbackId(tool.id)) {
                                            await supabase
                                              .from('ai_tools')
                                              .update({ usage_limit_free: dbLimit })
                                              .eq('id', tool.id);
                                          }
                                          await saveToolSettings({
                                            ...toolSettings,
                                            toolDailyLimits: nextLimits,
                                          });
                                        }}
                                        aria-label={`${trTool.name} daily limit`}
                                        className={`input !w-20 !py-1 !px-2 text-xs tabular-nums ${
                                          toolCap === 0
                                            ? '!border-rose-300 dark:!border-rose-700 !bg-rose-50/70 dark:!bg-rose-950/30 !text-rose-700 dark:!text-rose-300 font-bold'
                                            : ''
                                        }`}
                                      />
                                    </div>
                                  </td>
                                  <td className="p-3">
                                    {isEverydayToolSlug(tool.slug) ? (
                                      <span className="text-xs font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
                                        {lang === 'km' ? 'ប្រព័ន្ធដើម' : 'Built-in'}
                                      </span>
                                    ) : (
                                      <select
                                        aria-label={`${trTool.name} AI Engine`}
                                        data-testid={`admin-tool-engine-${tool.slug}`}
                                        disabled={toolSettingsSaving}
                                        value={toolSettings.toolAiEngines[tool.slug] ?? 'default'}
                                        onChange={(e) => {
                                          const val = e.target.value as ToolAiEngineSetting;
                                          const nextMap = { ...toolSettings.toolAiEngines };
                                          if (val === 'default') {
                                            delete nextMap[tool.slug];
                                          } else {
                                            nextMap[tool.slug] = val;
                                          }
                                          void saveToolSettings({
                                            ...toolSettings,
                                            toolAiEngines: nextMap,
                                          });
                                        }}
                                        className="input !w-28 !py-1 !px-2 text-xs"
                                      >
                                        <option value="default">{lang === 'km' ? 'តាមទូទៅ (Auto)' : 'Default'}</option>
                                        <option value="gemini">Gemini</option>
                                        <option value="openai">OpenAI</option>
                                        <option value="anthropic">Claude</option>
                                      </select>
                                    )}
                                  </td>
                                  <td className="p-3">
                                    {effectivePlan.is_pro ? (
                                      <div className="flex flex-col gap-0.5">
                                        <div className="flex items-center gap-1">
                                          <input
                                            type="number"
                                            min={1}
                                            max={1000}
                                            step={1}
                                            key={`cost-${tool.slug}-${effectivePlan.creditCost}`}
                                            defaultValue={effectivePlan.creditCost}
                                            data-testid={`admin-tool-credit-${tool.slug}`}
                                            aria-label={`${trTool.name} ${lang === 'km' ? 'កាត់ Credit ក្នុងមួយដង' : 'credit per use'}`}
                                            disabled={toolSettingsSaving}
                                            onKeyDown={(e) => {
                                              if (e.key === 'Enter') {
                                                e.currentTarget.blur();
                                              }
                                            }}
                                            onBlur={(e) => {
                                              const parsed = Number(e.target.value.trim());
                                              if (!Number.isFinite(parsed) || parsed < 1) {
                                                e.currentTarget.value = String(effectivePlan.creditCost);
                                                return;
                                              }
                                              void handleUpdateToolCreditCost(tool, parsed);
                                            }}
                                            className="input !w-16 !py-1 !px-2 text-xs font-bold tabular-nums"
                                          />
                                          <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                                            {lang === 'km' ? 'Credit/ដង' : 'Cr/use'}
                                          </span>
                                        </div>
                                        <span className="text-[10px] text-slate-400 tabular-nums">
                                          ${(effectivePlan.creditCost / Math.max(1, walletRate || DEFAULT_CREDITS_PER_USD)).toFixed(2)}
                                        </span>
                                      </div>
                                    ) : (
                                      <span className="text-xs font-medium text-slate-400">
                                        {lang === 'km' ? 'ឥតគិតថ្លៃ' : 'Free'}
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-3">
                                    {effectivePlan.is_pro ? (
                                      <div className="flex items-center gap-1">
                                        <input
                                          type="number"
                                          min={0}
                                          max={100}
                                          step={1}
                                          key={`trial-${tool.slug}-${trialCount}`}
                                          defaultValue={trialCount}
                                          data-testid={`admin-tool-trial-${tool.slug}`}
                                          aria-label={`${trTool.name} ${lang === 'km' ? 'សាកល្បង Pro ឥតគិតថ្លៃ (ដង)' : 'Pro free trial uses'}`}
                                          title={
                                            lang === 'km'
                                              ? '0 = ត្រូវទិញ Credit ភ្លាម · 1 ឬ 2 = User ធម្មតាសាកល្បងបាន 1–2 ដង'
                                              : '0 = Require credits immediately · 1–2 = Unpaid users can try 1–2 times'
                                          }
                                          disabled={toolSettingsSaving}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              e.currentTarget.blur();
                                            }
                                          }}
                                          onBlur={(e) => {
                                            const raw = e.target.value.trim();
                                            const parsed = raw === '' ? 0 : Number(raw);
                                            if (!Number.isFinite(parsed) || parsed < 0) {
                                              e.currentTarget.value = String(trialCount);
                                              return;
                                            }
                                            void handleUpdateProFreeTrials(tool, parsed);
                                          }}
                                          className={`input !w-14 !py-1 !px-2 text-xs font-bold tabular-nums ${
                                            trialCount > 0
                                              ? '!border-sky-300 dark:!border-sky-700 !bg-sky-50/70 dark:!bg-sky-950/30 !text-sky-700 dark:!text-sky-300'
                                              : ''
                                          }`}
                                        />
                                        <span className="text-[11px] text-slate-500 whitespace-nowrap">
                                          {lang === 'km' ? 'ដង' : '×'}
                                        </span>
                                      </div>
                                    ) : (
                                      <span className="text-xs text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="p-3">
                                    <div className="flex items-center gap-1">
                                      <button
                                        onClick={() => {
                                          setEditingTool({
                                            ...tool,
                                            is_pro: effectivePlan.is_pro,
                                            price: effectivePlan.price,
                                          });
                                          setShowToolModal(true);
                                        }}
                                        className="btn-ghost !p-2"
                                        aria-label={`${t('common.edit')} ${trTool.name}`}
                                      >
                                        <Pencil className="w-4 h-4" />
                                      </button>
                                      <button
                                        onClick={() => deleteTool(tool.id)}
                                        className="btn-ghost !p-2 text-rose-500 hover:text-rose-600"
                                        aria-label={`${t('common.delete')} ${trTool.name}`}
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>

                        {/* Mobile Stacked List */}
                        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredTools.map((tool) => {
                            const Icon = getToolIcon(tool.icon);
                            const trTool = translateTool(tool, lang);
                            const isDisabled = toolSettings.disabledTools.includes(tool.slug);
                            const toolCap = toolSettings.toolDailyLimits[tool.slug] ?? null;
                            const trialCount = toolSettings.proToolFreeTrials?.[tool.slug] ?? 0;
                            const effectivePlan = resolveEffectiveToolPlan(
                              tool,
                              toolSettings,
                              walletRate || DEFAULT_CREDITS_PER_USD
                            );
                            const effectiveDefaultHint =
                              toolSettings.defaultDailyLimit !== null &&
                              toolSettings.defaultDailyLimit !== undefined
                                ? lang === 'km'
                                  ? `${toolSettings.defaultDailyLimit}/ថ្ងៃ`
                                  : `${toolSettings.defaultDailyLimit}/d`
                                : lang === 'km'
                                  ? 'ឥតកំណត់'
                                  : 'Unlim';
                            return (
                              <div key={tool.id} className="p-3.5 space-y-2.5">
                                <div className="flex items-center justify-between gap-3">
                                  <div className="flex items-center gap-3 min-w-0">
                                    <div className="grid place-items-center w-9 h-9 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400 shrink-0">
                                      <Icon className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0">
                                      <div className="font-semibold text-sm truncate">{trTool.name}</div>
                                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                                        <span className="truncate">{trTool.category}</span>
                                        <span>·</span>
                                        <button
                                          type="button"
                                          disabled={toolSettingsSaving}
                                          data-testid={`admin-mobile-toggle-plan-${tool.slug}`}
                                          onClick={() => void handleToggleToolPlan(tool)}
                                          className="inline-flex items-center"
                                        >
                                          {effectivePlan.is_pro ? (
                                            <span className="badge-pro">{t('common.pro')}</span>
                                          ) : (
                                            <span className="badge-free">{t('common.free')}</span>
                                          )}
                                        </button>
                                        {effectivePlan.is_pro ? (
                                          <div className="inline-flex items-center gap-1">
                                            <input
                                              type="number"
                                              min={1}
                                              max={1000}
                                              step={1}
                                              key={`mobile-cost-${tool.slug}-${effectivePlan.creditCost}`}
                                              defaultValue={effectivePlan.creditCost}
                                              data-testid={`admin-mobile-tool-credit-${tool.slug}`}
                                              aria-label={`${trTool.name} credit per use mobile`}
                                              disabled={toolSettingsSaving}
                                              onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                  e.currentTarget.blur();
                                                }
                                              }}
                                              onBlur={(e) => {
                                                const parsed = Number(e.target.value.trim());
                                                if (!Number.isFinite(parsed) || parsed < 1) {
                                                  e.currentTarget.value = String(effectivePlan.creditCost);
                                                  return;
                                                }
                                                void handleUpdateToolCreditCost(tool, parsed);
                                              }}
                                              className="input !w-14 !py-0.5 !px-1.5 text-xs font-bold tabular-nums"
                                            />
                                            <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                              {lang === 'km' ? 'Cr/ដង' : 'Cr'}
                                            </span>
                                          </div>
                                        ) : (
                                          <span className="text-xs text-slate-400">{lang === 'km' ? 'ឥតគិតថ្លៃ' : 'Free'}</span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      onClick={() => {
                                        setEditingTool({
                                          ...tool,
                                          is_pro: effectivePlan.is_pro,
                                          price: effectivePlan.price,
                                        });
                                        setShowToolModal(true);
                                      }}
                                      className="min-w-[38px] min-h-[38px] grid place-items-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                      aria-label={`${t('common.edit')} ${trTool.name}`}
                                    >
                                      <Pencil className="w-4 h-4" />
                                    </button>
                                    <button
                                      onClick={() => deleteTool(tool.id)}
                                      className="min-w-[38px] min-h-[38px] grid place-items-center rounded-xl text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                      aria-label={`${t('common.delete')} ${trTool.name}`}
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </div>
                                  <div className="flex flex-wrap items-center justify-between gap-2 pl-12">
                                    <button
                                      type="button"
                                      data-testid={`admin-mobile-toggle-tool-${tool.slug}`}
                                      onClick={() => {
                                        const nextDisabled = isDisabled
                                          ? toolSettings.disabledTools.filter((s) => s !== tool.slug)
                                          : [...toolSettings.disabledTools, tool.slug];
                                        void saveToolSettings({
                                          ...toolSettings,
                                          disabledTools: nextDisabled,
                                        });
                                      }}
                                      className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition whitespace-nowrap ${
                                        isDisabled
                                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      }`}
                                    >
                                      {isDisabled
                                        ? lang === 'km'
                                          ? 'បានបិទ'
                                          : 'Disabled'
                                        : lang === 'km'
                                          ? 'បើកដំណើរការ'
                                          : 'Enabled'}
                                    </button>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {!isEverydayToolSlug(tool.slug) && (
                                        <select
                                          aria-label={`${trTool.name} AI Engine mobile`}
                                          disabled={toolSettingsSaving}
                                          value={toolSettings.toolAiEngines[tool.slug] ?? 'default'}
                                          onChange={(e) => {
                                            const val = e.target.value as ToolAiEngineSetting;
                                            const nextMap = { ...toolSettings.toolAiEngines };
                                            if (val === 'default') {
                                              delete nextMap[tool.slug];
                                            } else {
                                              nextMap[tool.slug] = val;
                                            }
                                            void saveToolSettings({
                                              ...toolSettings,
                                              toolAiEngines: nextMap,
                                            });
                                          }}
                                          className="input !w-24 !py-1 !px-2 text-xs"
                                        >
                                          <option value="default">{lang === 'km' ? 'Auto' : 'Default'}</option>
                                          <option value="gemini">Gemini</option>
                                          <option value="openai">OpenAI</option>
                                          <option value="anthropic">Claude</option>
                                        </select>
                                      )}
                                      <input
                                        type="number"
                                        min={0}
                                        key={`mobile-${tool.slug}-${toolCap ?? 'none'}`}
                                        defaultValue={toolCap ?? ''}
                                        placeholder={effectiveDefaultHint}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.currentTarget.blur();
                                          }
                                        }}
                                        onBlur={async (e) => {
                                          const raw = e.target.value.trim();
                                          const parsed = Number(raw);
                                          const nextVal =
                                            raw !== '' && Number.isFinite(parsed) && parsed >= 0
                                              ? Math.floor(parsed)
                                              : null;
                                          if (nextVal === toolCap) return;
                                          const nextLimits = { ...toolSettings.toolDailyLimits };
                                          if (nextVal === null) {
                                            delete nextLimits[tool.slug];
                                          } else {
                                            nextLimits[tool.slug] = nextVal;
                                          }
                                          const dbLimit = nextVal ?? toolSettings.defaultDailyLimit ?? 30;
                                          setTools((prev) =>
                                            prev.map((item) =>
                                              item.slug === tool.slug
                                                ? { ...item, usage_limit_free: dbLimit }
                                                : item
                                            )
                                          );
                                          if (!isCatalogFallbackId(tool.id)) {
                                            await supabase
                                              .from('ai_tools')
                                              .update({ usage_limit_free: dbLimit })
                                              .eq('id', tool.id);
                                          }
                                          await saveToolSettings({
                                            ...toolSettings,
                                            toolDailyLimits: nextLimits,
                                          });
                                        }}
                                        aria-label={`${trTool.name} daily limit mobile`}
                                        className={`input !w-20 !py-1 !px-2 text-xs tabular-nums ${
                                          toolCap === 0
                                            ? '!border-rose-300 dark:!border-rose-700 !bg-rose-50/70 dark:!bg-rose-950/30 !text-rose-700 dark:!text-rose-300 font-bold'
                                            : ''
                                        }`}
                                      />
                                      {effectivePlan.is_pro && (
                                        <div className="inline-flex items-center gap-1">
                                          <input
                                            type="number"
                                            min={0}
                                            max={100}
                                            step={1}
                                            key={`mobile-trial-${tool.slug}-${trialCount}`}
                                            defaultValue={trialCount}
                                            data-testid={`admin-mobile-tool-trial-${tool.slug}`}
                                            aria-label={`${trTool.name} Pro free trial uses mobile`}
                                            disabled={toolSettingsSaving}
                                            onKeyDown={(e) => {
                                              if (e.key === 'Enter') {
                                                e.currentTarget.blur();
                                              }
                                            }}
                                            onBlur={(e) => {
                                              const raw = e.target.value.trim();
                                              const parsed = raw === '' ? 0 : Number(raw);
                                              if (!Number.isFinite(parsed) || parsed < 0) {
                                                e.currentTarget.value = String(trialCount);
                                                return;
                                              }
                                              void handleUpdateProFreeTrials(tool, parsed);
                                            }}
                                            className={`input !w-14 !py-1 !px-1.5 text-xs font-bold tabular-nums ${
                                              trialCount > 0
                                                ? '!border-sky-300 dark:!border-sky-700 !bg-sky-50/70 dark:!bg-sky-950/30 !text-sky-700 dark:!text-sky-300'
                                                : ''
                                            }`}
                                          />
                                          <span className="text-[11px] font-medium text-sky-600 dark:text-sky-400">
                                            {lang === 'km' ? 'សាក' : 'Trial'}
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* 4x6 Photo Studio Outfits & Templates (Supabase CMS) */}
            {tab === 'studio' && (
              <StudioTemplatesManagerCard
                content={content}
                lang={lang}
                onSaved={() => {
                  refreshContent();
                  window.dispatchEvent(new Event('edu-site-content-updated'));
                }}
              />
            )}

            {/* Resources */}
            {tab === 'resources' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="text-xl font-bold">
                    {t('admin.resources')} ({resources.length})
                  </h2>
                  <button
                    onClick={() => { setEditingResource(null); setShowResourceModal(true); }}
                    className="btn-primary text-sm"
                  >
                    <Plus className="w-4 h-4" /> {t('admin.addResource')}
                  </button>
                </div>

                <div className="relative mb-4">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={resourceSearch}
                    onChange={(e) => setResourceSearch(e.target.value)}
                    placeholder={
                      lang === 'km'
                        ? 'ស្វែងរកធនធានតាមឈ្មោះ ប្រភេទ ឬមុខវិជ្ជា...'
                        : 'Filter resources by title, category, or type...'
                    }
                    className="input !pl-10"
                  />
                </div>

                {(() => {
                  const filteredResources = resources.filter((r) => {
                    const q = resourceSearch.trim().toLowerCase();
                    if (!q) return true;
                    const trRes = translateResource(r, lang);
                    return (
                      trRes.name.toLowerCase().includes(q) ||
                      trRes.category.toLowerCase().includes(q) ||
                      trRes.type.toLowerCase().includes(q)
                    );
                  });
                  return (
                    <div className="card overflow-hidden">
                      <div
                        data-testid="admin-resources-scrollbox"
                        className="max-h-[460px] overflow-y-auto overflow-x-auto"
                      >
                        <table className="hidden md:table edu-excel-table">
                          <thead>
                            <tr>
                              <th className="w-11 text-center">#</th>
                              <th>{t('common.name')}</th>
                              <th>{t('common.category')}</th>
                              <th>{t('admin.resourceType')}</th>
                              <th>{t('common.status')}</th>
                              <th>{t('common.actions')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredResources.map((r, rowIdx) => {
                              const trRes = translateResource(r, lang);
                              return (
                                <tr key={r.id}>
                                  <td className="text-center font-mono text-[11px] text-slate-400 tabular-nums">
                                    {rowIdx + 1}
                                  </td>
                                  <td className="font-medium">{trRes.name}</td>
                                  <td className="p-3 text-slate-500">{trRes.category}</td>
                                  <td className="p-3 capitalize text-slate-500">{trRes.type}</td>
                                  <td className="p-3">
                                    {r.is_premium ? <span className="badge-pro">{t('common.premium')}</span> : <span className="badge-free">{t('common.free')}</span>}
                                  </td>
                                  <td className="p-3">
                                    <div className="flex items-center gap-1">
                                      <button
                                        onClick={() => { setEditingResource(r); setShowResourceModal(true); }}
                                        className="btn-ghost !p-2"
                                        aria-label={`${t('common.edit')} ${trRes.name}`}
                                      >
                                        <Pencil className="w-4 h-4" />
                                      </button>
                                      <button
                                        onClick={() => deleteResource(r.id)}
                                        className="btn-ghost !p-2 text-rose-500 hover:text-rose-600"
                                        aria-label={`${t('common.delete')} ${trRes.name}`}
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>

                        {/* Mobile Stacked List */}
                        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredResources.map((r) => {
                            const trRes = translateResource(r, lang);
                            return (
                              <div key={r.id} className="p-3.5 flex items-center justify-between gap-3">
                                <div className="min-w-0">
                                  <div className="font-semibold text-sm truncate">{trRes.name}</div>
                                  <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 flex-wrap">
                                    <span>{trRes.category}</span>
                                    <span>·</span>
                                    <span className="capitalize">{trRes.type}</span>
                                    {r.is_premium ? <span className="badge-pro">{t('common.premium')}</span> : <span className="badge-free">{t('common.free')}</span>}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    onClick={() => { setEditingResource(r); setShowResourceModal(true); }}
                                    className="min-w-[38px] min-h-[38px] grid place-items-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                    aria-label={`${t('common.edit')} ${trRes.name}`}
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={() => deleteResource(r.id)}
                                    className="min-w-[38px] min-h-[38px] grid place-items-center rounded-xl text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                    aria-label={`${t('common.delete')} ${trRes.name}`}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Courses */}
            {tab === 'courses' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="text-xl font-bold">
                    {t('admin.courses')} ({courses.length})
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCourse(null);
                        setShowCourseModal(true);
                      }}
                      className="btn-primary text-sm"
                    >
                      <Plus className="w-4 h-4" />
                      {t('teacher.createCourse')}
                    </button>
                    <Link to="/teacher" className="btn-outline text-sm">
                      <ExternalLink className="w-4 h-4" />
                      {lang === 'km' ? 'គ្រប់គ្រងមេរៀន & Quiz' : 'Lessons Studio'}
                    </Link>
                  </div>
                </div>

                <div className="relative mb-4">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={courseSearch}
                    onChange={(e) => setCourseSearch(e.target.value)}
                    placeholder={
                      lang === 'km'
                        ? 'ស្វែងរកវគ្គសិក្សាតាមឈ្មោះ មុខវិជ្ជា ឬគ្រូបង្រៀន...'
                        : 'Filter courses by title, subject, or instructor...'
                    }
                    className="input !pl-10"
                  />
                </div>

                {(() => {
                  const filteredCourses = courses.filter((course) => {
                    const qLower = courseSearch.trim().toLowerCase();
                    if (!qLower) return true;
                    return (
                      course.titleEn.toLowerCase().includes(qLower) ||
                      course.titleKm.toLowerCase().includes(qLower) ||
                      course.teacherName.toLowerCase().includes(qLower) ||
                      course.subject.toLowerCase().includes(qLower)
                    );
                  });
                  return (
                    <div className="card overflow-hidden">
                      <div
                        data-testid="admin-courses-scrollbox"
                        className="max-h-[460px] overflow-y-auto overflow-x-auto"
                      >
                        <table className="hidden md:table edu-excel-table">
                          <thead>
                            <tr>
                              <th className="w-11 text-center">#</th>
                              <th>{t('common.name')}</th>
                              <th>{lang === 'km' ? 'គ្រូបង្រៀន' : 'Instructor'}</th>
                              <th>{lang === 'km' ? 'មេរៀន / Quiz' : 'Lessons / Quiz'}</th>
                              <th>{t('common.plan')}</th>
                              <th>{t('common.actions')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredCourses.map((course, rowIdx) => (
                              <tr key={course.id}>
                                <td className="text-center font-mono text-[11px] text-slate-400 tabular-nums">
                                  {rowIdx + 1}
                                </td>
                                <td>
                                  <div className="font-medium">
                                    {lang === 'km' ? course.titleKm : course.titleEn}
                                  </div>
                                  <div className="text-xs text-slate-400 capitalize">
                                    {translateSubjectSlug(course.subject, lang)}
                                    {course.gradeLevel ? ` · G${course.gradeLevel}` : ''}
                                  </div>
                                </td>
                                <td className="p-3 text-slate-600 dark:text-slate-300">
                                  {course.teacherName}
                                </td>
                                <td className="p-3 text-slate-500 tabular-nums">
                                  {course.lessons.length} · {course.quiz.length}
                                </td>
                                <td className="p-3">
                                  {course.isPremium ? (
                                    <span className="badge-pro">{t('common.pro')}</span>
                                  ) : (
                                    <span className="badge-free">{t('common.free')}</span>
                                  )}
                                </td>
                                <td className="p-3">
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingCourse(course);
                                        setShowCourseModal(true);
                                      }}
                                      className="btn-ghost !p-2"
                                      aria-label={`Edit ${course.titleEn}`}
                                    >
                                      <Pencil className="w-4 h-4" />
                                    </button>
                                    <Link
                                      to={`/courses/${course.id}`}
                                      className="btn-ghost !p-2"
                                      aria-label={`Open ${course.titleEn}`}
                                    >
                                      <ExternalLink className="w-4 h-4" />
                                    </Link>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (confirm(t('admin.confirmDelete'))) {
                                          deleteCourse(course.id);
                                        }
                                      }}
                                      className="btn-ghost !p-2 text-rose-500 hover:text-rose-600"
                                      aria-label={`Delete ${course.titleEn}`}
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>

                        {/* Mobile Stacked List */}
                        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredCourses.map((course) => (
                            <div key={course.id} className="p-3.5 flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="font-semibold text-sm truncate">
                                  {lang === 'km' ? course.titleKm : course.titleEn}
                                </div>
                                <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 flex-wrap">
                                  <span>{course.teacherName}</span>
                                  <span>·</span>
                                  <span className="tabular-nums">{course.lessons.length}/{course.quiz.length}</span>
                                  {course.isPremium ? (
                                    <span className="badge-pro">{t('common.pro')}</span>
                                  ) : (
                                    <span className="badge-free">{t('common.free')}</span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCourse(course);
                                    setShowCourseModal(true);
                                  }}
                                  className="min-w-[38px] min-h-[38px] grid place-items-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  aria-label={`Edit ${course.titleEn}`}
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (confirm(t('admin.confirmDelete'))) {
                                      deleteCourse(course.id);
                                    }
                                  }}
                                  className="min-w-[38px] min-h-[38px] grid place-items-center rounded-xl text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                  aria-label={`Delete ${course.titleEn}`}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Users: Strictly System Login Accounts, Pro/Free Plan, Credits, Roles & Account Deletion */}
            {tab === 'users' && (() => {
              const knownIds = new Set(users.map((u) => u.id));
              const knownEmails = new Set(
                users.map((u) => (u.email || '').trim().toLowerCase()).filter(Boolean)
              );
              const walletOnlyUsers: Profile[] = Object.values(userWallets)
                .filter((w) => {
                  const em = (w.email || '').trim().toLowerCase();
                  return !knownIds.has(w.userId) && (!em || !knownEmails.has(em));
                })
                .map((w) => ({
                  id: w.userId,
                  email: w.email || null,
                  full_name: w.accountName || null,
                  avatar_url: null,
                  plan: w.plan ?? 'free',
                  role: w.role ?? 'user',
                  pro_expires_at: w.pro_expires_at ?? null,
                  pro_daily_limit: w.pro_daily_limit ?? null,
                  created_at: w.updatedAt || new Date().toISOString(),
                }));
              const allAccountUsers: Profile[] = [...users, ...walletOnlyUsers].map((u) => {
                const wallet = findWalletForProfile(u);
                if (!wallet) return u;
                return {
                  ...u,
                  plan: wallet.plan ?? u.plan,
                  pro_expires_at: wallet.pro_expires_at ?? u.pro_expires_at,
                  pro_daily_limit: wallet.pro_daily_limit ?? u.pro_daily_limit,
                };
              });
              const filteredUsers = filterUserAccounts(
                allAccountUsers,
                usersRoleFilter,
                userSearch,
                usersPlanFilter,
                findWalletForProfile
              );
              const roleCounts = {
                all: allAccountUsers.length,
                user: allAccountUsers.filter((u) => u.role === 'user').length,
                teacher: allAccountUsers.filter((u) => u.role === 'teacher').length,
                admin: allAccountUsers.filter((u) => u.role === 'admin').length,
              };
              const planCounts = {
                proActive: allAccountUsers.filter(
                  (u) => resolveUserAccountPlanStatus(u) === 'pro_active'
                ).length,
                free: allAccountUsers.filter(
                  (u) => resolveUserAccountPlanStatus(u) === 'free'
                ).length,
                proExpired: allAccountUsers.filter(
                  (u) => resolveUserAccountPlanStatus(u) === 'pro_expired'
                ).length,
                hasCredits: allAccountUsers.filter(
                  (u) => (findWalletForProfile(u)?.credit ?? 0) > 0
                ).length,
              };

              return (
                <div data-testid="admin-users-tab" className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                        {t('admin.users')} ({allAccountUsers.length})
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {lang === 'km'
                          ? 'មើលស្ថានភាពគម្រោង Pro / មិន Pro (Free), សមតុល្យ Credit តួនាទី និងកែប្រែសិទ្ធិអ្នកប្រើប្រាស់។'
                          : 'View Pro vs non-Pro plan status, credit balances, roles, and user benefit overrides.'}
                      </p>
                    </div>
                  </div>

                  {/* Quick Plan Status Summary Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        setUsersPlanFilter((prev) => (prev === 'pro_active' ? 'all' : 'pro_active'))
                      }
                      className={`card p-3 text-left transition border ${
                        usersPlanFilter === 'pro_active'
                          ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30'
                          : 'hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        {lang === 'km' ? 'Pro សកម្ម' : 'Active Pro'}
                      </div>
                      <div className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        {planCounts.proActive}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setUsersPlanFilter((prev) => (prev === 'free' ? 'all' : 'free'))
                      }
                      className={`card p-3 text-left transition border ${
                        usersPlanFilter === 'free'
                          ? 'border-sky-400 bg-sky-50/70 dark:bg-sky-950/30'
                          : 'hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        {lang === 'km' ? 'មិន Pro (Free)' : 'Non-Pro (Free)'}
                      </div>
                      <div className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        {planCounts.free}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setUsersPlanFilter((prev) => (prev === 'pro_expired' ? 'all' : 'pro_expired'))
                      }
                      className={`card p-3 text-left transition border ${
                        usersPlanFilter === 'pro_expired'
                          ? 'border-rose-400 bg-rose-50/70 dark:bg-rose-950/30'
                          : 'hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                        {lang === 'km' ? 'Pro ផុតកំណត់' : 'Expired Pro'}
                      </div>
                      <div className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        {planCounts.proExpired}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setUsersPlanFilter((prev) => (prev === 'has_credits' ? 'all' : 'has_credits'))
                      }
                      className={`card p-3 text-left transition border ${
                        usersPlanFilter === 'has_credits'
                          ? 'border-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30'
                          : 'hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        {lang === 'km' ? 'មាន Credit' : 'With Credits'}
                      </div>
                      <div className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        {planCounts.hasCredits}
                      </div>
                    </button>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        data-testid="admin-user-search-input"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder={
                          lang === 'km'
                            ? 'ស្វែងរកគណនីតាម Email ឈ្មោះ ID ឬតួនាទី...'
                            : 'Search accounts by email, name, ID, or role...'
                        }
                        className="input !pl-10 !pr-10"
                      />
                      {userSearch && (
                        <button
                          type="button"
                          onClick={() => setUserSearch('')}
                          aria-label={lang === 'km' ? 'សម្អាតការស្វែងរក' : 'Clear user search'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="sm:w-52 shrink-0">
                      <select
                        aria-label={lang === 'km' ? 'តម្រងតាមគម្រោង Pro ឬ Free' : 'Filter accounts by plan'}
                        data-testid="admin-users-plan-filter"
                        value={usersPlanFilter}
                        onChange={(e) => setUsersPlanFilter(e.target.value as UsersPlanFilter)}
                        className="input text-xs sm:text-sm font-semibold"
                      >
                        <option value="all">
                          {lang === 'km'
                            ? `គ្រប់គម្រោង (${roleCounts.all})`
                            : `All Plans (${roleCounts.all})`}
                        </option>
                        <option value="pro_active">
                          {lang === 'km'
                            ? `Pro សកម្ម (${planCounts.proActive})`
                            : `Active Pro (${planCounts.proActive})`}
                        </option>
                        <option value="free">
                          {lang === 'km'
                            ? `មិន Pro / Free (${planCounts.free})`
                            : `Non-Pro / Free (${planCounts.free})`}
                        </option>
                        <option value="pro_expired">
                          {lang === 'km'
                            ? `Pro ផុតកំណត់ (${planCounts.proExpired})`
                            : `Expired Pro (${planCounts.proExpired})`}
                        </option>
                        <option value="has_credits">
                          {lang === 'km'
                            ? `មាន Credit (${planCounts.hasCredits})`
                            : `Has Credits (${planCounts.hasCredits})`}
                        </option>
                      </select>
                    </div>
                    <div className="sm:w-56 shrink-0">
                      <select
                        aria-label={lang === 'km' ? 'ជ្រើសប្រភេទគណនីអ្នកប្រើ' : 'Filter accounts by role'}
                        data-testid="admin-users-role-filter"
                        value={usersRoleFilter}
                        onChange={(e) => setUsersRoleFilter(e.target.value as UsersRoleFilter)}
                        className="input text-xs sm:text-sm font-semibold"
                      >
                        <option value="all">
                          {lang === 'km'
                            ? `តួនាទីទាំងអស់ (${roleCounts.all})`
                            : `All Roles (${roleCounts.all})`}
                        </option>
                        <option value="user">
                          {lang === 'km'
                            ? `សិស្ស / អ្នកប្រើទូទៅ (${roleCounts.user})`
                            : `Users / Students (${roleCounts.user})`}
                        </option>
                        <option value="teacher">
                          {lang === 'km'
                            ? `គ្រូបង្រៀន (${roleCounts.teacher})`
                            : `Teachers (${roleCounts.teacher})`}
                        </option>
                        <option value="admin">
                          {lang === 'km'
                            ? `អេដមីន (${roleCounts.admin})`
                            : `Admins (${roleCounts.admin})`}
                        </option>
                      </select>
                    </div>
                  </div>

                  <div className="card overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="tabular-nums">
                        {lang === 'km'
                          ? `បង្ហាញ ${filteredUsers.length} នៃគណនីសរុប ${allAccountUsers.length}`
                          : `Showing ${filteredUsers.length} of ${allAccountUsers.length} accounts`}
                      </span>
                      {userSearch.trim() && (
                        <span className="font-mono text-[11px] text-brand-600 dark:text-brand-400 truncate max-w-[220px]">
                          "{userSearch.trim()}"
                        </span>
                      )}
                    </div>
                    <div data-testid="admin-users-scrollbox" className="edu-table-scrollbox">
                      <table className="edu-excel-table min-w-[920px]">
                        <thead>
                          <tr>
                            <th className="w-11 text-center">#</th>
                            <th>{t('common.name')}</th>
                            <th>{lang === 'km' ? 'ថ្ងៃចូលរួម' : 'Joined'}</th>
                            <th>{lang === 'km' ? 'គម្រោង & Credit' : 'Plan & Credits'}</th>
                            <th>{t('admin.userRole')}</th>
                            <th>{t('common.actions')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredUsers.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="p-8 text-center text-sm text-slate-500">
                                {lang === 'km'
                                  ? 'រកមិនឃើញគណនីអ្នកប្រើដែលត្រូវនឹងការស្វែងរកទេ។'
                                  : 'No matching user accounts found.'}
                              </td>
                            </tr>
                          ) : (
                            filteredUsers.map((u, rowIdx) => {
                              const wallet = findWalletForProfile(u);
                              const planStatus = resolveUserAccountPlanStatus(u);
                              const daysLeft = computeDaysRemaining(u.pro_expires_at);
                              const userCredit = Math.max(0, Number(wallet?.credit ?? 0));
                              const userBalanceUsd = Number(wallet?.balance ?? 0);
                              return (
                              <tr key={u.id} data-testid={`admin-user-row-${u.id}`}>
                                <td className="text-center font-mono text-[11px] text-slate-400 tabular-nums">
                                  {rowIdx + 1}
                                </td>
                                <td className="whitespace-nowrap">
                                  <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                                    <span>{u.full_name || '—'}</span>
                                    {planStatus === 'pro_active' && (
                                      <span
                                        data-testid={`admin-user-pro-badge-${u.id}`}
                                        className="badge-pro !text-[10px] !px-1.5 !py-0.5 uppercase tracking-wide shrink-0"
                                      >
                                        PRO
                                      </span>
                                    )}
                                  </div>
                                  {u.email && (
                                    <div className="text-xs font-medium text-brand-600 dark:text-brand-400 truncate max-w-[260px]">
                                      {u.email}
                                    </div>
                                  )}
                                  <div className="text-[11px] font-mono text-slate-400">
                                    {u.id.slice(0, 8)}...
                                  </div>
                                </td>
                                <td className="p-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                                  {u.created_at ? new Date(u.created_at).toLocaleDateString() : '—'}
                                </td>
                                <td className="p-3 whitespace-nowrap" data-testid={`admin-user-plan-${u.id}`}>
                                  <div className="flex flex-col gap-1 items-start">
                                    <div className="flex items-center gap-1.5">
                                      {planStatus === 'pro_active' ? (
                                        <span className="badge-pro">
                                          {lang === 'km' ? 'Pro សកម្ម' : 'Pro Active'}
                                        </span>
                                      ) : planStatus === 'pro_expired' ? (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                                          {lang === 'km' ? 'Pro ផុតកំណត់' : 'Pro Expired'}
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                          {lang === 'km' ? 'មិន Pro (Free)' : 'Free (Non-Pro)'}
                                        </span>
                                      )}
                                      {planStatus === 'pro_active' && (
                                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                          {u.pro_expires_at && daysLeft !== null
                                            ? lang === 'km'
                                              ? `· ${daysLeft}ថ្ងៃ`
                                              : `· ${daysLeft}d`
                                            : lang === 'km'
                                              ? '· អចិន្ត្រៃយ៍'
                                              : '· Perm'}
                                        </span>
                                      )}
                                    </div>
                                    <div
                                      className={`text-[11px] font-semibold tabular-nums ${
                                        userCredit > 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-slate-400'
                                      }`}
                                    >
                                      {userCredit.toLocaleString()} Credit
                                      {userBalanceUsd > 0 ? ` ($${userBalanceUsd.toFixed(2)})` : ''}
                                    </div>
                                  </div>
                                </td>
                                <td className="p-3 whitespace-nowrap">
                                  <span
                                    className={`badge capitalize ${
                                      u.role === 'admin'
                                        ? 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300'
                                        : u.role === 'teacher'
                                          ? 'bg-brand-100 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300'
                                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                    }`}
                                  >
                                    {translateRoleLabel(u.role, lang)}
                                  </span>
                                </td>
                                <td className="p-3 whitespace-nowrap">
                                  <div className="flex items-center gap-1.5 flex-nowrap">
                                    <select
                                      aria-label={`${lang === 'km' ? 'ប្តូរតួនាទីសម្រាប់' : 'Change role for'} ${u.full_name || u.email || u.id}`}
                                      value={u.role}
                                      onChange={(e) => updateUserRole(u.id, e.target.value as Role)}
                                      className="input !w-auto !py-1 !px-2 text-xs shrink-0"
                                    >
                                      <option value="user">{translateRoleLabel('user', lang)}</option>
                                      <option value="teacher">{translateRoleLabel('teacher', lang)}</option>
                                      <option value="admin">{translateRoleLabel('admin', lang)}</option>
                                    </select>
                                    {planStatus !== 'pro_active' ? (
                                      <button
                                        type="button"
                                        data-testid={`upgrade-user-pro-${u.id}`}
                                        disabled={updatingPlanUserId === u.id}
                                        onClick={() => void updateUserPlan(u.id, 'pro')}
                                        className="btn-outline !py-1 !px-2.5 text-xs whitespace-nowrap shrink-0 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50"
                                        aria-label={`${t('admin.makePro')} ${u.full_name || u.email || u.id}`}
                                      >
                                        <Crown className="w-3.5 h-3.5" />
                                        <span>{t('admin.makePro')}</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        data-testid={`downgrade-user-free-${u.id}`}
                                        disabled={updatingPlanUserId === u.id}
                                        onClick={() => void updateUserPlan(u.id, 'free')}
                                        className="btn-outline !py-1 !px-2.5 text-xs whitespace-nowrap shrink-0 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                                        aria-label={`${t('admin.makeFree')} ${u.full_name || u.email || u.id}`}
                                      >
                                        <span>{t('admin.makeFree')}</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      data-testid={`edit-user-benefits-${u.id}`}
                                      onClick={() => {
                                        setUserModalMode('purchase');
                                        setEditingUser(u);
                                        setShowUserModal(true);
                                      }}
                                      className="btn-outline !py-1 !px-2.5 text-xs whitespace-nowrap shrink-0 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/70 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                                      aria-label={`${lang === 'km' ? 'កែ Pro និង Credit សម្រាប់' : 'Edit Pro & Credits for'} ${u.full_name || u.email || u.id}`}
                                    >
                                      <Coins className="w-3.5 h-3.5" />
                                      <span>{lang === 'km' ? 'Pro / Credit' : 'Pro / Credit'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      data-testid={`edit-user-${u.id}`}
                                      onClick={() => {
                                        setUserModalMode('account');
                                        setEditingUser(u);
                                        setShowUserModal(true);
                                      }}
                                      className="btn-outline !py-1 !px-2.5 text-xs whitespace-nowrap shrink-0"
                                      aria-label={`${t('common.edit')} ${u.full_name || u.email || u.id}`}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                      <span>{lang === 'km' ? 'កែគណនី' : 'Edit'}</span>
                                    </button>
                                    {u.id !== profile?.id &&
                                      (!u.email || u.email.trim().toLowerCase() !== (profile?.email || '').trim().toLowerCase()) && (
                                      <button
                                        type="button"
                                        data-testid={`delete-user-${u.id}`}
                                        disabled={deletingUserId === u.id}
                                        onClick={() => {
                                          setDeleteUserError(null);
                                          setPendingDeleteUser(u);
                                        }}
                                        className="px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold transition whitespace-nowrap inline-flex items-center gap-1 shrink-0"
                                        aria-label={`${t('common.delete')} ${u.full_name || u.email || u.id}`}
                                        title={lang === 'km' ? 'លុបគណនីអ្នកប្រើ' : 'Delete User Account'}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                        <span>{lang === 'km' ? 'លុប' : 'Delete'}</span>
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Purchase Management: History, Invoices, Audit, Credits, Pro Expiry, Usage Limits & Promotions */}
            {tab === 'purchases' && (() => {
              const walletByEmail = new Map<string, AdminUserWalletItem>();
              for (const item of Object.values(userWallets)) {
                const em = (item.email || '').trim().toLowerCase();
                if (em) walletByEmail.set(em, item);
              }
              const findWalletForUser = (u: Profile): AdminUserWalletItem | undefined =>
                userWallets[u.id] ??
                (u.email ? walletByEmail.get(u.email.trim().toLowerCase()) : undefined);

              const normalizedTypedEmail = adminEmailInput.trim().toLowerCase();
              const matchedTypedProfile = normalizedTypedEmail
                ? users.find((u) => (u.email || '').trim().toLowerCase() === normalizedTypedEmail)
                : undefined;
              const matchedTypedWallet = normalizedTypedEmail
                ? (matchedTypedProfile ? findWalletForUser(matchedTypedProfile) : undefined) ??
                  walletByEmail.get(normalizedTypedEmail)
                : undefined;
              const allKnownEmails = Array.from(
                new Set(
                  [
                    ...users.map((u) => (u.email || '').trim()),
                    ...Object.values(userWallets).map((w) => (w.email || '').trim()),
                  ].filter(Boolean)
                )
              );
              const numericCreditPreview = Math.floor(Math.abs(Number(adminCreditInput) || 0));
              const usdPreview = (numericCreditPreview / Math.max(1, walletRate)).toFixed(2);
              const filteredCreditGrants = creditGrants.filter((grant) => {
                const q = creditGrantSearch.trim().toLowerCase();
                if (!q) return true;
                return (
                  (grant.email || '').toLowerCase().includes(q) ||
                  (grant.accountName || '').toLowerCase().includes(q) ||
                  (grant.description || '').toLowerCase().includes(q) ||
                  (grant.type || '').toLowerCase().includes(q) ||
                  grant.userId.toLowerCase().includes(q)
                );
              });
              const knownBuyerIds = new Set(users.map((u) => u.id));
              const knownBuyerEmails = new Set(
                users.map((u) => (u.email || '').trim().toLowerCase()).filter(Boolean)
              );
              const walletOnlyBuyers: Profile[] = Object.values(userWallets)
                .filter((w) => {
                  const em = (w.email || '').trim().toLowerCase();
                  return !knownBuyerIds.has(w.userId) && (!em || !knownBuyerEmails.has(em));
                })
                .map((w) => ({
                  id: w.userId,
                  email: w.email || null,
                  full_name: w.accountName || null,
                  avatar_url: null,
                  plan: w.plan ?? 'free',
                  role: w.role ?? 'user',
                  pro_expires_at: w.pro_expires_at ?? null,
                  pro_daily_limit: w.pro_daily_limit ?? null,
                  created_at: w.updatedAt || new Date().toISOString(),
                }));
              const allBuyersList = [...users, ...walletOnlyBuyers];
              const filteredBuyers = allBuyersList.filter((u) => {
                if (userCohort !== 'all') {
                  const info = userCohortAnalysis.perUser.get(u.id);
                  if (!info || !info.tags.has(userCohort)) return false;
                }
                const qLower = userSearch.trim().toLowerCase();
                if (!qLower) return true;
                return (
                  (u.email ?? '').toLowerCase().includes(qLower) ||
                  (u.full_name ?? '').toLowerCase().includes(qLower) ||
                  u.id.toLowerCase().includes(qLower) ||
                  u.plan.toLowerCase().includes(qLower)
                );
              });

              return (
              <div data-testid="admin-purchases-tab" className="space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                      {lang === 'km' ? 'គ្រប់គ្រងការទិញ និងអតិថិជន' : 'Purchase & Buyer Management'}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {lang === 'km'
                        ? `ការទិញ ${mergedPurchases.length} · ការទូទាត់ ${adminPayments.length} · អត្រា $1 = ${walletRate} Credit`
                        : `${mergedPurchases.length} purchases · ${adminPayments.length} payments · Rate $1 = ${walletRate} Credits`}
                    </p>
                  </div>

                  {/* Clean Select Option Switcher for Purchase Sections */}
                  <div className="flex items-center gap-2 sm:min-w-[320px]">
                    <label
                      htmlFor="admin-purchases-section-select"
                      className="text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0"
                    >
                      {lang === 'km' ? 'ជ្រើសផ្នែក៖' : 'Section:'}
                    </label>
                    <select
                      id="admin-purchases-section-select"
                      data-testid="admin-purchases-section-select"
                      value={purchasesSubTab}
                      onChange={(e) => setPurchasesSubTab(e.target.value as PurchasesSubTab)}
                      className="input text-xs sm:text-sm font-semibold"
                    >
                      <option value="invoices">
                        {lang === 'km'
                          ? `អ្នកទិញ & វិក្កយបត្រ (${mergedPurchases.length})`
                          : `Buyers & Invoices (${mergedPurchases.length})`}
                      </option>
                      <option value="audit">
                        {lang === 'km'
                          ? `ប្រតិបត្តិការទូទាត់ & ត្រួតពិនិត្យ (${adminPayments.length})`
                          : `Payments & Approvals (${adminPayments.length})`}
                      </option>
                      <option value="benefits">
                        {lang === 'km'
                          ? 'Credit, ថ្ងៃផុតកំណត់ Pro, កម្រិតប្រើប្រាស់ & ប្រូម៉ូសិន'
                          : 'Credits, Pro Expiry, Usage Limits & Promotions'}
                      </option>
                      <option value="credit_audit">
                        {lang === 'km'
                          ? `ប្រវត្តិការលុប (${deletionHistory.length + creditGrants.length})`
                          : `Deletion History (${deletionHistory.length + creditGrants.length})`}
                      </option>
                      <option value="bank">
                        {lang === 'km'
                          ? 'ព័ត៌មានធនាគារទទួលប្រាក់'
                          : 'Bank Receiving Info'}
                      </option>
                      <option value="invoice_settings">
                        {lang === 'km'
                          ? 'កំណត់វិក្កយបត្រ & ហត្ថលេខា'
                          : 'Invoice Settings & Signature'}
                      </option>
                    </select>
                  </div>
                </div>

                {purchasesSubTab === 'invoices' && (
                  <div className="card overflow-hidden p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">
                        {t('admin.purchases')} ({mergedPurchases.length})
                      </h3>
                    </div>
                    {purchaseActionNotice && (
                      <div
                        data-testid="admin-purchase-action-notice"
                        className={`mb-3 flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
                          purchaseActionNotice.ok
                            ? 'border-emerald-500/30 bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300'
                            : 'border-rose-500/30 bg-rose-50 text-rose-800 dark:bg-rose-500/10 dark:text-rose-300'
                        }`}
                      >
                        <span>{purchaseActionNotice.text}</span>
                        <button
                          type="button"
                          onClick={() => setPurchaseActionNotice(null)}
                          className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
                          aria-label="Dismiss"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    <PurchaseTable
                      purchases={mergedPurchases}
                      tools={tools}
                      users={users}
                      userWallets={userWallets}
                      adminPayments={adminPayments}
                      enableSelection
                      confirmingPurchaseId={confirmingPurchaseId}
                      onConfirmPurchase={handleConfirmPurchase}
                      onViewInvoice={(p) => setInvoicePurchase(p)}
                      onEditInvoice={(p) => setEditingInvoicePurchase(p)}
                      onDeletePurchases={handleDeletePurchases}
                      onManageCustomer={handleManagePurchaseCustomer}
                    />
                  </div>
                )}

                {purchasesSubTab === 'audit' && (
                  <AdminPaymentsAuditPanel showBankCard={false} adminCode={verifiedAdminCode} />
                )}

                {purchasesSubTab === 'benefits' && (
                  <div data-testid="admin-purchase-benefits-panel" className="space-y-4">
                    {/* Sub-view Select to keep Credits/Limits/Pro/Promotions uncluttered */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {lang === 'km'
                          ? 'គ្រប់គ្រង Credit, ថ្ងៃផុតកំណត់ Pro, កម្រិតប្រើប្រាស់ និងប្រូម៉ូសិន'
                          : 'Manage Buyer Credits, Pro Expiration, Usage Limits & Promotions'}
                      </div>
                      <select
                        aria-label={lang === 'km' ? 'ជ្រើសទិដ្ឋភាពអត្ថប្រយោជន៍' : 'Select benefits view'}
                        data-testid="admin-purchase-benefits-view-select"
                        value={purchaseBenefitsView}
                        onChange={(e) =>
                          setPurchaseBenefitsView(
                            e.target.value as 'all' | 'grant_form' | 'subscribers'
                          )
                        }
                        className="input !w-auto text-xs font-semibold"
                      >
                        <option value="all">
                          {lang === 'km' ? 'បង្ហាញទាំងពីរផ្នែក' : 'Show Both Form & Buyers'}
                        </option>
                        <option value="grant_form">
                          {lang === 'km'
                            ? 'ផ្តល់ Credit, Pro & ប្រូម៉ូសិនតាម Email'
                            : 'Grant Credits, Pro & Promo Form'}
                        </option>
                        <option value="subscribers">
                          {lang === 'km'
                            ? `បញ្ជីអ្នកទិញ ថ្ងៃផុតកំណត់ & កម្រិតប្រើ (${allBuyersList.length})`
                            : `Buyers, Expiries & Usage Limits (${allBuyersList.length})`}
                        </option>
                      </select>
                    </div>

                    {(purchaseBenefitsView === 'all' || purchaseBenefitsView === 'grant_form') && (
                      <form
                        onSubmit={handleQuickEmailManage}
                        data-testid="admin-email-credit-card"
                        className="card p-4 sm:p-5 space-y-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="grid place-items-center w-9 h-9 rounded-xl bg-brand-500/15 text-brand-600 dark:text-brand-400 shrink-0">
                              <Coins className="w-4 h-4" />
                            </div>
                            <div>
                              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                                {lang === 'km'
                                  ? 'ផ្តល់ ឬកែប្រែ Credit, ថ្ងៃផុតកំណត់ Pro, កម្រិតប្រើ & ប្រូម៉ូសិន'
                                  : 'Grant or Adjust Credits, Pro Expiry, Usage Limits & Promotions'}
                              </h3>
                            </div>
                          </div>
                          {(matchedTypedProfile || matchedTypedWallet) && (
                            <div
                              data-testid="admin-matched-user-preview"
                              className="flex items-center gap-2 text-xs rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-1.5"
                            >
                              <span className="font-semibold text-slate-700 dark:text-slate-200 truncate max-w-[160px]">
                                {matchedTypedProfile?.full_name ||
                                  matchedTypedWallet?.accountName ||
                                  normalizedTypedEmail}
                              </span>
                              <span
                                className={
                                  (matchedTypedProfile?.plan ?? matchedTypedWallet?.plan) === 'pro'
                                    ? 'badge-pro'
                                    : 'badge-free'
                                }
                              >
                                {(matchedTypedProfile?.plan ?? matchedTypedWallet?.plan ?? 'free').toUpperCase()}
                              </span>
                              <span className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                {(matchedTypedWallet?.credit ?? 0).toLocaleString()} Credit ($
                                {(matchedTypedWallet?.balance ?? 0).toFixed(2)})
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                          <div className="md:col-span-5">
                            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                              {lang === 'km' ? 'អ៊ីមែលអ្នកទិញ / អ្នកប្រើ' : 'Buyer Email'}
                            </label>
                            <input
                              type="email"
                              required
                              list="admin-user-emails"
                              data-testid="admin-manage-email-input"
                              value={adminEmailInput}
                              onChange={(e) => setAdminEmailInput(e.target.value)}
                              placeholder="student@example.com"
                              className="input text-sm"
                            />
                            <datalist id="admin-user-emails">
                              {allKnownEmails.map((em) => (
                                <option key={em} value={em} />
                              ))}
                            </datalist>
                          </div>

                          <div className="md:col-span-4">
                            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                              {lang === 'km'
                                ? `សកម្មភាព Credit & ប្រាក់ ($1 = ${walletRate} Credit)`
                                : `Credit & Money Adjustment ($1 = ${walletRate} CR)`}
                            </label>
                            <div className="flex flex-wrap sm:flex-nowrap gap-2">
                              <select
                                aria-label={lang === 'km' ? 'សកម្មភាព Credit' : 'Credit Action'}
                                data-testid="admin-manage-credit-mode"
                                value={adminCreditMode}
                                onChange={(e) =>
                                  setAdminCreditMode(
                                    e.target.value as 'add' | 'deduct' | 'set' | 'none'
                                  )
                                }
                                className="input !w-auto text-xs sm:text-sm shrink-0"
                              >
                                <option value="add">{lang === 'km' ? '+ បន្ថែម' : '+ Add'}</option>
                                <option value="deduct">{lang === 'km' ? '- ដកចេញ' : '- Deduct'}</option>
                                <option value="set">{lang === 'km' ? '= កំណត់' : '= Set Exact'}</option>
                                <option value="none">{lang === 'km' ? 'រក្សាទុកដដែល' : 'No Change'}</option>
                              </select>
                              <div className="relative flex-1 min-w-[90px]">
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  disabled={adminCreditMode === 'none'}
                                  data-testid="admin-manage-credit-input"
                                  aria-label={lang === 'km' ? 'ចំនួន Credit' : 'Credit Amount'}
                                  value={adminCreditInput}
                                  onChange={(e) => handleAdminCreditInputChange(e.target.value)}
                                  placeholder="20"
                                  className="input !pr-8 text-sm tabular-nums"
                                />
                                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">
                                  CR
                                </span>
                              </div>
                              <div className="relative flex-1 min-w-[90px]">
                                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                                  $
                                </span>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  disabled={adminCreditMode === 'none'}
                                  data-testid="admin-manage-usd-input"
                                  aria-label={lang === 'km' ? 'ចំនួនទឹកប្រាក់ USD' : 'Money Amount (USD)'}
                                  value={adminUsdInput}
                                  onChange={(e) => handleAdminUsdInputChange(e.target.value)}
                                  placeholder="1.00"
                                  className="input !pl-6 text-sm tabular-nums"
                                />
                              </div>
                            </div>
                          </div>

                          <div className="md:col-span-3">
                            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                              {lang === 'km' ? 'កញ្ចប់សមាជិក Pro' : 'Pro Plan Status'}
                            </label>
                            <select
                              aria-label={lang === 'km' ? 'កញ្ចប់សមាជិក Pro' : 'Pro Plan Status'}
                              data-testid="admin-manage-pro-select"
                              value={adminProDuration}
                              onChange={(e) =>
                                setAdminProDuration(
                                  e.target.value as
                                    | 'none'
                                    | '1m'
                                    | '1y'
                                    | 'permanent'
                                    | 'custom'
                                    | 'clear'
                                )
                              }
                              className="input text-xs sm:text-sm"
                            >
                              <option value="none">
                                {lang === 'km' ? 'រក្សាកញ្ចប់ដដែល' : 'Keep Current Plan'}
                              </option>
                              <option value="1m">
                                {lang === 'km' ? 'បើក Pro +1 ខែ' : 'Grant Pro (+1 Month)'}
                              </option>
                              <option value="1y">
                                {lang === 'km' ? 'បើក Pro +1 ឆ្នាំ' : 'Grant Pro (+1 Year)'}
                              </option>
                              <option value="permanent">
                                {lang === 'km' ? 'បើក Pro អចិន្ត្រៃយ៍' : 'Grant Pro (Permanent)'}
                              </option>
                              <option value="custom">
                                {lang === 'km' ? 'កំណត់ថ្ងៃផុតកំណត់ Pro' : 'Custom Pro Expiry Date'}
                              </option>
                              <option value="clear">
                                {lang === 'km' ? 'ប្តូរទៅ Free វិញ' : 'Set to Free'}
                              </option>
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          {adminProDuration === 'custom' && (
                            <div>
                              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                {lang === 'km' ? 'ថ្ងៃផុតកំណត់ Pro' : 'Pro Expiration Date'}
                              </label>
                              <input
                                type="date"
                                data-testid="admin-manage-custom-pro-expiry"
                                value={adminCustomProExpiry}
                                onChange={(e) => setAdminCustomProExpiry(e.target.value)}
                                className="input text-xs sm:text-sm"
                              />
                            </div>
                          )}

                          <div>
                            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                              {lang === 'km'
                                ? 'កម្រិតប្រើប្រចាំថ្ងៃ (0 = បិទ)'
                                : 'Daily Usage Limit (0 = Block)'}
                            </label>
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                min="0"
                                step="1"
                                disabled={adminClearDailyLimit}
                                data-testid="admin-manage-daily-limit"
                                value={adminDailyLimitInput}
                                onChange={(e) => setAdminDailyLimitInput(e.target.value)}
                                placeholder={lang === 'km' ? 'ទំនេរ = រក្សាទុកដដែល' : 'Empty = keep current'}
                                className="input text-xs sm:text-sm tabular-nums flex-1"
                              />
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap cursor-pointer">
                                <input
                                  type="checkbox"
                                  data-testid="admin-manage-clear-daily-limit"
                                  checked={adminClearDailyLimit}
                                  onChange={(e) => setAdminClearDailyLimit(e.target.checked)}
                                  className="rounded border-slate-300"
                                />
                                <span>{lang === 'km' ? 'គ្មានកំណត់' : 'Unlimited'}</span>
                              </label>
                            </div>
                          </div>

                          <div>
                            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                              {lang === 'km'
                                ? 'ថ្ងៃផុតកំណត់ Credit (ជាជម្រើស)'
                                : 'Credit Expiry Date (optional)'}
                            </label>
                            <input
                              type="date"
                              data-testid="admin-manage-credit-expiry"
                              value={adminCreditExpiryDate}
                              onChange={(e) => setAdminCreditExpiryDate(e.target.value)}
                              className="input text-xs sm:text-sm"
                            />
                          </div>
                        </div>

                        {/* Quick Credit Presets & Promo/VIP Bonus Mode */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {[
                              { credits: 20, label: '20 ($1)', bonusOnly: false },
                              {
                                credits: 30,
                                label: lang === 'km' ? '30 (ប្រូម៉ូសិន)' : '30 (Promo)',
                                bonusOnly: true,
                              },
                              {
                                credits: 40,
                                label: lang === 'km' ? '40 (VIP)' : '40 (VIP)',
                                bonusOnly: true,
                              },
                              { credits: 100, label: '100 ($5)', bonusOnly: false },
                              { credits: 180, label: '180 ($9 Pro)', bonusOnly: false },
                              { credits: 1580, label: '1,580 ($79 Pro)', bonusOnly: false },
                            ].map((preset) => (
                              <button
                                key={preset.credits}
                                type="button"
                                onClick={() => {
                                  if (adminCreditMode === 'none') setAdminCreditMode('add');
                                  handleAdminCreditInputChange(String(preset.credits));
                                  setAdminPreserveUsd(Boolean(preset.bonusOnly));
                                }}
                                className={`btn-outline !py-1 !px-2.5 text-xs tabular-nums transition-all duration-150 active:scale-[0.97] ${
                                  preset.bonusOnly
                                    ? 'border-amber-400/50 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10'
                                    : 'hover:border-brand-400'
                                }`}
                              >
                                {preset.label}
                              </button>
                            ))}
                            {adminCreditMode !== 'none' && (
                              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums ml-1">
                                {adminPreserveUsd
                                  ? lang === 'km'
                                    ? `ប្រាក់ក្នុងគណនីនៅដដែល ($0.00) · តម្លៃស្មើ $${usdPreview}`
                                    : `USD balance unchanged ($0.00) · Value $${usdPreview}`
                                  : `= $${usdPreview} USD (${numericCreditPreview.toLocaleString()} Credit)`}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Preserve USD Checkbox for Promo / VIP Grants */}
                        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            data-testid="admin-manage-preserve-usd"
                            disabled={adminCreditMode === 'none'}
                            checked={adminPreserveUsd}
                            onChange={(e) => setAdminPreserveUsd(e.target.checked)}
                            className="rounded border-slate-300 text-amber-500 focus:ring-amber-500"
                          />
                          <Gift className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span>
                            {lang === 'km'
                              ? 'ប្រាក់ USD នៅដដែល (ប្រូម៉ូសិន / VIP ដោយមិនឡើងប្រាក់ USD)'
                              : 'Promo / VIP Bonus (Keep user USD balance unchanged)'}
                          </span>
                        </label>

                        <div className="flex flex-wrap items-center gap-3">
                          <input
                            type="text"
                            value={adminManageNote}
                            onChange={(e) => setAdminManageNote(e.target.value)}
                            placeholder={
                              lang === 'km'
                                ? 'កំណត់សម្គាល់ (ឧ. ប្រូម៉ូសិន VIP ឬទូទាត់ KHQR)...'
                                : 'Optional note (e.g. VIP Promo or Manual KHQR)...'
                            }
                            className="input flex-1 min-w-[200px] text-xs sm:text-sm"
                          />
                          <button
                            type="submit"
                            disabled={adminManageSaving}
                            data-testid="admin-manage-submit-btn"
                            className="btn-primary !py-2.5 !px-5 text-xs sm:text-sm whitespace-nowrap transition-all duration-150 hover:shadow-sm active:scale-[0.98]"
                          >
                            {adminManageSaving ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Save className="w-4 h-4" />
                            )}
                            {lang === 'km'
                              ? 'រក្សាទុក Credit, Pro & កម្រិតប្រើ'
                              : 'Apply Credits, Pro & Limits'}
                          </button>
                        </div>

                        <div
                          data-testid="admin-quick-topup-auto-bot-notice"
                          className="rounded-xl border border-sky-500/25 bg-sky-500/10 px-3.5 py-2 text-[11px] font-medium text-sky-800 dark:text-sky-200"
                        >
                          {lang === 'km'
                            ? 'ការជូនដំណឹងតាម Bot ស្វ័យប្រវត្តិ៖ ពេលរក្សាទុក ប្រព័ន្ធនឹងផ្ញើ Email ទឹកប្រាក់ និង Credit ទៅ Bot របស់អ្នកប្រើដោយស្វ័យប្រវត្តិ (រួមទាំងសារជូនដំណឹងពេល Credit ជិតអស់ ≤ 10 CR ឬ Pro ជិតផុតកំណត់ ≤ 3 ថ្ងៃ)។'
                            : 'Automatic Bot Notification: On save, the Bot automatically notifies the user inbox with their Email, purchase amount, and credits—and alerts on low credits (≤ 10 CR) or Pro expiring (≤ 3 days).'}
                        </div>

                        {adminManageStatus && (
                          <div
                            data-testid="admin-manage-status"
                            className={`text-xs font-semibold rounded-xl px-3.5 py-2.5 ${
                              adminManageStatus.ok
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                            }`}
                          >
                            {adminManageStatus.text}
                          </div>
                        )}
                      </form>
                    )}

                    {(purchaseBenefitsView === 'all' || purchaseBenefitsView === 'subscribers') && (
                      <div className="space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                          <div className="relative flex-1">
                            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="search"
                              data-testid="admin-buyers-search-input"
                              value={userSearch}
                              onChange={(e) => setUserSearch(e.target.value)}
                              placeholder={
                                lang === 'km'
                                  ? 'ស្វែងរកអ្នកទិញតាម Email ឈ្មោះ ឬកញ្ចប់...'
                                  : 'Search buyers by email, name, or plan...'
                              }
                              className="input !pl-10 !pr-10"
                            />
                            {userSearch && (
                              <button
                                type="button"
                                onClick={() => setUserSearch('')}
                                aria-label={lang === 'km' ? 'សម្អាតការស្វែងរក' : 'Clear buyer search'}
                                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <div className="sm:w-72 shrink-0">
                            <select
                              aria-label={lang === 'km' ? 'ត្រងក្រុមអ្នកទិញ' : 'Filter buyers cohort'}
                              data-testid="admin-buyers-cohort-select"
                              value={userCohort}
                              onChange={(e) => setUserCohort(e.target.value as UserCohort)}
                              className="input text-xs sm:text-sm font-semibold"
                            >
                              {(
                                [
                                  { key: 'all', en: 'All Buyers & Users', km: 'ទាំងអស់' },
                                  { key: 'new_buyers', en: 'New Buyers', km: 'អ្នកទិញថ្មី' },
                                  { key: 'active_pro', en: 'Active Pro', km: 'Pro សកម្ម' },
                                  { key: 'expiring_soon', en: 'Expiring <=7d', km: 'ជិតផុតកំណត់ <=7d' },
                                  { key: 'inactive', en: 'Inactive (0 runs)', km: 'មិនទាន់ប្រើ AI' },
                                  { key: 'heavy', en: 'Heavy Users', km: 'ប្រើច្រើន' },
                                  { key: 'expired', en: 'Expired', km: 'ផុតកំណត់' },
                                ] as Array<{ key: UserCohort; en: string; km: string }>
                              ).map((c) => (
                                <option key={c.key} value={c.key}>
                                  {(lang === 'km' ? c.km : c.en) +
                                    ` (${userCohortAnalysis.cohorts[c.key] ?? 0})`}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="card overflow-hidden">
                          <div className="px-3.5 py-2 bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-500">
                            <span className="tabular-nums">
                              {lang === 'km'
                                ? `បង្ហាញ ${filteredBuyers.length} នៃអតិថិជនសរុប ${allBuyersList.length}`
                                : `Showing ${filteredBuyers.length} of ${allBuyersList.length} buyers & users`}
                            </span>
                          </div>
                          <div data-testid="admin-buyers-scrollbox" className="edu-table-scrollbox">
                            <table className="edu-excel-table min-w-[920px]">
                              <thead>
                                <tr>
                                  <th className="w-11 text-center">#</th>
                                  <th>{lang === 'km' ? 'អតិថិជន' : 'Buyer'}</th>
                                  <th>{t('admin.userPlan')}</th>
                                  <th>{lang === 'km' ? 'Credit & ទឹកប្រាក់' : 'Credits & USD'}</th>
                                  <th>{lang === 'km' ? 'ថ្ងៃផុតកំណត់ Pro & កម្រិតប្រើ' : 'Pro Expiry & Daily Cap'}</th>
                                  <th>{t('common.actions')}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {filteredBuyers.length === 0 ? (
                                  <tr>
                                    <td colSpan={6} className="p-8 text-center text-sm text-slate-500">
                                      {lang === 'km'
                                        ? 'រកមិនឃើញអតិថិជនដែលត្រូវនឹងលក្ខខណ្ឌនេះទេ។'
                                        : 'No buyers matched that filter.'}
                                    </td>
                                  </tr>
                                ) : (
                                  filteredBuyers.map((u, rowIdx) => {
                                    const userInfo = userCohortAnalysis.perUser.get(u.id);
                                    const wallet = findWalletForUser(u);
                                    const daysLeft = computeDaysRemaining(u.pro_expires_at);
                                    const userSettingsCap = toolSettings.userDailyLimits[u.id] ?? null;
                                    const effectiveUserCap =
                                      u.plan === 'pro'
                                        ? typeof u.pro_daily_limit === 'number' && u.pro_daily_limit >= 0
                                          ? u.pro_daily_limit
                                          : userSettingsCap
                                        : userSettingsCap;
                                    const hasCap =
                                      typeof effectiveUserCap === 'number' && effectiveUserCap >= 0;
                                    return (
                                      <tr key={u.id}>
                                        <td className="text-center font-mono text-[11px] text-slate-400 tabular-nums">
                                          {rowIdx + 1}
                                        </td>
                                        <td className="whitespace-nowrap">
                                          <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                                            <span>{u.full_name || '—'}</span>
                                            {resolveUserAccountPlanStatus(u) === 'pro_active' && (
                                              <span
                                                data-testid={`admin-buyer-pro-badge-${u.id}`}
                                                className="badge-pro !text-[10px] !px-1.5 !py-0.5 uppercase tracking-wide shrink-0"
                                              >
                                                PRO
                                              </span>
                                            )}
                                          </div>
                                          {u.email && (
                                            <div className="text-xs font-medium text-brand-600 dark:text-brand-400 truncate max-w-[240px]">
                                              {u.email}
                                            </div>
                                          )}
                                          <div className="text-[11px] text-slate-400 tabular-nums">
                                            {userInfo?.usageCount ?? 0} {lang === 'km' ? 'ដង' : 'runs'}
                                          </div>
                                        </td>
                                        <td className="p-3 whitespace-nowrap">
                                          {resolveUserAccountPlanStatus(u) === 'pro_active' ? (
                                            <span className="badge-pro">{t('common.pro')}</span>
                                          ) : resolveUserAccountPlanStatus(u) === 'pro_expired' ? (
                                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                                              {lang === 'km' ? 'Pro ផុតកំណត់' : 'Pro Expired'}
                                            </span>
                                          ) : (
                                            <span className="badge-free">{t('common.free')}</span>
                                          )}
                                        </td>
                                        <td className="p-3 text-xs tabular-nums whitespace-nowrap">
                                          <div className="font-bold text-emerald-600 dark:text-emerald-400">
                                            {(wallet?.credit ?? 0).toLocaleString()} Credit
                                          </div>
                                          <div className="text-slate-400">
                                            ${(wallet?.balance ?? 0).toFixed(2)}
                                          </div>
                                          <div className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                                            {lang === 'km' ? 'ទិញសរុប ' : 'Purchased: '}$
                                            {Math.max(
                                              Number(wallet?.totalPurchasedUsd ?? 0),
                                              purchaseTotalUsdByUserId.get(u.id) ?? 0
                                            ).toFixed(2)}
                                          </div>
                                        </td>
                                        <td className="p-3 text-xs tabular-nums whitespace-nowrap">
                                          <div className="font-semibold text-slate-700 dark:text-slate-200">
                                            {u.plan === 'pro'
                                              ? u.pro_expires_at
                                                ? daysLeft !== null && daysLeft > 0
                                                  ? lang === 'km'
                                                    ? `នៅសល់ ${daysLeft} ថ្ងៃ`
                                                    : `${daysLeft}d left`
                                                  : lang === 'km'
                                                    ? 'ផុតកំណត់'
                                                    : 'Expired'
                                                : lang === 'km'
                                                  ? 'អចិន្ត្រៃយ៍'
                                                  : 'No expiry'
                                              : '—'}
                                          </div>
                                          <div
                                            className={
                                              effectiveUserCap === 0
                                                ? 'font-bold text-rose-600 dark:text-rose-400'
                                                : 'text-slate-400'
                                            }
                                          >
                                            {hasCap
                                              ? effectiveUserCap === 0
                                                ? lang === 'km'
                                                  ? 'កម្រិត៖ 0/ថ្ងៃ (បិទ)'
                                                  : 'Cap: 0/day (Blocked)'
                                                : lang === 'km'
                                                  ? `កម្រិត៖ ${effectiveUserCap}/ថ្ងៃ`
                                                  : `Cap: ${effectiveUserCap}/day`
                                              : u.plan === 'pro'
                                                ? lang === 'km'
                                                  ? 'ឥតដែនកំណត់'
                                                  : 'Unlimited'
                                                : lang === 'km'
                                                  ? 'គម្រោងឥតគិតថ្លៃ'
                                                  : 'Free tier'}
                                          </div>
                                        </td>
                                        <td className="p-3 whitespace-nowrap">
                                          <div className="flex items-center gap-1.5 flex-nowrap">
                                            <button
                                              type="button"
                                              data-testid={`edit-buyer-benefits-${u.id}`}
                                              onClick={() => {
                                                setUserModalMode('purchase');
                                                setEditingUser(u);
                                                setShowUserModal(true);
                                              }}
                                              className="btn-outline !py-1 !px-2 text-[11px] whitespace-nowrap shrink-0"
                                              title={
                                                lang === 'km'
                                                  ? 'កែប្រែ Credit, Pro, ថ្ងៃផុតកំណត់ & កម្រិតប្រើ'
                                                  : 'Edit Credits, Pro Expiry & Usage Limit'
                                              }
                                            >
                                              <Pencil className="w-3 h-3 text-amber-500" />
                                              <span>{lang === 'km' ? 'កែអត្ថប្រយោជន៍' : 'Benefits'}</span>
                                            </button>
                                            {u.email && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setAdminEmailInput(u.email || '');
                                                  setAdminCreditMode('add');
                                                  setAdminProDuration('none');
                                                  setPurchaseBenefitsView('grant_form');
                                                }}
                                                className="btn-outline !py-1 !px-2 text-[11px] whitespace-nowrap shrink-0"
                                                title={lang === 'km' ? 'បញ្ចូល ឬកែ Credit' : 'Manage Credits'}
                                              >
                                                <Coins className="w-3 h-3 text-amber-500" />
                                                <span>Credit</span>
                                              </button>
                                            )}
                                            {resolveUserAccountPlanStatus(u) !== 'pro_active' ? (
                                              <button
                                                type="button"
                                                disabled={updatingPlanUserId === u.id}
                                                onClick={() => void updateUserPlan(u.id, 'pro')}
                                                className="btn-ghost !py-1 !px-2 text-xs whitespace-nowrap shrink-0 disabled:opacity-50"
                                              >
                                                {t('admin.makePro')}
                                              </button>
                                            ) : (
                                              <button
                                                type="button"
                                                disabled={updatingPlanUserId === u.id}
                                                onClick={() => void updateUserPlan(u.id, 'free')}
                                                className="btn-ghost !py-1 !px-2 text-xs whitespace-nowrap shrink-0 disabled:opacity-50"
                                              >
                                                {t('admin.makeFree')}
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() => extendUserPro(u, '1m')}
                                              className="btn-outline !py-1 !px-2 text-[11px] whitespace-nowrap shrink-0"
                                              title={
                                                lang === 'km' ? 'បន្ថែម ១ ខែ Pro' : 'Grant or extend +1 Month Pro'
                                              }
                                            >
                                              +1M
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => extendUserPro(u, '1y')}
                                              className="btn-outline !py-1 !px-2 text-[11px] whitespace-nowrap shrink-0"
                                              title={
                                                lang === 'km' ? 'បន្ថែម ១ ឆ្នាំ Pro' : 'Grant or extend +1 Year Pro'
                                              }
                                            >
                                              +1Y
                                            </button>
                                            {u.id !== profile?.id &&
                                              (!u.email ||
                                                u.email.trim().toLowerCase() !==
                                                  (profile?.email || '').trim().toLowerCase()) && (
                                                <button
                                                  type="button"
                                                  data-testid={`delete-buyer-${u.id}`}
                                                  disabled={deletingUserId === u.id}
                                                  onClick={() => {
                                                    setDeleteUserError(null);
                                                    setPendingDeleteUser(u);
                                                  }}
                                                  className="px-2 py-1 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-semibold transition whitespace-nowrap inline-flex items-center gap-1 shrink-0"
                                                  aria-label={`${t('common.delete')} ${u.full_name || u.email || u.id}`}
                                                  title={
                                                    lang === 'km'
                                                      ? 'លុបអ្នកទិញ និងទិន្នន័យទិញទាំងអស់'
                                                      : 'Delete Buyer & All Purchase/Credit Data'
                                                  }
                                                >
                                                  <Trash2 className="w-3 h-3" />
                                                  <span>{lang === 'km' ? 'លុប' : 'Delete'}</span>
                                                </button>
                                              )}
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {purchasesSubTab === 'credit_audit' && (
                  <div data-testid="admin-credit-audit-panel" className="space-y-4">
                    {/* Deleted Records Display ("Deletion History") */}
                    <div data-testid="admin-deletion-history-card" className="card overflow-hidden">
                      <div className="px-4 py-3 bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                            {lang === 'km' ? 'ប្រវត្តិការលុប (Deletion History)' : 'Deletion History'}
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {lang === 'km'
                              ? `កំណត់ត្រាទិញ និង Credit ដែលបានលុប (${deletionHistory.length})`
                              : `Deleted purchase, payment & credit records (${deletionHistory.length})`}
                          </p>
                        </div>
                        {deletionHistory.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeletionHistory([]);
                              try {
                                localStorage.removeItem(DELETION_HISTORY_LS_KEY);
                              } catch {
                                // Ignore storage errors
                              }
                            }}
                            className="btn-outline !py-1 !px-2.5 text-xs"
                          >
                            {lang === 'km' ? 'សម្អាតបញ្ជី' : 'Clear'}
                          </button>
                        )}
                      </div>
                      {deletionHistory.length === 0 ? (
                        <div className="p-5 text-center text-xs text-slate-500">
                          {lang === 'km'
                            ? 'មិនទាន់មានកំណត់ត្រាដែលបានលុបនៅឡើយទេ។'
                            : 'No deleted records yet.'}
                        </div>
                      ) : (
                        <div className="edu-table-scrollbox max-h-[260px]">
                          <table className="edu-excel-table min-w-[760px]">
                            <thead>
                              <tr>
                                <th className="w-11 text-center">#</th>
                                <th>{lang === 'km' ? 'កាលបរិច្ឆេទលុប' : 'Deleted At'}</th>
                                <th>{lang === 'km' ? 'ប្រភេទ' : 'Type'}</th>
                                <th>{lang === 'km' ? 'អ្នកប្រើប្រាស់' : 'User'}</th>
                                <th>{lang === 'km' ? 'លេខសម្គាល់ / សំគាល់' : 'Reference / Note'}</th>
                                <th>{lang === 'km' ? 'ទឹកប្រាក់ / Credit' : 'Amount / Credit'}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {deletionHistory.map((entry, idx) => (
                                <tr key={entry.id} data-testid={`deletion-history-row-${entry.id}`}>
                                  <td className="text-center font-mono text-[11px] text-slate-400 tabular-nums">
                                    {idx + 1}
                                  </td>
                                  <td className="p-2.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap tabular-nums">
                                    {new Date(entry.deletedAt).toLocaleString()}
                                  </td>
                                  <td className="p-2.5 whitespace-nowrap">
                                    <span className="inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-300">
                                      {entry.recordType === 'purchase'
                                        ? lang === 'km'
                                          ? 'ការទិញ'
                                          : 'Purchase'
                                        : entry.recordType === 'payment'
                                          ? lang === 'km'
                                            ? 'ការទូទាត់'
                                            : 'Payment'
                                          : 'Credit Grant'}
                                    </span>
                                  </td>
                                  <td className="p-2.5 whitespace-nowrap">
                                    <div className="font-medium text-xs text-slate-900 dark:text-slate-100">
                                      {entry.userName || '—'}
                                    </div>
                                    {entry.userEmail && (
                                      <div className="text-[11px] text-brand-600 dark:text-brand-400">
                                        {entry.userEmail}
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2.5 text-xs text-slate-600 dark:text-slate-300 max-w-[220px] truncate">
                                    {entry.label || '—'}
                                  </td>
                                  <td className="p-2.5 text-xs tabular-nums whitespace-nowrap">
                                    {entry.amountUsd !== null && Number.isFinite(entry.amountUsd) && (
                                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                                        ${Number(entry.amountUsd).toFixed(2)}
                                      </span>
                                    )}
                                    {entry.creditDelta !== null && Number.isFinite(entry.creditDelta) && (
                                      <span className="ml-1.5 text-slate-500">
                                        ({entry.creditDelta >= 0 ? '+' : ''}
                                        {entry.creditDelta.toLocaleString()} CR)
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="search"
                          data-testid="admin-credit-grant-search"
                          value={creditGrantSearch}
                          onChange={(e) => setCreditGrantSearch(e.target.value)}
                          placeholder={
                            lang === 'km'
                              ? 'ស្វែងរកតាម Email ឈ្មោះ ឬកំណត់សម្គាល់...'
                              : 'Filter credit grants by user email, name, or note...'
                          }
                          className="input !pl-10"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={creditGrantsLoading}
                        data-testid="admin-refresh-grants-btn"
                        onClick={() => void refreshCreditGrants()}
                        className="btn-outline !py-2 !px-3.5 text-xs whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${creditGrantsLoading ? 'animate-spin' : ''}`} />
                        <span>{lang === 'km' ? 'ធ្វើបច្ចុប្បន្នភាព' : 'Refresh'}</span>
                      </button>
                    </div>

                    {creditGrantNotice && (
                      <div
                        data-testid="admin-credit-grant-notice"
                        className={`text-xs font-semibold rounded-xl px-3.5 py-2.5 ${
                          creditGrantNotice.ok
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                        }`}
                      >
                        {creditGrantNotice.text}
                      </div>
                    )}

                    <div className="card overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="tabular-nums">
                          {lang === 'km'
                            ? `បង្ហាញ ${filteredCreditGrants.length} នៃប្រតិបត្តិការផ្តល់ Credit សរុប ${creditGrants.length}`
                            : `Showing ${filteredCreditGrants.length} of ${creditGrants.length} credit grant records`}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {lang === 'km'
                            ? 'ចុចលុបម្តង = លុប និងដក Credit ត្រឡប់វិញភ្លាមៗ'
                            : 'Single click deletes & reverses credited balance immediately'}
                        </span>
                      </div>

                      <div data-testid="admin-credit-grants-scrollbox" className="edu-table-scrollbox">
                        {creditGrantsLoading && creditGrants.length === 0 ? (
                          <div className="p-8 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
                            <Loader2 className="w-4 h-4 animate-spin text-brand-500" />
                            <span>
                              {lang === 'km'
                                ? 'កំពុងផ្ទុកប្រតិបត្តិការ Credit...'
                                : 'Loading credit grant records...'}
                            </span>
                          </div>
                        ) : filteredCreditGrants.length === 0 ? (
                          <div className="p-8 text-center text-sm text-slate-500">
                            {lang === 'km'
                              ? 'មិនទាន់មានប្រតិបត្តិការផ្តល់ Credit ឬស្វែងរកមិនឃើញទេ។'
                              : 'No matching credit grant records found.'}
                          </div>
                        ) : (
                          <table className="edu-excel-table min-w-[880px]">
                            <thead>
                              <tr>
                                <th className="w-11 text-center">#</th>
                                <th>{lang === 'km' ? 'កាលបរិច្ឆេទ' : 'Date'}</th>
                                <th>{lang === 'km' ? 'អ្នកទទួល' : 'Recipient'}</th>
                                <th>{lang === 'km' ? 'Credit ផ្តល់ / កែ' : 'Credit Delta'}</th>
                                <th>{lang === 'km' ? 'សម្គាល់' : 'Note'}</th>
                                <th>{t('common.actions')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {filteredCreditGrants.map((grant, idx) => {
                                const isDeleting = deletingGrantId === grant.id;
                                const matchedUser = users.find(
                                  (u) =>
                                    u.id === grant.userId ||
                                    (Boolean(grant.email) &&
                                      (u.email || '').trim().toLowerCase() ===
                                        (grant.email || '').trim().toLowerCase())
                                );
                                const currentCredits =
                                  userWallets[grant.userId]?.credit ?? grant.currentUserCredit ?? 0;
                                return (
                                  <tr key={grant.id} data-testid={`credit-grant-row-${grant.id}`}>
                                    <td className="text-center font-mono text-[11px] text-slate-400 tabular-nums">
                                      {idx + 1}
                                    </td>
                                    <td className="p-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap tabular-nums">
                                      {new Date(grant.createdAt).toLocaleString()}
                                    </td>
                                    <td className="p-3 whitespace-nowrap">
                                      <div className="font-medium text-slate-900 dark:text-slate-100 text-sm">
                                        {grant.accountName || matchedUser?.full_name || '—'}
                                      </div>
                                      <div className="text-xs font-medium text-brand-600 dark:text-brand-400 truncate max-w-[230px]">
                                        {grant.email || matchedUser?.email || grant.userId}
                                      </div>
                                      <div className="text-[11px] text-slate-500 tabular-nums">
                                        {lang === 'km'
                                          ? `សល់បច្ចុប្បន្ន៖ ${currentCredits.toLocaleString()} Credit`
                                          : `Current: ${currentCredits.toLocaleString()} Credits`}
                                      </div>
                                    </td>
                                    <td className="p-3 text-xs tabular-nums whitespace-nowrap">
                                      <div
                                        className={`font-bold ${
                                          grant.creditDelta >= 0
                                            ? 'text-emerald-600 dark:text-emerald-400'
                                            : 'text-rose-600 dark:text-rose-400'
                                        }`}
                                      >
                                        {grant.creditDelta >= 0 ? '+' : ''}
                                        {grant.creditDelta.toLocaleString()} Credit
                                      </div>
                                      <div className="text-slate-400">
                                        {Number(grant.amountUsd ?? 0) === 0
                                          ? 'Promo / VIP ($0.00)'
                                          : `${Number(grant.amountUsd ?? 0) >= 0 ? '+' : '-'}$${Math.abs(Number(grant.amountUsd ?? 0)).toFixed(2)}`}
                                      </div>
                                    </td>
                                    <td className="p-3 text-xs text-slate-600 dark:text-slate-300 max-w-[240px]">
                                      <div className="truncate font-medium" title={grant.description}>
                                        {grant.description || '—'}
                                      </div>
                                      <div className="text-[11px] text-slate-400 capitalize whitespace-nowrap">
                                        {grant.type === 'topup' ? 'Top-Up' : 'Admin Adjust'}
                                      </div>
                                    </td>
                                    <td className="p-3 whitespace-nowrap">
                                      <div className="flex items-center gap-1.5 flex-nowrap">
                                        <button
                                          type="button"
                                          data-testid={`edit-grant-${grant.id}`}
                                          onClick={() => {
                                            if (matchedUser) {
                                              setUserModalMode('purchase');
                                              setEditingUser(matchedUser);
                                              setShowUserModal(true);
                                            } else {
                                              setAdminEmailInput(grant.email || '');
                                              setAdminCreditMode('set');
                                              handleAdminCreditInputChange(String(currentCredits));
                                              setAdminProDuration('none');
                                              setPurchasesSubTab('benefits');
                                              setPurchaseBenefitsView('grant_form');
                                            }
                                          }}
                                          className="btn-outline !py-1 !px-2.5 text-xs whitespace-nowrap"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                          <span>{lang === 'km' ? 'កែ' : 'Edit'}</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isDeleting}
                                          data-testid={`delete-grant-${grant.id}`}
                                          onClick={() => void handleDeleteCreditGrant(grant)}
                                          className="px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-60 text-xs font-semibold transition whitespace-nowrap inline-flex items-center gap-1"
                                        >
                                          {isDeleting ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                          ) : (
                                            <Trash2 className="w-3.5 h-3.5" />
                                          )}
                                          <span>{lang === 'km' ? 'លុបច្រឡំ' : 'Delete'}</span>
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {purchasesSubTab === 'bank' && (
                  <BankReceivingCard canEdit defaultEditing />
                )}

                {purchasesSubTab === 'invoice_settings' && (
                  <InvoiceSettingsCard
                    content={content}
                    lang={lang}
                    onSaveConfig={async (vals) => {
                      setContentSaving(true);
                      const nowIso = new Date().toISOString();
                      const rows = [
                        {
                          section: 'invoice',
                          key: 'qrUrl',
                          value_en: vals.qrUrl.trim(),
                          value_km: vals.qrUrl.trim(),
                          updated_at: nowIso,
                        },
                        {
                          section: 'invoice',
                          key: 'bankInfo',
                          value_en: vals.bankInfo.trim(),
                          value_km: vals.bankInfo.trim(),
                          updated_at: nowIso,
                        },
                        {
                          section: 'invoice',
                          key: 'supportContact',
                          value_en: vals.supportContact.trim(),
                          value_km: vals.supportContact.trim(),
                          updated_at: nowIso,
                        },
                        {
                          section: 'invoice',
                          key: 'terms',
                          value_en: vals.terms.trim(),
                          value_km: vals.terms.trim(),
                          updated_at: nowIso,
                        },
                        {
                          section: 'invoice',
                          key: 'signerName',
                          value_en: vals.signerName.trim(),
                          value_km: vals.signerName.trim(),
                          updated_at: nowIso,
                        },
                        {
                          section: 'invoice',
                          key: 'signerRole',
                          value_en: vals.signerRole.trim(),
                          value_km: vals.signerRole.trim(),
                          updated_at: nowIso,
                        },
                        {
                          section: 'invoice',
                          key: 'signatureDataUrl',
                          value_en: sanitizeSignatureDataUrl(vals.signatureDataUrl) ?? '',
                          value_km: sanitizeSignatureDataUrl(vals.signatureDataUrl) ?? '',
                          updated_at: nowIso,
                        },
                      ];
                      const { error } = await supabase
                        .from('site_content')
                        .upsert(rows, { onConflict: 'section,key' });
                      setContentSaving(false);
                      if (!error) {
                        refreshContent();
                        window.dispatchEvent(new Event('edu-site-content-updated'));
                      }
                      return error ? error.message : null;
                    }}
                    onPreviewInvoice={() => {
                      if (purchases.length > 0) {
                        setInvoicePurchase(purchases[0]);
                      } else {
                        const days = creditExpiryDays > 0 ? creditExpiryDays : 30;
                        setInvoicePurchase({
                          id: 'preview-inv-1',
                          user_id: session?.user?.id ?? 'preview-user',
                          item_type: 'plan',
                          item_id: null,
                          amount: 19.99,
                          currency: 'USD',
                          payment_method: 'khqr',
                          card_last4: null,
                          status: 'completed',
                          billing_cycle: '1m',
                          plan_months: 1,
                          invoice_number: `INV-${new Date().getFullYear()}-SAMPLE`,
                          expires_at: new Date(Date.now() + days * 86400 * 1000).toISOString(),
                          created_at: new Date().toISOString(),
                        });
                      }
                    }}
                  />
                )}
              </div>
              );
            })()}

            {/* Dedicated Pricing & Credit Policy Section */}
            {tab === 'pricing' && (() => {
              const parsedAdminRate = Math.floor(Number(adminRateInput) || 0);
              return (
              <div data-testid="admin-pricing-tab" className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                      {lang === 'km' ? 'កែតម្លៃ និងគោលការណ៍ Credit' : 'Pricing & Credit Rules'}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {lang === 'km'
                        ? `អត្រាបច្ចុប្បន្ន៖ $1.00 = ${walletRate} Credit (គោល ${DEFAULT_CREDITS_PER_USD}) · សុពលភាព៖ ${creditExpiryDays === 0 ? 'មិនផុតកំណត់' : `${creditExpiryDays} ថ្ងៃ`}`
                        : `Active: $1.00 = ${walletRate} Credits (Default ${DEFAULT_CREDITS_PER_USD}) · Validity: ${creditExpiryDays === 0 ? 'Never' : `${creditExpiryDays}d`}`}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {/* Flexible Credit Exchange Rate */}
                  <div data-testid="admin-credit-rate-card" className="card p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="grid place-items-center w-7 h-7 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-300 shrink-0">
                          <Sparkles className="w-4 h-4" />
                        </span>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {lang === 'km' ? 'អត្រា Credit ($1.00)' : 'Credit Rate ($1.00)'}
                        </h3>
                      </div>
                      <span className="text-xs font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                        $1 = {walletRate} Credit
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {[
                        { rate: 20, labelKm: '20 (គោល)', labelEn: '20 (Default)' },
                        { rate: 30, labelKm: '30 (Promo)', labelEn: '30 (Promo)' },
                        { rate: 40, labelKm: '40 (VIP)', labelEn: '40 (VIP)' },
                      ].map((preset) => (
                        <button
                          key={preset.rate}
                          type="button"
                          disabled={adminRateSaving}
                          data-testid={`admin-rate-preset-${preset.rate}`}
                          onClick={() => void handleSaveAdminCreditRate(preset.rate)}
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition tabular-nums ${
                            walletRate === preset.rate
                              ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-amber-400'
                          }`}
                        >
                          {lang === 'km' ? preset.labelKm : preset.labelEn}
                        </button>
                      ))}
                      <input
                        type="number"
                        min="1"
                        max="10000"
                        step="1"
                        aria-label={lang === 'km' ? 'ចំនួន Credit ក្នុង $1' : 'Credits per $1 USD'}
                        data-testid="admin-rate-input"
                        value={adminRateInput}
                        onChange={(e) => setAdminRateInput(e.target.value)}
                        className="input !w-20 !py-1.5 text-xs font-bold tabular-nums text-center"
                      />
                      <button
                        type="button"
                        disabled={adminRateSaving || parsedAdminRate < 1}
                        data-testid="admin-rate-save-btn"
                        onClick={() => void handleSaveAdminCreditRate(parsedAdminRate)}
                        className="btn-primary !py-1.5 !px-3 text-xs"
                      >
                        {adminRateSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        {lang === 'km' ? 'អនុវត្ត' : 'Apply'}
                      </button>
                      {walletRate !== DEFAULT_CREDITS_PER_USD && (
                        <button
                          type="button"
                          disabled={adminRateSaving}
                          data-testid="admin-rate-reset-btn"
                          onClick={() => void handleSaveAdminCreditRate(null)}
                          className="btn-outline !py-1.5 !px-2.5 text-xs"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          {lang === 'km' ? '20' : 'Reset'}
                        </button>
                      )}
                    </div>

                    {adminRateNotice && (
                      <div
                        data-testid="admin-rate-notice"
                        className={`text-xs font-semibold rounded-xl px-3 py-2 ${
                          adminRateNotice.ok
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                        }`}
                      >
                        {adminRateNotice.text}
                      </div>
                    )}
                  </div>

                  {/* Credit Expiry Policy */}
                  <div data-testid="admin-credit-expiry-card" className="card p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="grid place-items-center w-7 h-7 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-300 shrink-0">
                          <Calendar className="w-4 h-4" />
                        </span>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {lang === 'km' ? 'ថ្ងៃផុតកំណត់ Credit' : 'Credit Validity Policy'}
                        </h3>
                      </div>
                      <span className="text-xs font-bold text-sky-600 dark:text-sky-400 tabular-nums">
                        {creditExpiryDays === 0
                          ? lang === 'km' ? 'មិនផុតកំណត់' : 'Never'
                          : lang === 'km' ? `${creditExpiryDays} ថ្ងៃ` : `${creditExpiryDays} days`}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {[7, 30, 60, 90, 365, 0].map((d) => (
                        <button
                          key={d}
                          type="button"
                          disabled={adminExpirySaving}
                          onClick={() => void handleSaveAdminCreditExpiry(d)}
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition tabular-nums ${
                            creditExpiryDays === d
                              ? 'bg-sky-500 text-white border-sky-500 shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                          }`}
                        >
                          {d === 0
                            ? lang === 'km' ? 'គ្មានកំណត់' : 'Never'
                            : lang === 'km' ? `${d}d` : `${d}d`}
                        </button>
                      ))}
                      <input
                        type="number"
                        min="0"
                        max="3650"
                        step="1"
                        aria-label={lang === 'km' ? 'ចំនួនថ្ងៃផុតកំណត់ Credit' : 'Credit expiry days'}
                        value={adminExpiryInput}
                        onChange={(e) => setAdminExpiryInput(e.target.value)}
                        className="input !w-20 !py-1.5 text-xs font-bold tabular-nums text-center"
                      />
                      <button
                        type="button"
                        disabled={adminExpirySaving}
                        onClick={() =>
                          void handleSaveAdminCreditExpiry(
                            Math.max(0, Math.min(3650, Math.floor(Number(adminExpiryInput) || 0)))
                          )
                        }
                        className="btn-primary !py-1.5 !px-3 text-xs"
                      >
                        {adminExpirySaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        {lang === 'km' ? 'រក្សាទុក' : 'Save'}
                      </button>
                    </div>

                    {adminExpiryNotice && (
                      <div
                        className={`text-xs font-semibold rounded-xl px-3 py-2 ${
                          adminExpiryNotice.ok
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                        }`}
                      >
                        {adminExpiryNotice.text}
                      </div>
                    )}
                  </div>
                </div>

                <AdminPricingPlansEditor
                  content={content}
                  lang={lang}
                  hideRateBar
                  onSaved={refreshContent}
                  authHeaders={{
                    accessToken: session.access_token,
                    userEmail: profile?.email,
                    userName: profile?.full_name,
                    adminCode: verifiedAdminCode,
                  }}
                  onRateUpdated={(nextRate) => {
                    setWalletRate(nextRate);
                    setAdminRateInput(String(nextRate));
                    void refreshUserWallets();
                  }}
                />
              </div>
              );
            })()}

            {/* Creators (អ្នកបង្កើត) */}
            {tab === 'testimonials' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                      {t('admin.testimonials')} ({testimonials.length})
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                      {lang === 'km'
                        ? 'គ្រប់គ្រងឈ្មោះ តួនាទី និងពាក្យពេចន៍អ្នកបង្កើតជា ២ ភាសា (ខ្មែរ និងអង់គ្លេស) សម្រាប់បង្ហាញលើទំព័រដើម។'
                        : 'Manage creators, roles, and quotes in both English and Khmer shown on the homepage.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="admin-add-creator-btn"
                    onClick={() => { setEditingTestimonial(null); setShowTestimonialModal(true); }}
                    className="btn-primary transition-all duration-150 hover:shadow-sm active:scale-[0.98]"
                  >
                    <Plus className="w-4 h-4" /> {t('admin.addTestimonial')}
                  </button>
                </div>

                {testimonials.length === 0 ? (
                  <div className="card p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    {lang === 'km'
                      ? 'មិនទាន់មានទិន្នន័យអ្នកបង្កើតនៅឡើយទេ។ សូមចុច "បន្ថែមអ្នកបង្កើត" ដើម្បីបង្កើតថ្មី។'
                      : 'No creators added yet. Click "Add Creator" to create the first entry.'}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {testimonials.map((tm) => {
                      const trEn = translateCreator(tm, 'en', content);
                      const trKm = translateCreator(tm, 'km', content);
                      const trCurrent = lang === 'km' ? trKm : trEn;
                      return (
                        <div
                          key={tm.id}
                          data-testid={`admin-creator-card-${tm.id}`}
                          className="card p-5 flex flex-col justify-between gap-3 hover:border-brand-300 dark:hover:border-brand-700 transition-colors"
                        >
                          <div>
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                {tm.avatar_url ? (
                                  <img
                                    src={tm.avatar_url}
                                    alt={tm.name}
                                    referrerPolicy="no-referrer"
                                    className="w-11 h-11 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                  />
                                ) : (
                                  <div className="w-11 h-11 rounded-full grid place-items-center bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300 font-bold text-sm shrink-0">
                                    {(tm.name || 'ED').slice(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                                    {tm.name}
                                  </div>
                                  <div className="text-xs font-medium text-brand-600 dark:text-brand-400 truncate">
                                    {trCurrent.role}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => { setEditingTestimonial(tm); setShowTestimonialModal(true); }}
                                  className="btn-ghost !p-2 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition-all duration-150"
                                  aria-label={`${t('common.edit')} ${tm.name}`}
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteTestimonial(tm.id)}
                                  className="btn-ghost !p-2 text-rose-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:scale-95 transition-all duration-150"
                                  aria-label={`${t('common.delete')} ${tm.name}`}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 mt-2.5">
                              {Array.from({ length: 5 }).map((_, i) => (
                                <Star
                                  key={i}
                                  className={`w-3.5 h-3.5 ${
                                    i < tm.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300 dark:text-slate-700'
                                  }`}
                                />
                              ))}
                            </div>

                            <p className="text-sm text-slate-700 dark:text-slate-200 mt-2.5 leading-relaxed">
                              "{trCurrent.text}"
                            </p>
                          </div>

                          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400 space-y-0.5">
                            <div className="truncate">
                              <span className="font-semibold text-slate-600 dark:text-slate-300">
                                {lang === 'km' ? 'EN:' : 'KH:'}
                              </span>{' '}
                              {lang === 'km' ? trEn.role : trKm.role}
                            </div>
                            <div className="line-clamp-2">
                              "{lang === 'km' ? trEn.text : trKm.text}"
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Moderation */}
            {tab === 'moderation' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-xl font-bold mb-3">
                    {t('admin.moderation')} ({reports.filter((r) => !r.resolved).length}{' '}
                    {lang === 'km' ? 'កំពុងបើក' : 'open'})
                  </h2>
                  {reports.length === 0 ? (
                    <div className="card p-6 text-sm text-slate-500">
                      {lang === 'km' ? 'មិនទាន់មានរបាយការណ៍សហគមន៍ទេ។' : 'No community reports pending.'}
                    </div>
                  ) : (
                    <div className="max-h-[280px] overflow-y-auto pr-1 space-y-3">
                      {reports.map((rep) => (
                        <div key={rep.id} className="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <div className="font-semibold text-sm">{rep.postTitle}</div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {rep.reason} · {new Date(rep.createdAt).toLocaleDateString()}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            {rep.resolved ? (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-600">
                                <CheckCircle2 className="w-3.5 h-3.5" />{' '}
                                {lang === 'km' ? 'បានដោះស្រាយ' : 'Resolved'}
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => resolveReport(rep.id, true)}
                                  className="btn-outline !py-1.5 !px-3 text-xs"
                                >
                                  {lang === 'km' ? 'លាក់អត្ថបទ និងដោះស្រាយ' : 'Hide Post & Resolve'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => resolveReport(rep.id, false)}
                                  className="btn-ghost !py-1.5 !px-3 text-xs"
                                >
                                  {lang === 'km' ? 'បដិសេធ' : 'Dismiss'}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => deletePost(rep.postId)}
                              className="btn-ghost !py-1.5 !px-3 text-xs text-rose-600"
                            >
                              {lang === 'km' ? 'លុបអត្ថបទ' : 'Delete Post'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="font-bold text-base mb-3">
                    {lang === 'km' ? 'អត្ថបទសហគមន៍ទាំងអស់' : 'All Community Posts'} ({posts.length})
                  </h3>
                  <div className="card overflow-hidden">
                    <div
                      data-testid="admin-posts-scrollbox"
                      className="max-h-[380px] overflow-y-auto overflow-x-auto"
                    >
                      <table className="hidden md:table edu-excel-table">
                        <thead>
                          <tr>
                            <th className="w-11 text-center">#</th>
                            <th>{t('common.name')}</th>
                            <th>{lang === 'km' ? 'អ្នកនិពន្ធ' : 'Author'}</th>
                            <th>{t('common.status')}</th>
                            <th>{t('common.actions')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {posts.map((post, rowIdx) => (
                            <tr key={post.id}>
                              <td className="text-center font-mono text-[11px] text-slate-400 tabular-nums">
                                {rowIdx + 1}
                              </td>
                              <td className="font-medium">
                                {lang === 'km' && post.titleKm ? post.titleKm : post.title}
                              </td>
                              <td className="p-3 text-slate-500">{post.authorName}</td>
                              <td className="p-3 capitalize text-slate-500">
                                {post.status === 'active'
                                  ? lang === 'km'
                                    ? 'សកម្ម'
                                    : 'active'
                                  : lang === 'km'
                                    ? 'បានលាក់'
                                    : 'hidden'}
                              </td>
                              <td className="p-3">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPostStatus(post.id, post.status === 'active' ? 'hidden' : 'active')
                                    }
                                    className="btn-ghost !p-2"
                                    aria-label={
                                      post.status === 'active'
                                        ? lang === 'km'
                                          ? 'លាក់អត្ថបទ'
                                          : 'Hide post'
                                        : lang === 'km'
                                          ? 'បង្ហាញអត្ថបទ'
                                          : 'Show post'
                                    }
                                  >
                                    {post.status === 'active' ? (
                                      <EyeOff className="w-4 h-4" />
                                    ) : (
                                      <Eye className="w-4 h-4" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => deletePost(post.id)}
                                    className="btn-ghost !p-2 text-rose-500"
                                    aria-label={`${lang === 'km' ? 'លុបអត្ថបទ' : 'Delete post'} ${post.title}`}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      {/* Mobile Stacked Posts List */}
                      <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                        {posts.map((post) => (
                          <div key={post.id} className="p-3.5 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="font-semibold text-sm truncate">
                                {lang === 'km' && post.titleKm ? post.titleKm : post.title}
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5">
                                {post.authorName} ·{' '}
                                {post.status === 'active'
                                  ? lang === 'km'
                                    ? 'សកម្ម'
                                    : 'active'
                                  : lang === 'km'
                                    ? 'បានលាក់'
                                    : 'hidden'}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setPostStatus(post.id, post.status === 'active' ? 'hidden' : 'active')
                                }
                                className="min-w-[38px] min-h-[38px] grid place-items-center rounded-xl text-slate-600 dark:text-slate-300"
                                aria-label={post.status === 'active' ? 'Hide post' : 'Show post'}
                              >
                                {post.status === 'active' ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => deletePost(post.id)}
                                className="min-w-[38px] min-h-[38px] grid place-items-center rounded-xl text-rose-500"
                                aria-label={`Delete post ${post.title}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Content CMS */}
            {tab === 'content' && (
              <ContentCMSEditor
                content={content}
                contentSection={contentSection}
                setContentSection={setContentSection}
                saving={contentSaving}
                msg={contentMsg}
                onSave={saveContentRow}
                onAddKey={addContentKey}
                onRefreshContent={refreshContent}
                authHeaders={{
                  accessToken: session.access_token,
                  userEmail: profile?.email,
                  userName: profile?.full_name,
                  adminCode: verifiedAdminCode,
                }}
                onRateUpdated={(nextRate) => {
                  setWalletRate(nextRate);
                  setAdminRateInput(String(nextRate));
                  void refreshUserWallets();
                }}
              />
            )}

            {/* Telegram Bot Admin Studio */}
            {tab === 'telegram' && <AdminTelegramBotManager />}

            {/* System */}
            {tab === 'system' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="card p-6 space-y-3">
                  <h2 className="text-lg font-bold">
                    {lang === 'km' ? 'ការកំណត់ AI Engines' : 'AI Engine Configuration'}
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {lang === 'km'
                      ? 'ស្ថានភាពការតភ្ជាប់ API Keys នៅលើ Server ដោយសុវត្ថិភាព។'
                      : 'Server-side AI provider key readiness from /api/health.'}
                  </p>
                  <div className="space-y-2 text-sm pt-2">
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span>{lang === 'km' ? 'ប្រព័ន្ធ Gemini' : 'Gemini Engine'}</span>
                      <span className="font-semibold">
                        {(healthStatus?.geminiConfigured
                          ? lang === 'km'
                            ? 'មាន Key'
                            : 'Configured'
                          : lang === 'km'
                            ? 'មិនទាន់កំណត់'
                            : 'Not configured') +
                          ' · ' +
                          (toolSettings.enabledEngines.gemini !== false
                            ? lang === 'km'
                              ? 'បើកប្រើ'
                              : 'Enabled'
                            : lang === 'km'
                              ? 'បានបិទ'
                              : 'Disabled')}
                      </span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span>{lang === 'km' ? 'ប្រព័ន្ធ OpenAI' : 'OpenAI Engine'}</span>
                      <span className="font-semibold">
                        {(healthStatus?.openAiConfigured
                          ? lang === 'km'
                            ? 'មាន Key'
                            : 'Configured'
                          : lang === 'km'
                            ? 'មិនទាន់កំណត់'
                            : 'Not configured') +
                          ' · ' +
                          (toolSettings.enabledEngines.openai !== false
                            ? lang === 'km'
                              ? 'បើកប្រើ'
                              : 'Enabled'
                            : lang === 'km'
                              ? 'បានបិទ'
                              : 'Disabled')}
                      </span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span>{lang === 'km' ? 'ប្រព័ន្ធ Claude (Anthropic)' : 'Claude Engine (Anthropic)'}</span>
                      <span className="font-semibold">
                        {(healthStatus?.anthropicConfigured
                          ? lang === 'km'
                            ? 'មាន Key'
                            : 'Configured'
                          : lang === 'km'
                            ? 'មិនទាន់កំណត់'
                            : 'Not configured') +
                          ' · ' +
                          (toolSettings.enabledEngines.anthropic !== false
                            ? lang === 'km'
                              ? 'បើកប្រើ'
                              : 'Enabled'
                            : lang === 'km'
                              ? 'បានបិទ'
                              : 'Disabled')}
                      </span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span>{lang === 'km' ? 'គោលការណ៍ប្តូរ AI ស្វ័យប្រវត្តិ' : 'Auto-Failover & Default'}</span>
                      <button
                        type="button"
                        onClick={() => setTab('tools')}
                        className="font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                      >
                        {`${toolSettings.defaultAiEngine.toUpperCase()} · ${toolSettings.autoFailover ? 'Failover ON' : 'Failover OFF'}`}
                      </button>
                    </div>
                    <div className="flex justify-between py-2">
                      <span>{lang === 'km' ? 'ការគាំទ្រ PWA Offline' : 'PWA Service Worker Support'}</span>
                      <span className="font-semibold">
                        {typeof navigator !== 'undefined' && 'serviceWorker' in navigator
                          ? lang === 'km'
                            ? 'គាំទ្រ'
                            : 'Supported'
                          : lang === 'km'
                            ? 'មិនដំណើរការ'
                            : 'Unavailable'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="card p-6 space-y-3">
                  <h2 className="text-lg font-bold flex items-center gap-2">
                    <Database className="w-5 h-5 text-brand-500" />
                    {lang === 'km' ? 'ការតភ្ជាប់ទិន្នន័យ Supabase Cloud' : 'Supabase Database Sync'}
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {lang === 'km'
                      ? 'ស្ថានភាពតារាង Auth, CMS, វគ្គសិក្សា និងសហគមន៍។'
                      : 'Cloud persistence status for Auth, CMS, Courses, and Community.'}
                  </p>
                  <div className="space-y-2 text-sm pt-2">
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span>{lang === 'km' ? 'ការកំណត់ Supabase Env' : 'Supabase Client Config'}</span>
                      <span
                        className={`font-semibold ${
                          isSupabaseConfigured ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'
                        }`}
                      >
                        {isSupabaseConfigured
                          ? lang === 'km'
                            ? 'បានតភ្ជាប់ Cloud'
                            : 'Cloud Connected'
                          : lang === 'km'
                            ? 'Demo Local Mode'
                            : 'Demo Local Mode'}
                      </span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                      <span>{lang === 'km' ? 'ឈ្មោះ EDU ពេលចូល Google' : 'Google EDU Branded Login'}</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {/\.apps\.googleusercontent\.com$/i.test((import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim())
                          ? lang === 'km'
                            ? 'បើកដំណើរការផ្ទាល់ (EDU)'
                            : 'Direct GIS Active (EDU)'
                          : lang === 'km'
                            ? 'កំណត់ VITE_GOOGLE_CLIENT_ID (*.apps.googleusercontent.com)'
                            : 'Set OAuth Client ID (*.apps.googleusercontent.com)'}
                      </span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span>{lang === 'km' ? 'តារាង Courses & Community' : 'Courses & Community Sync'}</span>
                      <span
                        className={`font-semibold ${
                          supabaseSyncStatus === 'synced'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {supabaseSyncStatus === 'synced'
                          ? lang === 'km'
                            ? 'Synced ជាមួយ Supabase'
                            : 'Synced with Supabase'
                          : supabaseSyncStatus === 'fallback'
                            ? lang === 'km'
                              ? 'Local Fallback (ត្រូវការ Migration ថ្មី)'
                              : 'Local Fallback (Run SQL Migration)'
                            : lang === 'km'
                              ? 'រក្សាទុកក្នុងឧបករណ៍'
                              : 'LocalStorage Mode'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="card p-6 space-y-3 md:col-span-2">
                  <h2 className="text-lg font-bold">
                    {lang === 'km' ? 'គណនីតួនាទីសាកល្បង (RBAC)' : 'Demo Role Accounts'}
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {lang === 'km'
                      ? 'ប្រើគណនីខាងក្រោមដើម្បីសាកល្បងសិទ្ធិ Student, Teacher និង Admin។'
                      : 'Use these built-in test accounts when running in demo mode.'}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono pt-1">
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                      Student: student@edu.app / password123
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                      Teacher: teacher@edu.app / password123
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                      Admin: admin@edu.app / password123
                    </div>
                  </div>
                </div>

                <div className="card p-6 space-y-3 md:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold flex items-center gap-2">
                        <Database className="w-5 h-5 text-brand-500" />
                        {lang === 'km' ? 'កូដ SQL សម្រាប់ Supabase SQL Editor' : 'Supabase Migration SQL'}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {lang === 'km'
                          ? 'ចម្លងកូដ SQL នេះទៅ Run ក្នុង Supabase SQL Editor ដើម្បីបើកតារាង LMS, Community និង Analytics ពេញលេញ។'
                          : 'Copy and run this SQL in Supabase SQL Editor to enable Courses, Community, Admin Analytics RLS, and CMS seeds.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(ADMIN_SUPABASE_SQL);
                        setSqlCopied(true);
                        setTimeout(() => setSqlCopied(false), 2500);
                      }}
                      className="btn-primary !py-2 !px-3.5 text-xs"
                    >
                      {sqlCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {sqlCopied
                        ? lang === 'km'
                          ? 'បានចម្លង SQL!'
                          : 'SQL Copied!'
                        : lang === 'km'
                          ? 'ចម្លង SQL ទាំងអស់'
                          : 'Copy Full SQL'}
                    </button>
                  </div>
                  <pre className="rounded-xl bg-slate-950 text-slate-100 p-4 text-[11px] font-mono overflow-x-auto max-h-64">
                    <code>{ADMIN_SUPABASE_SQL}</code>
                  </pre>
                </div>
              </div>
            )}
          </>
        )}
          </div>
        </div>
      </main>

      {/* Tool edit modal */}
      {showToolModal && (
        <ToolModal
          tool={editingTool}
          creditPerUsd={walletRate || DEFAULT_CREDITS_PER_USD}
          defaultDailyLimit={toolSettings.defaultDailyLimit ?? null}
          initialCost={
            editingTool
              ? resolveEffectiveToolPlan(
                  editingTool,
                  toolSettings,
                  walletRate || DEFAULT_CREDITS_PER_USD
                ).creditCost
              : 1
          }
          initialDailyLimit={
            editingTool
              ? toolSettings.toolDailyLimits?.[editingTool.slug] ?? null
              : null
          }
          initialFreeTrials={
            editingTool
              ? toolSettings.proToolFreeTrials?.[editingTool.slug] ?? 0
              : 0
          }
          onClose={() => setShowToolModal(false)}
          onSave={async (saved, creditCost, dailyLimit, freeTrials) => {
            if (editingTool) {
              setTools((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
            } else {
              setTools((prev) => [saved, ...prev]);
            }
            const rate = Math.max(1, Math.round(walletRate || DEFAULT_CREDITS_PER_USD));
            const nextCost = saved.is_pro ? Math.max(1, Math.min(1000, Math.round(creditCost || 1))) : 0;
            const nextPrice = saved.is_pro ? Math.round((nextCost / rate) * 100) / 100 : 0;
            const wasDeleted = toolSettings.deletedTools?.includes(saved.slug);
            const hasCustomHome = Array.isArray(toolSettings.homeToolSlugs);
            const nextDeleted = wasDeleted
              ? (toolSettings.deletedTools ?? []).filter((s) => s !== saved.slug)
              : toolSettings.deletedTools;
            const nextHome =
              !editingTool && hasCustomHome
                ? Array.from(new Set([...(toolSettings.homeToolSlugs ?? []), saved.slug]))
                : toolSettings.homeToolSlugs ?? null;
            const nextDailyLimits = { ...(toolSettings.toolDailyLimits ?? {}) };
            if (dailyLimit === null || dailyLimit === undefined) {
              delete nextDailyLimits[saved.slug];
            } else {
              nextDailyLimits[saved.slug] = Math.max(0, Math.floor(dailyLimit));
            }
            const nextTrials = { ...(toolSettings.proToolFreeTrials ?? {}) };
            const cleanTrials = saved.is_pro
              ? Math.max(0, Math.min(100, Math.floor(freeTrials || 0)))
              : 0;
            if (cleanTrials > 0) {
              nextTrials[saved.slug] = cleanTrials;
            } else {
              delete nextTrials[saved.slug];
            }
            await saveToolSettings({
              ...toolSettings,
              deletedTools: nextDeleted,
              homeToolSlugs: nextHome,
              toolDailyLimits: nextDailyLimits,
              proToolFreeTrials: nextTrials,
              toolPlanOverrides: {
                ...(toolSettings.toolPlanOverrides ?? {}),
                [saved.slug]: {
                  is_pro: Boolean(saved.is_pro),
                  price: nextPrice,
                  cost: nextCost,
                },
              },
            });
            window.dispatchEvent(new Event('edu-site-content-updated'));
            setShowToolModal(false);
          }}
        />
      )}

      {/* Resource edit modal */}
      {showResourceModal && (
        <ResourceModal
          resource={editingResource}
          onClose={() => setShowResourceModal(false)}
          onSave={(saved) => {
            if (editingResource) {
              setResources((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
            } else {
              setResources((prev) => [saved, ...prev]);
            }
            setShowResourceModal(false);
          }}
        />
      )}

      {/* Creators (អ្នកបង្កើត) edit modal */}
      {showTestimonialModal && (
        <TestimonialModal
          testimonial={editingTestimonial}
          siteContent={content}
          onClose={() => setShowTestimonialModal(false)}
          onSavedContent={() => {
            refreshContent();
            window.dispatchEvent(new Event('edu-site-content-updated'));
          }}
          onSave={(saved) => {
            if (editingTestimonial) {
              setTestimonials((prev) => prev.map((tm) => (tm.id === saved.id ? saved : tm)));
            } else {
              setTestimonials((prev) => [saved, ...prev]);
            }
            setShowTestimonialModal(false);
          }}
        />
      )}

      {/* Course create/edit modal */}
      {showCourseModal && (
        <CourseModal
          course={editingCourse}
          onClose={() => setShowCourseModal(false)}
          onSave={(payload) => {
            if (editingCourse) {
              updateCourse(editingCourse.id, payload);
            } else {
              createCourse({
                ...payload,
                teacherId: session.user.id,
              });
            }
            setShowCourseModal(false);
          }}
        />
      )}

      {/* User / Buyer edit modal */}
      {showUserModal && editingUser && (
        <EditUserModal
          mode={userModalMode}
          user={editingUser}
          userSettingsLimit={toolSettings.userDailyLimits[editingUser.id] ?? null}
          wallet={
            userWallets[editingUser.id] ??
            Object.values(userWallets).find(
              (w) =>
                Boolean(editingUser.email) &&
                w.email.trim().toLowerCase() === editingUser.email!.trim().toLowerCase()
            ) ??
            null
          }
          creditPerUsd={walletRate}
          authHeaders={{
            accessToken: session.access_token,
            userEmail: profile?.email,
            userName: profile?.full_name,
            adminCode: verifiedAdminCode,
          }}
          onWalletManaged={applyManagedUserResult}
          onClose={() => setShowUserModal(false)}
          onSave={async (saved, nextUserLimit) => {
            setUsers((prev) => prev.map((u) => (u.id === saved.id ? saved : u)));
            if (userModalMode !== 'account') {
              const currentSettingsCap = toolSettings.userDailyLimits[saved.id] ?? null;
              if (nextUserLimit !== currentSettingsCap) {
                const nextUserLimits = { ...toolSettings.userDailyLimits };
                if (nextUserLimit === null) {
                  delete nextUserLimits[saved.id];
                } else {
                  nextUserLimits[saved.id] = nextUserLimit;
                }
                await saveToolSettings({
                  ...toolSettings,
                  userDailyLimits: nextUserLimits,
                });
              }
            }
            setShowUserModal(false);
          }}
        />
      )}

      {/* Delete User Confirmation Modal */}
      {pendingDeleteUser && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!deletingUserId) {
              setDeleteUserError(null);
              setPendingDeleteUser(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            data-testid="confirm-delete-user-modal"
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {lang === 'km' ? 'លុបអ្នកប្រើ និងទិន្នន័យពាក់ព័ន្ធទាំងអស់?' : 'Delete user & all related data?'}
                </h3>
                <p className="mt-1 text-xs font-semibold text-slate-700 dark:text-slate-200 break-all">
                  {pendingDeleteUser.full_name || pendingDeleteUser.email || pendingDeleteUser.id}
                </p>
                {pendingDeleteUser.email && pendingDeleteUser.full_name && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 break-all">
                    {pendingDeleteUser.email}
                  </p>
                )}
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {lang === 'km'
                    ? 'ការលុបនេះនឹងលុបឈ្មោះគណនី កំណត់ត្រាទិញ Pro/Credit ប្រតិបត្តិការទូទាត់ និងប្រវត្តិ Credit ទាំងអស់របស់អ្នកនេះជាអចិន្ត្រៃយ៍។'
                    : 'This permanently deletes the account along with all of their Pro/Credit purchases, payments, and credit grant records.'}
                </p>
              </div>
            </div>
            {deleteUserError && (
              <div
                data-testid="confirm-delete-user-error"
                className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300"
              >
                {deleteUserError}
              </div>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(deletingUserId)}
                onClick={() => {
                  setDeleteUserError(null);
                  setPendingDeleteUser(null);
                }}
                className="btn-outline !py-1.5 !px-3 text-xs"
              >
                {lang === 'km' ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="button"
                data-testid="confirm-delete-user-btn"
                disabled={Boolean(deletingUserId)}
                onClick={() => void handleConfirmDeleteUser()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {deletingUserId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                {lang === 'km' ? 'បញ្ជាក់ និងលុបទាំងអស់' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Invoice Modal */}
      {(() => {
        const matchedUser = invoicePurchase
          ? users.find((u) => u.id === invoicePurchase.user_id)
          : undefined;
        const matchedWallet = invoicePurchase ? userWallets[invoicePurchase.user_id] : undefined;
        const matchedPayment = invoicePurchase
          ? adminPayments.find(
              (ap) =>
                ap.id === invoicePurchase.id ||
                (invoicePurchase.invoice_number &&
                  (ap.invoiceNumber === invoicePurchase.invoice_number ||
                    ap.tran_id === invoicePurchase.invoice_number))
            ) ?? adminPayments.find((ap) => ap.userId === invoicePurchase.user_id)
          : undefined;
        const exactMatchedPayment = invoicePurchase
          ? adminPayments.find(
              (ap) =>
                ap.id === invoicePurchase.id ||
                (invoicePurchase.invoice_number &&
                  (ap.invoiceNumber === invoicePurchase.invoice_number ||
                    ap.tran_id === invoicePurchase.invoice_number))
            )
          : undefined;
        const matchedTool =
          invoicePurchase?.item_type === 'tool'
            ? tools.find((tl) => tl.id === invoicePurchase.item_id)
            : undefined;
        return (
          <InvoiceModal
            open={Boolean(invoicePurchase)}
            onClose={() => setInvoicePurchase(null)}
            purchase={invoicePurchase}
            customerName={matchedUser?.full_name ?? matchedWallet?.accountName ?? matchedPayment?.userName}
            customerEmail={matchedUser?.email ?? matchedWallet?.email ?? matchedPayment?.userEmail}
            itemName={matchedTool ? translateTool(matchedTool, lang).name : undefined}
            credits={exactMatchedPayment?.credits}
            creditPerUsd={walletRate || DEFAULT_CREDITS_PER_USD}
            invoiceOptions={adminInvoiceOptions}
            onSelectPurchase={(opt) => setInvoicePurchase(opt.purchase)}
            defaultCreditExpiryDays={creditExpiryDays}
            onConfirmPurchase={handleConfirmPurchase}
            confirming={Boolean(invoicePurchase && confirmingPurchaseId === invoicePurchase.id)}
          />
        );
      })()}

      {editingInvoicePurchase && (
        <AdminInvoiceEditModal
          purchase={editingInvoicePurchase}
          defaultCreditExpiryDays={creditExpiryDays}
          lang={lang}
          authHeaders={{
            accessToken: session.access_token,
            userEmail: profile?.email,
            userName: profile?.full_name,
            adminCode: verifiedAdminCode,
          }}
          onClose={() => setEditingInvoicePurchase(null)}
          onSaved={(updated) => {
            setPurchases((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
            setInvoiceOverridesVersion((v) => v + 1);
            setEditingInvoicePurchase(null);
            void refreshUserWallets();
          }}
        />
      )}
    </div>
  );
}

function InvoiceSettingsCard({
  content,
  lang,
  onSaveConfig,
  onPreviewInvoice,
}: {
  content: Record<string, SiteContentRow>;
  lang: 'en' | 'km';
  onSaveConfig: (vals: {
    qrUrl: string;
    bankInfo: string;
    supportContact: string;
    terms: string;
    signerName: string;
    signerRole: string;
    signatureDataUrl: string | null;
  }) => Promise<string | null>;
  onPreviewInvoice: () => void;
}) {
  const isKm = lang === 'km';
  const originUrl = typeof window !== 'undefined' ? window.location.origin : undefined;
  const resolved = resolveInvoiceConfig(content, lang, originUrl);

  const [qrUrl, setQrUrl] = useState(resolved.qrUrl);
  const [bankInfo, setBankInfo] = useState(resolved.bankInfo);
  const [supportContact, setSupportContact] = useState(resolved.supportContact);
  const [terms, setTerms] = useState(resolved.terms);
  const [signerName, setSignerName] = useState(resolved.signerName);
  const [signerRole, setSignerRole] = useState(resolved.signerRole);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(resolved.signatureDataUrl);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const next = resolveInvoiceConfig(content, lang, originUrl);
    setQrUrl(next.qrUrl);
    setBankInfo(next.bankInfo);
    setSupportContact(next.supportContact);
    setTerms(next.terms);
    setSignerName(next.signerName);
    setSignerRole(next.signerRole);
    setSignatureDataUrl(next.signatureDataUrl);
  }, [content, lang, originUrl]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    const err = await onSaveConfig({
      qrUrl,
      bankInfo,
      supportContact,
      terms,
      signerName,
      signerRole,
      signatureDataUrl,
    });
    setSaving(false);
    if (err) {
      setStatusMsg({ ok: false, text: err });
    } else {
      setStatusMsg({
        ok: true,
        text: isKm
          ? 'បានរក្សាទុកតំណ QR ហត្ថលេខា និងព័ត៌មានវិក្កយបត្ររួចរាល់!'
          : 'Invoice QR link, signature & footer settings saved!',
      });
      setTimeout(() => setStatusMsg(null), 4000);
    }
  }

  return (
    <div data-testid="admin-invoice-settings" className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <div className="grid place-items-center w-10 h-10 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400 shrink-0">
            <QrCode className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              {isKm
                ? 'កំណត់តំណភ្ជាប់ QR ហត្ថលេខា និងវិក្កយបត្រឌីជីថល'
                : 'Digital Invoice QR Link, Signature & Footer'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isKm
                ? 'QR Code ហត្ថលេខា និងឈ្មោះអ្នកចុះហត្ថលេខានឹងដាក់ចូលវិក្កយបត្រទាំងអស់ដោយស្វ័យប្រវត្តិ។'
                : 'QR link, drawn signature, and signer name appear automatically on every invoice.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onPreviewInvoice}
          data-testid="admin-preview-invoice-btn"
          className="btn-outline !py-1.5 !px-3 text-xs whitespace-nowrap"
        >
          <Receipt className="w-3.5 h-3.5 text-brand-500" />
          {isKm ? 'មើលគំរូវិក្កយបត្រ' : 'Preview Invoice'}
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="invoice-qr-url-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              {isKm ? 'តំណភ្ជាប់គេហទំព័រ QR Code (URL)' : 'QR Web Link (URL)'}
            </label>
            <input
              id="invoice-qr-url-input"
              type="url"
              required
              value={qrUrl}
              onChange={(e) => setQrUrl(e.target.value)}
              placeholder="https://..."
              className="input text-xs sm:text-sm font-mono"
            />
          </div>

          <div>
            <label
              htmlFor="invoice-bank-info-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              {isKm ? 'ព័ត៌មានបង់ប្រាក់ (Payment Info)' : 'Payment Info'}
            </label>
            <input
              id="invoice-bank-info-input"
              type="text"
              value={bankInfo}
              onChange={(e) => setBankInfo(e.target.value)}
              className="input text-xs sm:text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="invoice-support-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              {isKm ? 'ទំនាក់ទំនងជំនួយ (Question ?)' : 'Support Contact (Question ?)'}
            </label>
            <input
              id="invoice-support-input"
              type="text"
              value={supportContact}
              onChange={(e) => setSupportContact(e.target.value)}
              className="input text-xs sm:text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="invoice-terms-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              {isKm ? 'លក្ខខណ្ឌសេវាកម្ម (Terms)' : 'Terms & Conditions'}
            </label>
            <input
              id="invoice-terms-input"
              type="text"
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
              className="input text-xs sm:text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="invoice-signer-name-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              {isKm ? 'ឈ្មោះអ្នកចុះហត្ថលេខា' : 'Signer Name'}
            </label>
            <input
              id="invoice-signer-name-input"
              type="text"
              value={signerName}
              onChange={(e) => setSignerName(e.target.value)}
              placeholder={isKm ? 'ឧ. អ្នកគ្រប់គ្រង EDU Platform' : 'e.g. EDU Platform Admin'}
              className="input text-xs sm:text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="invoice-signer-role-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              {isKm ? 'តួនាទីអ្នកចុះហត្ថលេខា' : 'Signer Title / Role'}
            </label>
            <input
              id="invoice-signer-role-input"
              type="text"
              value={signerRole}
              onChange={(e) => setSignerRole(e.target.value)}
              placeholder={isKm ? 'ឧ. ហត្ថលេខាអនុញ្ញាត' : 'e.g. Authorized Signature'}
              className="input text-xs sm:text-sm"
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 sm:p-4">
          <AdminSignaturePad
            value={signatureDataUrl}
            onChange={setSignatureDataUrl}
            lang={lang}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {statusMsg ? (
            <span
              className={`text-xs font-semibold ${
                statusMsg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600'
              }`}
            >
              {statusMsg.text}
            </span>
          ) : (
            <span className="text-[11px] text-slate-400">
              {isKm ? 'អាចកែប្រែគ្រប់ពេលក្នុងផ្ទាំង Content CMS ផងដែរ' : 'Also synced with Content CMS ("invoice" section)'}
            </span>
          )}

          <button type="submit" disabled={saving} className="btn-primary !py-2 !px-4 text-xs">
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            {isKm ? 'រក្សាទុកការកំណត់ & ហត្ថលេខា' : 'Save Invoice & Signature'}
          </button>
        </div>
      </form>
    </div>
  );
}

function PurchaseTable({
  purchases,
  tools,
  users,
  userWallets,
  adminPayments,
  onViewInvoice,
  onEditInvoice,
  onDeletePurchases,
  onManageCustomer,
  onConfirmPurchase,
  confirmingPurchaseId = null,
  enableSelection = false,
}: {
  purchases: Purchase[];
  tools: AITool[];
  users?: Profile[];
  userWallets?: Record<string, AdminUserWalletItem>;
  adminPayments?: AdminPaymentRow[];
  onViewInvoice: (p: Purchase) => void;
  onEditInvoice?: (p: Purchase) => void;
  onDeletePurchases?: (ids: string[]) => Promise<void>;
  onManageCustomer?: (p: Purchase) => void;
  onConfirmPurchase?: (p: Purchase) => Promise<void>;
  confirmingPurchaseId?: string | null;
  enableSelection?: boolean;
}) {
  const { t, lang } = useLang();
  const isKm = lang === 'km';
  const overrides = loadLocalInvoiceOverrides();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unconfirmed' | 'completed'>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deletingRowId, setDeletingRowId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const userById = new Map<string, { full_name?: string | null; email?: string | null }>();
  for (const ap of adminPayments ?? []) {
    if (ap.userId && (ap.userName || ap.userEmail)) {
      userById.set(ap.userId, { full_name: ap.userName || null, email: ap.userEmail || null });
    }
  }
  for (const w of Object.values(userWallets ?? {})) {
    userById.set(w.userId, { full_name: w.accountName || null, email: w.email || null });
  }
  for (const u of users ?? []) {
    userById.set(u.id, { full_name: u.full_name, email: u.email });
  }

  useEffect(() => {
    const validIds = new Set(purchases.map((p) => p.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [purchases]);

  useEffect(() => {
    if (!confirmDeleteIds) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) {
        setConfirmDeleteIds(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmDeleteIds, deleting]);

  const enriched = purchases.map((rawP) => {
    const p = applyInvoicePurchaseOverride(rawP, overrides[rawP.id]);
    const payMeta = classifyInvoicePayment(p.payment_method, p.card_last4, lang);
    const matchedTool = p.item_type === 'tool' ? tools.find((tl) => tl.id === p.item_id) : undefined;
    const cycleTag =
      p.billing_cycle === '1y' || p.plan_months === 12
        ? isKm
          ? '១ ឆ្នាំ'
          : '1 Year'
        : p.item_type === 'plan'
          ? isKm
            ? '១ ខែ'
            : '1 Month'
          : '';
    const toolName = matchedTool
      ? translateTool(matchedTool, lang).name
      : isKm
        ? `ផែនការ Pro${cycleTag ? ` (${cycleTag})` : ''}`
        : `Pro Plan${cycleTag ? ` (${cycleTag})` : ''}`;
    const buyer = userById.get(p.user_id);
    return { p, payMeta, toolName, buyer };
  });

  const qLower = searchQuery.trim().toLowerCase();
  const filtered = enableSelection
    ? enriched.filter(({ p, payMeta, toolName, buyer }) => {
        if (statusFilter === 'completed' && p.status !== 'completed') return false;
        if (statusFilter === 'unconfirmed' && p.status === 'completed') return false;
        if (!qLower) return true;
        return (
          (p.invoice_number || '').toLowerCase().includes(qLower) ||
          (buyer?.full_name || '').toLowerCase().includes(qLower) ||
          (buyer?.email || '').toLowerCase().includes(qLower) ||
          payMeta.display.toLowerCase().includes(qLower) ||
          toolName.toLowerCase().includes(qLower) ||
          p.user_id.toLowerCase().includes(qLower) ||
          String(p.amount).includes(qLower)
        );
      })
    : enriched;

  const allSelected =
    enableSelection &&
    filtered.length > 0 &&
    filtered.every(({ p }) => selectedIds.has(p.id));

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map(({ p }) => p.id)));
    }
  }

  function toggleSelectRow(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleDeleteSingleRow(id: string) {
    if (!onDeletePurchases || deletingRowId) return;
    setDeletingRowId(id);
    setDeleteError(null);
    try {
      await onDeletePurchases([id]);
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    } catch (err) {
      setDeleteError(
        err instanceof Error
          ? err.message
          : isKm
            ? 'មិនអាចលុបទិន្នន័យការទិញបានទេ'
            : 'Failed to delete purchase record(s)'
      );
    } finally {
      setDeletingRowId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!onDeletePurchases || !confirmDeleteIds || confirmDeleteIds.length === 0) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDeletePurchases(confirmDeleteIds);
      const removed = new Set(confirmDeleteIds);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of removed) next.delete(id);
        return next;
      });
      setConfirmDeleteIds(null);
    } catch (err) {
      setDeleteError(
        err instanceof Error
          ? err.message
          : isKm
            ? 'មិនអាចលុបទិន្នន័យការទិញបានទេ'
            : 'Failed to delete purchase record(s)'
      );
    } finally {
      setDeleting(false);
    }
  }

  if (purchases.length === 0) {
    return (
      <div className="p-6 text-center text-sm text-slate-500">
        {isKm ? 'មិនទាន់មានទិន្នន័យការទិញនៅឡើយទេ' : 'No purchase records yet.'}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {enableSelection && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              data-testid="admin-purchases-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isKm
                  ? 'ស្វែងរកលេខវិក្កយបត្រ ឈ្មោះ ឬ Email អ្នកទិញ...'
                  : 'Search invoice #, buyer name, email, or method...'
              }
              className="input !pl-9 !py-2 text-xs"
            />
          </div>
          <select
            aria-label={isKm ? 'ត្រងស្ថានភាពការទិញ' : 'Filter purchase status'}
            data-testid="admin-purchases-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'unconfirmed' | 'completed')}
            className="input !w-auto !py-2 text-xs font-semibold"
          >
            <option value="all">{isKm ? 'ស្ថានភាពទាំងអស់' : 'All Statuses'}</option>
            <option value="unconfirmed">{isKm ? 'មិនទាន់បញ្ជាក់ (Pending/Failed)' : 'Unconfirmed (Pending/Failed)'}</option>
            <option value="completed">{isKm ? 'បានបញ្ជាក់រួច (Completed)' : 'Completed'}</option>
          </select>

          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.size > 0 && onDeletePurchases && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-1.5 dark:border-rose-500/30 dark:bg-rose-950/30">
                <span className="text-xs font-bold text-rose-700 dark:text-rose-300 tabular-nums">
                  {isKm ? `បានជ្រើស ${selectedIds.size}` : `${selectedIds.size} selected`}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-rose-500/30 dark:bg-slate-900 dark:text-slate-300"
                >
                  {isKm ? 'ដោះជ្រើស' : 'Clear'}
                </button>
                <button
                  type="button"
                  data-testid="admin-purchases-delete-selected-btn"
                  onClick={() => {
                    setDeleteError(null);
                    setConfirmDeleteIds(Array.from(selectedIds));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-rose-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {isKm ? `លុប (${selectedIds.size})` : `Delete (${selectedIds.size})`}
                </button>
              </div>
            )}

            {onDeletePurchases && filtered.length > 0 && (
              <button
                type="button"
                data-testid="admin-purchases-delete-all-btn"
                onClick={() => {
                  setDeleteError(null);
                  setConfirmDeleteIds(buildAllPurchaseIds(filtered.map(({ p }) => p)));
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2 text-xs font-bold text-rose-600 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-400 dark:hover:bg-rose-950/50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {qLower
                  ? isKm
                    ? `លុបទាំងអស់ (${filtered.length})`
                    : `Delete All (${filtered.length})`
                  : isKm
                    ? `លុបទាំងអស់ (${purchases.length})`
                    : `Delete All (${purchases.length})`}
              </button>
            )}
          </div>
        </div>
      )}

      <div
        data-testid="admin-purchases-scrollbox"
        className="edu-table-scrollbox rounded-xl border border-slate-200 dark:border-slate-800"
      >
        <table className="edu-excel-table min-w-[900px]">
          <thead>
            <tr>
              {enableSelection && (
                <th className="w-10 text-center">
                  <input
                    type="checkbox"
                    aria-label={isKm ? 'ជ្រើសរើសទាំងអស់' : 'Select all purchases'}
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                </th>
              )}
              <th className="w-11 text-center">#</th>
              <th>{t('admin.purchaseItem')}</th>
              {users && <th>{isKm ? 'អ្នកទិញ' : 'Buyer'}</th>}
              <th>{t('admin.purchaseAmount')}</th>
              <th>{t('admin.purchaseMethod')}</th>
              <th>{isKm ? 'ស្ថានភាព' : 'Status'}</th>
              <th>{t('admin.purchaseDate')}</th>
              <th>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={(enableSelection ? 8 : 7) + (users ? 1 : 0)}
                  className="p-8 text-center text-xs text-slate-500"
                >
                  {isKm ? 'រកមិនឃើញទិន្នន័យការទិញទេ។' : 'No matching purchase records.'}
                </td>
              </tr>
            ) : (
              filtered.map(({ p, payMeta, toolName, buyer }, rowIdx) => {
                const isSelected = selectedIds.has(p.id);
                const isCompleted = p.status === 'completed';
                const isFailed = p.status === 'failed';
                const isConfirming = confirmingPurchaseId === p.id;
                return (
                  <tr
                    key={p.id}
                    className={isSelected ? '!bg-brand-50/80 dark:!bg-brand-950/35' : undefined}
                  >
                    {enableSelection && (
                      <td className="text-center">
                        <input
                          type="checkbox"
                          aria-label={`${isKm ? 'ជ្រើសរើស' : 'Select'} ${p.invoice_number || p.id}`}
                          checked={isSelected}
                          onChange={() => toggleSelectRow(p.id)}
                          className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                        />
                      </td>
                    )}
                    <td className="text-center font-mono text-[11px] text-slate-400 tabular-nums">
                      {rowIdx + 1}
                    </td>
                    <td className="font-medium whitespace-nowrap">
                      <div>{toolName}</div>
                      {p.invoice_number && (
                        <div className="text-[11px] font-mono text-slate-400">{p.invoice_number}</div>
                      )}
                    </td>
                    {users && (
                      <td className="whitespace-nowrap">
                        <div className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[180px]">
                          {buyer?.full_name || '—'}
                        </div>
                        {buyer?.email && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                            {buyer.email}
                          </div>
                        )}
                      </td>
                    )}
                    <td className="font-semibold tabular-nums whitespace-nowrap">${Number(p.amount).toFixed(2)}</td>
                    <td className="whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          payMeta.kind === 'prepaid'
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                            : payMeta.kind === 'aba'
                              ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                              : payMeta.kind === 'manual'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-slate-200/70 text-slate-700 dark:bg-slate-700/60 dark:text-slate-200'
                        }`}
                      >
                        {payMeta.display}
                      </span>
                    </td>
                    <td className="whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          isCompleted
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : isFailed
                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {isCompleted
                          ? isKm
                            ? 'បានបញ្ជាក់'
                            : 'Completed'
                          : isFailed
                            ? isKm
                              ? 'បរាជ័យ / ផុតកំណត់'
                              : 'Failed'
                            : isKm
                              ? 'រង់ចាំបញ្ជាក់'
                              : 'Pending'}
                      </span>
                    </td>
                    <td className="text-slate-500 tabular-nums whitespace-nowrap">
                      {new Date(p.created_at).toLocaleDateString()}
                    </td>
                    <td>
                      <div className="flex flex-wrap items-center gap-1.5 min-w-[200px] max-w-[275px]">
                        {onConfirmPurchase && !isCompleted && (
                          <button
                            type="button"
                            data-testid={`admin-confirm-purchase-${p.id}`}
                            disabled={isConfirming}
                            onClick={() => void onConfirmPurchase(p)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60 whitespace-nowrap shrink-0"
                            title={
                              isKm
                                ? 'ផ្ទៀងផ្ទាត់ និងបញ្ជាក់ការទិញនេះ (រួមទាំងការទិញចាស់ៗ)'
                                : 'Verify and confirm this purchase'
                            }
                          >
                            {isConfirming ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>{isKm ? 'បញ្ជាក់' : 'Confirm'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onViewInvoice(p)}
                          className="btn-outline !py-1.5 !px-2.5 text-xs whitespace-nowrap shrink-0"
                        >
                          <Receipt className="w-3.5 h-3.5 text-brand-500" />
                          {isKm ? 'វិក្កយបត្រ' : 'Invoice'}
                        </button>
                        {onDeletePurchases && (
                          <button
                            type="button"
                            disabled={deletingRowId === p.id}
                            data-testid={`admin-delete-purchase-${p.id}`}
                            onClick={() => void handleDeleteSingleRow(p.id)}
                            className="btn-outline !py-1.5 !px-2 text-xs text-rose-600 hover:bg-rose-50 disabled:opacity-60 dark:text-rose-400 dark:hover:bg-rose-950/40 shrink-0"
                            title={isKm ? 'លុប' : 'Delete'}
                            aria-label={`${isKm ? 'លុប' : 'Delete'} ${p.invoice_number || p.id}`}
                          >
                            {deletingRowId === p.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        {onEditInvoice && (
                          <button
                            type="button"
                            onClick={() => onEditInvoice(p)}
                            className="btn-outline !py-1.5 !px-2 text-xs whitespace-nowrap shrink-0"
                            title={isKm ? 'កែប្រែវិក្កយបត្រ' : 'Edit Invoice'}
                            aria-label={isKm ? 'កែប្រែវិក្កយបត្រ' : 'Edit Invoice'}
                          >
                            <Pencil className="w-3.5 h-3.5 text-amber-500" />
                          </button>
                        )}
                        {onManageCustomer && (
                          <button
                            type="button"
                            data-testid={`admin-purchase-manage-user-${p.id}`}
                            onClick={() => onManageCustomer(p)}
                            className="btn-outline !py-1.5 !px-2.5 text-xs whitespace-nowrap shrink-0"
                            title={
                              isKm
                                ? 'កែអត្ថប្រយោជន៍ Credit, Pro, ថ្ងៃផុតកំណត់ & កម្រិតប្រើ'
                                : 'Manage Buyer (Credits, Pro Expiry & Limits)'
                            }
                          >
                            <Coins className="w-3.5 h-3.5 text-sky-500" />
                            <span>{isKm ? 'កែអតិថិជន' : 'Manage Buyer'}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Purchase Delete Confirmation Modal */}
      {confirmDeleteIds && confirmDeleteIds.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => !deleting && setConfirmDeleteIds(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isKm ? 'បញ្ជាក់ការលុបប្រវត្តិទិញ' : 'Confirm purchase deletion'}
            data-testid="admin-purchases-delete-confirm-modal"
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-[#111A2E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {isKm ? 'បញ្ជាក់ការលុបទិន្នន័យការទិញ' : 'Confirm Delete Purchase'}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {isKm
                    ? `តើអ្នកប្រាកដជាចង់លុបវិក្កយបត្រចំនួន ${confirmDeleteIds.length} នេះចេញមែនទេ? សកម្មភាពនេះមិនអាចត្រឡប់វិញបានទេ។`
                    : `Are you sure you want to permanently delete ${confirmDeleteIds.length} selected purchase record(s)? This cannot be undone.`}
                </p>
              </div>
            </div>
            {deleteError && (
              <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300">
                {deleteError}
              </div>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteIds(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={deleting}
                data-testid="admin-purchases-confirm-delete-btn"
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                {isKm ? 'បញ្ជាក់ និងលុប' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ToolModal({
  tool,
  initialCost = 1,
  initialDailyLimit = null,
  initialFreeTrials = 0,
  defaultDailyLimit = null,
  creditPerUsd = DEFAULT_CREDITS_PER_USD,
  onClose,
  onSave,
}: {
  tool: AITool | null;
  initialCost?: number;
  initialDailyLimit?: number | null;
  initialFreeTrials?: number;
  defaultDailyLimit?: number | null;
  creditPerUsd?: number;
  onClose: () => void;
  onSave: (t: AITool, creditCost: number, dailyLimit: number | null, freeTrials: number) => void;
}) {
  const { t, lang } = useLang();
  const safeRate = Math.max(1, Math.round(creditPerUsd || DEFAULT_CREDITS_PER_USD));
  const [form, setForm] = useState({
    name: tool?.name ?? '',
    slug: tool?.slug ?? '',
    description: tool?.description ?? '',
    icon: tool?.icon ?? 'MessageSquare',
    category: tool?.category ?? 'Writing',
    is_pro: tool?.is_pro ?? false,
    usage_limit_free: tool?.usage_limit_free ?? 30,
    dailyLimitInput:
      initialDailyLimit !== null && initialDailyLimit !== undefined
        ? String(initialDailyLimit)
        : '',
    creditCost: tool?.is_pro ? Math.max(1, Math.round(initialCost || 1)) : 0,
    freeTrials: tool?.is_pro ? Math.max(0, Math.min(100, Math.floor(initialFreeTrials || 0))) : 0,
    price: tool?.price ?? 0,
    rating: tool?.rating ?? 0,
    reviews_count: tool?.reviews_count ?? 0,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const normalizedCost = form.is_pro
      ? Math.max(1, Math.min(1000, Math.round(Number(form.creditCost) || 1)))
      : 0;
    const normalizedTrials = form.is_pro
      ? Math.max(0, Math.min(100, Math.floor(Number(form.freeTrials) || 0)))
      : 0;
    const normalizedPrice = form.is_pro
      ? Math.round((normalizedCost / safeRate) * 100) / 100
      : 0;
    const trimmedDaily = form.dailyLimitInput.trim();
    const parsedDaily = Number(trimmedDaily);
    const normalizedDailyLimit =
      trimmedDaily !== '' && Number.isFinite(parsedDaily) && parsedDaily >= 0
        ? Math.floor(parsedDaily)
        : null;
    const payload = {
      name: form.name,
      slug: form.slug || form.name.toLowerCase().replace(/\s+/g, '-'),
      description: form.description,
      icon: form.icon,
      category: form.category,
      is_pro: form.is_pro,
      usage_limit_free: normalizedDailyLimit ?? (Number(form.usage_limit_free) || 30),
      price: normalizedPrice,
      rating: Number(form.rating),
      reviews_count: Number(form.reviews_count),
    };
    if (tool && isCatalogFallbackId(tool.id)) {
      setSaving(false);
      onSave({ ...tool, ...payload }, normalizedCost, normalizedDailyLimit, normalizedTrials);
      return;
    }
    let result;
    if (tool) {
      result = await supabase.from('ai_tools').update(payload).eq('id', tool.id).select().maybeSingle();
    } else {
      result = await supabase.from('ai_tools').insert(payload).select().maybeSingle();
    }
    setSaving(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    onSave(
      (result.data as AITool | null) ?? ({ ...(tool ?? {}), ...payload } as AITool),
      normalizedCost,
      normalizedDailyLimit,
      normalizedTrials
    );
  }

  const effectiveDefaultLabel =
    defaultDailyLimit !== null && defaultDailyLimit !== undefined
      ? lang === 'km'
        ? `${defaultDailyLimit} ដង/ថ្ងៃ`
        : `${defaultDailyLimit}/day`
      : lang === 'km'
        ? 'ឥតកំណត់'
        : 'Unlimited';

  return (
    <ModalShell title={tool ? t('admin.editTool') : t('admin.addTool')} onClose={onClose}>
      <form onSubmit={handleSave} className="space-y-3">
        <Field label={t('admin.toolName')}>
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
        </Field>
        <Field label={t('admin.toolSlug')}>
          <input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} className="input" placeholder="auto-generated from name" />
        </Field>
        <Field label={t('common.description')}>
          <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className="input resize-none" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('admin.toolIcon')}>
            <select value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })} className="input">
              {Object.keys(TOOL_ICONS).map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </Field>
          <Field label={t('admin.toolCategory')}>
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="input">
              {TOOL_CATEGORIES.map((c) => (
                <option key={c} value={c}>{translateCategory(c, lang)}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('admin.toolUsageLimit')}>
            <input
              type="number"
              min={0}
              value={form.dailyLimitInput}
              placeholder={lang === 'km' ? `0=បិទ / ទំនេរ=${effectiveDefaultLabel}` : `0=Off / Blank=${effectiveDefaultLabel}`}
              onChange={(e) => setForm({ ...form, dailyLimitInput: e.target.value })}
              className="input"
            />
          </Field>
          <Field label={lang === 'km' ? 'កាត់ Credit / ដង' : 'Credit / use'}>
            <input
              type="number"
              step="1"
              min={form.is_pro ? 1 : 0}
              max={1000}
              disabled={!form.is_pro}
              data-testid="admin-modal-credit-cost"
              value={form.is_pro ? form.creditCost : 0}
              onChange={(e) => {
                const c = Math.max(0, Math.min(1000, Math.round(Number(e.target.value) || 0)));
                setForm({
                  ...form,
                  creditCost: c,
                  price: form.is_pro ? Math.round((Math.max(1, c) / safeRate) * 100) / 100 : 0,
                });
              }}
              className="input disabled:opacity-50"
            />
          </Field>
          <Field label={lang === 'km' ? 'សាកល្បង Pro ឥតគិតថ្លៃ (ដង)' : 'Pro Free Trial (uses)'}>
            <input
              type="number"
              step="1"
              min={0}
              max={100}
              disabled={!form.is_pro}
              data-testid="admin-modal-free-trials"
              value={form.is_pro ? form.freeTrials : 0}
              onChange={(e) => {
                const trials = Math.max(0, Math.min(100, Math.floor(Number(e.target.value) || 0)));
                setForm({ ...form, freeTrials: trials });
              }}
              className="input disabled:opacity-50"
            />
          </Field>
          <Field label={t('admin.toolRating')}>
            <input type="number" step="0.1" max="5" value={form.rating} onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })} className="input" />
          </Field>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {lang === 'km'
            ? `ទុកកម្រិតប្រើប្រាស់ទំនេរ = ប្រើតាមកម្រិតទូទៅ (${effectiveDefaultLabel})។`
            : `Leave daily limit blank to follow global default (${effectiveDefaultLabel}).`}
        </p>
        {form.is_pro && (
          <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 rounded-lg px-2.5 py-1.5 tabular-nums">
            {lang === 'km'
              ? `កាត់ ${Math.max(1, form.creditCost)} Credit/ដង ($${(Math.max(1, form.creditCost) / safeRate).toFixed(2)}) · សាកល្បង Free៖ ${form.freeTrials > 0 ? `${form.freeTrials} ដងសម្រាប់ User ថ្មី` : 'បិទ (0)'}`
              : `Deducts ${Math.max(1, form.creditCost)} Credit/use ($${(Math.max(1, form.creditCost) / safeRate).toFixed(2)}) · Free trial: ${form.freeTrials > 0 ? `${form.freeTrials}× for unpaid users` : 'Off (0)'}`}
          </p>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.is_pro}
            onChange={(e) => {
              const checked = e.target.checked;
              const nextCost = checked ? (form.creditCost > 0 ? form.creditCost : 1) : 0;
              setForm({
                ...form,
                is_pro: checked,
                creditCost: nextCost,
                price: checked ? Math.round((nextCost / safeRate) * 100) / 100 : 0,
              });
            }}
            className="rounded"
          />
          {t('admin.toolIsPro')}
        </label>
        {error && <div className="text-sm text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-2">{error}</div>}
        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline flex-1">{t('common.cancel')}</button>
          <button type="submit" disabled={saving} className="btn-primary flex-1">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : t('common.save')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function ResourceModal({ resource, onClose, onSave }: { resource: Resource | null; onClose: () => void; onSave: (r: Resource) => void }) {
  const { t, lang } = useLang();
  const [form, setForm] = useState({
    name: resource?.name ?? '',
    description: resource?.description ?? '',
    type: resource?.type ?? 'course',
    category: resource?.category ?? '',
    image_url: resource?.image_url ?? '',
    content_url: resource?.content_url ?? '',
    is_premium: resource?.is_premium ?? false,
    rating: resource?.rating ?? 0,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      name: form.name,
      description: form.description,
      type: form.type,
      category: form.category,
      image_url: form.image_url,
      content_url: form.content_url || null,
      is_premium: form.is_premium,
      rating: Number(form.rating),
    };
    let result;
    if (resource) {
      result = await supabase.from('resources').update(payload).eq('id', resource.id).select().maybeSingle();
    } else {
      result = await supabase.from('resources').insert(payload).select().maybeSingle();
    }
    setSaving(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    onSave(result.data as Resource);
  }

  return (
    <ModalShell title={resource ? t('admin.editResource') : t('admin.addResource')} onClose={onClose}>
      <form onSubmit={handleSave} className="space-y-3">
        <Field label={t('admin.resourceName')}>
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
        </Field>
        <Field label={t('common.description')}>
          <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className="input resize-none" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('admin.resourceType')}>
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="input">
              {RESOURCE_TYPES.map((tp) => (
                <option key={tp} value={tp}>{translateResourceType(tp, lang)}</option>
              ))}
            </select>
          </Field>
          <Field label={t('admin.resourceCategory')}>
            <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="input" />
          </Field>
        </div>
        <Field label={t('admin.resourceImage')}>
          <input value={form.image_url} onChange={(e) => setForm({ ...form, image_url: e.target.value })} className="input" placeholder="https://..." />
        </Field>
        <Field label={lang === 'km' ? 'តំណភ្ជាប់ខ្លឹមសារ' : 'Content URL'}>
          <input
            value={form.content_url}
            onChange={(e) => setForm({ ...form, content_url: e.target.value })}
            className="input"
            placeholder={
              lang === 'km'
                ? 'https://... (តំណភ្ជាប់ទៅវគ្គសិក្សា PDF វីដេអូ ។ល។)'
                : 'https://... (link to course, PDF, video, etc.)'
            }
          />
        </Field>
        <Field label={t('admin.toolRating')}>
          <input type="number" step="0.1" max="5" value={form.rating} onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })} className="input" />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.is_premium} onChange={(e) => setForm({ ...form, is_premium: e.target.checked })} className="rounded" />
          {t('admin.resourceIsPremium')}
        </label>
        {error && <div className="text-sm text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-2">{error}</div>}
        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline flex-1">{t('common.cancel')}</button>
          <button type="submit" disabled={saving} className="btn-primary flex-1">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : t('common.save')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

const CONTENT_SECTIONS = [
  { key: 'hero', labelEn: 'Hero Section', labelKm: 'ផ្នែក Hero' },
  { key: 'stats', labelEn: 'Stats Section', labelKm: 'ផ្នែកស្ថិតិ' },
  { key: 'features', labelEn: 'Features Section', labelKm: 'ផ្នែកលក្ខណៈពិសេស' },
  { key: 'faq', labelEn: 'FAQ Section', labelKm: 'ផ្នែកសំណួរញឹកញាប់' },
  { key: 'contact', labelEn: 'Contact Section', labelKm: 'ផ្នែកទំនាក់ទំនង' },
  { key: 'pricing', labelEn: 'Pricing Section', labelKm: 'ផ្នែកតម្លៃ' },
  { key: 'dashboard', labelEn: 'Student Dashboard', labelKm: 'ផ្ទាំងសិស្ស' },
  { key: 'banner', labelEn: 'Bottom Banner', labelKm: 'ផ្ទាំងខាងក្រោម' },
  { key: 'footer', labelEn: 'Footer', labelKm: 'ផ្នែកខាងក្រោម (Footer)' },
  { key: 'invoice', labelEn: 'Digital Invoice & QR', labelKm: 'វិក្កយបត្រឌីជីថល និង QR' },
  { key: 'photo_studio', labelEn: '4x6 Photo Studio', labelKm: 'ស្ទូឌីយោរូបថត 4x6' },
];

function ContentCMSEditor({
  content,
  contentSection,
  setContentSection,
  saving,
  msg,
  onSave,
  onAddKey,
  onRefreshContent,
  authHeaders,
  onRateUpdated,
}: {
  content: Record<string, SiteContentRow>;
  contentSection: string;
  setContentSection: (s: string) => void;
  saving: boolean;
  msg: string | null;
  onSave: (row: SiteContentRow, valueEn: string, valueKm: string) => void;
  onAddKey: (section: string, key: string, valueEn: string, valueKm: string) => Promise<boolean>;
  onRefreshContent: () => void;
  authHeaders?: {
    accessToken?: string | null;
    userEmail?: string | null;
    userName?: string | null;
    adminCode?: string | null;
  };
  onRateUpdated?: (nextRate: number) => void;
}) {
  const { lang } = useLang();
  const [newKey, setNewKey] = useState('');
  const [newEn, setNewEn] = useState('');
  const [newKm, setNewKm] = useState('');
  const [keySearch, setKeySearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);

  const knownKeys = new Set(CONTENT_SECTIONS.map((s) => s.key));
  const extraSections = Array.from(
    new Set(Object.values(content).map((r) => r.section))
  ).filter((s) => !knownKeys.has(s));

  const sectionRows = Object.values(content)
    .filter((r) => r.section === contentSection && !(r.section === 'hero' && r.key === 'slides'))
    .filter((r) => {
      const q = keySearch.trim().toLowerCase();
      if (!q) return true;
      return (
        r.key.toLowerCase().includes(q) ||
        (r.value_en ?? '').toLowerCase().includes(q) ||
        (r.value_km ?? '').toLowerCase().includes(q)
      );
    });

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newKey.trim()) return;
    const ok = await onAddKey(contentSection, newKey.trim(), newEn, newKm);
    if (ok) {
      setNewKey('');
      setNewEn('');
      setNewKm('');
      setShowAddForm(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-xl font-bold">
            {lang === 'km' ? 'ការគ្រប់គ្រងខ្លឹមសារគេហទំព័រ' : 'Content Management'}
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {lang === 'km'
              ? 'កែប្រែខ្លឹមសារទំព័រនៅទីនេះ។ ការផ្លាស់ប្តូរនឹងបង្ហាញភ្លាមៗនៅលើគេហទំព័រ។'
              : 'Edit page content here. Changes appear instantly on the frontend.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddForm((o) => !o)}
          className="btn-outline text-xs sm:text-sm"
        >
          <Plus className="w-4 h-4" />
          {lang === 'km' ? 'បន្ថែម Key ខ្លឹមសារថ្មី' : 'Add Content Key'}
        </button>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-2 mb-4">
        {[
          ...CONTENT_SECTIONS,
          ...extraSections.map((s) => ({ key: s, labelEn: s, labelKm: s })),
        ].map((s) => (
          <button
            key={s.key}
            type="button"
            data-testid={`cms-section-btn-${s.key}`}
            onClick={() => setContentSection(s.key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold shrink-0 whitespace-nowrap border ${
              contentSection === s.key
                ? 'bg-brand-600 text-white border-brand-600'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-brand-400 dark:hover:border-brand-600'
            }`}
          >
            {lang === 'km' ? s.labelKm : s.labelEn}
          </button>
        ))}
      </div>

      <div className="relative mb-4">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          value={keySearch}
          onChange={(e) => setKeySearch(e.target.value)}
          placeholder={
            lang === 'km' ? 'ស្វែងរក Key ឬអត្ថបទ...' : 'Filter content keys or text...'
          }
          className="input !pl-10"
        />
      </div>

      {showAddForm && (
        <form onSubmit={handleAddSubmit} className="card p-4 mb-5 space-y-3 border-brand-200 dark:border-brand-800">
          <div className="text-xs font-bold text-brand-600 dark:text-brand-400">
            {lang === 'km' ? `បន្ថែមក្នុងផ្នែក "${contentSection}"` : `New key in "${contentSection}"`}
          </div>
          <input
            required
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            placeholder={lang === 'km' ? 'ឈ្មោះ Key (ឧ. tagline)' : 'Key name (e.g. tagline)'}
            className="input text-sm font-mono"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              value={newEn}
              onChange={(e) => setNewEn(e.target.value)}
              placeholder="English value"
              className="input text-sm"
            />
            <input
              value={newKm}
              onChange={(e) => setNewKm(e.target.value)}
              placeholder="ខ្មែរ (Khmer value)"
              className="input text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAddForm(false)} className="btn-ghost text-xs">
              {lang === 'km' ? 'បោះបង់' : 'Cancel'}
            </button>
            <button type="submit" disabled={saving || !newKey.trim()} className="btn-primary text-xs">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {lang === 'km' ? 'រក្សាទុក Key' : 'Save Key'}
            </button>
          </div>
        </form>
      )}

      {msg && (
        <div className="text-sm text-accent-600 dark:text-accent-400 bg-accent-50 dark:bg-accent-950/40 rounded-lg p-3 mb-4">
          {msg}
        </div>
      )}

      {contentSection === 'pricing' && (
        <AdminPricingPlansEditor
          content={content}
          lang={lang}
          onSaved={onRefreshContent}
          authHeaders={authHeaders}
          onRateUpdated={onRateUpdated}
        />
      )}

      <div
        data-testid="admin-cms-scrollbox"
        className="max-h-[480px] overflow-y-auto pr-1 space-y-3"
      >
        {sectionRows.length === 0 && contentSection !== 'pricing' && (
          <div className="card p-6 text-center text-sm text-slate-500">
            {lang === 'km' ? 'មិនមានខ្លឹមសារសម្រាប់ផ្នែកនេះទេ។' : 'No content for this section.'}
          </div>
        )}
        {sectionRows.map((row) => (
          <ContentRowEditor key={row.id} row={row} saving={saving} onSave={onSave} />
        ))}
      </div>
    </div>
  );
}

function ContentRowEditor({ row, saving, onSave }: { row: SiteContentRow; saving: boolean; onSave: (row: SiteContentRow, en: string, km: string) => void }) {
  const { t } = useLang();
  const [en, setEn] = useState(row.value_en ?? '');
  const [km, setKm] = useState(row.value_km ?? '');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setEn(row.value_en ?? '');
    setKm(row.value_km ?? '');
    setDirty(false);
  }, [row.id, row.value_en, row.value_km]);

  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 mb-3">
        <code className="text-xs font-mono text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-950/40 px-2 py-1 rounded">
          {row.section}.{row.key}
        </code>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-medium text-slate-500 mb-1 block">English</label>
          {row.key.startsWith('a') || row.value_en && row.value_en.length > 60 ? (
            <textarea
              value={en}
              onChange={(e) => { setEn(e.target.value); setDirty(true); }}
              rows={2}
              className="input resize-none text-sm"
            />
          ) : (
            <input
              value={en}
              onChange={(e) => { setEn(e.target.value); setDirty(true); }}
              className="input text-sm"
            />
          )}
        </div>
        <div>
          <label className="text-xs font-medium text-slate-500 mb-1 block">ខ្មែរ (Khmer)</label>
          {row.key.startsWith('a') || row.value_km && row.value_km.length > 60 ? (
            <textarea
              value={km}
              onChange={(e) => { setKm(e.target.value); setDirty(true); }}
              rows={2}
              className="input resize-none text-sm"
            />
          ) : (
            <input
              value={km}
              onChange={(e) => { setKm(e.target.value); setDirty(true); }}
              className="input text-sm"
            />
          )}
        </div>
      </div>
      <div className="flex justify-end mt-2">
        <button
          onClick={() => onSave(row, en, km)}
          disabled={!dirty || saving}
          className="btn-primary text-sm"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {t('common.save')}
        </button>
      </div>
    </div>
  );
}

function TestimonialModal({
  testimonial,
  siteContent,
  onClose,
  onSavedContent,
  onSave,
}: {
  testimonial: Testimonial | null;
  siteContent: Record<string, SiteContentRow>;
  onClose: () => void;
  onSavedContent: () => void;
  onSave: (tm: Testimonial) => void;
}) {
  const { t } = useLang();
  const initialKm = testimonial ? translateCreator(testimonial, 'km', siteContent) : null;
  const [form, setForm] = useState({
    name: testimonial?.name ?? '',
    role: testimonial?.role ?? '',
    role_km:
      testimonial?.role_km ??
      (testimonial ? siteContent[`creators.item.${testimonial.id}.role`]?.value_km ?? initialKm?.role ?? '' : ''),
    avatar_url:
      testimonial?.avatar_url ??
      (testimonial ? siteContent[`creators.item.${testimonial.id}.photo`]?.value_en ?? '' : ''),
    portfolio_url:
      testimonial?.portfolio_url ??
      (testimonial ? siteContent[`creators.item.${testimonial.id}.portfolio`]?.value_en ?? '' : ''),
    facebook_url:
      testimonial?.facebook_url ??
      (testimonial ? siteContent[`creators.item.${testimonial.id}.facebook`]?.value_en ?? '' : ''),
    telegram_url:
      testimonial?.telegram_url ??
      (testimonial ? siteContent[`creators.item.${testimonial.id}.telegram`]?.value_en ?? '' : ''),
    github_url:
      testimonial?.github_url ??
      (testimonial ? siteContent[`creators.item.${testimonial.id}.github`]?.value_en ?? '' : ''),
    text: testimonial?.text ?? '',
    text_km:
      testimonial?.text_km ??
      (testimonial ? siteContent[`creators.item.${testimonial.id}.text`]?.value_km ?? initialKm?.text ?? '' : ''),
    rating: testimonial?.rating ?? 5,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const trimmedRoleEn = form.role.trim();
    const trimmedRoleKm = form.role_km.trim();
    const trimmedTextEn = form.text.trim();
    const trimmedTextKm = form.text_km.trim();
    const trimmedPhoto = form.avatar_url.trim();
    const trimmedPortfolio = form.portfolio_url.trim();
    const trimmedFacebook = form.facebook_url.trim();
    const trimmedTelegram = form.telegram_url.trim();
    const trimmedGithub = form.github_url.trim();

    const basePayload = {
      name: form.name.trim(),
      role: trimmedRoleEn,
      avatar_url: trimmedPhoto,
      text: trimmedTextEn,
      rating: Number(form.rating),
    };
    const fullPayload = {
      ...basePayload,
      role_km: trimmedRoleKm || trimmedRoleEn,
      text_km: trimmedTextKm || trimmedTextEn,
    };

    let result = testimonial
      ? await supabase.from('testimonials').update(fullPayload).eq('id', testimonial.id).select().maybeSingle()
      : await supabase.from('testimonials').insert(fullPayload).select().maybeSingle();

    if (result.error && /column|schema|role_km|text_km/i.test(result.error.message)) {
      result = testimonial
        ? await supabase.from('testimonials').update(basePayload).eq('id', testimonial.id).select().maybeSingle()
        : await supabase.from('testimonials').insert(basePayload).select().maybeSingle();
    }

    if (result.error) {
      setSaving(false);
      setError(result.error.message);
      return;
    }

    const savedRow: Testimonial = (result.data as Testimonial | null) ?? {
      ...(testimonial ?? { id: `creator-${Date.now()}`, created_at: new Date().toISOString() }),
      ...fullPayload,
    };

    try {
      const now = new Date().toISOString();
      await supabase.from('site_content').upsert(
        [
          {
            section: 'creators',
            key: `item.${savedRow.id}.role`,
            value_en: trimmedRoleEn,
            value_km: trimmedRoleKm || trimmedRoleEn,
            updated_at: now,
          },
          {
            section: 'creators',
            key: `item.${savedRow.id}.text`,
            value_en: trimmedTextEn,
            value_km: trimmedTextKm || trimmedTextEn,
            updated_at: now,
          },
          {
            section: 'creators',
            key: `item.${savedRow.id}.photo`,
            value_en: trimmedPhoto,
            value_km: trimmedPhoto,
            updated_at: now,
          },
          {
            section: 'creators',
            key: `item.${savedRow.id}.portfolio`,
            value_en: trimmedPortfolio,
            value_km: trimmedPortfolio,
            updated_at: now,
          },
          {
            section: 'creators',
            key: `item.${savedRow.id}.facebook`,
            value_en: trimmedFacebook,
            value_km: trimmedFacebook,
            updated_at: now,
          },
          {
            section: 'creators',
            key: `item.${savedRow.id}.telegram`,
            value_en: trimmedTelegram,
            value_km: trimmedTelegram,
            updated_at: now,
          },
          {
            section: 'creators',
            key: `item.${savedRow.id}.github`,
            value_en: trimmedGithub,
            value_km: trimmedGithub,
            updated_at: now,
          },
        ],
        { onConflict: 'section,key' }
      );
      onSavedContent();
    } catch {
      // ignore if site_content table lacks creators write support
    }

    setSaving(false);
    onSave({
      ...savedRow,
      role_km: trimmedRoleKm || trimmedRoleEn,
      text_km: trimmedTextKm || trimmedTextEn,
      portfolio_url: trimmedPortfolio || null,
      facebook_url: trimmedFacebook || null,
      telegram_url: trimmedTelegram || null,
      github_url: trimmedGithub || null,
    });
  }

  return (
    <ModalShell title={testimonial ? t('admin.editTestimonial') : t('admin.addTestimonial')} onClose={onClose}>
      <form onSubmit={handleSave} className="space-y-3">
        <Field label={t('admin.testimonialName')}>
          <input
            required
            data-testid="creator-name-input"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="input"
          />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={`${t('admin.testimonialRole')} (EN)`}>
            <input
              data-testid="creator-role-en-input"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              className="input"
              placeholder="Frontend Engineer & UI Designer"
            />
          </Field>
          <Field label={`${t('admin.testimonialRole')} (ខ្មែរ)`}>
            <input
              data-testid="creator-role-km-input"
              value={form.role_km}
              onChange={(e) => setForm({ ...form, role_km: e.target.value })}
              className="input"
              placeholder="វិស្វករ Frontend និងរចនា UI"
            />
          </Field>
        </div>
        <Field label={`${t('admin.testimonialAvatar')} (Photo URL)`}>
          <input
            data-testid="creator-photo-input"
            type="url"
            value={form.avatar_url}
            onChange={(e) => setForm({ ...form, avatar_url: e.target.value })}
            className="input"
            placeholder="https://..."
          />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Portfolio URL">
            <input
              data-testid="creator-portfolio-input"
              type="url"
              value={form.portfolio_url}
              onChange={(e) => setForm({ ...form, portfolio_url: e.target.value })}
              className="input"
              placeholder="https://portfolio.example.com"
            />
          </Field>
          <Field label="Facebook URL">
            <input
              data-testid="creator-facebook-input"
              type="url"
              value={form.facebook_url}
              onChange={(e) => setForm({ ...form, facebook_url: e.target.value })}
              className="input"
              placeholder="https://facebook.com/..."
            />
          </Field>
          <Field label="Telegram URL">
            <input
              data-testid="creator-telegram-input"
              type="url"
              value={form.telegram_url}
              onChange={(e) => setForm({ ...form, telegram_url: e.target.value })}
              className="input"
              placeholder="https://t.me/..."
            />
          </Field>
          <Field label="GitHub URL">
            <input
              data-testid="creator-github-input"
              type="url"
              value={form.github_url}
              onChange={(e) => setForm({ ...form, github_url: e.target.value })}
              className="input"
              placeholder="https://github.com/..."
            />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={`${t('admin.testimonialText')} (EN)`}>
            <textarea
              required
              data-testid="creator-text-en-input"
              value={form.text}
              onChange={(e) => setForm({ ...form, text: e.target.value })}
              rows={3}
              className="input resize-none"
              placeholder="English bio or quote..."
            />
          </Field>
          <Field label={`${t('admin.testimonialText')} (ខ្មែរ)`}>
            <textarea
              data-testid="creator-text-km-input"
              value={form.text_km}
              onChange={(e) => setForm({ ...form, text_km: e.target.value })}
              rows={3}
              className="input resize-none"
              placeholder="មតិ ឬការពិពណ៌នាជាភាសាខ្មែរ..."
            />
          </Field>
        </div>
        <Field label={t('admin.testimonialRating')}>
          <input
            type="number"
            min="1"
            max="5"
            value={form.rating}
            onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })}
            className="input"
          />
        </Field>
        {error && <div className="text-sm text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-2">{error}</div>}
        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline flex-1">{t('common.cancel')}</button>
          <button type="submit" disabled={saving} data-testid="creator-save-btn" className="btn-primary flex-1">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : t('common.save')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function CourseModal({
  course,
  onClose,
  onSave,
}: {
  course: CourseItem | null;
  onClose: () => void;
  onSave: (payload: {
    titleEn: string;
    titleKm: string;
    descriptionEn: string;
    descriptionKm: string;
    subject: SubjectSlug;
    gradeLevel?: GradeLevel;
    level: 'Beginner' | 'Intermediate' | 'Advanced';
    teacherName: string;
    coverUrl?: string;
    isPremium: boolean;
  }) => void;
}) {
  const { t, lang } = useLang();
  const [form, setForm] = useState({
    titleEn: course?.titleEn ?? '',
    titleKm: course?.titleKm ?? '',
    descriptionEn: course?.descriptionEn ?? '',
    descriptionKm: course?.descriptionKm ?? '',
    subject: (course?.subject ?? 'math') as SubjectSlug,
    gradeLevel: course?.gradeLevel ? String(course.gradeLevel) : '',
    level: (course?.level ?? 'Beginner') as 'Beginner' | 'Intermediate' | 'Advanced',
    teacherName: course?.teacherName ?? 'EDU Instructor',
    coverUrl: course?.coverUrl ?? '',
    isPremium: course?.isPremium ?? false,
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onSave({
      titleEn: form.titleEn.trim(),
      titleKm: form.titleKm.trim() || form.titleEn.trim(),
      descriptionEn: form.descriptionEn.trim(),
      descriptionKm: form.descriptionKm.trim() || form.descriptionEn.trim(),
      subject: form.subject,
      gradeLevel: form.gradeLevel ? (Number(form.gradeLevel) as GradeLevel) : undefined,
      level: form.level,
      teacherName: form.teacherName.trim() || 'EDU Instructor',
      coverUrl: form.coverUrl.trim() || undefined,
      isPremium: form.isPremium,
    });
  }

  return (
    <ModalShell
      title={course ? (lang === 'km' ? 'កែប្រែវគ្គសិក្សា' : 'Edit Course') : t('teacher.createCourse')}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={lang === 'km' ? 'ចំណងជើង (អង់គ្លេស)' : 'Title (English)'}>
            <input
              required
              value={form.titleEn}
              onChange={(e) => setForm({ ...form, titleEn: e.target.value })}
              className="input"
            />
          </Field>
          <Field label={lang === 'km' ? 'ចំណងជើង (ខ្មែរ)' : 'Title (Khmer)'}>
            <input
              value={form.titleKm}
              onChange={(e) => setForm({ ...form, titleKm: e.target.value })}
              className="input"
            />
          </Field>
        </div>

        <Field label={lang === 'km' ? 'ការពិពណ៌នា (អង់គ្លេស)' : 'Description (English)'}>
          <textarea
            rows={2}
            value={form.descriptionEn}
            onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
            className="input resize-none"
          />
        </Field>
        <Field label={lang === 'km' ? 'ការពិពណ៌នា (ខ្មែរ)' : 'Description (Khmer)'}>
          <textarea
            rows={2}
            value={form.descriptionKm}
            onChange={(e) => setForm({ ...form, descriptionKm: e.target.value })}
            className="input resize-none"
          />
        </Field>

        <div className="grid grid-cols-3 gap-2.5">
          <Field label={lang === 'km' ? 'មុខវិជ្ជា' : 'Subject'}>
            <select
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value as SubjectSlug })}
              className="input"
            >
              {SUBJECTS.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {lang === 'km' ? s.nameKm : s.nameEn}
                </option>
              ))}
            </select>
          </Field>
          <Field label={lang === 'km' ? 'កម្រិតថ្នាក់' : 'Grade'}>
            <select
              value={form.gradeLevel}
              onChange={(e) => setForm({ ...form, gradeLevel: e.target.value })}
              className="input"
            >
              <option value="">{lang === 'km' ? 'ទូទៅ' : 'All'}</option>
              {[7, 8, 9, 10, 11, 12].map((g) => (
                <option key={g} value={g}>
                  {lang === 'km' ? `ថ្នាក់ទី ${g}` : `Grade ${g}`}
                </option>
              ))}
            </select>
          </Field>
          <Field label={lang === 'km' ? 'កម្រិត' : 'Level'}>
            <select
              value={form.level}
              onChange={(e) => setForm({ ...form, level: e.target.value as typeof form.level })}
              className="input"
            >
              <option value="Beginner">Beginner</option>
              <option value="Intermediate">Intermediate</option>
              <option value="Advanced">Advanced</option>
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={lang === 'km' ? 'ឈ្មោះគ្រូបង្រៀន' : 'Instructor Name'}>
            <input
              required
              value={form.teacherName}
              onChange={(e) => setForm({ ...form, teacherName: e.target.value })}
              className="input"
            />
          </Field>
          <Field label={lang === 'km' ? 'រូបភាពគម្រប (URL)' : 'Cover Image URL'}>
            <input
              value={form.coverUrl}
              onChange={(e) => setForm({ ...form, coverUrl: e.target.value })}
              placeholder="https://..."
              className="input"
            />
          </Field>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.isPremium}
            onChange={(e) => setForm({ ...form, isPremium: e.target.checked })}
            className="rounded"
          />
          {t('admin.resourceIsPremium')}
        </label>

        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline flex-1">
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn-primary flex-1">
            {t('common.save')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function ModalShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { lang } = useLang();
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-fade-in">
      <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative glass-strong rounded-2xl shadow-glass w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto animate-fade-in-up">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold">{title}</h3>
          <button onClick={onClose} className="btn-ghost !p-1.5" aria-label={lang === 'km' ? 'បិទ' : 'Close'}>
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="text-sm font-medium block mb-1.5">{label}</label>
      {children}
    </div>
  );
}

function EditUserModal({
  mode = 'purchase',
  user,
  userSettingsLimit,
  wallet,
  creditPerUsd,
  authHeaders,
  onWalletManaged,
  onClose,
  onSave,
}: {
  mode?: 'account' | 'purchase';
  user: Profile;
  userSettingsLimit: number | null;
  wallet: AdminUserWalletItem | null;
  creditPerUsd: number;
  authHeaders: {
    accessToken?: string | null;
    userEmail?: string | null;
    userName?: string | null;
    adminCode?: string | null;
  };
  onWalletManaged: (res: AdminManageUserResponse) => void;
  onClose: () => void;
  onSave: (u: Profile, nextUserLimit: number | null) => void | Promise<void>;
}) {
  const { t, lang } = useLang();
  const isAccountOnly = mode === 'account';
  const [fullName, setFullName] = useState(user.full_name ?? '');
  const [plan, setPlan] = useState<'free' | 'pro'>(user.plan);
  const [role, setRole] = useState<Role>(user.role);
  const [expiresDate, setExpiresDate] = useState(
    user.pro_expires_at ? user.pro_expires_at.slice(0, 10) : ''
  );
  const [creditAction, setCreditAction] = useState<'none' | 'add' | 'deduct' | 'set'>('none');
  const [creditValue, setCreditValue] = useState('20');
  const [usdValue, setUsdValue] = useState(() => creditsToUsdInput('20', creditPerUsd));
  const [preserveUsd, setPreserveUsd] = useState(false);

  function handleModalCreditChange(nextCredit: string) {
    setCreditValue(nextCredit);
    setUsdValue(creditsToUsdInput(nextCredit, creditPerUsd));
  }

  function handleModalUsdChange(nextUsd: string) {
    setUsdValue(nextUsd);
    setCreditValue(usdToCreditsInput(nextUsd, creditPerUsd));
    if (preserveUsd) {
      setPreserveUsd(false);
    }
  }
  const [creditExpiresDate, setCreditExpiresDate] = useState(
    wallet?.creditExpiresAt ? wallet.creditExpiresAt.slice(0, 10) : ''
  );
  const initialLimit =
    user.plan === 'pro' && typeof user.pro_daily_limit === 'number' && user.pro_daily_limit >= 0
      ? user.pro_daily_limit
      : typeof userSettingsLimit === 'number' && userSettingsLimit >= 0
        ? userSettingsLimit
        : null;
  const [dailyLimit, setDailyLimit] = useState(initialLimit !== null ? String(initialLimit) : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentCredit = wallet?.credit ?? 0;
  const currentUsd = wallet?.balance ?? 0;
  const numericCreditInput = Math.floor(Math.abs(Number(creditValue) || 0));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    if (isAccountOnly) {
      const accountPayload = {
        full_name: fullName.trim() || null,
        role,
      };
      const { data, error: err } = await supabase
        .from('profiles')
        .update(accountPayload)
        .eq('id', user.id)
        .select()
        .maybeSingle();

      if (err) {
        setSaving(false);
        setError(err.message);
        return;
      }

      try {
        const managed = await adminManageUserProAndCredits(authHeaders, {
          userId: user.id,
          email: user.email || undefined,
          fullName: fullName.trim() || undefined,
          creditMode: 'none',
          role,
        });
        onWalletManaged(managed);
      } catch {
        // Non-blocking wallet account mirror
      }

      await onSave(
        (data as Profile) ?? {
          ...user,
          ...accountPayload,
        },
        userSettingsLimit
      );
      setSaving(false);
      return;
    }

    const trimmedLimit = dailyLimit.trim();
    const numericLimit = Number(trimmedLimit);
    const parsedLimit =
      trimmedLimit !== '' && Number.isFinite(numericLimit) && numericLimit >= 0
        ? Math.floor(numericLimit)
        : null;
    const parsedExpiry =
      plan === 'pro' && expiresDate.trim()
        ? new Date(`${expiresDate.trim()}T23:59:59.000Z`).toISOString()
        : null;

    const fullPayload = {
      full_name: fullName.trim() || null,
      plan,
      role,
      pro_expires_at: parsedExpiry,
      pro_daily_limit: plan === 'pro' ? parsedLimit : null,
    };

    const serverCreditMode: 'none' | 'add' | 'set' =
      creditAction === 'none' ? 'none' : creditAction === 'set' ? 'set' : 'add';
    const serverCreditAmount =
      creditAction === 'deduct'
        ? -numericCreditInput
        : creditAction === 'none'
          ? 0
          : numericCreditInput;

    let managedRes: AdminManageUserResponse;
    try {
      managedRes = await adminManageUserProAndCredits(authHeaders, {
        userId: user.id,
        email: user.email || undefined,
        fullName: fullName.trim() || undefined,
        creditMode: serverCreditMode,
        creditAmount: serverCreditAmount,
        preserveUsd,
        creditExpiryMode: creditExpiresDate.trim() ? 'custom' : creditAction !== 'none' ? 'default' : 'keep',
        creditExpiresAt: creditExpiresDate.trim() || undefined,
        plan,
        proDuration:
          plan === 'free'
            ? 'clear'
            : parsedExpiry
              ? 'custom'
              : 'permanent',
        proExpiresAt: parsedExpiry,
        proDailyLimit: plan === 'pro' ? parsedLimit : null,
        role,
      });
    } catch (walletErr) {
      setSaving(false);
      setError(
        walletErr instanceof Error
          ? walletErr.message
          : 'Unable to update buyer membership & credits.'
      );
      return;
    }

    let data: Profile | null = null;
    let supaUpdate = await supabase
      .from('profiles')
      .update(fullPayload)
      .eq('id', user.id)
      .select()
      .maybeSingle();
    if (supaUpdate.error && /column|schema|pro_expires_at|pro_daily_limit/i.test(supaUpdate.error.message)) {
      supaUpdate = await supabase
        .from('profiles')
        .update({ full_name: fullName.trim() || null, plan, role })
        .eq('id', user.id)
        .select()
        .maybeSingle();
    }
    data = (supaUpdate.data as Profile | null) ?? null;

    onWalletManaged(managedRes);
    await onSave(
      data ?? {
        ...user,
        ...fullPayload,
        plan: managedRes.user.plan ?? plan,
        pro_expires_at:
          managedRes.user.pro_expires_at !== undefined
            ? managedRes.user.pro_expires_at
            : parsedExpiry,
        pro_daily_limit:
          managedRes.user.pro_daily_limit !== undefined
            ? managedRes.user.pro_daily_limit
            : fullPayload.pro_daily_limit,
        role: managedRes.user.role ?? role,
      },
      parsedLimit
    );
    setSaving(false);
  }

  return (
    <ModalShell
      title={
        isAccountOnly
          ? lang === 'km'
            ? 'កែប្រែគណនីអ្នកប្រើប្រាស់'
            : 'Edit User Account'
          : lang === 'km'
            ? 'គ្រប់គ្រងអត្ថប្រយោជន៍ Credit, Pro & កម្រិតប្រើរបស់អតិថិជន'
            : 'Manage Buyer Benefits, Credits & Limits'
      }
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-slate-500">
              {lang === 'km' ? 'អ៊ីមែលគណនី' : 'Account Email'}
            </div>
            <div className="font-semibold text-brand-600 dark:text-brand-400 break-all">
              {user.email || user.id}
            </div>
          </div>
          {!isAccountOnly && (
            <div className="text-right tabular-nums">
              <div className="text-[11px] text-slate-500">
                {lang === 'km' ? 'សមតុល្យបច្ចុប្បន្ន' : 'Current Credits'}
              </div>
              <div className="font-bold text-emerald-600 dark:text-emerald-400">
                {currentCredit.toLocaleString()} Credit (${currentUsd.toFixed(2)})
              </div>
            </div>
          )}
        </div>
        <Field label={t('common.name')}>
          <input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder={lang === 'km' ? 'ឈ្មោះពេញ' : 'Full name'}
            className="input"
          />
        </Field>

        {isAccountOnly ? (
          <Field label={t('admin.userRole')}>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="input"
            >
              <option value="user">{translateRoleLabel('user', lang)}</option>
              <option value="teacher">{translateRoleLabel('teacher', lang)}</option>
              <option value="admin">{translateRoleLabel('admin', lang)}</option>
            </select>
          </Field>
        ) : (
          <>
            <Field label={t('admin.userPlan')}>
              <select
                value={plan}
                onChange={(e) => setPlan(e.target.value as 'free' | 'pro')}
                className="input"
              >
                <option value="free">{t('common.free')}</option>
                <option value="pro">{t('common.pro')}</option>
              </select>
            </Field>

            <Field
              label={
                lang === 'km'
                  ? `កែប្រែ Credit ($1 = ${creditPerUsd} Credit)`
                  : `Adjust Credits ($1 = ${creditPerUsd} Credits)`
              }
            >
              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <select
                  data-testid="edit-user-credit-mode"
                  value={creditAction}
                  onChange={(e) =>
                    setCreditAction(e.target.value as 'none' | 'add' | 'deduct' | 'set')
                  }
                  className="input !w-auto text-xs sm:text-sm shrink-0"
                >
                  <option value="none">{lang === 'km' ? 'រក្សាទុកដដែល' : 'Keep Current'}</option>
                  <option value="add">{lang === 'km' ? '+ បន្ថែម' : '+ Add'}</option>
                  <option value="deduct">{lang === 'km' ? '- ដកចេញ' : '- Deduct'}</option>
                  <option value="set">{lang === 'km' ? '= កំណត់' : '= Set Exact'}</option>
                </select>
                <div className="relative flex-1 min-w-[90px]">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    disabled={creditAction === 'none'}
                    data-testid="edit-user-credit-amount"
                    aria-label={lang === 'km' ? 'ចំនួន Credit' : 'Credit Amount'}
                    value={creditValue}
                    onChange={(e) => handleModalCreditChange(e.target.value)}
                    className="input !pr-8 tabular-nums"
                  />
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">
                    CR
                  </span>
                </div>
                <div className="relative flex-1 min-w-[90px]">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                    $
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    disabled={creditAction === 'none'}
                    data-testid="edit-user-usd-amount"
                    aria-label={lang === 'km' ? 'ចំនួនទឹកប្រាក់ USD' : 'Money Amount (USD)'}
                    value={usdValue}
                    onChange={(e) => handleModalUsdChange(e.target.value)}
                    className="input !pl-6 tabular-nums"
                  />
                </div>
              </div>
              {creditAction !== 'none' && (
                <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  {preserveUsd
                    ? lang === 'km'
                      ? `ប្រាក់ USD នៅដដែល ($0.00 បន្ថែម) · តម្លៃស្មើ $${(numericCreditInput / Math.max(1, creditPerUsd)).toFixed(2)}`
                      : `USD balance unchanged ($0.00 added) · Value $${(numericCreditInput / Math.max(1, creditPerUsd)).toFixed(2)}`
                    : `= $${(numericCreditInput / Math.max(1, creditPerUsd)).toFixed(2)} USD (${numericCreditInput.toLocaleString()} Credit)`}
                </div>
              )}
              <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  data-testid="edit-user-preserve-usd"
                  disabled={creditAction === 'none'}
                  checked={preserveUsd}
                  onChange={(e) => setPreserveUsd(e.target.checked)}
                  className="rounded border-slate-300 text-amber-500 focus:ring-amber-500"
                />
                <Gift className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>
                  {lang === 'km'
                    ? 'ប្រូម៉ូសិន / VIP (រក្សាប្រាក់ USD នៅដដែល)'
                    : 'Promo / VIP Bonus (Keep USD unchanged)'}
                </span>
              </label>
            </Field>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {plan === 'pro' && (
                <Field label={lang === 'km' ? 'ថ្ងៃផុតកំណត់ Pro (ទំនេរ = គ្មាន)' : 'Pro Expiry Date (optional)'}>
                  <input
                    type="date"
                    data-testid="edit-user-expiry"
                    value={expiresDate}
                    onChange={(e) => setExpiresDate(e.target.value)}
                    className="input"
                  />
                </Field>
              )}
              <Field
                label={
                  lang === 'km'
                    ? 'កម្រិតប្រើប្រាស់ប្រចាំថ្ងៃ (0 = បិទមិនឱ្យប្រើ)'
                    : 'Daily Usage Cap (0 = Block, empty = Default)'
                }
              >
                <input
                  type="number"
                  min="0"
                  data-testid="edit-user-daily-cap"
                  value={dailyLimit}
                  onChange={(e) => setDailyLimit(e.target.value)}
                  placeholder={lang === 'km' ? '0 = បិទ ឬទំនេរ = តាមទូទៅ' : '0 = block, empty = default'}
                  className="input"
                />
              </Field>
              <Field
                label={
                  lang === 'km'
                    ? 'ថ្ងៃផុតកំណត់ Credit (ទំនេរ = តាមលំនាំដើម)'
                    : 'Credit Expiry Date (empty = Default)'
                }
              >
                <input
                  type="date"
                  data-testid="edit-user-credit-expiry"
                  value={creditExpiresDate}
                  onChange={(e) => setCreditExpiresDate(e.target.value)}
                  className="input"
                />
              </Field>
            </div>
          </>
        )}
        {error && <div className="text-sm text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-2">{error}</div>}
        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-outline flex-1">
            {t('common.cancel')}
          </button>
          <button type="submit" disabled={saving} className="btn-primary flex-1">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : t('common.save')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

const ADMIN_SUPABASE_SQL = `-- EDU Platform: LMS, Community, Admin Analytics, Pro Expiry & CMS SQL
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_role_check CHECK (role IN ('user', 'teacher', 'admin'));
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS pro_expires_at timestamptz;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS pro_daily_limit integer;

ALTER TABLE purchases ADD COLUMN IF NOT EXISTS billing_cycle text;
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS plan_months integer;
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS invoice_number text;
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE OR REPLACE FUNCTION public.is_teacher_or_admin()
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('teacher', 'admin'));
$$;

INSERT INTO ai_tools (name, slug, description, icon, category, is_pro, usage_limit_free, price, rating, reviews_count)
VALUES
  ('AI Voice Report Summarizer', 'ai-voice-report', 'Record or upload voice audio to transcribe and summarize into clean structured reports.', 'Mic', 'Audio', false, 10, 0, 4.9, 145),
  ('4x6 AI Photo Studio', 'photo-studio', 'Create 4x6 ID photos with AI background removal, outfits, eyeglasses, and print sheets.', 'Camera', 'Photo', false, 5, 0, 4.9, 290)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS edu_user_memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool_slug text NOT NULL,
  messages jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, tool_slug)
);
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'edu_user_memories' AND column_name = 'id' AND data_type = 'text'
  ) THEN
    ALTER TABLE public.edu_user_memories ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_edu_user_memories_user_tool ON edu_user_memories(user_id, tool_slug);
ALTER TABLE edu_user_memories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "edu_user_memories_select_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_select_own" ON edu_user_memories FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "edu_user_memories_insert_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_insert_own" ON edu_user_memories FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "edu_user_memories_update_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_update_own" ON edu_user_memories FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "edu_user_memories_delete_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_delete_own" ON edu_user_memories FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS edu_courses (
  id text PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  subject text NOT NULL,
  grade_level integer,
  level text NOT NULL DEFAULT 'Beginner' CHECK (level IN ('Beginner', 'Intermediate', 'Advanced')),
  title_en text NOT NULL,
  title_km text NOT NULL,
  description_en text NOT NULL DEFAULT '',
  description_km text NOT NULL DEFAULT '',
  cover_url text,
  teacher_id text NOT NULL,
  teacher_name text NOT NULL,
  is_premium boolean NOT NULL DEFAULT false,
  featured boolean NOT NULL DEFAULT false,
  rating numeric NOT NULL DEFAULT 5.0,
  enrolled_count integer NOT NULL DEFAULT 0,
  lessons jsonb NOT NULL DEFAULT '[]'::jsonb,
  quiz jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE edu_courses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "edu_courses_read" ON edu_courses;
CREATE POLICY "edu_courses_read" ON edu_courses FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "edu_courses_write_insert" ON edu_courses;
CREATE POLICY "edu_courses_write_insert" ON edu_courses FOR INSERT TO authenticated WITH CHECK (public.is_teacher_or_admin());
DROP POLICY IF EXISTS "edu_courses_write_update" ON edu_courses;
CREATE POLICY "edu_courses_write_update" ON edu_courses FOR UPDATE TO authenticated USING (public.is_admin() OR (public.is_teacher_or_admin() AND teacher_id = auth.uid()::text));
DROP POLICY IF EXISTS "edu_courses_write_delete" ON edu_courses;
CREATE POLICY "edu_courses_write_delete" ON edu_courses FOR DELETE TO authenticated USING (public.is_admin() OR (public.is_teacher_or_admin() AND teacher_id = auth.uid()::text));

CREATE TABLE IF NOT EXISTS edu_community_posts (
  id text PRIMARY KEY,
  author_id text NOT NULL,
  author_name text NOT NULL,
  author_role text NOT NULL DEFAULT 'user',
  type text NOT NULL DEFAULT 'question' CHECK (type IN ('question', 'knowledge', 'resource')),
  subject text NOT NULL DEFAULT 'general',
  title text NOT NULL,
  title_km text,
  content text NOT NULL,
  content_km text,
  likes jsonb NOT NULL DEFAULT '[]'::jsonb,
  saved_by jsonb NOT NULL DEFAULT '[]'::jsonb,
  comments jsonb NOT NULL DEFAULT '[]'::jsonb,
  reports_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE edu_community_posts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "edu_community_posts_read" ON edu_community_posts;
CREATE POLICY "edu_community_posts_read" ON edu_community_posts FOR SELECT TO anon, authenticated USING (status = 'active' OR public.is_admin() OR author_id = auth.uid()::text);
DROP POLICY IF EXISTS "edu_community_posts_insert" ON edu_community_posts;
CREATE POLICY "edu_community_posts_insert" ON edu_community_posts FOR INSERT TO authenticated WITH CHECK (auth.uid()::text = author_id OR public.is_admin());
DROP POLICY IF EXISTS "edu_community_posts_update" ON edu_community_posts;
CREATE POLICY "edu_community_posts_update" ON edu_community_posts FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "edu_community_posts_delete" ON edu_community_posts;
CREATE POLICY "edu_community_posts_delete" ON edu_community_posts FOR DELETE TO authenticated USING (public.is_admin() OR author_id = auth.uid()::text);

DROP POLICY IF EXISTS "usage_logs_admin_select" ON usage_logs;
CREATE POLICY "usage_logs_admin_select" ON usage_logs FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS "purchases_admin_select" ON purchases;
CREATE POLICY "purchases_admin_select" ON purchases FOR SELECT TO authenticated USING (public.is_admin());

CREATE TABLE IF NOT EXISTS edu_studio_templates (
  id text PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('portrait', 'outfit', 'hairstyle', 'glasses')),
  gender text NOT NULL DEFAULT 'unisex' CHECK (gender IN ('male', 'female', 'unisex')),
  label_en text NOT NULL,
  label_km text NOT NULL DEFAULT '',
  image_url text NOT NULL,
  description text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE edu_studio_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "edu_studio_templates_read" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_read" ON edu_studio_templates FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "edu_studio_templates_admin_insert" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_admin_insert" ON edu_studio_templates FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "edu_studio_templates_admin_update" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_admin_update" ON edu_studio_templates FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "edu_studio_templates_admin_delete" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_admin_delete" ON edu_studio_templates FOR DELETE TO authenticated USING (public.is_admin());

INSERT INTO storage.buckets (id, name, public)
VALUES ('studio-assets', 'studio-assets', true)
ON CONFLICT (id) DO UPDATE SET public = true;
DROP POLICY IF EXISTS "studio_assets_public_read" ON storage.objects;
CREATE POLICY "studio_assets_public_read" ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'studio-assets');
DROP POLICY IF EXISTS "studio_assets_admin_insert" ON storage.objects;
CREATE POLICY "studio_assets_admin_insert" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'studio-assets' AND public.is_admin());
DROP POLICY IF EXISTS "studio_assets_admin_delete" ON storage.objects;
CREATE POLICY "studio_assets_admin_delete" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'studio-assets' AND public.is_admin());

INSERT INTO site_content (section, key, value_en, value_km) VALUES
('banner', 'title', 'Learn with EDU. Grow Every Day.', 'រៀនជាមួយ EDU អភិវឌ្ឍជំនាញជារៀងរាល់ថ្ងៃ'),
('banner', 'subtitle', 'Smart AI Learning Platform for Students & Teachers', 'វេទិកាសិក្សា AI ដ៏ឆ្លាតវៃសម្រាប់សិស្ស និងគ្រូបង្រៀន'),
('footer', 'tagline', 'Smart AI education platform helping students study faster with bilingual tools, courses, and an interactive tutor.', 'វេទិកាអប់រំ AI ដ៏ឆ្លាតវៃ ជួយសិស្សរៀនលឿនជាងមុនជាមួយឧបករណ៍ វគ្គសិក្សា និងគ្រូជំនួយ AI ពីរភាសា។'),
('footer', 'rights', 'All rights reserved.', 'រក្សាសិទ្ធិគ្រប់យ៉ាង។'),
('footer', 'built', 'Built for Khmer & Global Learners', 'បង្កើតឡើងសម្រាប់អ្នកសិក្សាខ្មែរ និងសកល'),
('dashboard', 'welcome', 'Welcome back', 'សូមស្វាគមន៍ត្រឡប់មកវិញ'),
('dashboard', 'noticeTitle', 'New Study Sprint Open', 'ដំណឹងថ្មី៖ វគ្គត្រៀមប្រឡងជាមួយ AI បានបើកហើយ'),
('dashboard', 'noticeBody', 'Try AI Math Solver, Voice Report, or Grade 12 courses right from your dashboard.', 'សាកល្បងដោះស្រាយលំហាត់គណិត សង្ខេបសំឡេង ឬរៀនមេរៀនថ្នាក់ទី១២ ដោយផ្ទាល់ពីផ្ទាំងរបស់អ្នក។'),
('dashboard', 'upgradeBanner', 'Unlock unlimited AI', 'ដោះសោការប្រើប្រាស់ AI ឥតដែនកំណត់'),
('dashboard', 'upgradeDesc', 'Upgrade to Pro for unlimited usage, premium tools, and priority support.', 'អាន់គ្រេតទៅ Pro ដើម្បីប្រើឧបករណ៍ AI ពិសេសទាំងអស់ និងគាំទ្រអាទិភាព។'),
('invoice', 'qrUrl', 'https://ais-pre-zafk3wtbe5ddlzptioku3n-886495721821.asia-southeast1.run.app', 'https://ais-pre-zafk3wtbe5ddlzptioku3n-886495721821.asia-southeast1.run.app'),
('invoice', 'bankInfo', 'ABA Bank / KHQR · EDU Digital Account', 'ABA Bank / KHQR · គណនី EDU Digital'),
('invoice', 'supportContact', 'Khouvchvea123@gmail.com · +855 97 8114 331', 'Khouvchvea123@gmail.com · +855 97 8114 331'),
('invoice', 'terms', 'Instant digital activation upon payment. Valid through the expiry date stated.', 'បើកដំណើរការភ្លាមៗបន្ទាប់ពីបង់ប្រាក់ និងមានសុពលភាពដល់ថ្ងៃផុតកំណត់ខាងលើ។'),
('photo_studio', 'customTemplates', '[]', '[]')
ON CONFLICT (section, key) DO NOTHING;

-- High-traffic performance indexes & cached public stats
CREATE INDEX IF NOT EXISTS idx_profiles_created_at ON public.profiles (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_role_plan ON public.profiles (role, plan);
CREATE INDEX IF NOT EXISTS idx_ai_tools_created_at ON public.ai_tools (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resources_created_at ON public.resources (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_edu_courses_created_at ON public.edu_courses (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_logs_tool_created ON public.usage_logs (tool_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_purchases_completed_status ON public.purchases (status, amount) WHERE status = 'completed';

CREATE TABLE IF NOT EXISTS public.site_stats_cache (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  tools integer NOT NULL DEFAULT 0,
  resources integer NOT NULL DEFAULT 0,
  courses integer NOT NULL DEFAULT 0,
  lessons integer NOT NULL DEFAULT 0,
  students integer NOT NULL DEFAULT 0,
  purchases integer NOT NULL DEFAULT 0,
  revenue numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.site_stats_cache ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "site_stats_cache_public_read" ON public.site_stats_cache;
CREATE POLICY "site_stats_cache_public_read" ON public.site_stats_cache FOR SELECT TO anon, authenticated USING (true);

CREATE OR REPLACE FUNCTION public.get_site_stats()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cached_row public.site_stats_cache%ROWTYPE;
  v_tools integer;
  v_resources integer;
  v_courses integer;
  v_lessons integer;
  v_students integer;
  v_purchases integer;
  v_revenue numeric;
BEGIN
  SELECT * INTO cached_row FROM public.site_stats_cache WHERE id = 1;
  IF FOUND AND cached_row.updated_at > now() - interval '30 seconds' THEN
    RETURN jsonb_build_object(
      'tools', cached_row.tools,
      'resources', cached_row.resources,
      'courses', cached_row.courses,
      'lessons', cached_row.lessons,
      'students', cached_row.students,
      'purchases', cached_row.purchases,
      'revenue', cached_row.revenue,
      'cached_at', cached_row.updated_at
    );
  END IF;

  SELECT count(*)::integer INTO v_tools FROM public.ai_tools;
  SELECT count(*)::integer INTO v_resources FROM public.resources;
  SELECT
    count(*)::integer,
    coalesce(sum(CASE WHEN jsonb_typeof(lessons) = 'array' THEN jsonb_array_length(lessons) ELSE 0 END), 0)::integer
  INTO v_courses, v_lessons
  FROM public.edu_courses;
  SELECT count(*)::integer INTO v_students FROM public.profiles;
  SELECT count(*)::integer, coalesce(sum(amount), 0)
  INTO v_purchases, v_revenue
  FROM public.purchases WHERE status = 'completed';

  INSERT INTO public.site_stats_cache (id, tools, resources, courses, lessons, students, purchases, revenue, updated_at)
  VALUES (1, v_tools, v_resources, v_courses, v_lessons, v_students, v_purchases, v_revenue, now())
  ON CONFLICT (id) DO UPDATE SET
    tools = EXCLUDED.tools,
    resources = EXCLUDED.resources,
    courses = EXCLUDED.courses,
    lessons = EXCLUDED.lessons,
    students = EXCLUDED.students,
    purchases = EXCLUDED.purchases,
    revenue = EXCLUDED.revenue,
    updated_at = EXCLUDED.updated_at;

  RETURN jsonb_build_object(
    'tools', v_tools,
    'resources', v_resources,
    'courses', v_courses,
    'lessons', v_lessons,
    'students', v_students,
    'purchases', v_purchases,
    'revenue', v_revenue,
    'cached_at', now()
  );
END;
$$;

-- Profile Email Sync & Admin Email User Search RPC
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email text;
CREATE INDEX IF NOT EXISTS idx_profiles_email_lower ON public.profiles (lower(email));

UPDATE public.profiles p
SET email = lower(u.email)
FROM auth.users u
WHERE p.id = u.id
  AND u.email IS NOT NULL
  AND (p.email IS NULL OR btrim(p.email) = '');

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    lower(NEW.email),
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(EXCLUDED.email, public.profiles.email),
    full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
    avatar_url = COALESCE(NULLIF(EXCLUDED.avatar_url, ''), public.profiles.avatar_url);
  RETURN NEW;
END;
$$;

DROP FUNCTION IF EXISTS public.get_admin_users();
CREATE OR REPLACE FUNCTION public.get_admin_users()
RETURNS TABLE (
  id uuid,
  email text,
  full_name text,
  avatar_url text,
  plan text,
  role text,
  pro_expires_at timestamptz,
  pro_daily_limit integer,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied: admin only';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    COALESCE(NULLIF(lower(p.email), ''), lower(u.email)) AS email,
    p.full_name,
    p.avatar_url,
    p.plan,
    p.role,
    p.pro_expires_at,
    p.pro_daily_limit,
    p.created_at
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  ORDER BY p.created_at DESC;
END;
$$;`;
