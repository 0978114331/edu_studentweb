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
