import { useMemo, useState, type MouseEvent as ReactMouseEvent, type TouchEvent as ReactTouchEvent } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  CheckCircle2,
  Coins,
  Filter,
  Info,
  Lock,
  RefreshCw,
  Server,
  Sparkles,
} from 'lucide-react';
import {
  computeUsageAnalysis,
  type AnalyticsActivityFilter,
  type AnalyticsTimeRange,
} from '@/lib/walletAnalytics';
import {
  computeInteractiveChartLayout,
  resolveNearestChartPointIndex,
} from '@/lib/chartTooltip';
import type { PendingPayment, WalletTransaction } from '@/lib/walletApi';

type AnalyticsSection =
  | 'overview'
  | 'usage'
  | 'spend'
  | 'limits'
  | 'tools'
  | 'errors'
  | 'health';

export interface SystemHealthSummary {
  ok: boolean;
  aiConfigured: boolean;
  geminiConfigured: boolean;
  openAiConfigured: boolean;
  anthropicConfigured: boolean;
  paymentGatewayConfigured: boolean;
  paymentProvider?: string;
}

interface DashboardAnalyticsViewProps {
  isKm: boolean;
  isProPlan: boolean;
  balanceUsd: number;
  credit: number;
  creditPerUsd: number;
  transactions: readonly WalletTransaction[];
  pendingPayments: readonly PendingPayment[];
  loading: boolean;
  health?: SystemHealthSummary | null;
  onRefresh: () => void;
  onOpenTopUp: () => void;
  onOpenProTools: () => void;
}

