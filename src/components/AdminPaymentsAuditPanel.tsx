import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  Coins,
  DollarSign,
  Loader2,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { formatTemplate, getDashboardDict } from '@/lib/dashboardI18n';
import {
  fetchAdminPayments,
  markAdminAlertsReadApi,
  type AdminAlertRow,
  type AdminPaymentsResponse,
} from '@/lib/walletApi';
import BankReceivingCard from '@/components/BankReceivingCard';

function useAdminPaymentsData() {
  const { session } = useAuth();
  const [data, setData] = useState<AdminPaymentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminPayments({
        accessToken: session.access_token,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load payment audit data.');
    } finally {
      setLoading(false);
    }
  }, [session?.access_token]);

  useEffect(() => {
    load();
  }, [load]);

  const markAllRead = useCallback(async () => {
    if (!session?.access_token) return;
    try {
      await markAdminAlertsReadApi({ accessToken: session.access_token });
      setData((prev) =>
        prev
          ? {
              ...prev,
              alerts: prev.alerts.map((a) => ({ ...a, isRead: true })),
              summary: { ...prev.summary, unreadAlertsCount: 0 },
            }
          : prev
      );
    } catch {
      // Keep UI responsive without throwing
    }
  }, [session?.access_token]);

  return { data, loading, error, reload: load, markAllRead };
}

function alertBadgeMeta(type: AdminAlertRow['type'], dict: ReturnType<typeof getDashboardDict>) {
  if (type === 'payment_success') {
    return {
      label: dict.admin.alertSuccess,
      className: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      icon: CheckCircle2,
    };
  }
  if (type === 'webhook_duplicate') {
    return {
      label: dict.admin.alertDuplicate,
      className: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
      icon: ShieldAlert,
    };
  }
  return {
    label: dict.admin.alertFailed,
    className: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
    icon: XCircle,
  };
}

export function AdminPaymentAlertsBell({ onOpenAudit }: { onOpenAudit?: () => void }) {
  const { lang } = useLang();
  const dict = getDashboardDict(lang);
  const { data, reload, markAllRead } = useAdminPaymentsData();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const unreadCount = data?.summary.unreadAlertsCount ?? 0;
  const alerts = data?.alerts ?? [];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          reload();
        }}
        aria-expanded={open}
        aria-label={dict.admin.alertsTitle}
        className="btn-outline relative !py-2 !px-3 text-xs"
      >
        <Bell className="h-4 w-4 text-amber-500" />
        <span className="hidden sm:inline">{dict.admin.alertsTitle}</span>
        {unreadCount > 0 && (
          <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label={dict.admin.alertsTitle}
          className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111A2E] sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                {dict.admin.alertsTitle}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {formatTemplate(dict.admin.unreadCount, { count: unreadCount })}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  {dict.admin.markAllRead}
                </button>
              )}
            </div>
          </div>

          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/70">
            {alerts.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {dict.admin.noAlerts}
              </p>
            ) : (
              alerts.slice(0, 15).map((alert) => {
                const meta = alertBadgeMeta(alert.type, dict);
                const Icon = meta.icon;
                return (
                  <div
                    key={alert.id}
                    className={`px-4 py-3 text-xs ${
                      alert.isRead ? 'opacity-75' : 'bg-sky-50/40 dark:bg-[#0088FF]/5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${meta.className}`}
                      >
                        <Icon className="h-3 w-3" />
                        {meta.label}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {alert.createdAt.replace('T', ' ').slice(0, 16)}
                      </span>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-700 dark:text-slate-200">
                      {alert.message}
                    </p>
                  </div>
                );
              })
            )}
          </div>

          {onOpenAudit && (
            <div className="border-t border-slate-200 p-2.5 text-center dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  onOpenAudit();
                  setOpen(false);
                }}
                className="w-full rounded-xl bg-[#0088FF] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#0286F9]"
              >
                {dict.admin.auditTitle}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AdminPaymentsAuditPanel() {
  const { lang } = useLang();
  const dict = getDashboardDict(lang);
  const { data, loading, error, reload, markAllRead } = useAdminPaymentsData();

  const summary = data?.summary;
  const payments = data?.payments ?? [];

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111A2E]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
            {dict.admin.auditTitle}
          </h2>
          {summary && (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {formatTemplate(dict.admin.unreadCount, { count: summary.unreadAlertsCount })}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {summary && summary.unreadAlertsCount > 0 && (
            <button
              type="button"
              onClick={markAllRead}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {dict.admin.markAllRead}
            </button>
          )}
          <button
            type="button"
            onClick={reload}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {dict.admin.refresh}
          </button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{dict.admin.statRevenue}</span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
            ${(summary?.totalRevenueUsd ?? 0).toFixed(2)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{dict.admin.statCreditsIssued}</span>
            <Coins className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-1 text-xl font-extrabold text-amber-600 dark:text-amber-300">
            {(summary?.totalCreditsIssued ?? 0).toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{dict.admin.statPending}</span>
            <Clock className="h-4 w-4 text-[#0088FF]" />
          </div>
          <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
            {summary?.pendingCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B1220]">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{dict.admin.statDuplicates}</span>
            <AlertTriangle className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
            {summary?.duplicateBlockedCount ?? 0}
          </p>
        </div>
      </div>

      {/* Editable Bank & Account Receiving Info */}
      <div className="mt-4">
        <BankReceivingCard canEdit defaultEditing />
      </div>

      {error && (
        <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-50 p-3 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Payments Audit Table */}
      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        {loading && !data ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-[#0088FF]" />
          </div>
        ) : payments.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {dict.admin.noPayments}
          </p>
        ) : (
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-800 dark:bg-[#0B1220] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">{dict.admin.colPaymentId}</th>
                <th className="px-4 py-3">{dict.admin.colUser}</th>
                <th className="px-4 py-3 text-right">{dict.admin.colAmount}</th>
                <th className="px-4 py-3 text-right">{dict.admin.colCredits}</th>
                <th className="px-4 py-3">{dict.admin.colMethod}</th>
                <th className="px-4 py-3">{dict.admin.colStatus}</th>
                <th className="px-4 py-3">{dict.admin.colTime}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {payments.map((payment) => {
                const statusBadge =
                  payment.webhookStatus === 'duplicate_blocked'
                    ? {
                        text: dict.admin.alertDuplicate,
                        cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
                      }
                    : payment.status === 'paid'
                      ? {
                          text: dict.admin.statusPaid,
                          cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
                        }
                      : payment.status === 'failed'
                        ? {
                            text: dict.admin.statusFailed,
                            cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
                          }
                        : {
                            text: dict.admin.statusPending,
                            cls: 'bg-sky-500/15 text-[#0088FF]',
                          };

                return (
                  <tr key={payment.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-700 dark:text-slate-200">
                      {payment.uniquePaymentId}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {payment.userName}
                      </p>
                      {payment.userEmail && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {payment.userEmail}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900 dark:text-white">
                      ${payment.amountUsd.toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-amber-600 dark:text-amber-300">
                      {payment.status === 'paid' ? `+${payment.credits.toLocaleString()}` : '0'}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-300">
                      {payment.method}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-bold ${statusBadge.cls}`}
                      >
                        {statusBadge.text}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500 dark:text-slate-400">
                      {payment.createdAt.replace('T', ' ').slice(0, 19)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
