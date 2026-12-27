import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { type MonthFlow } from "@/components/cash-flow-chart";
import { IncomeExpensesCard } from "@/components/income-expenses-card";
import { CategoryBars } from "@/components/category-bars";
import { MiniTrend } from "@/components/ui/mini-trend";
import { cashAmount, flowBadge, flowOf, incomeAmount, investedAmount, isCashFlow, one, reportDate, spendAmount } from "@/lib/tx-helpers";
import { fetchFriendBalancesSafe } from "@/lib/splitwise";
import { getUserCredential } from "@/lib/credentials";
import { loadWorkReceivables } from "@/lib/trips-data";
import { rollingSavingsRate, type DailyFlow } from "@/lib/bucketing";
import {
  buildExpenseCategoryBudgets,
  applyAmortizations,
  spreadPaidInMonth,
  spreadSlicesInMonth,
  spreadSchedule,
  totalBudgetForMonth,
  budgetCategoryId,
  otherCategoryId,
  totalBudget as totalExpenseBudget,
  totalActualThisMonth as totalExpenseActualThisMonth,
} from "@/lib/budget-totals";
import { budgetPace } from "@/lib/budget-engine";
import { BudgetStreakCalendar, type CalendarMonth } from "@/components/budget-streak-calendar";
import { SpreadPaymentsCard } from "@/components/spread-payments-card";
import { Card } from "@/components/ui/card";
import { StatTile } from "@/components/ui/stat-tile";
import { PageActions } from "@/components/page-actions";
import { InfoTip } from "@/components/ui/info-tip";
import { DrillTrigger } from "@/components/drilldown";
import { monthRange, type DrillFilter } from "@/lib/drilldown";
import { ConnectionsStatus } from "@/components/connections-status";
import { fetchAllRows } from "@/lib/paginate";
import { getCronRunTimes } from "@/lib/cron-runs";
import { formatRelativeTime } from "@/lib/format-relative-time";
import { formatUsd } from "@/lib/format";
import { getUserSettings } from "@/lib/user-settings";
import { localToday, localHour, activeMonthStart, isInMonthRolloverGrace, MONTH_ROLLOVER_GRACE_DAYS, ordinalSuffix } from "@/lib/local-time";
import { overviewGreeting } from "@/lib/greeting";

const SAVINGS_RATE_WINDOW_DAYS = 90;

function dateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// `new Date("2026-08-01")` parses a date-only string as UTC midnight, but
// monthStart/monthEnd boundaries below are built with `new Date(y, m, d)`,
// which is local-timezone midnight — on a server running in UTC (Vercel)
// those happen to line up, but on a local dev machine in any other
// timezone they don't, silently shifting day-1-of-month transactions into
// the wrong bucket. Parsing the string's own y/m/d components directly
// sidesteps the mismatch entirely, matching insights/page.tsx's
// parseLocalDate.
function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function monthLabel(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "short" });
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export default async function OverviewPage() {
  const supabase = await createClient();

  const settings = await getUserSettings();
  const today = localToday(settings.timeZone);
  // Same grace-period concept as the Budget tab (src/lib/local-time.ts) —
  // expenses take a few days to fully post, so "which month is active"
  // stays on the prior month through the grace window rather than flipping
  // on the 1st. `activeMonthDate` is used everywhere below that means "the
  // month currently being reported on" (trailing-window anchors, this-
  // month totals, budget pace); real `today` stays real for anything that
  // is genuinely "right now" (the weekday greeting, the rolling 90-day
  // savings rate's live end date, goal countdowns).
  const isGracePeriod = isInMonthRolloverGrace(today);
  const activeMonthDate = activeMonthStart(today);
  // "- 6" here, not "- 5": monthBuckets below only needs 6 months back
  // through the active month itself (i = 5..0), but familyMonthly wants 6
  // *completed* months before the active month (i = 6..1) — one month
  // earlier than monthBuckets' own earliest bucket, since it deliberately
  // excludes the still-in-progress active month. A "- 5" fetch window
  // silently starved familyMonthly's oldest bucket of any data at all
  // (rendering as a hard $0, not just a partial month) —
  // that month's remittances existed but the fetch started a month later.
  // Fetching one extra month is free for monthBuckets (it just
  // never builds a bucket that far back) and fixes familyMonthly for real.
  const sixMonthsAgo = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - 6, 1);
  const twelveMonthsAgo = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - 12, 1);
  const daysInActiveMonth = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() + 1, 0).getDate();
  const daysElapsedInActiveMonth = isGracePeriod ? daysInActiveMonth : today.getDate();

  // Fired alongside the main batch, not inside it — Splitwise is optional,
  // so a missing/unconfigured key or a Splitwise outage must degrade this
  // to "$0 contribution" rather than failing the whole page via Promise.all.
  const splitwiseKey = await getUserCredential(supabase, "splitwise");
  const splitwiseBalancesPromise = splitwiseKey ? fetchFriendBalancesSafe(splitwiseKey) : Promise.resolve([]);
  // Only relevant without a live connection — hand-tracked IOU balance
  // feeds this KPI and net worth the same way a live connection's balances
  // would, so someone without Splitwise connected doesn't just see a blank
  // "Connect Splitwise" card here.
  const manualBalancePromise = splitwiseKey
    ? Promise.resolve(null)
    : supabase.from("manual_splitwise_balances").select("owed_to_you, you_owe").maybeSingle().then((r) => r.data);
  const workReceivablesPromise = loadWorkReceivables(supabase);

  const [
    allTx,
    { data: accounts },
    { data: goals },
    { data: budgetRows },
    { data: budgetChanges },
    { data: budgetCategories },
    budgetTx,
    { data: amortizations },
    calendarTx,
    cronRuns,
  ] = await Promise.all([
      fetchAllRows((from, to) =>
        supabase
          .from("transactions")
          .select(
            "id, posted_date, effective_date, amount, merchant, display_name, source, flow, flow_reason, is_reimbursable, category:categories(name, color_slot, is_commitment), account:accounts(type)",
          )
          .gte("posted_date", sixMonthsAgo.toISOString().slice(0, 10))
          .order("posted_date", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      ),
      supabase.from("accounts").select("id, name, type, sync_mode, is_active, balance, sync_error").order("name"),
      supabase.from("goals").select("kind, label, target_value, suggested_value, target_date"),
      supabase.from("budgets").select("category_id, monthly_amount"),
      supabase.from("budget_changes").select("category_id, monthly_amount, changed_at"),
      supabase.from("categories").select("id, name, color_slot, kind, is_commitment, is_irregular").order("name"),
      // Lean, separate fetch (not the 6-month one above) so the budget
      // totals below get the same 12-month window the Budget tab uses for
      // irregular categories — without changing this page's own 6-month
      // chart/rolling-rate windows, which stay exactly as they were.
      fetchAllRows((from, to) =>
        supabase
          .from("transactions")
          .select("id, posted_date, effective_date, amount, flow, is_reimbursable, category:categories(id, kind), account:accounts(type)")
          .gte("posted_date", dateStr(twelveMonthsAgo))
          .order("posted_date", { ascending: true })
          .range(from, to),
      ),
      supabase
        .from("transaction_amortizations")
        .select(
          "transaction_id, months, transaction:transactions(id, posted_date, effective_date, amount, flow, is_reimbursable, merchant, display_name, category:categories(id, name, kind, color_slot, is_commitment))",
        ),
      // Full history, no lower bound — the streak calendar covers every
      // month on record, however many years that is, not just a trailing
      // window like the other fetches above.
      fetchAllRows((from, to) =>
        supabase
          .from("transactions")
          .select("id, posted_date, effective_date, amount, flow, is_reimbursable, category:categories(id, kind), account:accounts(type)")
          .order("posted_date", { ascending: true })
          .range(from, to),
      ),
      getCronRunTimes(supabase),
    ]);
  const lastImportedAt = cronRuns.daily_accounts;

  // Same budget lines the Budget tab shows (discretionary + fixed, budget-
  // or-suggestion fallback) — computed once here so Overview's numbers can
  // never drift from the ring/KPI figures on /budget.
  const budgetByCategory = new Map((budgetRows ?? []).map((b) => [b.category_id, b.monthly_amount]));
  const expenseBudgets = buildExpenseCategoryBudgets(
    applyAmortizations(budgetTx, amortizations ?? []),
    budgetCategories ?? [],
    budgetByCategory,
    activeMonthDate,
  );
  const budgetByName = new Map([...expenseBudgets.discretionary, ...expenseBudgets.fixedCosts].map((c) => [c.name, c.budget]));
  const totalBudgetSet = totalExpenseBudget(expenseBudgets);
  const totalSpentAllBudgeted = totalExpenseActualThisMonth(expenseBudgets);

  const roundOrNull = (n: number | null) => (n == null ? null : Math.round(n));

  // --- Budget streak calendar: every month on record, judged against the
  // budget that month actually had: your own budgets as they stood at that
  // month's end (from the budget_changes log), and for categories you hadn't
  // set, the suggestion as it would have been computed then. Months before
  // you set any budget had none, so they're grey. The current month uses
  // today's budget. Routed through the same
  // applyAmortizations() as the budget totals above — a month a lumpy
  // payment landed in shouldn't paint it red here while the pace figures
  // elsewhere on this same page already know better. ---
  const spreadCalendarTx = applyAmortizations(calendarTx, amortizations ?? []);
  const monthlyExpenseByKey = new Map<string, number>();
  const calendarOtherId = otherCategoryId(budgetCategories ?? []);
  for (const t of spreadCalendarTx) {
    const amount = spendAmount(t);
    // Same rule as the budget totals: uncategorized spending counts (under Other).
    if (amount === 0 || !budgetCategoryId(one(t.category), calendarOtherId)) continue;
    const mk = reportDate(t).slice(0, 7);
    monthlyExpenseByKey.set(mk, (monthlyExpenseByKey.get(mk) ?? 0) + amount);
  }
  const calendarMonthKeys = [...monthlyExpenseByKey.keys()].sort();
  const currentMonthKeyForCalendar = dateStr(activeMonthDate).slice(0, 7);

  const calendarMonths: CalendarMonth[] = [];
  const budgetByMonthKey = new Map<string, number | null>();
  if (calendarMonthKeys.length > 0 && totalBudgetSet > 0) {
    const [firstYear, firstMonthNum] = calendarMonthKeys[0].split("-").map(Number);
    const cursor = new Date(firstYear, firstMonthNum - 1, 1);
    const end = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth(), 1);
    while (cursor <= end) {
      const mk = dateStr(cursor).slice(0, 7);
      const actual = monthlyExpenseByKey.get(mk) ?? 0;
      const isCurrent = mk === currentMonthKeyForCalendar;
      const monthBudget = isCurrent
        ? totalBudgetSet
        : totalBudgetForMonth(spreadCalendarTx, budgetCategories ?? [], budgetChanges ?? [], mk);
      budgetByMonthKey.set(mk, monthBudget);
      calendarMonths.push({
        year: cursor.getFullYear(),
        monthIdx: cursor.getMonth(),
        status: isCurrent
          ? "current"
          : actual === 0 || monthBudget == null || monthBudget <= 0
            ? "none"
            : actual <= monthBudget
              ? "under"
              : "over",
        actual,
        budget: monthBudget ?? undefined,
        paceTone: isCurrent ? budgetPace(actual, totalBudgetSet, daysElapsedInActiveMonth, daysInActiveMonth).tone : undefined,
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
  }

  let budgetStreak = 0;
  for (let i = calendarMonths.length - 1; i >= 0; i--) {
    const m = calendarMonths[i];
    if (m.status === "current") continue;
    if (m.status !== "under") break;
    budgetStreak++;
  }


  const transactions = allTx;
  const hasAnyData = transactions.length > 0;

  // --- Bucket into the trailing 6 calendar months ---
  const monthBuckets: MonthFlow[] = [];
  for (let i = 5; i >= 0; i--) {
    const monthStart = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - i, 1);
    const monthEnd = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - i + 1, 1);
    const inMonth = transactions.filter((t) => {
      const d = parseLocalDate(reportDate(t));
      return d >= monthStart && d < monthEnd && isCashFlow(t);
    });
    monthBuckets.push({
      label: monthLabel(monthStart),
      monthKey: dateStr(monthStart).slice(0, 7),
      year: monthStart.getFullYear(),
      income: inMonth.reduce((s, t) => s + incomeAmount(t), 0),
      expense: inMonth.reduce((s, t) => s + spendAmount(t), 0),
      // Always partial for the active month, grace period included — a
      // once-a-month paycheck landing on the last day is exactly the kind
      // of thing still missing while its posting lag is why this month is
      // still "active" in the first place. Sealing the bar here would hide
      // CashFlowChart's dashed expected-income line right when it's most
      // needed, reading as "no more income coming" instead of "still
      // catching up." (Unlike the expense-pace assumption below, which is
      // about spend being basically settled by now, not income.)
      isPartial: i === 0,
    });
  }

  const thisMonth = monthBuckets[monthBuckets.length - 1];

  // The chart reads each expense bar against the budget line, so its bars
  // spread "count over N months" payments the same way the budget and
  // streak do — otherwise six months of insurance paints its month far over
  // budget (and above income) while the streak beside it says "under".
  // Full history so a payment made before the chart's window still
  // contributes its later slices. The KPI tiles keep real money out.
  const spreadExpenseByMonth = new Map<string, number>();
  for (const t of spreadCalendarTx) {
    if (!isCashFlow(t)) continue;
    const mk = reportDate(t).slice(0, 7);
    spreadExpenseByMonth.set(mk, (spreadExpenseByMonth.get(mk) ?? 0) + spendAmount(t));
  }
  // The bars judge the budget, so they're spread; but "Saved" in the
  // tooltip uses real spending (see THE RULE at applyAmortizations), and a
  // month a spread payment was paid in names it.
  const chartMonths: MonthFlow[] = monthBuckets.map((m, idx) => {
    const monthStart = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - (monthBuckets.length - 1 - idx), 1);
    const mk = dateStr(monthStart).slice(0, 7);
    return {
      ...m,
      expense: Math.round((spreadExpenseByMonth.get(mk) ?? 0) * 100) / 100,
      realExpense: m.expense,
      spreadPaid: spreadPaidInMonth(amortizations ?? [], mk),
      budget: budgetByMonthKey.has(mk) ? roundOrNull(budgetByMonthKey.get(mk)!) : undefined,
    };
  });
  const spreadItems = spreadSchedule(amortizations ?? [], dateStr(activeMonthDate).slice(0, 7));

  // Cash view: real money in and out of your accounts each month, on the
  // day it moved — no spreading, transfers and card payments left out (see
  // cashAmount). Investing is its own figure, shown in the tooltip.
  const cashMonths: MonthFlow[] = [];
  const investedByMonth: number[] = [];
  for (let i = 5; i >= 0; i--) {
    const monthStart = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - i, 1);
    const monthEnd = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - i + 1, 1);
    let cashIn = 0;
    let cashOut = 0;
    let invested = 0;
    for (const t of transactions) {
      const d = parseLocalDate(t.posted_date);
      if (d < monthStart || d >= monthEnd) continue;
      const c = cashAmount(t);
      if (c > 0) cashIn += c;
      else cashOut -= c;
      invested += investedAmount(t);
    }
    cashMonths.push({ label: monthLabel(monthStart), monthKey: dateStr(monthStart).slice(0, 7), year: monthStart.getFullYear(), income: cashIn, expense: cashOut, isPartial: i === 0 });
    investedByMonth.push(invested);
  }

  // Full-month income projection for the chart's still-in-progress current
  // month — trailing average of the last (up to) 3 complete months, same
  // convention used everywhere else on this page for "what a partial month
  // is on track for."
  const completeMonthIncomes = monthBuckets.filter((m) => !m.isPartial).map((m) => m.income);
  const expectedIncomeThisMonth =
    completeMonthIncomes.length > 0
      ? Math.round(completeMonthIncomes.slice(-3).reduce((s, v) => s + v, 0) / Math.min(3, completeMonthIncomes.length))
      : 0;

  // Family remittances (the "Family remittance" category — Wise/Remitly/
  // Xoom/etc. transfers out to family). Computed straight from
  // transactions, same as every other KPI here — family_commitments exists
  // in the schema but nothing ever writes to it, so it always rendered
  // "not tracked yet"; deriving this from real categorized spend instead
  // is both simpler and always accurate.
  //
  // Remittances often go out once a month, sometimes near month-end —
  // so counting the still-in-progress current month would show $0 and a
  // false "down 100%" for most of every month, the same class of bug the
  // 90-day rolling savings rate above already exists to avoid. Using the
  // last 6 *completed* months instead sidesteps that, same fix in spirit.
  const familyMonthly: { label: string; total: number }[] = [];
  for (let i = 6; i >= 1; i--) {
    const monthStart = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - i, 1);
    const monthEnd = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - i + 1, 1);
    const total = transactions
      .filter((t) => {
        const d = parseLocalDate(reportDate(t));
        return d >= monthStart && d < monthEnd && one(t.category)?.name === "Family remittance";
      })
      .reduce((s, t) => s + spendAmount(t), 0);
    familyMonthly.push({ label: monthLabel(monthStart), total: Math.round(total) });
  }
  const familyThisMonth = familyMonthly[familyMonthly.length - 1].total;
  const familyThisMonthLabel = familyMonthly[familyMonthly.length - 1].label;
  const familyLastMonth = familyMonthly.length > 1 ? familyMonthly[familyMonthly.length - 2].total : null;
  const familyPrevLabel = familyMonthly.length > 1 ? familyMonthly[familyMonthly.length - 2].label : "";
  const familyChangePct = familyLastMonth && familyLastMonth > 0 ? ((familyThisMonth - familyLastMonth) / familyLastMonth) * 100 : null;

  // Emergency-buffer summary for the lightweight Overview card — full detail
  // and editing live on /goals. Same formula as there: 3 months of
  // essential/fixed spend (is_commitment), computed from the same
  // 6-month transaction fetch above rather than a second query.
  const threeMonthsAgo = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - 3, 1);
  const essentialTotal = transactions
    .filter((t) => {
      const cat = one(t.category);
      const d = parseLocalDate(reportDate(t));
      // Closed 3-month window ending at the active month's own start — an
      // unbounded top edge would let a handful of already-posted next-
      // month transactions leak into what's meant to be a clean 3-month
      // average, exactly the partial-month artifact this whole page's
      // grace period exists to avoid.
      return d >= threeMonthsAgo && d < activeMonthDate && cat?.is_commitment;
    })
    .reduce((s, t) => s + spendAmount(t), 0);
  const monthlyEssential = essentialTotal / 3;
  const suggestedBuffer = Math.round(monthlyEssential * 3);
  const emergencyGoal = (goals ?? []).find((g) => g.kind === "emergency_buffer");
  const bufferTarget = emergencyGoal?.target_value ?? suggestedBuffer;
  const currentLiquidForBuffer = (accounts ?? [])
    .filter((a) => a.is_active && (a.type === "checking" || a.type === "savings"))
    .reduce((s, a) => s + (a.balance ?? 0), 0);
  const bufferMonthsCovered = monthlyEssential > 0 ? currentLiquidForBuffer / monthlyEssential : null;

  // A calendar-month savings rate is volatile in a way that misleads rather
  // than informs: early in the month, before a paycheck lands, it can read
  // 0% even though nothing is actually wrong. A rolling 90-day window
  // smooths across pay cycles so the number reflects an actual trend
  // instead of "how far into the month is it right now."
  const dailyFlow: DailyFlow[] = [];
  const flowByDay = new Map<string, { income: number; expense: number }>();
  for (const t of transactions) {
    if (!isCashFlow(t)) continue;
    const key = reportDate(t);
    const e = flowByDay.get(key) ?? { income: 0, expense: 0 };
    e.income += incomeAmount(t);
    e.expense += spendAmount(t);
    flowByDay.set(key, e);
  }
  for (let d = new Date(sixMonthsAgo); d <= today; d.setDate(d.getDate() + 1)) {
    const key = dateStr(d);
    const e = flowByDay.get(key) ?? { income: 0, expense: 0 };
    dailyFlow.push({ date: key, income: e.income, expense: e.expense });
  }
  const rollingRates = rollingSavingsRate(dailyFlow, SAVINGS_RATE_WINDOW_DAYS);
  const savingsRate = rollingRates.length > 0 ? rollingRates[rollingRates.length - 1].value : 0;

  // Last completed month's net investment contributions — same completed-month
  // approach as Family remittance above, so a monthly_investing goal
  // doesn't show a misleading $0 for most of every month before that
  // month's contribution has actually happened yet.
  const investingLastMonthStart = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - 1, 1);
  const investingLastMonthEnd = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth(), 1);
  const investingLastMonthLabel = investingLastMonthStart.toLocaleDateString("en-US", { month: "long" });
  const investingLastMonth = transactions
    .filter((t) => {
      const d = parseLocalDate(reportDate(t));
      return d >= investingLastMonthStart && d < investingLastMonthEnd;
    })
    .reduce((s, t) => s + investedAmount(t), 0);

  // Goals that have a real, computable "actual" value get a progress bar on
  // Overview, same treatment as the emergency buffer; custom goals (e.g.
  // adopted suggestions) don't have an automatic actual value, so they just
  // list as label + target.
  const barGoals = (goals ?? [])
    .filter((g): g is typeof g & { kind: "savings_rate" | "monthly_investing" } => g.kind === "savings_rate" || g.kind === "monthly_investing")
    .map((g) => ({
      label: g.label,
      actual: g.kind === "savings_rate" ? savingsRate : Math.round(investingLastMonth),
      target: g.target_value,
      unit: g.kind === "savings_rate" ? "%" : "$",
    }));
  const customGoalsList = (goals ?? []).filter((g) => g.kind === "custom");

  // --- This month's category breakdown ---
  const thisMonthStart = startOfMonth(activeMonthDate);
  const thisMonthEnd = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() + 1, 1);
  // Spread payments stay out of the category rows: what this month carries
  // of them is its own "Spread payments" row below, at the slice, not the
  // full payment.
  const spreadTxIds = new Set((amortizations ?? []).map((a) => a.transaction_id));
  const categoryTotals = new Map<string, { amount: number; colorSlot: number }>();
  for (const t of transactions) {
    if (spreadTxIds.has(t.id)) continue;
    const amount = spendAmount(t);
    if (amount === 0) continue;
    const d = parseLocalDate(reportDate(t));
    // Closed range during the grace period too — otherwise a few already-
    // posted next-month transactions would silently get counted under the
    // still-displayed prior month's "by category" breakdown.
    if (d < thisMonthStart || d >= thisMonthEnd) continue;
    const cat = one(t.category);
    const name = cat?.name ?? "Uncategorized";
    const colorSlot = cat?.color_slot ?? 4;
    const existing = categoryTotals.get(name) ?? { amount: 0, colorSlot };
    existing.amount += amount;
    categoryTotals.set(name, existing);
  }
  // "Where it went" as an addition table:
  //   every category's spend this month (spread payments left out)
  //   + this month's slice of spread payments (one stacked bar, by category)
  //   = total spend, as counted toward the budget
  //   + budget remaining (or − over budget)
  //   = the month's budget
  // Any category over $75 this month gets its own row; the small ones
  // share one "Everything else" row (only when there are two or more of
  // them — a single small category just shows as itself).
  const sortedCategories = [...categoryTotals.entries()]
    .map(([name, v]) => ({ name, amount: Math.round(v.amount), colorSlot: v.colorSlot, budget: budgetByName.get(name) }))
    .filter((c) => c.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
  const OWN_ROW_OVER = 75;
  const monthDrill = monthRange(activeMonthDate);
  const monthTitle = `${monthLabel(activeMonthDate)} ${activeMonthDate.getFullYear()}`;
  const categoryDrill = (title: string, names: string[]): DrillFilter => ({
    title: `${title} · ${monthTitle}`,
    kind: "spend",
    ...monthDrill,
    categories: names,
    excludeSpread: true,
  });
  const bigCategories = sortedCategories.filter((c) => c.amount > OWN_ROW_OVER);
  const smallCategories = sortedCategories.filter((c) => c.amount <= OWN_ROW_OVER);
  const categoryRows =
    smallCategories.length >= 2
      ? [
          ...bigCategories.map((c) => ({ ...c, drill: categoryDrill(c.name, [c.name]) })),
          {
            name: `Everything else (${smallCategories.length})`,
            amount: smallCategories.reduce((t, c) => t + c.amount, 0),
            colorSlot: 0,
            budget: undefined,
            drill: categoryDrill(
              "Everything else",
              smallCategories.map((c) => c.name),
            ),
          },
        ]
      : sortedCategories.map((c) => ({ ...c, drill: categoryDrill(c.name, [c.name]) }));
  const spreadNowKey = dateStr(activeMonthDate).slice(0, 7);
  const spreadSlicesNow = spreadSlicesInMonth(amortizations ?? [], spreadNowKey);
  const spreadSegmentMap = new Map<string, { name: string; amount: number; colorSlot: number }>();
  for (const sl of spreadSlicesNow) {
    const name = sl.categoryName ?? "Uncategorized";
    const seg = spreadSegmentMap.get(name) ?? { name, amount: 0, colorSlot: sl.colorSlot ?? 0 };
    seg.amount += sl.amount;
    spreadSegmentMap.set(name, seg);
  }
  const spreadSegments = [...spreadSegmentMap.values()]
    .map((sg) => ({ ...sg, amount: Math.round(sg.amount) }))
    .filter((sg) => sg.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const spreadThisMonth = spreadSegments.reduce((t, sg) => t + sg.amount, 0);
  const categoryBars = [
    ...categoryRows,
    ...(spreadThisMonth > 0
      ? [{ name: "Spread payments", amount: spreadThisMonth, colorSlot: 0, budget: undefined, segments: spreadSegments }]
      : []),
  ];
  const totalCounted = categoryBars.reduce((t, c) => t + c.amount, 0);
  const categoriesSum = categoryRows.reduce((t, c) => t + c.amount, 0);
  const budgetRounded = Math.round(totalBudgetSet);

  // `totalSpentAllBudgeted`/`totalBudgetSet` cover every expense category —
  // discretionary and fixed (Rent, Utilities, Family remittance) — so this
  // is a fair comparison against the whole month's actual expense, not just
  // whichever categories happen to have an explicit budget row.
  const budgetExhaustedPct = totalBudgetSet > 0 ? Math.round((totalSpentAllBudgeted / totalBudgetSet) * 100) : null;
  const pace = budgetPace(totalSpentAllBudgeted, totalBudgetSet, daysElapsedInActiveMonth, daysInActiveMonth);
  const paceBarColor = pace.tone === "critical" ? "var(--critical)" : pace.tone === "warning" ? "var(--warning-fill)" : "var(--good)";

  // Covered card charges are duplicates of the share row that replaced
  // them, and in-account investment activity is noise here.
  const recent = transactions.filter((t) => flowOf(t) !== "covered" && flowOf(t) !== "investment_internal").slice(0, 6);

  const accountsWithBalance = (accounts ?? []).filter((a) => a.is_active && a.balance !== null);
  const hasBalanceData = accountsWithBalance.length > 0;

  const [friendBalances, manualBalance, work] = await Promise.all([
    splitwiseBalancesPromise,
    manualBalancePromise,
    workReceivablesPromise,
  ]);
  const hasManualBalance = manualBalance != null && (manualBalance.owed_to_you !== 0 || manualBalance.you_owe !== 0);
  const owedByWork = work.total;
  const hasIouFigure = friendBalances.length > 0 || hasManualBalance || owedByWork > 0;
  const splitwiseNet = friendBalances.length > 0
    ? friendBalances.reduce((sum, f) => sum + f.amount, 0)
    : hasManualBalance
      ? manualBalance.owed_to_you - manualBalance.you_owe
      : 0;
  // Unreimbursed business-trip spend is a receivable just like a friend's
  // Splitwise balance — the cash left your account but it's coming back.
  const iouNet = splitwiseNet + owedByWork;
  const netWorth = accountsWithBalance.reduce((sum, a) => sum + (a.balance ?? 0), 0) + iouNet;

  // The big target and date are deliberately never shown here — that's the
  // whole point of keeping this quiet. Only the small derived monthly pace
  // surfaces on Overview; the full number/date stay backstage on /goals,
  // checked deliberately rather than seen on every visit.
  const netWorthGoalsList = (goals ?? [])
    .filter((g) => g.kind === "net_worth_target" && g.target_date)
    .map((g) => {
      const targetDate = new Date(g.target_date + "T00:00:00");
      const monthsLeft = Math.max(1, (targetDate.getFullYear() - today.getFullYear()) * 12 + (targetDate.getMonth() - today.getMonth()));
      const remaining = g.target_value - netWorth;
      const monthlyPace = remaining > 0 && targetDate > today ? Math.round(remaining / monthsLeft) : null;
      return { label: g.label, monthlyPace };
    })
    .filter((g): g is { label: string; monthlyPace: number } => g.monthlyPace != null);

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 md:px-8 pt-6">
          <div>
            <h1 className="font-[var(--font-display)] text-[28px] font-semibold tracking-tight">
              {overviewGreeting(localHour(settings.timeZone), today.getDay(), settings.firstName)}
            </h1>
            <p className="font-[var(--font-display)] italic text-muted text-[14px] mt-1">
              Here&apos;s where {activeMonthDate.toLocaleDateString("en-US", { month: "long" })} stands · synced{" "}
              {formatRelativeTime(lastImportedAt)}
              {isGracePeriod && (
                <InfoTip label="Why this month">
                  Expenses take a few days to fully post, so this switches to the new month on the {MONTH_ROLLOVER_GRACE_DAYS + 1}
                  {ordinalSuffix(MONTH_ROLLOVER_GRACE_DAYS + 1)}.
                </InfoTip>
              )}
            </p>
          </div>
          <PageActions status={<ConnectionsStatus />}>
            <Link href="/settings" className="rounded-xl bg-accent text-paper text-[14px] font-semibold px-4 py-2 text-center">
              Manage accounts
            </Link>
          </PageActions>
        </header>

        <main className="px-4 md:px-8 pb-10">
          {!hasAnyData ? (
            <div className="mt-16 max-w-md mx-auto text-center">
              <div className="text-4xl mb-4">📒</div>
              <h2 className="font-[var(--font-display)] text-xl font-semibold mb-2">No transactions yet</h2>
              <p className="text-[14px] text-ink-secondary mb-6">
                Import a CSV from any bank, card, or investment account to see your first dashboard. Apple Card and
                Apple Savings have no sync API, so a monthly CSV export is the lasting path for those two.
              </p>
              <Link href="/settings" className="rounded-xl bg-accent text-paper text-[14px] font-semibold px-5 py-2.5">
                Add your first account
              </Link>
            </div>
          ) : (
            <>
              <section
                className={`grid grid-cols-2 gap-2 md:grid-cols-3 md:gap-3.5 my-4 ${settings.trackFamilyRemittances ? "2xl:grid-cols-6" : "xl:grid-cols-5"}`}
              >
                <StatTile
                  label="Net worth"
                  value={hasBalanceData ? formatUsd(netWorth) : "—"}
                  caption={hasBalanceData ? `across ${accountsWithBalance.length} synced accounts` : "Sync accounts to see this"}
                />
                <DrillTrigger
                  filter={{ title: `Income · ${monthTitle}`, kind: "income", ...monthDrill }}
                  className="block h-full rounded-2xl"
                >
                  <StatTile label="This month's income" value={formatUsd(thisMonth.income)} className="h-full" />
                </DrillTrigger>
                <DrillTrigger
                  filter={{ title: `Expenses · ${monthTitle}`, kind: "spend", ...monthDrill }}
                  className="block h-full rounded-2xl"
                >
                <StatTile
                  className="h-full"
                  label="This month's expenses"
                  value={formatUsd(thisMonth.expense)}
                  caption={
                    budgetExhaustedPct != null && (
                      <div className="mt-1">
                        <div className="flex justify-between text-cap mb-0.5">
                          <span>Budget</span>
                          <span>{budgetExhaustedPct}%</span>
                        </div>
                        <div className="w-full h-1 rounded-full bg-line overflow-hidden">
                          <div
                            className="h-full rounded-full grow-x"
                            style={{
                              width: `${Math.min(100, budgetExhaustedPct)}%`,
                              background: paceBarColor,
                            }}
                          />
                        </div>
                      </div>
                    )
                  }
                />
                </DrillTrigger>
                <StatTile
                  label="IOUs"
                  value={
                    hasIouFigure
                      ? iouNet === 0
                        ? "Settled up"
                        : formatUsd(iouNet, { sign: true })
                      : "—"
                  }
                  tone={hasIouFigure ? (iouNet > 0 ? "good" : iouNet < 0 ? "critical" : "neutral") : "neutral"}
                  caption={
                    owedByWork > 0
                      ? `incl. ${formatUsd(owedByWork)} owed by work`
                      : friendBalances.length > 0
                        ? splitwiseNet > 0
                          ? "owed to you"
                          : splitwiseNet < 0
                            ? "you owe"
                            : "across all friends"
                        : hasManualBalance
                          ? splitwiseNet > 0
                            ? "owed to you, tracked manually"
                            : "you owe, tracked manually"
                          : "Connect Splitwise, or track it manually"
                  }
                />
                <StatTile
                  label="Savings rate"
                  value={`${savingsRate}%`}
                  caption={`last ${SAVINGS_RATE_WINDOW_DAYS} days${
                    goals?.find((g) => g.kind === "savings_rate") ? ` · target ${goals.find((g) => g.kind === "savings_rate")!.target_value}%` : ""
                  }`}
                />
                {settings.trackFamilyRemittances && <StatTile
                  label="Family remittances"
                  value={formatUsd(familyThisMonth)}
                  caption={
                    <>
                      {familyMonthly.some((m) => m.total > 0) && (
                        <MiniTrend values={familyMonthly.map((m) => m.total)} labels={familyMonthly.map((m) => m.label)} color="var(--cat-6)" />
                      )}
                      <div className="mt-1">
                        {familyThisMonthLabel}
                        {familyChangePct == null ? (
                          " · last completed month"
                        ) : Math.round(familyChangePct) === 0 ? (
                          ` · same as ${familyPrevLabel}`
                        ) : (
                          // Less sent is the goal, so down reads green and up red.
                          <span className={familyChangePct < 0 ? "text-good" : "text-critical"}>
                            {" · "}
                            {familyChangePct < 0 ? "▼" : "▲"} {Math.abs(familyChangePct).toFixed(0)}% vs {familyPrevLabel}
                          </span>
                        )}
                      </div>
                    </>
                  }
                />}
              </section>

              {(() => {
                const incomeExpensesCard = (
                  <IncomeExpensesCard
                    budgetMonths={chartMonths}
                    cashMonths={cashMonths}
                    investedByMonth={investedByMonth}
                    expectedIncome={expectedIncomeThisMonth > 0 ? expectedIncomeThisMonth : undefined}
                    budgetExpense={totalBudgetSet > 0 ? Math.round(totalBudgetSet) : undefined}
                  />
                );

                const whereItWentCard = (
                  <Card>
                    <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Where it went</div>
                    <div className="font-[var(--font-display)] italic text-2nd text-muted">{monthLabel(activeMonthDate)}, by category</div>
                    {categoryBars.length > 0 ? (
                      <>
                        <CategoryBars items={categoryBars} />
                        <div className="mt-3 pt-2.5 border-t border-line flex flex-col gap-1.5 text-2nd">
                          <TotalsRow
                            label={
                              <>
                                Total spend
                                {spreadThisMonth > 0 && (
                                  <InfoTip label="How total spend adds up" className="ml-1">
                                    Categories {formatUsd(categoriesSum)} + spread payments {formatUsd(spreadThisMonth)} ={" "}
                                    {formatUsd(totalCounted)}
                                  </InfoTip>
                                )}
                              </>
                            }
                            value={formatUsd(totalCounted)}
                            strong
                          />
                          {totalBudgetSet > 0 && (
                            <>
                              {totalCounted <= budgetRounded ? (
                                <TotalsRow label="Budget remaining" value={formatUsd(budgetRounded - totalCounted, { sign: true })} />
                              ) : (
                                <TotalsRow
                                  label="Over budget"
                                  value={formatUsd(budgetRounded - totalCounted)}
                                  className="text-critical"
                                />
                              )}
                              <TotalsRow label="Monthly budget" value={formatUsd(budgetRounded)} strong rule />
                              <div className="w-full h-1.5 rounded-full bg-line overflow-hidden">
                                <div
                                  className="h-full rounded-full grow-x"
                                  style={{
                                    width: `${Math.min(100, (totalCounted / totalBudgetSet) * 100)}%`,
                                    background: totalCounted > totalBudgetSet ? "var(--critical)" : "var(--accent)",
                                  }}
                                />
                              </div>
                            </>
                          )}
                        </div>
                      </>
                    ) : (
                      <p className="text-2nd text-muted mt-3">No spend recorded yet this month.</p>
                    )}
                  </Card>
                );

                const recentActivityCard = (
                  <Card>
                    <div className="font-[var(--font-display)] text-[16.5px] font-semibold mb-2.5">Recent activity</div>
                    <div className="flex flex-col text-[14px]">
                      {recent.map((t, i) => {
                        const cat = one(t.category);
                        return (
                          <div key={i} className="flex items-center gap-3 py-2 border-t border-line first:border-t-0">
                            <span className="w-12 shrink-0 text-muted text-2nd">
                              {parseLocalDate(t.posted_date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold truncate">{t.display_name ?? t.merchant}</div>
                              <div className="sm:hidden text-cap text-muted truncate">{flowBadge(t) ?? cat?.name ?? "Uncategorized"}</div>
                            </div>
                            <span className="hidden sm:inline-block shrink-0 text-cap px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-accent font-semibold">
                              {flowBadge(t) ?? cat?.name ?? "Uncategorized"}
                            </span>
                            <span className={`shrink-0 text-right font-mono tabular-nums ${t.amount >= 0 ? "text-good" : ""}`}>
                              {t.amount >= 0 ? "+" : "-"}${Math.abs(t.amount).toFixed(2)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                );

                const linkedAccountsCard = (
                  <Card>
                    <div className="flex items-center justify-between">
                      <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Linked accounts</div>
                      <Link href="/settings" className="text-2nd text-accent font-semibold">
                        Manage &rarr;
                      </Link>
                    </div>
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-x-6 mt-2">
                      {(accounts ?? []).filter((a) => a.is_active).map((a) => (
                        <div key={a.id} className="py-2 border-t border-line">
                          <div className="flex items-center justify-between">
                            <div className="min-w-0">
                              <div className="text-[14px] font-semibold truncate">{a.name}</div>
                              <div className="text-[12px] text-muted capitalize">{a.type.replace("_", " ")}</div>
                            </div>
                            <div className="text-right shrink-0 pl-3">
                              {a.balance !== null && (
                                <div className="text-[14px] font-mono tabular-nums">
                                  {a.balance < 0 ? "-" : ""}${Math.abs(a.balance).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                                </div>
                              )}
                              <div className="flex items-center justify-end gap-1.5 text-[12px] text-ink-secondary">
                                <span
                                  className="w-1.5 h-1.5 rounded-full"
                                  style={{ background: a.sync_error ? "var(--critical)" : a.sync_mode === "auto" ? "var(--good)" : "var(--warning-fill)" }}
                                />
                                {a.sync_error ? "Needs attention" : a.sync_mode === "auto" ? "Synced" : "Manual"}
                              </div>
                            </div>
                          </div>
                          {a.sync_error && (
                            <div className="mt-1 text-cap text-critical">
                              {a.sync_error}{" "}
                              <Link href="/settings" className="underline font-semibold">
                                Fix
                              </Link>
                            </div>
                          )}
                        </div>
                      ))}
                      {!(accounts ?? []).some((a) => a.is_active) && (
                        <p className="text-2nd text-muted py-2">No accounts yet — add one from the accounts page.</p>
                      )}
                    </div>
                  </Card>
                );

                const budgetStreakCard = calendarMonths.length > 0 && (
                  <Card>
                    <div className="flex items-center justify-between">
                      <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Budget streak</div>
                      <Link href="/budget" className="text-2nd text-accent font-semibold">
                        Budget &rarr;
                      </Link>
                    </div>
                    <div className="mt-3">
                      <BudgetStreakCalendar months={calendarMonths} budgetTotal={totalBudgetSet} streak={budgetStreak} />
                    </div>
                  </Card>
                );

                const goalsCard = (
                  <Card>
                    <div className="flex items-center justify-between">
                      <div className="font-[var(--font-display)] text-[16.5px] font-semibold">Goals</div>
                      <Link href="/goals" className="text-2nd text-accent font-semibold">
                        Manage &rarr;
                      </Link>
                    </div>
                    {/* One unit per goal: dollars against the dollar target, with the
                        months-of-essentials reading as the caption rather than set
                        against the target on the same line. */}
                    <div className="mt-3">
                      <div className="flex justify-between text-[14px]">
                        <span className="font-semibold">Emergency buffer</span>
                        <span className="font-mono text-ink-secondary tabular-nums">
                          ${Math.round(currentLiquidForBuffer).toLocaleString()} of ${bufferTarget.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-line overflow-hidden mt-1.5">
                        <div
                          className="h-full rounded-full grow-x"
                          style={{
                            width: `${bufferTarget > 0 ? Math.min(100, (currentLiquidForBuffer / bufferTarget) * 100) : 0}%`,
                            background: bufferTarget > 0 && currentLiquidForBuffer >= bufferTarget ? "var(--good)" : "var(--accent)",
                          }}
                        />
                      </div>
                      <div className={`text-[12px] mt-1 ${bufferTarget > 0 && currentLiquidForBuffer >= bufferTarget ? "text-good" : "text-ink-secondary"}`}>
                        {bufferTarget > 0 && currentLiquidForBuffer >= bufferTarget
                          ? `${(currentLiquidForBuffer / bufferTarget).toFixed(1)}× target`
                          : `${formatUsd(bufferTarget - currentLiquidForBuffer)} to go`}
                        {bufferMonthsCovered != null && ` · ${bufferMonthsCovered.toFixed(0)} months of essentials`}
                      </div>
                    </div>
                    {/* Savings rate has its own tile (with its goal) right above — only
                        dollar goals repeat here. */}
                    {barGoals
                      .filter((g) => g.unit === "$")
                      .map((g, i) => (
                        <div key={g.label} className="mt-3 pt-3 border-t border-line">
                          <div className="flex justify-between text-[14px]">
                            <span className="font-semibold">{g.label}</span>
                            <span className="font-mono text-ink-secondary tabular-nums">
                              ${g.actual.toLocaleString()} of ${g.target.toLocaleString()}
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-line overflow-hidden mt-1.5">
                            <div
                              className="h-full rounded-full grow-x"
                              style={{
                                width: `${g.target > 0 ? Math.min(100, (g.actual / g.target) * 100) : 0}%`,
                                background: g.actual >= g.target ? "var(--good)" : "var(--accent)",
                                animationDelay: `${(i + 1) * 80}ms`,
                              }}
                            />
                          </div>
                          <div className="text-[12px] text-ink-secondary mt-1">
                            {investingLastMonthLabel} ·{" "}
                            {g.actual >= g.target ? <span className="text-good">met</span> : `${formatUsd(g.target - g.actual)} short`}
                          </div>
                        </div>
                      ))}
                    {customGoalsList.map((g) => (
                      <div key={g.label} className="flex justify-between text-[14px] mt-3 pt-3 border-t border-line">
                        <span className="font-semibold">{g.label}</span>
                        <span className="font-mono text-ink-secondary tabular-nums">${g.target_value.toLocaleString()}</span>
                      </div>
                    ))}
                    {netWorthGoalsList.map((g) => (
                      <div key={g.label} className="flex justify-between text-[14px] mt-3 pt-3 border-t border-line">
                        <span className="font-semibold">{g.label}</span>
                        <span className="font-mono text-ink-secondary tabular-nums">~${g.monthlyPace.toLocaleString()}/mo</span>
                      </div>
                    ))}
                    {!barGoals.some((g) => g.unit === "$") && customGoalsList.length === 0 && netWorthGoalsList.length === 0 && (
                      <p className="text-2nd text-muted mt-3">No other goals set yet</p>
                    )}
                  </Card>
                );

                const spreadCard = <SpreadPaymentsCard items={spreadItems} activeMonthKey={dateStr(activeMonthDate).slice(0, 7)} />;

                return (
                  <>
                    {/* Phone and tablet: one column, budget streak/goals promoted above recent activity/linked accounts. */}
                    <section className="flex flex-col gap-3.5 xl:hidden">
                      {incomeExpensesCard}
                      {whereItWentCard}
                      {budgetStreakCard}
                      {spreadCard}
                      {goalsCard}
                      {recentActivityCard}
                      {linkedAccountsCard}
                    </section>

                    {/* Wide screens: two columns. Below xl the right column gets too narrow to hold its cards.
                        AI insights live in the floating widget (layout), so Recent activity takes
                        their place in the right column and the two columns end close together. */}
                    <section className="hidden xl:grid xl:grid-cols-[1.6fr_1fr] gap-3.5 items-start">
                      <div className="flex flex-col gap-3.5">
                        {incomeExpensesCard}
                          {whereItWentCard}
                        {linkedAccountsCard}
                      </div>
                      <div className="flex flex-col gap-3.5">
                        {budgetStreakCard}
                        {spreadCard}
                        {goalsCard}
                        {recentActivityCard}
                      </div>
                    </section>
                  </>
                );
              })()}
            </>
          )}
        </main>
    </>
  );
}

// One line of the totals table under "Where it went". `rule` draws the
// line above a subtotal.
function TotalsRow({
  label,
  value,
  strong = false,
  rule = false,
  className = "",
}: {
  label: React.ReactNode;
  value: string;
  strong?: boolean;
  rule?: boolean;
  className?: string;
}) {
  return (
    <div className={`flex justify-between gap-3 ${rule ? "pt-1.5 border-t border-line" : ""} ${className}`}>
      <span className={strong ? "font-semibold text-ink" : "text-ink-secondary"}>{label}</span>
      <span className={`font-mono tabular-nums ${strong ? "font-semibold" : ""}`}>{value}</span>
    </div>
  );
}
