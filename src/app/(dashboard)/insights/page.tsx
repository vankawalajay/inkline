import { createClient } from "@/lib/supabase/server";
import { InsightsDashboard, type ExpenseTx, type TopCategory } from "@/components/insights-dashboard";
import { RecurringChargesList } from "@/components/recurring-charges-list";
import { detectRecurringCharges } from "@/lib/recurring-charges";
import { cashAmount, incomeAmount, investedAmount, isCashFlow, one, reportDate, spendAmount } from "@/lib/tx-helpers";
import { isInvestmentAccountType } from "@/lib/account-types";
import type { DailyFlow, DailyValue } from "@/lib/bucketing";
import { formatUsd } from "@/lib/format";
import { fetchAllRows } from "@/lib/paginate";
import { fetchFriendBalancesSafe } from "@/lib/splitwise";
import { getUserCredential } from "@/lib/credentials";
import { loadWorkReceivables, workReceivableAsOf } from "@/lib/trips-data";
import { Card } from "@/components/ui/card";
import { getCronRunTimes } from "@/lib/cron-runs";
import { formatRelativeTime } from "@/lib/format-relative-time";
import { localToday, activeMonthStart } from "@/lib/local-time";
import { getUserSettings } from "@/lib/user-settings";
import { PageActions } from "@/components/page-actions";
import { ConnectionsStatus } from "@/components/connections-status";
import Link from "next/link";

function dateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export default async function InsightsPage() {
  const supabase = await createClient();

  const today = localToday((await getUserSettings()).timeZone);
  // Same grace-period anchor Overview/Budget/Goals use (src/lib/local-
  // time.ts) — only for "which month is the active one" concepts below
  // (the trailing-window anchor, the monthly-grain default view); the
  // daily balance/cash-flow series still runs all the way to real `today`
  // since those are continuous, as-of-right-now figures.
  const activeMonthDate = activeMonthStart(today);
  const twelveMonthsAgo = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - 11, 1);

  // Fired alongside the main batch, not inside it — same isolation reason
  // as page.tsx: Splitwise is optional, a missing/unconfigured key or
  // outage must degrade to "$0 contribution," not fail this page via
  // Promise.all.
  const splitwiseKey = await getUserCredential(supabase, "splitwise");
  const splitwiseBalancesPromise = splitwiseKey ? fetchFriendBalancesSafe(splitwiseKey) : Promise.resolve([]);
  // Only relevant without a live connection — hand-tracked owed/owe totals
  // feed net worth the same way live balances would (see splitwiseNet
  // below), so someone without Splitwise connected isn't just silently
  // missing from their own net-worth figure.
  const manualBalancePromise = splitwiseKey
    ? Promise.resolve(null)
    : supabase.from("manual_splitwise_balances").select("owed_to_you, you_owe").maybeSingle().then((r) => r.data);

  const [allTx, { data: accounts }, cronRuns, { data: balanceSnapshots }] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select(
          "posted_date, effective_date, amount, merchant, display_name, source, flow, flow_reason, is_reimbursable, account_id, category:categories(name, color_slot), account:accounts(type, name)",
        )
        .gte("posted_date", twelveMonthsAgo.toISOString().slice(0, 10))
        .order("posted_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase.from("accounts").select("id, type, balance").eq("is_active", true),
    getCronRunTimes(supabase),
    supabase
      .from("account_balance_snapshots")
      .select("account_id, snapshot_date, balance")
      .gte("snapshot_date", twelveMonthsAgo.toISOString().slice(0, 10)),
  ]);

  const transactions = allTx;
  const cashFlowTx = transactions.filter(isCashFlow);
  const hasAnyData = transactions.length > 0;

  const earliest = transactions.length ? parseLocalDate(transactions[0].posted_date) : today;
  const dayCount = Math.max(1, Math.floor((today.getTime() - earliest.getTime()) / 86400000) + 1);
  const monthsAvailable =
    (activeMonthDate.getFullYear() - earliest.getFullYear()) * 12 + (activeMonthDate.getMonth() - earliest.getMonth()) + 1;
  const monthCount = Math.min(12, Math.max(1, monthsAvailable));

  // --- KPIs: current snapshot, not grain-dependent ---
  const withBalance = (accounts ?? []).filter((a) => a.balance !== null) as { id: string; type: string; balance: number }[];
  const totalCash = withBalance.filter((a) => a.type === "checking" || a.type === "savings").reduce((s, a) => s + a.balance, 0);
  const totalInvestments = withBalance.filter((a) => isInvestmentAccountType(a.type)).reduce((s, a) => s + a.balance, 0);
  const totalDebt = withBalance.filter((a) => a.type === "credit_card").reduce((s, a) => s + Math.max(0, -a.balance), 0);

  const [friendBalances, manualBalance, work] = await Promise.all([
    splitwiseBalancesPromise,
    manualBalancePromise,
    loadWorkReceivables(supabase),
  ]);
  const hasManualBalance = manualBalance != null && (manualBalance.owed_to_you !== 0 || manualBalance.you_owe !== 0);
  const owedByWork = work.total;
  // Whether the IOU KPI has anything real to show at all — a live
  // connection with balances, a hand-tracked figure, or unreimbursed
  // business-trip spend — as opposed to genuinely "Not connected."
  const hasSplitwiseFigure = friendBalances.length > 0 || hasManualBalance || owedByWork > 0;
  const splitwiseNet = friendBalances.length > 0
    ? friendBalances.reduce((s, f) => s + f.amount, 0)
    : hasManualBalance
      ? manualBalance.owed_to_you - manualBalance.you_owe
      : 0;
  const iouNet = splitwiseNet + owedByWork;
  const netWorthKPI = totalCash + totalInvestments - totalDebt + iouNet;

  // --- Splitwise has no historical-balance API — this app has been
  // capturing today's live figure opportunistically on every page load
  // since whenever that first shipped (there's no dedicated Splitwise sync
  // cron to hook this into instead), which by now is real daily history
  // for the Net worth chart to use instead of flat-lining today's value
  // across the whole period. Best-effort: a failed write here shouldn't
  // break the page, it just means no snapshot for today.
  const [, { data: allSplitwiseSnapshots }] = await Promise.all([
    supabase
      .from("splitwise_balance_snapshots")
      .upsert({ snapshot_date: dateStr(today), net_balance: splitwiseNet }, { onConflict: "owner_id,snapshot_date" }),
    supabase
      .from("splitwise_balance_snapshots")
      .select("snapshot_date, net_balance")
      .gte("snapshot_date", twelveMonthsAgo.toISOString().slice(0, 10))
      .lt("snapshot_date", dateStr(today))
      .order("snapshot_date", { ascending: true }),
  ]);

  // Same carry-forward technique as account balances below (balanceAsOf) —
  // the closest known snapshot on or before a given day, falling back to
  // the earliest snapshot ever captured for anything older than that (not
  // today's value — that would just reintroduce the flat-line problem for
  // the oldest, least-recent part of the chart instead of the most-recent
  // part).
  const splitwiseSeries = [...(allSplitwiseSnapshots ?? []).map((s) => ({ date: s.snapshot_date, balance: s.net_balance })), { date: dateStr(today), balance: splitwiseNet }];
  function resolvedSplitwise(asOf: string): number {
    if (splitwiseSeries.length === 0) return splitwiseNet;
    let result = splitwiseSeries[0].balance;
    for (const p of splitwiseSeries) {
      if (p.date <= asOf) result = p.balance;
      else break;
    }
    return result;
  }

  // --- Dense daily cash-flow series (every calendar day, zero-filled) ---
  const flowByDay = new Map<string, { income: number; expense: number }>();
  for (const t of cashFlowTx) {
    const key = reportDate(t);
    const e = flowByDay.get(key) ?? { income: 0, expense: 0 };
    e.income += incomeAmount(t);
    e.expense += spendAmount(t);
    flowByDay.set(key, e);
  }
  const dailyFlow: DailyFlow[] = [];
  for (let i = 0; i < dayCount; i++) {
    const d = new Date(earliest.getFullYear(), earliest.getMonth(), earliest.getDate() + i);
    const key = dateStr(d);
    const e = flowByDay.get(key) ?? { income: 0, expense: 0 };
    dailyFlow.push({ date: key, income: e.income, expense: e.expense });
  }

  // --- Dense daily cash in/out series (cash basis: real money across the
  // edge of your accounts on the day it moved — see cashAmount) ---
  const cashByDay = new Map<string, { income: number; expense: number }>();
  for (const t of transactions) {
    const c = cashAmount(t);
    if (c === 0) continue;
    const e = cashByDay.get(t.posted_date) ?? { income: 0, expense: 0 };
    if (c > 0) e.income += c;
    else e.expense -= c;
    cashByDay.set(t.posted_date, e);
  }
  const dailyCashFlow: DailyFlow[] = [];
  for (let i = 0; i < dayCount; i++) {
    const d = new Date(earliest.getFullYear(), earliest.getMonth(), earliest.getDate() + i);
    const key = dateStr(d);
    const e = cashByDay.get(key) ?? { income: 0, expense: 0 };
    dailyCashFlow.push({ date: key, income: e.income, expense: e.expense });
  }

  // --- Dense daily net investment-contribution series (money moved into
  // investment accounts, minus withdrawals). Not cash flow, so its own pass
  // over the raw transactions rather than reusing cashFlowTx. ---
  const investedByDay = new Map<string, number>();
  for (const t of transactions) {
    const amount = investedAmount(t);
    if (amount === 0) continue;
    const key = reportDate(t);
    investedByDay.set(key, (investedByDay.get(key) ?? 0) + amount);
  }
  const dailyContributions: DailyValue[] = [];
  for (let i = 0; i < dayCount; i++) {
    const d = new Date(earliest.getFullYear(), earliest.getMonth(), earliest.getDate() + i);
    const key = dateStr(d);
    dailyContributions.push({ date: key, value: investedByDay.get(key) ?? 0 });
  }

  // --- Balance reconstruction (shared by Net worth + Debt) ---
  // account_balance_snapshots holds the REAL reported balance for whatever
  // dates actually got synced — the ground truth. But it doesn't cover
  // every account for the full window (checking/savings/credit_card only
  // started getting snapshotted recently; investment accounts have deeper
  // history), so days without a snapshot fall back to reconstructing from
  // transactions: walk each account's transactions backward from its
  // current balance to recover what it must have been. That fallback is
  // sound for cash (a checking balance only moves via discrete
  // transactions) but systematically wrong for investment accounts, whose
  // balance also moves with the market price of what's held — a
  // transaction-only walk silently assumes zero market movement between
  // transactions, which is why a real snapshot is preferred whenever one
  // exists instead of ever trusting the reconstruction for those days.
  const snapshotsByAccount = new Map<string, Map<string, number>>();
  for (const s of balanceSnapshots ?? []) {
    const byDate = snapshotsByAccount.get(s.account_id) ?? new Map<string, number>();
    byDate.set(s.snapshot_date, s.balance);
    snapshotsByAccount.set(s.account_id, byDate);
  }
  const txByAccount = new Map<string, { date: string; amount: number }[]>();
  for (const t of transactions) {
    if (!t.account_id) continue;
    const arr = txByAccount.get(t.account_id) ?? [];
    arr.push({ date: t.posted_date, amount: t.amount });
    txByAccount.set(t.account_id, arr);
  }
  const perAccountSeries = new Map<string, { date: string; balance: number }[]>();
  for (const acct of withBalance) {
    const txs = (txByAccount.get(acct.id) ?? []).slice().sort((a, b) => a.date.localeCompare(b.date));
    let running = acct.balance;
    const series: { date: string; balance: number }[] = [];
    for (let i = txs.length - 1; i >= 0; i--) {
      series.push({ date: txs[i].date, balance: running });
      running -= txs[i].amount;
    }
    series.reverse();
    perAccountSeries.set(acct.id, series);
  }
  function balanceAsOf(series: { date: string; balance: number }[], asOf: string, currentBalance: number): number {
    if (series.length === 0) return currentBalance;
    let result = series[0].balance;
    for (const p of series) {
      if (p.date <= asOf) result = p.balance;
      else break;
    }
    return result;
  }
  function resolvedBalance(acct: { id: string; balance: number }, asOf: string): number {
    const snapshot = snapshotsByAccount.get(acct.id)?.get(asOf);
    return snapshot !== undefined ? snapshot : balanceAsOf(perAccountSeries.get(acct.id) ?? [], asOf, acct.balance);
  }
  const dailyCash: DailyValue[] = [];
  const dailyInvestments: DailyValue[] = [];
  const dailyDebt: DailyValue[] = [];
  const dailySplitwise: DailyValue[] = [];
  const cashAccounts = withBalance.filter((a) => a.type === "checking" || a.type === "savings");
  const investAccounts = withBalance.filter((a) => isInvestmentAccountType(a.type));
  const debtAccounts = withBalance.filter((a) => a.type === "credit_card");
  function sumBalances(accts: typeof withBalance, key: string): number {
    let sum = 0;
    for (const acct of accts) sum += resolvedBalance(acct, key);
    return sum;
  }
  for (let i = 0; i < dayCount; i++) {
    const d = new Date(earliest.getFullYear(), earliest.getMonth(), earliest.getDate() + i);
    const key = dateStr(d);
    dailyCash.push({ date: key, value: Math.round(sumBalances(cashAccounts, key)) });
    dailyInvestments.push({ date: key, value: Math.round(sumBalances(investAccounts, key)) });
    dailyDebt.push({ date: key, value: Math.round(debtAccounts.reduce((s, a) => s + Math.max(0, -resolvedBalance(a, key)), 0)) });
    dailySplitwise.push({ date: key, value: Math.round(resolvedSplitwise(key) + workReceivableAsOf(work.trips, key)) });
  }
  const netWorthIsApproximate = withBalance.some((a) => (txByAccount.get(a.id)?.length ?? 0) === 0);

  // --- Raw expense transactions, handed to the client for grain-reactive
  // category trends + windowed top merchants (both need to re-slice when
  // the granularity control changes, which can only happen client-side). ---
  // Refunds come through as negative amounts so they net against the
  // category/merchant they came back from.
  const expenseTx: ExpenseTx[] = cashFlowTx
    .filter((t) => spendAmount(t) !== 0)
    .map((t) => {
      const cat = one(t.category);
      return {
        date: reportDate(t),
        amount: spendAmount(t),
        merchant: t.display_name ?? t.merchant,
        categoryName: cat?.name ?? "Uncategorized",
      };
    });

  const categoryColorSlot = new Map<string, number>();
  for (const t of cashFlowTx) {
    if (spendAmount(t) === 0) continue;
    const cat = one(t.category);
    categoryColorSlot.set(cat?.name ?? "Uncategorized", cat?.color_slot ?? 4);
  }
  const categoryTotalsForRanking = new Map<string, number>();
  for (const t of expenseTx) {
    categoryTotalsForRanking.set(t.categoryName, (categoryTotalsForRanking.get(t.categoryName) ?? 0) + t.amount);
  }
  // Only 12 color slots exist for ~20 categories, so two categories sharing
  // one slot (e.g. Dining & takeout and Transportation both = 2) is normal
  // and invisible almost everywhere — but Category trends shows several of
  // them side by side with color as the only way to tell them apart, so a
  // collision there reads as a real bug. Keep each category's own
  // persistent slot whenever possible (color should follow the entity, not
  // reshuffle every time the top-6 set changes) and only bump the
  // lower-ranked category to a free slot on an actual clash within this
  // specific set.
  const usedColorSlots = new Set<number>();
  const topCategories: TopCategory[] = [...categoryTotalsForRanking.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name]) => {
      const nativeSlot = categoryColorSlot.get(name) ?? 4;
      const slot = usedColorSlots.has(nativeSlot)
        ? ([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].find((s) => !usedColorSlots.has(s)) ?? nativeSlot)
        : nativeSlot;
      usedColorSlots.add(slot);
      return { name, colorSlot: slot };
    });

  // Every category (not just the top 6) — Spend breakdown needs a color for
  // whichever category the selected period actually contains, not just the
  // ones that rank highest across the whole 12-month fetch.
  const allCategories: TopCategory[] = [...categoryColorSlot.entries()].map(([name, colorSlot]) => ({ name, colorSlot }));

  // Kept independent of the grain selector on purpose — detecting a monthly
  // pattern needs full history regardless of what resolution you're viewing.
  const recurringCharges = detectRecurringCharges(cashFlowTx);
  const monthlyRecurringTotal = Math.round(
    recurringCharges.filter((c) => c.cadence === "Monthly" && c.count >= 3).reduce((s, c) => s + c.avgAmount, 0),
  );

  return (
    <>
      <header className="flex items-start justify-between gap-3 px-4 md:px-8 pt-6">
        <div>
          <h1 className="font-[var(--font-display)] text-[27px] font-semibold tracking-tight">Insights</h1>
          <p className="font-[var(--font-display)] italic text-muted text-[14px] mt-1">
            Patterns across your last {monthCount} month{monthCount === 1 ? "" : "s"}.
          </p>
          <p className="text-cap text-muted mt-1">Data last synced {formatRelativeTime(cronRuns.daily_accounts)}</p>
        </div>
        <PageActions status={<ConnectionsStatus />}>
          <Link href="/settings" className="rounded-xl bg-accent text-paper text-[14px] font-semibold px-4 py-2 text-center">
            Manage accounts
          </Link>
        </PageActions>
      </header>

      <main className="px-4 md:px-8 pb-10 pt-5">
          {!hasAnyData ? (
            <p className="text-[14px] text-muted mt-10 text-center">Import some transactions first to see patterns here.</p>
          ) : (
            <div className="flex flex-col gap-3.5">
              <InsightsDashboard
                balances={{
                  cash: totalCash,
                  investments: totalInvestments,
                  debt: totalDebt,
                  iou: hasSplitwiseFigure ? iouNet : null,
                  iouNote:
                    owedByWork > 0
                      ? `incl. ${formatUsd(owedByWork)} owed by work`
                      : hasManualBalance && friendBalances.length === 0
                        ? "tracked by hand"
                        : null,
                  netWorth: netWorthKPI,
                }}
                dailyFlow={dailyFlow}
                dailyCashFlow={dailyCashFlow}
                dailyCash={dailyCash}
                dailyInvestments={dailyInvestments}
                dailyDebt={dailyDebt}
                dailySplitwise={dailySplitwise}
                netWorthIsApproximate={netWorthIsApproximate}
                dailyContributions={dailyContributions}
                expenseTx={expenseTx}
                topCategories={topCategories}
                allCategories={allCategories}
                today={dateStr(today)}
                activeMonthKey={dateStr(activeMonthDate).slice(0, 7)}
              />

              <Card>
                <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Recurring charges</div>
                <div className="font-[var(--font-display)] italic text-2nd text-muted mb-3">
                  Detected from repeat merchant, account, and timing across your full history.
                </div>
                <RecurringChargesList charges={recurringCharges} monthlyTotal={monthlyRecurringTotal} />
              </Card>
            </div>
          )}
      </main>
    </>
  );
}
