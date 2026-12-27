"use client";

import { useCallback, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  bucketFlow,
  bucketKey,
  bucketLabel,
  bucketRange,
  rollingSavingsRate,
  type DailyFlow,
  type DailyValue,
  type Granularity,
} from "@/lib/bucketing";
import { NetWorthCompositionChart, type CompositionPoint } from "@/components/net-worth-composition-chart";
import { SavingsRateChart, type RatePoint } from "@/components/savings-rate-chart";
import { TopMerchantsList, type MerchantTotal } from "@/components/top-merchants-list";
import { WaterfallChart, type WaterfallCategoryStep } from "@/components/waterfall-chart";
import { CashFlowChart, type MonthFlow } from "@/components/cash-flow-chart";
import { SpendTreemap, type TreemapCategory } from "@/components/spend-treemap";
import { Card } from "@/components/ui/card";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { StatTile } from "@/components/ui/stat-tile";
import { InfoTip } from "@/components/ui/info-tip";
import { formatUsd } from "@/lib/format";
import { useDrilldown } from "@/components/drilldown";
import type { DrillFilter } from "@/lib/drilldown";

const GRAIN_OPTIONS: { value: Granularity; label: string }[] = [
  { value: "1W", label: "1W" },
  { value: "1M", label: "1M" },
  { value: "1Q", label: "1Q" },
  { value: "1Y", label: "1Y" },
];

const AVG_SUFFIX: Record<Granularity, string> = { "1D": "/day", "1W": "/wk", "1M": "/mo", "1Q": "/qtr", "1Y": "/yr" };

/** The column size inside a period for the Cash in & out chart. */
const SUB_GRAIN: Record<Granularity, Granularity> = { "1D": "1D", "1W": "1D", "1M": "1D", "1Q": "1W", "1Y": "1M" };
const SUB_GRAIN_WORD: Record<Granularity, string> = { "1D": "day", "1W": "week", "1M": "month", "1Q": "quarter", "1Y": "year" };

const PERIOD_LABEL: Record<Granularity, string> = {
  "1D": "today",
  "1W": "week to date",
  "1M": "month to date",
  "1Q": "quarter to date",
  "1Y": "year to date",
};

export interface ExpenseTx {
  date: string;
  amount: number; // positive magnitude
  merchant: string;
  categoryName: string;
}

export interface TopCategory {
  name: string;
  colorSlot: number;
}

