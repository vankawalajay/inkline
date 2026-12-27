"use client";

import { useMemo, useState } from "react";
import { AccountSparkline } from "@/components/account-sparkline";
import { TickerSparkline } from "@/components/ticker-sparkline";
import { PortfolioValueChart, type PortfolioValuePoint } from "@/components/portfolio-value-chart";
import { PRICE_RANGES, pctChange, pointsInRange, type PriceRange, type PricePoint } from "@/lib/ticker-range";
import { Card } from "@/components/ui/card";
import { StatTile } from "@/components/ui/stat-tile";
import { lastChange, changeTone } from "@/lib/change";
import { formatUsd } from "@/lib/format";
import type { DailyValue } from "@/lib/bucketing";

export interface HoldingViewData {
  id: string;
  symbol: string;
  description: string | null;
  shares: number | null;
  marketValue: number | null;
  purchasePrice: number | null;
  priceHistory: PricePoint[];
}

export interface AccountViewData {
  id: string;
  name: string;
  institution: string | null;
  balance: number | null;
  sparklineValues: number[];
  dailyBalances: DailyValue[];
  holdings: HoldingViewData[];
}

// Built from the date's own y/m/d: `new Date("2026-08-16")` is UTC midnight,
// which renders as Aug 15 in US browsers but Aug 16 on the server.
function formatLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

const RANGE_WORDS: Record<PriceRange, string> = {
  "1D": "Today",
  "1W": "Past week",
  "1M": "Past month",
  "3M": "Past 3 months",
  "1Y": "Past year",
  All: "All synced history",
};

