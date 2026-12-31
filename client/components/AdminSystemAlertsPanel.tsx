import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCheck,
  CreditCard,
  Loader2,
  Mail,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';

export type SystemAlertCategory =
  | 'system_error'
  | 'security_alert'
  | 'new_user'
  | 'user_feedback'
  | 'user_activity'
  | 'payment';

export interface SystemAlertRow {
  id: string;
  category: SystemAlertCategory;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  userEmail?: string;
  userName?: string;
  source?: string;
  createdAt: string;
  read: boolean;
  telegramDelivered?: boolean;
}

export default function AdminSystemAlertsPanel({
  onOpenTelegramSettings,
}: {
  onOpenTelegramSettings?: () => void;
}) {
  const { session } = useAuth();
  const { lang } = useLang();
  const isKm = lang === 'km';

  const [alerts, setAlerts] = useState<SystemAlertRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [categoryFilter, setCategoryFilter] = useState<'all' | SystemAlertCategory>('all');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);

  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const loadAlerts = useCallback(
    async (silent = false) => {
      if (!session?.access_token) return;
      if (silent && inFlightRef.current) return;
      if (!silent) {
        abortRef.current?.abort();
        setLoading(true);
      }
      const controller = new AbortController();
      abortRef.current = controller;
      inFlightRef.current = true;
      try {
        const res = await fetch(
          `/api/admin/system-alerts?category=${encodeURIComponent(categoryFilter)}`,
          {
            headers: { Authorization: `Bearer ${session.access_token}` },
            signal: controller.signal,
          }
        );
        if (!res.ok || !mountedRef.current) return;
        const data = (await res.json()) as {
          alerts?: SystemAlertRow[];
          unreadCount?: number;
        };
        if (!mountedRef.current) return;
        if (Array.isArray(data.alerts)) setAlerts(data.alerts);
        if (typeof data.unreadCount === 'number') setUnreadCount(data.unreadCount);
      } catch {
        // Non-fatal polling / abort error
      } finally {
        if (abortRef.current === controller) {
          inFlightRef.current = false;
          if (!silent && mountedRef.current) setLoading(false);
        }
      }
    },
    [session?.access_token, categoryFilter]
  );

  useEffect(() => {
    void loadAlerts(false);
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadAlerts(true);
    }, 15_000);
    const handleVisibility = () => {
      if (!document.hidden) void loadAlerts(true);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      abortRef.current?.abort();
    };
  }, [loadAlerts]);

  async function handleMarkAllRead() {
    if (!session?.access_token) return;
    setBusyAction(true);
    try {
      const res = await fetch('/api/admin/system-alerts/read', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        setAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
        setUnreadCount(0);
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleClearAll() {
    if (!session?.access_token) return;
    setBusyAction(true);
    try {
      const res = await fetch('/api/admin/system-alerts/clear', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });
      if (res.ok) {
        setAlerts([]);
        setUnreadCount(0);
      }
    } finally {
      setBusyAction(false);
    }
  }

  const filterTabs: Array<{ key: 'all' | SystemAlertCategory; label: string }> = [
    { key: 'all', label: isKm ? 'ទាំងអស់' : 'All' },
    { key: 'security_alert', label: isKm ? 'សុវត្ថិភាព / Hack' : 'Security / Hack' },
    { key: 'system_error', label: isKm ? 'បញ្ហា System' : 'System Issues' },
    { key: 'new_user', label: isKm ? 'សមាជិកថ្មី / Email' : 'New Users / Email' },
    { key: 'user_feedback', label: isKm ? 'មតិ User' : 'User Feedback' },
    { key: 'payment', label: isKm ? 'ការទូទាត់' : 'Payments' },
  ];

  function renderCategoryIcon(cat: SystemAlertCategory) {
    if (cat === 'security_alert') {
      return (
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-rose-600/15 text-rose-600 dark:text-rose-400">
          <ShieldAlert className="h-4 w-4" />
        </span>
      );
    }
    if (cat === 'system_error') {
      return (
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-rose-500/15 text-rose-500">
          <AlertTriangle className="h-4 w-4" />
        </span>
      );
    }
    if (cat === 'new_user') {
      return (
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
          <UserPlus className="h-4 w-4" />
        </span>
      );
    }
    if (cat === 'user_feedback') {
      return (
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sky-500/15 text-[#229ED9]">
          <MessageSquare className="h-4 w-4" />
        </span>
      );
    }
    if (cat === 'payment') {
      return (
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-500/15 text-amber-500">
          <CreditCard className="h-4 w-4" />
        </span>
      );
    }
    return (
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-500/15 text-brand-500">
        <BellRing className="h-4 w-4" />
      </span>
    );
  }

  return (
    <div data-testid="admin-system-alerts-panel" className="card p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
            <BellRing className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                {isKm
                  ? 'ប្រព័ន្ធតាមដាន Alerts, Email និងបញ្ហាផ្សេងៗ'
                  : 'Live System, User Email & Feedback Alerts'}
              </h3>
              {unreadCount > 0 && (
                <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white tabular-nums">
                  {unreadCount}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isKm
                ? 'ចាប់យកតែសមាជិកចុះឈ្មោះថ្មី មតិពីអ្នកប្រើ បញ្ហា System និងការសាកល្បង Hack ដើម្បីផ្ញើទៅ Dashboard & Telegram Bot ភ្លាមៗ។'
                : 'Captures new user signups, contact feedback, system errors, and security/hack probes to Dashboard & Telegram.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenTelegramSettings && (
            <button
              type="button"
              onClick={onOpenTelegramSettings}
              className="btn-outline !py-1.5 !px-3 text-xs text-[#229ED9] border-[#229ED9]/40 hover:bg-[#229ED9]/10"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{isKm ? 'ដំឡើង Telegram Alert' : 'Configure Telegram'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadAlerts(false)}
            disabled={loading}
            className="btn-outline !py-1.5 !px-2.5 text-xs"
            aria-label="Refresh alerts"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={busyAction}
              className="btn-outline !py-1.5 !px-3 text-xs"
            >
              <CheckCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span>{isKm ? 'អានទាំងអស់' : 'Mark Read'}</span>
            </button>
          )}
          {alerts.length > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              disabled={busyAction}
              className="btn-outline !py-1.5 !px-2.5 text-xs text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
              aria-label="Clear alerts"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {filterTabs.map((ft) => (
          <button
            key={ft.key}
            type="button"
            onClick={() => setCategoryFilter(ft.key)}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              categoryFilter === ft.key
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {ft.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-6 text-center">
          <Loader2 className="mx-auto h-5 w-5 animate-spin text-brand-500" />
        </div>
      ) : alerts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          {isKm
            ? 'មិនទាន់មាន Alert ថ្មីនៅឡើយទេ — ពេលមានសមាជិកថ្មី មតិ User ឬបញ្ហា System វានឹងបង្ហាញនៅទីនេះដោយស្វ័យប្រវត្តិ។'
            : 'No alerts yet. New signups, user feedback, and system alerts appear here automatically.'}
        </div>
      ) : (
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-800">
          {alerts.map((al) => (
            <div
              key={al.id}
              className={`flex items-start gap-3 p-3 transition ${
                !al.read ? 'bg-brand-50/40 dark:bg-brand-950/20' : 'bg-white dark:bg-slate-900/40'
              }`}
            >
              {renderCategoryIcon(al.category)}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {al.title}
                    </span>
                    {al.userEmail && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-mono text-slate-700 dark:text-slate-200">
                        <Mail className="h-3 w-3 text-[#229ED9]" />
                        {al.userEmail}
                      </span>
                    )}
                    {al.userName && (
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        ({al.userName})
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {al.telegramDelivered ? (
                      <span className="rounded-md bg-[#229ED9]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#229ED9]">
                        Telegram ✓
                      </span>
                    ) : (
                      <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                        Dashboard
                      </span>
                    )}
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {new Date(al.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>
                {al.message && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed break-words">
                    {al.message}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