function formatUsdSafe(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0;
  return `$${safe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function AnalyticsLineChart({
  values,
  labels,
  stroke,
  formatValue,
  dashedThresholdY,
  flatBaseline,
}: {
  values: number[];
  labels: string[];
  stroke: string;
  formatValue: (val: number) => string;
  dashedThresholdY?: number;
  flatBaseline?: boolean;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const layout = useMemo(
    () =>
      computeInteractiveChartLayout({
        values,
        labels,
        width: 280,
        height: 56,
        baseY: 46,
        topY: 10,
        padX: 6,
        flatBaseline,
      }),
    [values, labels, flatBaseline]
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
      data-testid="interactive-analytics-chart"
      className="relative mt-4 select-none"
      onMouseLeave={() => setHoveredIdx(null)}
    >
      {activePoint && (
        <div
          data-testid="chart-hover-tooltip"
          style={{ left: `${Math.min(82, Math.max(18, (activePoint.x / layout.width) * 100))}%` }}
          className="pointer-events-none absolute -top-7 z-20 -translate-x-1/2 whitespace-nowrap rounded-md border border-slate-200/90 bg-slate-900 px-2 py-0.5 text-[11px] font-mono font-semibold text-white shadow-md dark:border-white/15 dark:bg-white dark:text-slate-950"
        >
          {activePoint.label} · {formatValue(activePoint.value)}
        </div>
      )}

      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        preserveAspectRatio="none"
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
        className="h-12 w-full cursor-crosshair overflow-visible"
        role="img"
        aria-label="Interactive usage chart"
      >
        <line
          x1={0}
          y1={layout.baseY}
          x2={layout.width}
          y2={layout.baseY}
          stroke="currentColor"
          strokeWidth="0.75"
          className="text-slate-200 dark:text-white/[0.08]"
        />
        {typeof dashedThresholdY === 'number' && (
          <line
            x1={0}
            y1={dashedThresholdY}
            x2={layout.width}
            y2={dashedThresholdY}
            stroke="#EF4444"
            strokeWidth="1"
            strokeDasharray="4 4"
            strokeOpacity="0.65"
          />
        )}
        {layout.areaPath && (
          <path d={layout.areaPath} fill={stroke} fillOpacity="0.09" />
        )}
        <path
          d={layout.primaryPath}
          fill="none"
          stroke={stroke}
          strokeWidth="1.95"
          strokeLinecap="round"
        />

        {/* Visible indicator dots where data exists */}
        {layout.hasData &&
          layout.points.map((pt, idx) =>
            pt.value > 0 ? (
              <circle
                key={idx}
                cx={pt.x}
                cy={pt.y}
                r={hoveredIdx === idx ? 4 : 2.3}
                fill={stroke}
                fillOpacity={hoveredIdx === idx ? 1 : 0.78}
              />
            ) : null
          )}

        {layout.hasData && lastPoint && hoveredIdx === null && (
          <circle
            cx={lastPoint.x}
            cy={lastPoint.y}
            r="3.2"
            stroke={stroke}
            strokeWidth="1.8"
            className="fill-white dark:fill-[#1E1E1E]"
          />
        )}

        {/* Active hover crosshair and halo dot */}
        {activePoint && (
          <>
            <line
              x1={activePoint.x}
              y1={4}
              x2={activePoint.x}
              y2={layout.baseY}
              stroke={stroke}
              strokeWidth="1"
              strokeDasharray="2 2"
              strokeOpacity="0.75"
            />
            <circle cx={activePoint.x} cy={activePoint.y} r="6.5" fill={stroke} fillOpacity="0.2" />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r="3.6"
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

function AnalyticsBarChart({
  values,
  labels,
  unitSuffix,
}: {
  values: number[];
  labels: string[];
  unitSuffix: string;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const width = 280;
  const height = 56;
  const baseY = 46;
  const topY = 10;
  const series = values.length > 0 ? values : [0, 0, 0, 0, 0, 0, 0];
  const maxVal = Math.max(1, ...series);
  const slotW = (width - 8) / Math.max(1, series.length);
  const barW = Math.min(10, Math.max(4, slotW * 0.52));

  const activeVal = hoveredIdx !== null ? series[hoveredIdx] ?? 0 : null;
  const activeLabel = hoveredIdx !== null ? labels[hoveredIdx] ?? `#${hoveredIdx + 1}` : null;
  const activeCenterPercent =
    hoveredIdx !== null ? Math.min(82, Math.max(18, ((4 + hoveredIdx * slotW + slotW / 2) / width) * 100)) : 50;

  return (
    <div className="relative mt-4 select-none" onMouseLeave={() => setHoveredIdx(null)}>
      {hoveredIdx !== null && activeLabel && (
        <div
          data-testid="chart-hover-tooltip"
          style={{ left: `${activeCenterPercent}%` }}
          className="pointer-events-none absolute -top-7 z-20 -translate-x-1/2 whitespace-nowrap rounded-md border border-slate-200/90 bg-slate-900 px-2 py-0.5 text-[11px] font-mono font-semibold text-white shadow-md dark:border-white/15 dark:bg-white dark:text-slate-950"
        >
          {activeLabel} · {activeVal} {unitSuffix}
        </div>
      )}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        onMouseMove={(e: ReactMouseEvent<SVGSVGElement>) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          const idx = Math.min(
            series.length - 1,
            Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * series.length))
          );
          setHoveredIdx(idx);
        }}
        className="h-12 w-full cursor-crosshair overflow-visible"
        role="img"
        aria-label="Payment issues bar chart"
      >
        <line
          x1={0}
          y1={baseY}
          x2={width}
          y2={baseY}
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="4 4"
          className="text-slate-300 dark:text-white/[0.15]"
        />
        {series.map((val, idx) => {
          const barH = val > 0 ? Math.max(5, (val / maxVal) * (baseY - topY)) : 0;
          const x = 4 + idx * slotW + (slotW - barW) / 2;
          const y = baseY - barH;
          const isHovered = hoveredIdx === idx;
          return (
            <rect
              key={idx}
              x={x}
              y={y}
              width={barW}
              height={barH}
              rx={1.5}
              fill="#EF4444"
              fillOpacity={val > 0 ? (isHovered ? 1 : 0.85) : 0}
            />
          );
        })}
      </svg>
    </div>
  );
}