// One range selection drives everything on the page: the composite chart's
// window and color, the top "Unrealized gain/loss" tile, and every
// per-ticker sparkline/% below — a single source of truth instead of each
// section picking its own window.
export function InvestmentsView({
  accounts,
  portfolioHistory,
}: {
  accounts: AccountViewData[];
  portfolioHistory: PortfolioValuePoint[];
}) {
  const [range, setRange] = useState<PriceRange>("1W");

  const totalValue = accounts.reduce((sum, a) => sum + (a.balance ?? 0), 0);
  const accountCount = accounts.length;
  const allHoldings = accounts.flatMap((a) => a.holdings);

  const rangeGainLoss = useMemo(() => {
    let startValue = 0;
    let endValue = 0;
    for (const h of allHoldings) {
      if (h.shares == null) continue;
      const windowed = pointsInRange(h.priceHistory, range);
      if (windowed.length < 2) continue;
      startValue += h.shares * windowed[0].close;
      endValue += h.marketValue ?? h.shares * windowed[windowed.length - 1].close;
    }
    if (startValue === 0) return null;
    return { dollarChange: endValue - startValue, pctChange: ((endValue - startValue) / startValue) * 100 };
  }, [allHoldings, range]);

  const allTimeGainLoss = useMemo(() => {
    let cost = 0;
    let market = 0;
    for (const h of allHoldings) {
      if (h.purchasePrice != null && h.shares != null) {
        cost += h.purchasePrice * h.shares;
        market += h.marketValue ?? 0;
      }
    }
    if (cost === 0) return null;
    return { dollarChange: market - cost, pctChange: ((market - cost) / cost) * 100 };
  }, [allHoldings]);


  const chartPoints = useMemo(() => {
    const mapped: PricePoint[] = portfolioHistory.map((p) => ({ date: p.key, close: p.value }));
    return pointsInRange(mapped, range);
  }, [portfolioHistory, range]);
  const chartPct = pctChange(chartPoints);
  const chartPositive = chartPct == null || chartPct >= 0;
  const chartDisplayPoints: PortfolioValuePoint[] = chartPoints.map((p) => ({ key: p.date, label: formatLabel(p.date), value: p.close }));

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center gap-1 bg-surface border border-line rounded-xl p-0.5 w-fit">
        {PRICE_RANGES.map((r) => (
          <button
            key={r}
            onClick={() => setRange(r)}
            className={`px-3 py-1.5 rounded-lg text-2nd font-semibold transition-colors ${
              r === range ? "bg-[var(--accent-soft)] text-accent" : "text-ink-secondary hover:text-ink"
            }`}
          >
            {r}
          </button>
        ))}
      </div>

      <section className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-2 md:gap-3.5">
        <StatTile
          label="Portfolio"
          value={formatUsd(totalValue)}
          caption={`${accountCount} account${accountCount === 1 ? "" : "s"}`}
        />

        <StatTile
          label={RANGE_WORDS[range]}
          value={rangeGainLoss ? formatUsd(rangeGainLoss.dollarChange, { sign: true }) : "—"}
          tone={rangeGainLoss ? (rangeGainLoss.dollarChange > 0 ? "good" : rangeGainLoss.dollarChange < 0 ? "critical" : "neutral") : "neutral"}
          caption={
            rangeGainLoss
              ? `${rangeGainLoss.pctChange > 0 ? "+" : ""}${rangeGainLoss.pctChange.toFixed(1)}% on today's holdings`
              : "not enough price history"
          }
        />

        <StatTile
          label="All-time return"
          value={allTimeGainLoss ? formatUsd(allTimeGainLoss.dollarChange, { sign: true }) : "—"}
          tone={allTimeGainLoss ? (allTimeGainLoss.dollarChange > 0 ? "good" : allTimeGainLoss.dollarChange < 0 ? "critical" : "neutral") : "neutral"}
          caption={
            allTimeGainLoss
              ? `${allTimeGainLoss.pctChange > 0 ? "+" : ""}${allTimeGainLoss.pctChange.toFixed(1)}% vs purchase price`
              : "no cost basis available"
          }
          className="col-span-2 md:col-span-1"
        />
      </section>

      <Card>
        <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Portfolio value</div>
        <div className="font-[var(--font-display)] italic text-2nd text-muted">
          Combined balance across all investment accounts, {range} window, from daily sync snapshots
        </div>
        <PortfolioValueChart points={chartDisplayPoints} positive={chartPositive} />
      </Card>

      <section className="grid gap-3.5 grid-cols-[repeat(auto-fit,minmax(320px,1fr))]">
        {accounts.map((a) => {
          const change = lastChange(a.dailyBalances);
          const tone = changeTone(change, true);
          // Named window: since the last day this account's balance was different.
          const changeSince = change ? a.dailyBalances[a.dailyBalances.length - 1 - change.daysAgo]?.date : null;
          return (
          <Card key={a.id} className="flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-[var(--font-display)] text-[16px] font-semibold">{a.institution ?? a.name}</div>
                <div className="text-[12px] text-muted">{a.name}</div>
              </div>
              <AccountSparkline values={a.sparklineValues} />
            </div>

            <div className="flex items-baseline gap-2 flex-wrap">
              <div className="font-[var(--font-display)] text-[23px] font-semibold tabular-nums">
                {formatUsd(a.balance ?? 0)}
              </div>
              <span className={`text-[12px] tabular-nums ${tone === "good" ? "text-good" : tone === "critical" ? "text-critical" : "text-muted"}`}>
                {change && Math.round(change.delta) !== 0
                  ? `${change.delta > 0 ? "▲" : "▼"} ${formatUsd(Math.abs(change.delta))}${changeSince ? ` since ${formatLabel(changeSince)}` : ""}`
                  : "No recent change"}
              </span>
            </div>

            {a.holdings.length > 0 ? (
              <div className="flex flex-col gap-2 mt-1">
                {a.holdings.map((h) => {
                  const windowed = pointsInRange(h.priceHistory, range);
                  const rangePct = pctChange(windowed);

                  const cost = h.purchasePrice != null && h.shares != null ? h.purchasePrice * h.shares : null;
                  const gain = cost != null ? (h.marketValue ?? 0) - cost : null;
                  const allTimePct = cost != null && cost > 0 ? ((gain ?? 0) / cost) * 100 : null;

                  const displayPct = rangePct ?? allTimePct;
                  const usingFallback = rangePct == null && allTimePct != null;
                  const price = h.shares != null && h.shares > 0 ? (h.marketValue ?? 0) / h.shares : null;
                  const weight = totalValue > 0 ? ((h.marketValue ?? 0) / totalValue) * 100 : null;

                  return (
                    <div
                      key={h.id}
                      className="grid grid-cols-[minmax(0,1fr)_84px_auto] items-center gap-2.5 text-2nd border-t border-line pt-2 first:border-t-0 first:pt-0"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold font-mono">{h.symbol}</div>
                        {h.description && <div className="text-cap text-muted truncate">{h.description}</div>}
                        <div className="text-muted text-cap">
                          {h.shares?.toLocaleString(undefined, { maximumFractionDigits: 3 })} sh
                          {price != null ? ` @ ${formatUsd(price, { cents: true })}` : ""}
                        </div>
                        {weight != null && (
                          <div className="flex items-center gap-2 mt-1" title={`${weight.toFixed(1)}% of your portfolio`}>
                            <div className="h-1.5 flex-1 max-w-[120px] rounded-full bg-line overflow-hidden">
                              <div className="h-full rounded-full grow-x" style={{ width: `${Math.min(100, weight)}%`, background: "var(--cat-1)" }} />
                            </div>
                            <span className="text-cap text-muted tabular-nums">{Math.round(weight)}% of portfolio</span>
                          </div>
                        )}
                      </div>

                      <TickerSparkline points={windowed} />

                      <div className="text-right">
                        <div className="tabular-nums">{formatUsd(h.marketValue ?? 0)}</div>
                        {displayPct != null && (
                          <div className={`text-cap tabular-nums ${displayPct > 0 ? "text-good" : displayPct < 0 ? "text-critical" : "text-muted"}`}>
                            {displayPct > 0 ? "+" : ""}
                            {displayPct.toFixed(1)}% {usingFallback ? "all-time" : range}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-[12px] text-muted mt-1">No itemized holdings available from this account&rsquo;s data feed.</div>
            )}
          </Card>
          );
        })}

        {accounts.length === 0 && (
          <Card className="text-muted text-[14px]">No investment accounts synced yet.</Card>
        )}
      </section>
    </div>
  );
}
