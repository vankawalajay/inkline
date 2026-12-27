// Shared "vs. the most recent day this figure itself moved" logic — used by
// Insights' cash/investments/debt/net-worth KPI tiles and by each individual
// investment account card on the Investments tab. A flat window of "N days
// ago" would be misleading across accounts/figures that sync on different
// days, so this walks backward from the latest value to the last day it was
// actually different, rather than assuming yesterday.
import type { DailyValue } from "@/lib/bucketing";
import { formatUsd } from "@/lib/format";

export const RECENT_CHANGE_WINDOW_DAYS = 7;

export interface RecentChange {
  delta: number;
  daysAgo: number;
}

export function lastChange(series: DailyValue[], windowDays = RECENT_CHANGE_WINDOW_DAYS): RecentChange | null {
  if (series.length < 2) return null;
  const latest = series[series.length - 1].value;
  for (let i = series.length - 2; i >= 0; i--) {
    if (series[i].value !== latest) {
      const daysAgo = series.length - 1 - i;
      return daysAgo <= windowDays ? { delta: latest - series[i].value, daysAgo } : null;
    }
  }
  return null;
}

// Compact by design: the amount alone covers the common case (something
// changed yesterday or today); a short "(Nd)" suffix covers a slightly
// stale sync; beyond the window it stops being "recent" news, which is
// already handled by lastChange returning null.
export function formatChange(change: RecentChange | null): string {
  if (!change || Math.round(change.delta) === 0) return "No recent change";
  const amount = formatUsd(change.delta, { sign: true });
  return change.daysAgo <= 1 ? amount : `${amount} (${change.daysAgo}d)`;
}

export function changeTone(change: RecentChange | null, higherIsGood: boolean): "good" | "critical" | "neutral" {
  if (!change || Math.round(change.delta) === 0) return "neutral";
  return change.delta > 0 === higherIsGood ? "good" : "critical";
}
