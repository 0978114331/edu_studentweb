import type { WalletTransaction } from '@/lib/walletApi';

export interface WalletChartPoint {
  id: string;
  dateLabel: string;
  added: number;
  spent: number;
  net: number;
  runningNet: number;
}

export interface WalletAnalyticsSummary {
  totalAddedCredits: number;
  totalSpentCredits: number;
  remainingPercent: number;
  spentPercent: number;
  points: WalletChartPoint[];
  dateRangeLabel: string | null;
}

export function computeWalletAnalytics(
  transactions: readonly WalletTransaction[],
  currentCredit: number
): WalletAnalyticsSummary {
  let totalAddedCredits = 0;
  let totalSpentCredits = 0;

  // Transactions usually arrive newest-first from API; sort ascending by createdAt for timeline charts
  const ordered = [...transactions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  let running = 0;
  const points: WalletChartPoint[] = ordered.slice(-12).map((tx) => {
    const added = tx.creditDelta > 0 ? tx.creditDelta : 0;
    const spent = tx.creditDelta < 0 ? Math.abs(tx.creditDelta) : 0;
    running += tx.creditDelta;
    return {
      id: tx.id,
      dateLabel: tx.createdAt.slice(5, 10),
      added,
      spent,
      net: tx.creditDelta,
      runningNet: running,
    };
  });

  for (const tx of ordered) {
    if (tx.creditDelta > 0) {
      totalAddedCredits += tx.creditDelta;
    } else if (tx.creditDelta < 0) {
      totalSpentCredits += Math.abs(tx.creditDelta);
    }
  }

  const safeCredit = Math.max(0, Number.isFinite(currentCredit) ? currentCredit : 0);
  const totalPool = Math.max(safeCredit + totalSpentCredits, totalAddedCredits, safeCredit);

  const remainingPercent =
    totalPool > 0 ? Math.min(100, Math.max(0, Math.round((safeCredit / totalPool) * 100))) : 0;
  const spentPercent =
    totalPool > 0 ? Math.min(100, Math.max(0, Math.round((totalSpentCredits / totalPool) * 100))) : 0;

  const firstDate = ordered[0]?.createdAt?.slice(0, 10) ?? null;
  const lastDate = ordered[ordered.length - 1]?.createdAt?.slice(0, 10) ?? null;
  const dateRangeLabel =
    firstDate && lastDate
      ? firstDate === lastDate
        ? firstDate
        : `${firstDate} – ${lastDate}`
      : null;

  return {
    totalAddedCredits,
    totalSpentCredits,
    remainingPercent,
    spentPercent,
    points,
    dateRangeLabel,
  };
}

export type AnalyticsTimeRange = '7d' | '30d' | '90d' | 'all';
export type AnalyticsActivityFilter = 'all' | 'tool_use' | 'topup' | 'admin_adjust';

export interface DailyAnalyticsBucket {
  dateKey: string;
  label: string;
  creditsUsed: number;
  creditsAdded: number;
  requests: number;
  spendUsd: number;
  issues: number;
  utilizationPercent: number;
}

export interface ToolUsageStat {
  name: string;
  runs: number;
  creditsSpent: number;
  sharePercent: number;
}

export interface UsageAnalysisReport {
  totalRequests: number;
  totalCreditsUsed: number;
  totalCreditsAdded: number;
  totalSpendUsd: number;
  totalTopUpUsd: number;
  issueCount: number;
  pendingCount: number;
  failedCount: number;
  utilizationPercent: number;
  retentionPercent: number;
  dateRangeLabel: string;
  buckets: DailyAnalyticsBucket[];
  toolBreakdown: ToolUsageStat[];
}

function toUtcDateKey(input: string | Date): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) {
    return new Date(0).toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

function formatShortMonthDay(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = months[monthIdx] ?? parts[1];
  return `${m} ${day}`;
}

export function extractToolLabelFromDescription(description: string): string {
  const trimmed = (description || '').trim();
  if (!trimmed) return 'AI Tool';
  const cleaned = trimmed
    .replace(/^used\s+/i, '')
    .replace(/^pro\s+tool\s*[:\-–]\s*/i, '')
    .replace(/\s*\(\s*-\d+\s*credits?\s*\)$/i, '')
    .trim();
  return cleaned || trimmed;
}

export function computeUsageAnalysis(
  transactions: readonly WalletTransaction[],
  pendingPayments: ReadonlyArray<{ status?: string; createdAt?: string }> = [],
  currentCredit = 0,
  creditPerUsd = 100,
  options?: {
    range?: AnalyticsTimeRange;
    typeFilter?: AnalyticsActivityFilter;
    now?: Date;
  }
): UsageAnalysisReport {
  const range: AnalyticsTimeRange = options?.range ?? '7d';
  const typeFilter: AnalyticsActivityFilter = options?.typeFilter ?? 'all';
  const now = options?.now ? new Date(options.now) : new Date();
  const safeRate = Math.max(1, Number.isFinite(creditPerUsd) ? creditPerUsd : 100);
  const safeCredit = Math.max(0, Number.isFinite(currentCredit) ? currentCredit : 0);

  const daysCount =
    range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : null;

  const endKey = toUtcDateKey(now);
  let startKey: string | null = null;
  if (daysCount !== null) {
    const startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    startDate.setUTCDate(startDate.getUTCDate() - (daysCount - 1));
    startKey = toUtcDateKey(startDate);
  }

  const ordered = [...transactions].sort((a, b) =>
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  );

  const filteredTx = ordered.filter((tx) => {
    if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
    if (startKey) {
      const k = toUtcDateKey(tx.createdAt);
      if (k < startKey || k > endKey) return false;
    }
    return true;
  });

  const filteredPending = pendingPayments.filter((p) => {
    if (!p.createdAt || !startKey) return true;
    const k = toUtcDateKey(p.createdAt);
    return k >= startKey && k <= endKey;
  });

  const bucketKeys: string[] = [];
  if (daysCount !== null && startKey) {
    const cursor = new Date(`${startKey}T00:00:00Z`);
    for (let i = 0; i < daysCount; i++) {
      bucketKeys.push(toUtcDateKey(cursor));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  } else {
    const uniqueKeys = new Set<string>();
    for (const tx of filteredTx) uniqueKeys.add(toUtcDateKey(tx.createdAt));
    for (const p of filteredPending) {
      if (p.createdAt) uniqueKeys.add(toUtcDateKey(p.createdAt));
    }
    if (uniqueKeys.size === 0) {
      const fallbackStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      fallbackStart.setUTCDate(fallbackStart.getUTCDate() - 6);
      for (let i = 0; i < 7; i++) {
        bucketKeys.push(toUtcDateKey(fallbackStart));
        fallbackStart.setUTCDate(fallbackStart.getUTCDate() + 1);
      }
    } else {
      bucketKeys.push(...Array.from(uniqueKeys).sort());
    }
  }

  const bucketMap = new Map<string, DailyAnalyticsBucket>();
  for (const key of bucketKeys) {
    bucketMap.set(key, {
      dateKey: key,
      label: formatShortMonthDay(key),
      creditsUsed: 0,
      creditsAdded: 0,
      requests: 0,
      spendUsd: 0,
      issues: 0,
      utilizationPercent: 0,
    });
  }

  let totalCreditsUsed = 0;
  let totalCreditsAdded = 0;
  let totalTopUpUsd = 0;
  const toolCounts = new Map<string, { runs: number; creditsSpent: number }>();

  for (const tx of filteredTx) {
    const key = toUtcDateKey(tx.createdAt);
    const bucket = bucketMap.get(key);
    const delta = Number(tx.creditDelta || 0);
    const spent = delta < 0 ? Math.abs(delta) : 0;
    const added = delta > 0 ? delta : 0;
    const spentUsdForTx = spent > 0 ? spent / safeRate : 0;

    totalCreditsUsed += spent;
    totalCreditsAdded += added;
    if (tx.type === 'topup' && typeof tx.amountUsd === 'number' && tx.amountUsd > 0) {
      totalTopUpUsd += tx.amountUsd;
    }

    if (tx.type === 'tool_use') {
      const label = extractToolLabelFromDescription(tx.description);
      const prev = toolCounts.get(label) ?? { runs: 0, creditsSpent: 0 };
      prev.runs += 1;
      prev.creditsSpent += spent;
      toolCounts.set(label, prev);
    }

    if (bucket) {
      bucket.requests += 1;
      bucket.creditsUsed += spent;
      bucket.creditsAdded += added;
      bucket.spendUsd = Number((bucket.spendUsd + spentUsdForTx).toFixed(4));
    }
  }

  let pendingCount = 0;
  let failedCount = 0;
  for (const p of filteredPending) {
    const status = String(p.status || 'pending').toLowerCase();
    if (status === 'failed' || status === 'expired') failedCount += 1;
    else if (status === 'pending') pendingCount += 1;
    const key = p.createdAt ? toUtcDateKey(p.createdAt) : endKey;
    const bucket = bucketMap.get(key);
    if (bucket && status !== 'paid') {
      bucket.issues += 1;
    }
  }

  const totalPool = Math.max(safeCredit + totalCreditsUsed, totalCreditsAdded, safeCredit, 1);
  const buckets = bucketKeys.map((key) => {
    const b = bucketMap.get(key)!;
    return {
      ...b,
      spendUsd: Number(b.spendUsd.toFixed(2)),
      utilizationPercent: Math.min(100, Math.round((b.creditsUsed / totalPool) * 100)),
    };
  });

  const utilizationPercent =
    safeCredit + totalCreditsUsed > 0
      ? Math.min(100, Math.round((totalCreditsUsed / (safeCredit + totalCreditsUsed)) * 100))
      : 0;
  const retentionPercent =
    safeCredit + totalCreditsUsed > 0
      ? Math.min(100, Math.max(0, 100 - utilizationPercent))
      : safeCredit > 0
        ? 100
        : 0;

  const totalToolCredits = Array.from(toolCounts.values()).reduce((s, v) => s + v.creditsSpent, 0);
  const toolBreakdown: ToolUsageStat[] = Array.from(toolCounts.entries())
    .map(([name, stat]) => ({
      name,
      runs: stat.runs,
      creditsSpent: stat.creditsSpent,
      sharePercent:
        totalToolCredits > 0 ? Math.round((stat.creditsSpent / totalToolCredits) * 100) : 0,
    }))
    .sort((a, b) => b.creditsSpent - a.creditsSpent || b.runs - a.runs)
    .slice(0, 6);

  const firstBucket = buckets[0]?.label ?? formatShortMonthDay(endKey);
  const lastBucket = buckets[buckets.length - 1]?.label ?? formatShortMonthDay(endKey);
  const dateRangeLabel = firstBucket === lastBucket ? lastBucket : `${firstBucket} – ${lastBucket}`;

  return {
    totalRequests: filteredTx.length,
    totalCreditsUsed,
    totalCreditsAdded,
    totalSpendUsd: Number((totalCreditsUsed / safeRate).toFixed(2)),
    totalTopUpUsd: Number(totalTopUpUsd.toFixed(2)),
    issueCount: pendingCount + failedCount,
    pendingCount,
    failedCount,
    utilizationPercent,
    retentionPercent,
    dateRangeLabel,
    buckets,
    toolBreakdown,
  };
}