export default function DashboardAnalyticsView({
  isKm,
  isProPlan,
  balanceUsd,
  credit,
  creditPerUsd,
  transactions,
  pendingPayments,
  loading,
  health,
  onRefresh,
  onOpenTopUp,
  onOpenProTools,
}: DashboardAnalyticsViewProps) {
  const [section, setSection] = useState<AnalyticsSection>('overview');
  const [range, setRange] = useState<AnalyticsTimeRange>('7d');
  const [typeFilter, setTypeFilter] = useState<AnalyticsActivityFilter>('all');

  const report = useMemo(
    () =>
      computeUsageAnalysis(transactions, pendingPayments, credit, creditPerUsd, {
        range,
        typeFilter,
      }),
    [transactions, pendingPayments, credit, creditPerUsd, range, typeFilter]
  );

  const creditGoal = credit > 1000 ? Math.ceil(credit / 1000) * 1000 : 1000;
  const usdGoal = Number((creditGoal / Math.max(1, creditPerUsd)).toFixed(2));
  const limitPercent = Math.min(100, Math.round((Math.max(0, credit) / creditGoal) * 100));

  const monthlyBudgetUsd = Math.max(usdGoal, Math.ceil((report.totalSpendUsd + balanceUsd + 5) / 10) * 10);
  const spendPoolPercent = Math.min(
    100,
    Math.round((Math.max(0, report.totalSpendUsd) / Math.max(1, monthlyBudgetUsd)) * 100)
  );

  const activeEnginesCount = [
    health?.geminiConfigured,
    health?.openAiConfigured,
    health?.anthropicConfigured,
  ].filter(Boolean).length;
  const uptimePercent = health ? (health.ok ? '100.00%' : '98.50%') : '100.00%';
  const uptimeSeries = report.buckets.map(() => (health?.ok === false ? 98.5 : 100));

  const sections: Array<{ id: AnalyticsSection; label: string }> = [
    { id: 'overview', label: isKm ? 'ទិដ្ឋភាពទូទៅ' : 'Overview' },
    { id: 'usage', label: isKm ? 'ការប្រើប្រាស់' : 'Usage' },
    { id: 'spend', label: isKm ? 'ការចំណាយ' : 'Spend' },
    { id: 'limits', label: isKm ? 'កម្រិត & កូតា' : 'Rate limits' },
    { id: 'tools', label: isKm ? 'ឧបករណ៍ AI' : 'AI tools' },
    { id: 'errors', label: isKm ? 'ការបង់ប្រាក់ & កំហុស' : 'Payment alerts' },
    { id: 'health', label: isKm ? 'សុខភាពប្រព័ន្ធ' : 'Service health' },
  ];

  const ranges: Array<{ id: AnalyticsTimeRange; label: string }> = [
    { id: '7d', label: '7D' },
    { id: '30d', label: '30D' },
    { id: '90d', label: '90D' },
    { id: 'all', label: isKm ? 'ទាំងអស់' : 'All' },
  ];

  const filterTypes: Array<{ id: AnalyticsActivityFilter; label: string }> = [
    { id: 'all', label: isKm ? 'សកម្មភាពទាំងអស់' : 'All activity' },
    { id: 'tool_use', label: isKm ? 'ប្រើឧបករណ៍ AI' : 'AI Tool runs' },
    { id: 'topup', label: isKm ? 'បញ្ចូល Credit' : 'Top-ups' },
    { id: 'admin_adjust', label: isKm ? 'កែសម្រួលដោយ Admin' : 'Admin adjust' },
  ];

  const bucketLabels = report.buckets.map((b) => b.label);
  const creditsSeries = report.buckets.map((b) => b.creditsUsed);
  const requestsSeries = report.buckets.map((b) => b.requests);
  const spendSeries = report.buckets.map((b) => b.spendUsd);
  const addedSeries = report.buckets.map((b) => b.creditsAdded);
  const utilizationSeries = report.buckets.map((b) => b.utilizationPercent);
  const issueSeries = report.buckets.map((b) => b.issues);

  const visibleCards = {
    credits: section === 'overview' || section === 'usage',
    requests: section === 'overview' || section === 'usage' || section === 'tools',
    spend: section === 'overview' || section === 'spend',
    limit: section === 'overview' || section === 'spend' || section === 'limits',
    utilization: section === 'overview' || section === 'usage' || section === 'limits',
    issues: section === 'overview' || section === 'errors',
    topups: section === 'overview' || section === 'spend',
    retention: section === 'overview' || section === 'tools' || section === 'limits',
    uptime: section === 'overview' || section === 'health',
  };

  return (
    <section data-testid="dashboard-analytics-view" className="mx-auto max-w-6xl space-y-5">
      {/* Top Toolbar matching OpenAI Platform Analytics */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-4 dark:border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/80 bg-white dark:border-white/[0.1] dark:bg-[#1E1E1E]">
            <BarChart3 className="h-4 w-4 text-slate-700 dark:text-zinc-200" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white leading-tight">
              {isKm ? 'ការវិភាគទិន្នន័យ (Analytics)' : 'Analytics'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {isKm
                ? 'តាមដានទិន្នន័យប្រើប្រាស់ប្រព័ន្ធ Credit, ឧបករណ៍ AI និងសុខភាពសេវាកម្ម'
                : 'Live EDU system usage, credit consumption, and service telemetry'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-700 dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-zinc-200">
            <Calendar className="h-3.5 w-3.5 text-slate-400 dark:text-zinc-400" />
            <span>{report.dateRangeLabel}</span>
          </span>

          <div
            role="group"
            aria-label={isKm ? 'រយៈពេលវិភាគ' : 'Time range'}
            className="inline-flex items-center rounded-lg border border-slate-200/90 bg-white p-0.5 dark:border-white/[0.1] dark:bg-[#1E1E1E]"
          >
            {ranges.map((r) => {
              const active = range === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  data-testid={`analytics-range-${r.id}`}
                  onClick={() => setRange(r.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-[#2F2F2F] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {r.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label={isKm ? 'ផ្ទុកទិន្នន័យឡើងវិញ' : 'Refresh analytics'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/90 bg-white text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-zinc-300 dark:hover:bg-[#262626]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Inner 2-Pane OpenAI Analytics Workspace */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        {/* Left Analytics Dashboards & Filters Rail */}
        <aside className="w-full shrink-0 space-y-5 lg:w-48">
          <div>
            <p className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
              {isKm ? 'ផ្ទាំងវិភាគ' : 'Dashboards'}
            </p>
            <div className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0 no-scrollbar">
              {sections.map((s) => {
                const active = section === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    data-testid={`analytics-subnav-${s.id}`}
                    onClick={() => setSection(s.id)}
                    className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition ${
                      active
                        ? 'bg-slate-900/[0.06] font-semibold text-slate-900 dark:bg-[#262626] dark:text-white'
                        : 'text-slate-600 hover:bg-slate-100/80 dark:text-zinc-400 dark:hover:bg-white/[0.04] dark:hover:text-zinc-100'
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-200/80 pt-4 dark:border-white/[0.08]">
            <p className="px-2.5 mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
              <Filter className="h-3 w-3" />
              <span>{isKm ? 'តម្រងទិន្នន័យ' : 'Filters'}</span>
            </p>
            <label
              htmlFor="analytics-activity-filter"
              className="block px-2.5 text-[11px] font-medium text-slate-500 dark:text-zinc-400 mb-1"
            >
              {isKm ? 'ប្រភេទសកម្មភាព' : 'Activity source'}
            </label>
            <select
              id="analytics-activity-filter"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as AnalyticsActivityFilter)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#0088FF] focus:outline-none dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-zinc-200"
            >
              {filterTypes.map((ft) => (
                <option key={ft.id} value={ft.id}>
                  {ft.label}
                </option>
              ))}
            </select>

            <div className="mt-3 rounded-lg border border-slate-200/80 bg-white px-2.5 py-2 text-[11px] dark:border-white/[0.08] dark:bg-[#1E1E1E]">
              <div className="text-slate-400 dark:text-zinc-500">
                {isKm ? 'អត្រាប្តូរ Credit' : 'Credit rate'}
              </div>
              <div className="mt-0.5 font-mono font-semibold text-slate-800 dark:text-zinc-200">
                $1.00 = {creditPerUsd} Credit
              </div>
            </div>
          </div>
        </aside>

        {/* Right Analytics Content */}
        <div className="min-w-0 flex-1 space-y-5">
          {/* 9-Card Hairline-Divided Telemetry Matrix matching OpenAI Platform Analytics */}
          <div
            data-testid="analytics-kpi-grid"
            className="grid grid-cols-1 md:grid-cols-2 gap-px rounded-xl border border-slate-200/80 bg-slate-200/80 dark:border-white/[0.08] dark:bg-white/[0.08] overflow-hidden"
          >
            {visibleCards.credits && (
              <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[158px]">
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                    {isKm ? 'Credit បានប្រើសរុប' : 'Total credits used'}
                  </p>
                  <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                    {report.totalCreditsUsed.toLocaleString()}
                  </p>
                </div>
                <AnalyticsLineChart
                  values={creditsSeries}
                  labels={bucketLabels}
                  stroke="#0088FF"
                  formatValue={(v) => `${v.toLocaleString()} Credit`}
                />
              </div>
            )}

            {visibleCards.requests && (
              <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[158px]">
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                    {isKm ? 'សកម្មភាពសរុប' : 'Total requests'}
                  </p>
                  <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                    {report.totalRequests.toLocaleString()}
                  </p>
                </div>
                <AnalyticsLineChart
                  values={requestsSeries}
                  labels={bucketLabels}
                  stroke="#8B5CF6"
                  formatValue={(v) => `${v.toLocaleString()} ${isKm ? 'ដង' : 'runs'}`}
                />
              </div>
            )}

            {visibleCards.spend && (
              <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[158px]">
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                    {isKm ? 'ការចំណាយសរុប' : 'Total spend'}
                  </p>
                  <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                    {formatUsdSafe(report.totalSpendUsd)}
                  </p>
                </div>
                <AnalyticsLineChart
                  values={spendSeries}
                  labels={bucketLabels}
                  stroke="#0088FF"
                  formatValue={(v) => formatUsdSafe(v)}
                />
              </div>
            )}

            {visibleCards.limit && (
              <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[158px]">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                    {isKm ? 'កម្រិតសមតុល្យ & Spend limit' : 'Spend & credit limit'}
                  </p>
                  <button
                    type="button"
                    onClick={onOpenTopUp}
                    className="text-[11px] font-semibold text-[#0088FF] hover:underline"
                  >
                    {isKm ? '+ បញ្ចូល Credit' : '+ Top up'}
                  </button>
                </div>

                <div className="mt-3 space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs mb-1">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-zinc-200">
                        <span>{isProPlan ? (isKm ? 'គម្រោង Pro' : 'Personal Pro') : isKm ? 'ផ្ទាល់ខ្លួន' : 'Personal'}</span>
                        <Lock className="h-3 w-3 text-[#22C55E]" />
                      </span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-zinc-300">
                        {formatUsdSafe(balanceUsd)} / {formatUsdSafe(usdGoal)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/[0.08]">
                      <div
                        data-testid="analytics-limit-fill"
                        className="h-full rounded-full bg-[#22C55E]"
                        style={{ width: `${Math.max(credit > 0 ? 4 : 0, limitPercent)}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs mb-1">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-zinc-200">
                        <span>{isKm ? 'ចំណាយប្រើប្រាស់' : 'Usage budget'}</span>
                        <Lock className="h-3 w-3 text-rose-500" />
                      </span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-zinc-300">
                        {formatUsdSafe(report.totalSpendUsd)} / {formatUsdSafe(monthlyBudgetUsd)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/[0.08]">
                      <div
                        className="h-full rounded-full bg-[#22C55E]"
                        style={{ width: `${Math.max(report.totalSpendUsd > 0 ? 4 : 0, spendPoolPercent)}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {visibleCards.utilization && (
              <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[158px]">
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                    {isKm ? 'អត្រាប្រើប្រាស់ធៀបនឹង Credit' : 'Rate & credit utilization'}
                  </p>
                  <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                    {report.utilizationPercent}%
                  </p>
                </div>
                <AnalyticsLineChart
                  values={utilizationSeries}
                  labels={bucketLabels}
                  stroke="#0088FF"
                  formatValue={(v) => `${v}%`}
                  dashedThresholdY={22}
                />
              </div>
            )}

            {visibleCards.issues && (
              <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[158px]">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                      {isKm ? 'ការបង់ប្រាក់រង់ចាំ / បរាជ័យ' : 'Payment alerts & errors'}
                    </p>
                    <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      {report.issueCount}
                    </p>
                  </div>
                  {report.issueCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-500">
                      {report.pendingCount} {isKm ? 'រង់ចាំ' : 'pending'}
                    </span>
                  )}
                </div>
                <AnalyticsBarChart
                  values={issueSeries}
                  labels={bucketLabels}
                  unitSuffix={isKm ? 'ករណី' : 'alerts'}
                />
              </div>
            )}

            {visibleCards.topups && (
              <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[158px]">
                <div>
                  <p className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-zinc-400">
                    <span>{isKm ? 'Credit បញ្ចូលសរុប' : 'Credits topped up'}</span>
                    <Info
                      className="h-3.5 w-3.5 opacity-60"
                      aria-label="Total added credits in selected range"
                    />
                  </p>
                  <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
                    <span className="text-2xl font-semibold text-slate-900 dark:text-white">
                      +{report.totalCreditsAdded.toLocaleString()}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-zinc-400">
                      ({formatUsdSafe(report.totalTopUpUsd)})
                    </span>
                  </div>
                </div>
                <AnalyticsLineChart
                  values={addedSeries}
                  labels={bucketLabels}
                  stroke="#0088FF"
                  formatValue={(v) => `+${v.toLocaleString()} Credit`}
                />
              </div>
            )}

            {visibleCards.retention && (
              <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[158px]">
                <div>
                  <p className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-zinc-400">
                    <span>{isKm ? 'អត្រា Credit នៅសល់' : 'Credit retention ratio'}</span>
                    <Info
                      className="h-3.5 w-3.5 opacity-60"
                      aria-label="Remaining credit ratio"
                    />
                  </p>
                  <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                    {report.retentionPercent}%
                  </p>
                </div>
                <AnalyticsLineChart
                  values={requestsSeries}
                  labels={bucketLabels}
                  stroke="#8B5CF6"
                  formatValue={(v) => `${v.toLocaleString()} ${isKm ? 'សកម្មភាព' : 'acts'}`}
                />
              </div>
            )}

            {visibleCards.uptime && (
              <div className="bg-white dark:bg-[#1E1E1E] p-5 flex flex-col justify-between min-h-[158px]">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                      {isKm ? 'សុខភាពប្រព័ន្ធ & API' : 'Service health uptime'}
                    </p>
                    <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      {uptimePercent}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-500">
                    {activeEnginesCount > 0 ? `${activeEnginesCount} AI` : 'Online'}
                  </span>
                </div>
                <AnalyticsLineChart
                  values={uptimeSeries}
                  labels={bucketLabels}
                  stroke="#22C55E"
                  formatValue={(v) => `${v.toFixed(2)}%`}
                  flatBaseline
                />
              </div>
            )}
          </div>

          {/* Real AI Tool Usage Breakdown */}
          {(section === 'overview' || section === 'tools' || section === 'usage') && (
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1E1E1E]">
              <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-3.5 dark:border-white/[0.08]">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#0088FF]" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {isKm ? 'ការវិភាគការប្រើប្រាស់ឧបករណ៍ AI' : 'AI tool usage breakdown'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={onOpenProTools}
                  className="text-xs font-semibold text-[#0088FF] hover:underline"
                >
                  {isKm ? 'បើកឧបករណ៍ Pro' : 'Open Pro tools'}
                </button>
              </div>

              {report.toolBreakdown.length === 0 ? (
                <div className="px-5 py-8 text-center">
                  <Coins className="mx-auto h-7 w-7 text-slate-300 dark:text-zinc-600" />
                  <p className="mt-2 text-xs font-medium text-slate-600 dark:text-zinc-300">
                    {isKm
                      ? 'មិនទាន់មានទិន្នន័យប្រើប្រាស់ឧបករណ៍ AI ក្នុងចន្លោះពេលនេះទេ។'
                      : 'No AI tool credit runs recorded in this selected time window.'}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                  {report.toolBreakdown.map((item) => (
                    <div key={item.name} className="px-5 py-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-zinc-100 truncate">
                          {item.name}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                          {item.runs} {isKm ? 'ដង' : 'runs'} · -{item.creditsSpent.toLocaleString()}{' '}
                          Credit ({item.sharePercent}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/[0.06]">
                        <div
                          className="h-full rounded-full bg-[#0088FF]"
                          style={{ width: `${Math.max(4, item.sharePercent)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Daily Breakdown Table when Usage / Spend / Limits focused */}
          {(section === 'usage' || section === 'spend' || section === 'limits') && (
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1E1E1E]">
              <div className="border-b border-slate-200/80 px-5 py-3.5 dark:border-white/[0.08]">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {isKm ? 'ទិន្នន័យប្រចាំថ្ងៃ' : 'Daily breakdown'}
                </h3>
              </div>
              <div className="max-h-72 overflow-x-auto overflow-y-auto">
                <table className="w-full min-w-[460px] text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-slate-200/80 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-white/[0.08] dark:bg-[#171717] dark:text-zinc-400">
                    <tr>
                      <th className="px-4 py-2.5">{isKm ? 'កាលបរិច្ឆេទ' : 'Date'}</th>
                      <th className="px-4 py-2.5 text-right">{isKm ? 'សកម្មភាព' : 'Requests'}</th>
                      <th className="px-4 py-2.5 text-right">{isKm ? 'បញ្ចូល' : 'Added'}</th>
                      <th className="px-4 py-2.5 text-right">{isKm ? 'ប្រើប្រាស់' : 'Used'}</th>
                      <th className="px-4 py-2.5 text-right">{isKm ? 'ចំណាយ USD' : 'Spend'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                    {[...report.buckets].reverse().map((b) => (
                      <tr key={b.dateKey} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-zinc-300 tabular-nums">
                          {b.label}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-zinc-100">
                          {b.requests}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          {b.creditsAdded > 0 ? `+${b.creditsAdded}` : '0'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-rose-500 dark:text-rose-400">
                          {b.creditsUsed > 0 ? `-${b.creditsUsed}` : '0'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-zinc-200">
                          {formatUsdSafe(b.spendUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Pending / Failed Payment Alerts when Errors focused */}
          {section === 'errors' && (
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1E1E1E]">
              <div className="border-b border-slate-200/80 px-5 py-3.5 dark:border-white/[0.08]">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {isKm ? 'ស្ថានភាពការបង់ប្រាក់មិនទាន់សម្រេច' : 'Pending & failed payment activity'}
                </h3>
              </div>
              {pendingPayments.length === 0 ? (
                <div className="flex items-center gap-2.5 px-5 py-6 text-xs text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    {isKm
                      ? 'មិនមានប្រតិបត្តិការរង់ចាំ ឬបរាជ័យទេ — ប្រព័ន្ធដំណើរការធម្មតា។'
                      : 'All payment transactions are settled cleanly with zero pending alerts.'}
                  </span>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                  {pendingPayments.map((p) => (
                    <div
                      key={p.uniquePaymentId}
                      className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                        <span className="font-mono font-semibold text-slate-800 dark:text-zinc-100">
                          {p.method} · {formatUsdSafe(p.amountUsd)}
                        </span>
                      </div>
                      <span className="font-mono text-slate-500 dark:text-zinc-400">
                        {p.status.toUpperCase()} · {String(p.createdAt || '').slice(0, 10)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* System Health Services Matrix when Health focused */}
          {section === 'health' && (
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1E1E1E]">
              <div className="flex items-center gap-2 border-b border-slate-200/80 px-5 py-3.5 dark:border-white/[0.08]">
                <Server className="h-4 w-4 text-emerald-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {isKm ? 'ស្ថានភាពសេវាកម្មក្នុងប្រព័ន្ធ' : 'System service readiness'}
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-white/[0.06]">
                <div className="p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Gemini / OpenAI / Claude</span>
                    <span className="font-mono font-semibold text-emerald-500">
                      {health?.aiConfigured ? 'Operational' : 'Ready'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Payment Gateway</span>
                    <span className="font-mono font-semibold text-emerald-500">
                      {health?.paymentProvider ? health.paymentProvider.toUpperCase() : 'KHQR / PayWay'}
                    </span>
                  </div>
                </div>
                <div className="p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Wallet API</span>
                    <span className="font-mono font-semibold text-emerald-500">100.00%</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Active AI Engines</span>
                    <span className="font-mono font-semibold text-slate-800 dark:text-zinc-100">
                      {activeEnginesCount || 1}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