/** Balance-sheet figures as of now; their deltas follow the period picker. */
export interface InsightsBalances {
  cash: number;
  investments: number;
  debt: number;
  /** Null when there's no IOU figure at all (Splitwise not connected, nothing tracked). */
  iou: number | null;
  iouNote: string | null;
  netWorth: number;
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function ymd(date: string): [number, number, number] {
  const [y, m, d] = date.split("-").map(Number);
  return [y, m - 1, d];
}

function dayLabel(date: string): string {
  const [, m, d] = ymd(date);
  return `${SHORT_MONTHS[m]} ${d}`;
}

// "Dec 1–16, 2026", "Nov 30 – Dec 6, 2026", "Dec 29, 2025 – Jan 4, 2026".
function rangeLabel(start: string, end: string): string {
  const [y1, m1, d1] = ymd(start);
  const [y2, m2, d2] = ymd(end);
  if (start === end) return `${SHORT_MONTHS[m1]} ${d1}, ${y1}`;
  if (y1 !== y2) return `${SHORT_MONTHS[m1]} ${d1}, ${y1} – ${SHORT_MONTHS[m2]} ${d2}, ${y2}`;
  if (m1 !== m2) return `${SHORT_MONTHS[m1]} ${d1} – ${SHORT_MONTHS[m2]} ${d2}, ${y2}`;
  return `${SHORT_MONTHS[m1]} ${d1}–${d2}, ${y2}`;
}

export function InsightsDashboard({
  balances,
  dailyFlow,
  dailyCashFlow,
  dailyCash,
  dailyInvestments,
  dailyDebt,
  dailySplitwise,
  netWorthIsApproximate,
  dailyContributions,
  expenseTx,
  topCategories,
  allCategories,
  today,
  activeMonthKey,
}: {
  dailyFlow: DailyFlow[];
  /** Cash basis: income = cash in, expense = cash out, per day. */
  dailyCashFlow: DailyFlow[];
  dailyCash: DailyValue[];
  dailyInvestments: DailyValue[];
  dailyDebt: DailyValue[];
  dailySplitwise: DailyValue[];
  netWorthIsApproximate: boolean;
  dailyContributions: DailyValue[];
  expenseTx: ExpenseTx[];
  topCategories: TopCategory[];
  allCategories: TopCategory[];
  today: string;
  activeMonthKey: string;
  balances: InsightsBalances;
}) {
  const [granularity, setGranularity] = useState<Granularity>("1M");
  // 0 = the most recent period (this day/week/month/quarter/year, still in
  // progress); 1 = one period back, etc. Every chart below is scoped to
  // exactly this one calendar period — picking "1M" means "August", not
  // "August through July plotted at monthly resolution."
  //
  // Seeded from activeMonthKey rather than a flat 0: the server's daily
  // series runs all the way to real today (zero-filled), so a brand-new
  // month's bucket already exists here the instant the calendar rolls
  // over, even with nothing real posted to it yet. Landing on offset 0
  // would show that near-empty bucket as "this month" during the month-
  // rollover grace period, instead of the still-active prior month
  // Overview/Budget are showing. Only affects the initial monthly-grain
  // view — switching grain/navigating periods afterward behaves exactly
  // as before.
  const [periodOffset, setPeriodOffset] = useState(() => {
    const monthlyBuckets = bucketFlow(dailyFlow, "1M");
    if (monthlyBuckets.length === 0) return 0;
    const idx = monthlyBuckets.findIndex((b) => b.key === activeMonthKey);
    return idx === -1 ? 0 : monthlyBuckets.length - 1 - idx;
  });

  // Only used as a navigation index — which calendar periods actually have
  // data, and their labels/keys — never plotted directly. What each chart
  // plots is the raw daily series filtered down to the selected period.
  const historyBuckets = useMemo(() => bucketFlow(dailyFlow, granularity), [dailyFlow, granularity]);

  // Clamped to the fetched history — you can't navigate past the oldest
  // period that's actually there, which is the "limit how far back" the
  // period nav needs (server fetches a trailing 12-month window).
  const selectedBucketIndex = historyBuckets.length > 0 ? Math.max(0, historyBuckets.length - 1 - periodOffset) : 0;
  const selectedBucket = historyBuckets[selectedBucketIndex];
  const currentBucketKey = selectedBucket?.key ?? bucketKey(today, granularity);
  const canGoBack = selectedBucketIndex > 0;
  const canGoForward = periodOffset > 0;
  const periodLabel = periodOffset === 0 ? PERIOD_LABEL[granularity] : (selectedBucket?.label ?? PERIOD_LABEL[granularity]);

  const inPeriod = useCallback((date: string) => bucketKey(date, granularity) === currentBucketKey, [granularity, currentBucketKey]);

  const windowFlow = useMemo(() => dailyFlow.filter((d) => inPeriod(d.date)), [dailyFlow, inPeriod]);
  const windowCash = useMemo(() => dailyCash.filter((d) => inPeriod(d.date)), [dailyCash, inPeriod]);
  const windowInvestments = useMemo(
    () => dailyInvestments.filter((d) => inPeriod(d.date)),
    [dailyInvestments, inPeriod],
  );
  const windowDebt = useMemo(() => dailyDebt.filter((d) => inPeriod(d.date)), [dailyDebt, inPeriod]);
  const windowSplitwise = useMemo(
    () => dailySplitwise.filter((d) => inPeriod(d.date)),
    [dailySplitwise, inPeriod],
  );

  // Balance tiles: value at the end of the selected period (now, for the
  // current one) and the change since the day before it started — one
  // window for every tile, the same one the period picker names.
  const periodStartIdx = dailyCash.findIndex((d) => inPeriod(d.date));
  let periodEndIdx = -1;
  for (let i = dailyCash.length - 1; i >= 0; i--) {
    if (inPeriod(dailyCash[i].date)) {
      periodEndIdx = i;
      break;
    }
  }
  const periodStartDate = periodStartIdx >= 0 ? dailyCash[periodStartIdx].date : null;
  const periodEndDate = periodEndIdx >= 0 ? dailyCash[periodEndIdx].date : null;
  const periodRange = periodStartDate && periodEndDate ? rangeLabel(periodStartDate, periodEndDate) : periodLabel;
  const isCurrent = periodOffset === 0;
  const sinceLabel =
    granularity === "1D"
      ? isCurrent
        ? "since yesterday"
        : "that day"
      : isCurrent && periodStartDate
        ? `since ${dayLabel(periodStartDate)}`
        : `in ${selectedBucket?.label ?? "this period"}`;
  function balanceAt(series: DailyValue[], now: number): { value: number; delta: number | null } {
    if (periodStartIdx < 0 || periodEndIdx < 0 || series.length !== dailyCash.length) return { value: now, delta: null };
    const before = series[Math.max(0, periodStartIdx - 1)].value;
    const value = isCurrent ? now : series[periodEndIdx].value;
    return { value, delta: value - before };
  }
  const cashFig = balanceAt(dailyCash, balances.cash);
  const investFig = balanceAt(dailyInvestments, balances.investments);
  const debtFig = balanceAt(dailyDebt, balances.debt);
  const iouFig = balances.iou != null ? balanceAt(dailySplitwise, balances.iou) : null;
  const netFig = {
    value: cashFig.value + investFig.value - debtFig.value + (iouFig?.value ?? 0),
    delta:
      cashFig.delta == null
        ? null
        : (cashFig.delta ?? 0) + (investFig.delta ?? 0) - (debtFig.delta ?? 0) + (iouFig?.delta ?? 0),
  };
  if (isCurrent) netFig.value = balances.netWorth;
  function deltaText(delta: number | null): string | undefined {
    if (delta == null) return undefined;
    if (Math.round(delta) === 0) return `No change ${sinceLabel}`;
    return `${delta > 0 ? "▲" : "▼"} ${formatUsd(Math.abs(delta))} ${sinceLabel}`;
  }
  function deltaTone(delta: number | null, higherIsGood: boolean): "good" | "critical" | "neutral" {
    if (delta == null || Math.round(delta) === 0) return "neutral";
    return delta > 0 === higherIsGood ? "good" : "critical";
  }

  // The P&L counterpart to the balance-sheet StatTiles above this component
  // (Total cash, Net worth, etc.) — those are stock figures, snapshot as of
  // now, so they don't move with the grain. Income/spending are flow
  // figures, so they're scoped to exactly the selected period instead.
  const totalIncome = useMemo(() => windowFlow.reduce((s, d) => s + d.income, 0), [windowFlow]);
  const totalSpending = useMemo(() => windowFlow.reduce((s, d) => s + d.expense, 0), [windowFlow]);
  const netSavings = totalIncome - totalSpending;
  // Straight net-savings-over-income for the selected period — distinct from
  // the Savings rate card's rolling 30-day average below.
  const savingsPct = totalIncome > 0 ? Math.round((netSavings / totalIncome) * 100) : null;

  const windowContributions = useMemo(
    () => dailyContributions.filter((d) => inPeriod(d.date)),
    [dailyContributions, inPeriod],
  );
  const totalInvested = useMemo(() => windowContributions.reduce((s, d) => s + d.value, 0), [windowContributions]);
  const investedPct = totalIncome > 0 ? Math.round((totalInvested / totalIncome) * 100) : null;

  const compositionPoints: CompositionPoint[] = useMemo(
    () =>
      windowCash.map((d, i) => ({
        key: d.date,
        label: bucketLabel(d.date, "1D"),
        cash: d.value,
        investments: windowInvestments[i]?.value ?? 0,
        debt: windowDebt[i]?.value ?? 0,
        splitwise: windowSplitwise[i]?.value ?? 0,
      })),
    [windowCash, windowInvestments, windowDebt, windowSplitwise],
  );

  const ratePoints: RatePoint[] = useMemo(() => {
    // Rolled over the FULL history first — a 30-day trailing rate needs the
    // days before the selected period too — then trimmed to just the days
    // that fall inside it.
    const daily = rollingSavingsRate(dailyFlow, 30);
    return daily.filter((d) => inPeriod(d.date)).map((d) => ({ label: bucketLabel(d.date, "1D"), rate: d.value }));
  }, [dailyFlow, inPeriod]);

  const avgSavingsRate =
    ratePoints.length > 0 ? Math.round(ratePoints.reduce((s, p) => s + p.rate, 0) / ratePoints.length) : null;

  const topMerchants: MerchantTotal[] = useMemo(() => {
    const totals = new Map<string, { total: number; count: number }>();
    for (const t of expenseTx) {
      if (bucketKey(t.date, granularity) !== currentBucketKey) continue;
      const entry = totals.get(t.merchant) ?? { total: 0, count: 0 };
      entry.total += t.amount;
      entry.count += 1;
      totals.set(t.merchant, entry);
    }
    return [...totals.entries()]
      .map(([name, v]) => ({ name, total: Math.round(v.total), count: v.count }))
      .filter((m) => m.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);
  }, [expenseTx, granularity, currentBucketKey]);

  const treemapCategories: TreemapCategory[] = useMemo(() => {
    const colorByName = new Map(allCategories.map((c) => [c.name, c.colorSlot]));
    const map = new Map<string, { colorSlot: number; total: number; merchants: Map<string, number> }>();
    for (const t of expenseTx) {
      if (!inPeriod(t.date)) continue;
      const entry = map.get(t.categoryName) ?? { colorSlot: colorByName.get(t.categoryName) ?? 4, total: 0, merchants: new Map() };
      entry.total += t.amount;
      entry.merchants.set(t.merchant, (entry.merchants.get(t.merchant) ?? 0) + t.amount);
      map.set(t.categoryName, entry);
    }
    // Refunds net against spending, so a category or merchant can come out
    // at or below zero for a period — nothing to draw for those.
    return [...map.entries()]
      .map(([name, v]) => ({
        name,
        colorSlot: v.colorSlot,
        total: Math.round(v.total),
        merchants: [...v.merchants.entries()]
          .map(([mName, total]) => ({ name: mName, total: Math.round(total) }))
          .filter((m) => m.total > 0)
          .sort((a, b) => b.total - a.total),
      }))
      .filter((c) => c.total > 0);
  }, [expenseTx, allCategories, inPeriod]);

  const waterfall = useMemo(() => {
    const income = dailyFlow.filter((d) => bucketKey(d.date, granularity) === currentBucketKey).reduce((s, d) => s + d.income, 0);
    const catTotals = new Map<string, number>();
    for (const t of expenseTx) {
      if (bucketKey(t.date, granularity) !== currentBucketKey) continue;
      catTotals.set(t.categoryName, (catTotals.get(t.categoryName) ?? 0) + t.amount);
    }
    const colorByName = new Map(topCategories.map((c) => [c.name, c.colorSlot]));
    const sorted = [...catTotals.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const categories: WaterfallCategoryStep[] = sorted
      .slice(0, 5)
      .map(([name, amount]) => ({ name, amount: Math.round(amount), colorSlot: colorByName.get(name) ?? 4 }));
    // Fold anything past the top 5 into one bucket instead of dropping it —
    // otherwise Net savings quietly excludes real spend it never subtracted.
    const rest = sorted.slice(5).reduce((s, [, v]) => s + v, 0);
    if (rest > 0) categories.push({ name: "Everything else", amount: Math.round(rest), colorSlot: 0 });
    return { income: Math.round(income), categories, restNames: sorted.slice(5).map(([name]) => name) };
  }, [dailyFlow, expenseTx, topCategories, granularity, currentBucketKey]);

  // Cash in & out chart: the selected period split into its own columns —
  // days for a week or month, weeks for a quarter, months for a year — the
  // same "inside this period" view every other chart on the page takes.
  const cashGrain = SUB_GRAIN[granularity];
  const cashRows = useMemo(() => {
    const invested = new Map<string, number>();
    for (const d of dailyContributions) {
      if (!inPeriod(d.date)) continue;
      const k = bucketKey(d.date, cashGrain);
      invested.set(k, (invested.get(k) ?? 0) + d.value);
    }
    return bucketFlow(
      dailyCashFlow.filter((d) => inPeriod(d.date)),
      cashGrain,
    ).map((b) => ({ ...b, invested: invested.get(b.key) ?? 0 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dailyCashFlow, dailyContributions, granularity, currentBucketKey, cashGrain]);
  const todayCashKey = bucketKey(today, cashGrain);
  const cashMonths: MonthFlow[] = cashRows.map((r) => ({
    label: r.label,
    income: r.income,
    expense: r.expense,
    isPartial: r.key === todayCashKey,
  }));
  // A tapped column shows its own figures under the chart; otherwise the
  // whole period's. Tied to the period it was picked in, so changing the
  // period clears it without an effect.
  // Drill-downs: everything on this page is scoped to the selected period,
  // so each list covers that period's dates (or one column's, for Cash in & out).
  const drill = useDrilldown();
  const periodDates = bucketRange(currentBucketKey, granularity);
  const periodTitle = periodOffset === 0 ? periodRange : (selectedBucket?.label ?? periodRange);
  const drillPeriod = (title: string, rest: Omit<DrillFilter, "title" | "from" | "to">) =>
    drill({ title: `${title} · ${periodTitle}`, ...periodDates, ...rest });

  const pickScope = `${granularity}:${currentBucketKey}`;
  const [cashPick, setCashPick] = useState<{ scope: string; key: string } | null>(null);
  const pickedKey = cashPick?.scope === pickScope ? cashPick.key : null;
  const pickedIndex = pickedKey ? cashRows.findIndex((r) => r.key === pickedKey) : -1;
  const cashFiguresRow =
    pickedIndex >= 0
      ? cashRows[pickedIndex]
      : {
          label: periodRange,
          income: cashRows.reduce((t, r) => t + r.income, 0),
          expense: cashRows.reduce((t, r) => t + r.expense, 0),
          invested: cashRows.reduce((t, r) => t + r.invested, 0),
        };

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PeriodNav setPeriodOffset={setPeriodOffset} canGoBack={canGoBack} canGoForward={canGoForward} />
          <span className="text-2nd text-ink-secondary min-w-[110px] tabular-nums">{periodRange}</span>
        </div>
        <div className="inline-flex rounded-xl border border-line overflow-hidden">
          {GRAIN_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => {
                setGranularity(opt.value);
                setPeriodOffset(0);
              }}
              className={`px-3 py-1.5 text-2nd font-semibold ${
                granularity === opt.value ? "bg-accent text-paper" : "text-ink-secondary hover:bg-surface-hover"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <SectionRule label={`Balances · as of ${periodEndDate ? dayLabel(periodEndDate) : "today"}`} />
      <section className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] md:grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-2 md:gap-3.5">
        <StatTile label="Total cash" className={STOCK_TILE} value={formatUsd(cashFig.value)} delta={deltaText(cashFig.delta)} deltaTone={deltaTone(cashFig.delta, true)} />
        <StatTile
          label="Total investments" className={STOCK_TILE}
          value={formatUsd(investFig.value)}
          delta={deltaText(investFig.delta)}
          deltaTone={deltaTone(investFig.delta, true)}
        />
        <StatTile
          label="Credit card" className={STOCK_TILE}
          value={formatUsd(debtFig.value)}
          tone="critical"
          caption="Statement balance"
          delta={deltaText(debtFig.delta)}
          deltaTone={deltaTone(debtFig.delta, false)}
        />
        <StatTile
          label="IOUs" className={STOCK_TILE}
          value={iouFig == null ? "Not connected" : Math.round(iouFig.value) === 0 ? "Settled up" : formatUsd(iouFig.value, { sign: true })}
          tone={iouFig == null ? "neutral" : iouFig.value > 0 ? "good" : iouFig.value < 0 ? "critical" : "neutral"}
          caption={
            iouFig == null
              ? undefined
              : [iouFig.value > 0 ? "owed to you" : iouFig.value < 0 ? "you owe" : null, balances.iouNote].filter(Boolean).join(" · ") || undefined
          }
          delta={iouFig ? deltaText(iouFig.delta) : undefined}
          deltaTone={iouFig ? deltaTone(iouFig.delta, true) : undefined}
        />
        <StatTile
          label="Net worth"
          value={formatUsd(netFig.value)}
          action={
            <InfoTip label="How net worth is counted" align="end">
              Cash + investments + IOUs − credit card debt. IOUs are your Splitwise balance plus business-trip spend
              still waiting to be reimbursed.
            </InfoTip>
          }
          delta={deltaText(netFig.delta)}
          deltaTone={deltaTone(netFig.delta, true)}
          className={`col-span-full sm:col-span-1 ${STOCK_TILE}`}
        />
      </section>

      <SectionRule label={`Activity · ${periodRange}`} />
      <section className="grid grid-cols-2 gap-2 md:grid-cols-[repeat(auto-fit,minmax(190px,1fr))] md:gap-3.5">
        <button type="button" onClick={() => drillPeriod("Income", { kind: "income" })} className="block h-full text-left rounded-2xl" title="See these transactions">
          <StatTile label="Income" value={formatUsd(totalIncome)} caption={periodLabel} className="h-full" />
        </button>
        <button type="button" onClick={() => drillPeriod("Spending", { kind: "spend" })} className="block h-full text-left rounded-2xl" title="See these transactions">
          <StatTile label="Spending" value={formatUsd(totalSpending)} caption={periodLabel} className="h-full" />
        </button>
        <StatTile
          label="Invested"
          value={formatUsd(totalInvested)}
          caption={investedPct !== null ? `${investedPct}% of income · ${periodLabel}` : periodLabel}
        />
        <StatTile
          label="Net savings"
          value={formatUsd(netSavings, { sign: true })}
          tone={netSavings >= 0 ? "good" : "critical"}
          caption={savingsPct !== null ? `${savingsPct}% of income · ${periodLabel}` : periodLabel}
        />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5 items-stretch">
      <Card className="lg:col-span-2">
        <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Net worth</div>
        <div
          className="font-[var(--font-display)] italic text-2nd text-muted"
          title="IOUs are your Splitwise balance (carried forward from the last day it was captured) plus business-trip spend still waiting to be reimbursed."
        >
          Cash + investments + IOUs, with debt below zero, {periodLabel}.
          {netWorthIsApproximate ? " Reconstructed from balances and history, not exact daily snapshots." : ""}
        </div>
        <NetWorthCompositionChart points={compositionPoints} />
      </Card>

      <Card className="flex flex-col">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Savings rate</div>
            <div className="font-[var(--font-display)] italic text-2nd text-muted">Each day&rsquo;s rate over the last 30 days, {periodLabel}</div>
          </div>
          {avgSavingsRate !== null && (
            <div className="text-right shrink-0">
              <div
                className={`font-[var(--font-display)] text-[22px] font-semibold tabular-nums leading-none ${
                  avgSavingsRate >= 0 ? "text-good" : "text-critical"
                }`}
              >
                <AnimatedNumber value={`${avgSavingsRate}%`} />
              </div>
              <div className="text-cap text-muted mt-0.5">avg, {periodLabel}</div>
            </div>
          )}
        </div>
        <div className="mt-2 flex-1 flex flex-col justify-center">
          <SavingsRateChart points={ratePoints} />
        </div>
      </Card>

      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-stretch">

        <Card className="flex flex-col">
          <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Spend breakdown</div>
          <div className="font-[var(--font-display)] italic text-2nd text-muted mb-1">
            {periodLabel}. Tap a category to see its merchants.
          </div>
          {treemapCategories.length > 0 ? (
            <SpendTreemap
              categories={treemapCategories}
              onDrill={(category, merchant) =>
                drillPeriod(merchant ? `${merchant} (${category})` : category, { kind: "spend", categories: [category], merchant })
              }
            />
          ) : (
            <EmptyPeriod />
          )}
        </Card>

        <Card className="flex flex-col">
          <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Income bridge</div>
          <div className="font-[var(--font-display)] italic text-2nd text-muted mb-1">Where income went, {periodLabel}</div>
          {waterfall.income > 0 || waterfall.categories.length > 0 ? (
            <div className="flex-1 flex flex-col justify-center">
              <WaterfallChart
              income={waterfall.income}
              categories={waterfall.categories}
              plotHeight={300}
              onRowClick={(name, kind) =>
                kind === "income"
                  ? drillPeriod("Income", { kind: "income" })
                  : drillPeriod(name, { kind: "spend", categories: name === "Everything else" ? waterfall.restNames : [name] })
              }
            />
            </div>
          ) : (
            <EmptyPeriod />
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-stretch">

      <Card className="flex flex-col">
        <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Cash in &amp; out</div>
        <div className="font-[var(--font-display)] italic text-2nd text-muted mb-1">
          Each {SUB_GRAIN_WORD[cashGrain]}, {periodLabel}. Tap a bar for its transactions.
          <InfoTip label="About cash in and out" className="ml-1">
            Money into and out of your accounts, on the day it moved. Transfers between your accounts and card payments
            aren&rsquo;t counted; money you invest shows on hover.
          </InfoTip>
        </div>
        {cashMonths.length > 0 ? (
          <div className="mt-auto">
            <CashFlowChart
              months={cashMonths}
              labels={{ in: "Cash in", out: "Cash out", net: "Net" }}
              avgSuffix={AVG_SUFFIX[cashGrain]}
              selectedIndex={pickedIndex >= 0 ? pickedIndex : undefined}
              onSelect={(i) => {
                const key = cashRows[i]?.key;
                if (!key) return;
                setCashPick(pickedKey === key ? null : { scope: pickScope, key });
              }}
              tooltipExtra={(i) => [{ label: "Invested", value: signedMoney(cashRows[i]?.invested ?? 0) }]}
              onBarClick={(i, side) => {
                const row = cashRows[i];
                if (!row) return;
                drill({
                  title: `${side === "in" ? "Cash in" : "Cash out"} · ${row.label}`,
                  kind: side === "in" ? "cash_in" : "cash_out",
                  ...bucketRange(row.key, cashGrain),
                });
              }}
            />
            <div className="flex items-center gap-3 text-cap text-muted mt-1">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-[3px] bg-[var(--cat-1)]" /> Cash in
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-[3px] bg-[var(--cat-2)]" /> Cash out
              </span>
            </div>
            <CashFigures row={cashFiguresRow} />
          </div>
        ) : (
          <EmptyPeriod />
        )}
      </Card>

      <Card>
        <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Top merchants</div>
        <div className="font-[var(--font-display)] italic text-2nd text-muted mb-1">By spend, {periodLabel}</div>
        <TopMerchantsList merchants={topMerchants} onSelect={(name) => drillPeriod(name, { kind: "spend", merchant: name })} />
      </Card>
      </div>
    </div>
  );
}

function signedMoney(v: number): string {
  return formatUsd(v, { sign: true });
}

// The selected period's figures under the chart: Net and Invested aren't
// bars (one big investing month would flatten every other column), so
// they're spelled out here.
function CashFigures({ row }: { row: { label: string; income: number; expense: number; invested: number } }) {
  const net = row.income - row.expense;
  const items: { label: string; value: string; tone?: string }[] = [
    { label: "Cash in", value: formatUsd(row.income) },
    { label: "Cash out", value: formatUsd(row.expense) },
    { label: "Net", value: signedMoney(net), tone: net >= 0 ? "text-good" : "text-critical" },
    { label: "Invested", value: signedMoney(row.invested) },
  ];
  return (
    <div className="mt-3 pt-3 border-t border-line">
      <div className="text-cap text-muted mb-1.5">{row.label}</div>
      <div className="grid grid-cols-4 gap-2">
        {items.map((it) => (
          <div key={it.label} className="min-w-0">
            <div className="text-axis uppercase tracking-wide text-muted truncate">{it.label}</div>
            <div className={`font-mono text-[14px] font-semibold tabular-nums truncate ${it.tone ?? ""}`}>{it.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Balance tiles (a level on one day) get their own shade, so they don't read
// as more of the period's flow figures below them.
const STOCK_TILE = "!bg-[color-mix(in_srgb,var(--accent)_7%,var(--surface))]";

/** A small caps label with a rule running out to the right — splits the tile groups. */
function SectionRule({ label }: { label: string }) {
  return (
    <div role="separator" aria-label={label} className="flex items-center gap-3 -mb-1">
      <span className="text-axis uppercase tracking-wide font-semibold text-muted whitespace-nowrap">{label}</span>
      <span className="flex-1 border-t border-line-strong" />
    </div>
  );
}

function EmptyPeriod() {
  return <p className="py-6 text-2nd text-muted">No activity in this period.</p>;
}

function PeriodNav({
  setPeriodOffset,
  canGoBack,
  canGoForward,
}: {
  setPeriodOffset: (updater: (prev: number) => number) => void;
  canGoBack: boolean;
  canGoForward: boolean;
}) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      <button
        onClick={() => setPeriodOffset((p) => p + 1)}
        disabled={!canGoBack}
        aria-label="Previous period"
        className="w-7 h-7 flex items-center justify-center rounded-lg border border-line-strong text-ink-secondary disabled:opacity-30 hover:bg-surface-hover hover:text-ink"
      >
        <ChevronLeft size={14} />
      </button>
      <button
        onClick={() => setPeriodOffset((p) => Math.max(0, p - 1))}
        disabled={!canGoForward}
        aria-label="Next period"
        className="w-7 h-7 flex items-center justify-center rounded-lg border border-line-strong text-ink-secondary disabled:opacity-30 hover:bg-surface-hover hover:text-ink"
      >
        <ChevronRight size={14} />
      </button>
    </div>
  );
}
