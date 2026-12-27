import { createClient } from "@/lib/supabase/server";
import { InfoTip } from "@/components/ui/info-tip";
import { fetchAllRows } from "@/lib/paginate";
import { localToday, activeMonthStart, isInMonthRolloverGrace, MONTH_ROLLOVER_GRACE_DAYS, ordinalSuffix } from "@/lib/local-time";
import { getUserSettings } from "@/lib/user-settings";
import { incomeAmount, investedAmount, isCashFlow, one, reportDate, spendAmount } from "@/lib/tx-helpers";
import { isInvestmentAccountType } from "@/lib/account-types";
import { rollingSavingsRate, type DailyFlow } from "@/lib/bucketing";
import { annualizedIncome, recommendedSavingsRate, recommendedInvestPct, projectNetWorth } from "@/lib/budget-engine";
import { buildExpenseCategoryBudgets, applyAmortizations, spreadPaidInMonth, spreadStillToCount, spreadSlicesInMonth } from "@/lib/budget-totals";
import { fetchFriendBalancesSafe } from "@/lib/splitwise";
import { loadWorkReceivables } from "@/lib/trips-data";
import { getUserCredential } from "@/lib/credentials";
import { BudgetDashboard, type ProjectionSnapshot } from "@/components/budget-dashboard";
import { PageActions } from "@/components/page-actions";
import { ConnectionsStatus } from "@/components/connections-status";
import Link from "next/link";

function dateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function monthKey(dateString: string): string {
  return dateString.slice(0, 7);
}

export default async function BudgetPage() {
  const supabase = await createClient();
  const today = localToday((await getUserSettings()).timeZone);
  const twelveMonthsAgo = new Date(today.getFullYear(), today.getMonth() - 12, 1);

  // Expenses take a few days to fully post — rather than analyze a month
  // that's still filling in, the "budget month" stays on the prior month
  // through the grace window, then rolls forward. Everything below that
  // means "the month currently being budgeted" (the trailing-complete-
  // months cutoff, this-month actuals, days-elapsed pace) keys off this
  // instead of `today`; year-to-date and net-worth projections stay on
  // real `today` since those are "right now" figures, not tied to which
  // month is under review. Shared with Overview/Insights/Goals via
  // local-time.ts so they can never disagree about which month is active.
  const isGracePeriod = isInMonthRolloverGrace(today);
  const budgetMonthDate = activeMonthStart(today);
  const budgetMonthKey = dateStr(budgetMonthDate).slice(0, 7);
  const budgetMonthLabel = budgetMonthDate.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  // Isolated from the main batch, same reason as every other page that
  // uses it — Splitwise is optional, a missing/unconfigured key or outage
  // should degrade to "$0 contribution," not fail this page. Net worth
  // here was accounts-only until now, which could silently understate it
  // (and so under-report the next milestone) by whatever's currently
  // owed to/from friends.
  const splitwiseKey = await getUserCredential(supabase, "splitwise");
  const splitwiseBalancesPromise = splitwiseKey ? fetchFriendBalancesSafe(splitwiseKey) : Promise.resolve([]);
  const manualBalancePromise = splitwiseKey
    ? Promise.resolve(null)
    : supabase.from("manual_splitwise_balances").select("owed_to_you, you_owe").maybeSingle().then((r) => r.data);

  const [allTx, { data: accounts }, { data: categories }, { data: budgets }, { data: goals }, { data: amortizations }] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select(
          "id, posted_date, effective_date, amount, flow, is_reimbursable, category:categories(id, name, kind, is_commitment, color_slot), account:accounts(type)",
        )
        .gte("posted_date", dateStr(twelveMonthsAgo))
        .order("posted_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase.from("accounts").select("type, balance").eq("is_active", true),
    supabase.from("categories").select("id, name, kind, is_commitment, is_irregular, color_slot").order("name"),
    supabase.from("budgets").select("category_id, monthly_amount"),
    supabase.from("goals").select("kind, target_value, suggested_value").in("kind", ["savings_rate", "monthly_investing", "emergency_buffer"]),
    supabase
      .from("transaction_amortizations")
      .select(
        "transaction_id, months, transaction:transactions(id, posted_date, effective_date, amount, flow, is_reimbursable, merchant, display_name, category:categories(id, kind, is_commitment))",
      ),
  ]);

  const transactions = allTx;
  // Spread-over-months transactions (an insurance payment covering six months,
  // say) only ever affect the BUDGET totals below, via this separate copy —
  // `transactions` itself stays real for cash flow/income/everything else
  // on this page.
  const budgetTransactions = applyAmortizations(transactions, amortizations ?? []);
  const budgetByCategory = new Map((budgets ?? []).map((b) => [b.category_id, b.monthly_amount]));
  const goalByKind = new Map((goals ?? []).map((g) => [g.kind, g]));

  // --- Income: kind='income' categories are the source of truth; fall
  // back to the old sign-based definition if no category has ever been
  // marked kind='income' (e.g. the user hasn't touched Settings yet), so
  // this never silently shows $0. ---
  const hasIncomeKindData = transactions.some((t) => one(t.category)?.kind === "income");
  const incomeByMonth = new Map<string, number>();
  for (const t of transactions) {
    const cat = one(t.category);
    const mk = monthKey(reportDate(t));
    if (mk >= budgetMonthKey) continue; // only complete months
    // Planning income is the paycheck-type income: counted as income AND,
    // once Income categories are in use, categorized as one (so a friend's
    // stray Zelle doesn't inflate the annual figure).
    const amount = incomeAmount(t);
    if (amount > 0 && (!hasIncomeKindData || cat?.kind === "income")) {
      incomeByMonth.set(mk, (incomeByMonth.get(mk) ?? 0) + amount);
    }
  }
  const incomeSeries = [...incomeByMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
  const income = annualizedIncome(incomeSeries);

  // --- Actual trailing 90-day savings rate — reuses the exact same
  // rollingSavingsRate() Overview/Insights already use, not a new formula. ---
  const cashFlowTx = transactions.filter(isCashFlow);
  const flowByDay = new Map<string, { income: number; expense: number }>();
  for (const t of cashFlowTx) {
    const key = reportDate(t);
    const e = flowByDay.get(key) ?? { income: 0, expense: 0 };
    e.income += incomeAmount(t);
    e.expense += spendAmount(t);
    flowByDay.set(key, e);
  }
  const dailyFlow: DailyFlow[] = [];
  for (let d = new Date(twelveMonthsAgo); d <= today; d.setDate(d.getDate() + 1)) {
    const key = dateStr(d);
    const e = flowByDay.get(key) ?? { income: 0, expense: 0 };
    dailyFlow.push({ date: key, income: e.income, expense: e.expense });
  }
  const rollingRates = rollingSavingsRate(dailyFlow, 90);
  const actualSavingsRate = rollingRates.length > 0 ? rollingRates[rollingRates.length - 1].value : 0;

  // --- This month's actual cash flow, partial/in-progress — unlike the
  // funnel stats above (which deliberately stick to complete months), the
  // "actual saved so far" KPI wants the real number as it stands today. ---
  const thisMonthCashFlowTx = cashFlowTx.filter((t) => monthKey(reportDate(t)) === budgetMonthKey);
  const thisMonthIncomeActual = thisMonthCashFlowTx.reduce((s, t) => s + incomeAmount(t), 0);
  const thisMonthExpenseActual = thisMonthCashFlowTx.reduce((s, t) => s + spendAmount(t), 0);
  const actualSavedThisMonth = thisMonthIncomeActual - thisMonthExpenseActual;

  // --- Yearly savings estimate inputs: real savings in this year's
  // completed months, and how many months come after the active one. The
  // active month itself is estimated in BudgetDashboard (expected, not its
  // partial actual — a paycheck that hasn't landed yet isn't a shortfall).
  // Anchored to the active budget month, so the grace days after New Year
  // still estimate the year being closed out. ---
  const budgetYear = budgetMonthDate.getFullYear();
  const yearStartStr = `${budgetYear}-01-01`;
  const ytdActualSavings = cashFlowTx
    .filter((t) => reportDate(t) >= yearStartStr && monthKey(reportDate(t)) < budgetMonthKey)
    .reduce((s, t) => s + incomeAmount(t) - spendAmount(t), 0);
  const monthsRemainingInYear = 11 - budgetMonthDate.getMonth();
  const shortMonth = (m: number) => new Date(budgetYear, m, 1).toLocaleDateString("en-US", { month: "short" });
  const completedMonthsLabel =
    budgetMonthDate.getMonth() === 0
      ? null
      : budgetMonthDate.getMonth() === 1
        ? shortMonth(0)
        : `${shortMonth(0)}–${shortMonth(budgetMonthDate.getMonth() - 1)}`;

  // --- Actual invested — net contributions to investment accounts (money
  // in minus withdrawals, never buys/sells/dividends inside them; matches
  // Insights' "Invested" KPI), averaged over a trailing window of complete
  // months.
  // 6 months, not 3: this feeds 5-year-out projections below (both the
  // existing "actual vs. recommended" comparison and the net-worth
  // snapshot), which hold this rate constant for 60 months — a 3-month
  // average is just 3 data points, so one unusually strong or weak month
  // rolling in or out swings it a lot, and that swing then gets multiplied
  // by 60. 6 months halves any single month's share of the average, which
  // doesn't eliminate the sensitivity (no fixed lookback fully does) but
  // meaningfully damps it. ---
  const ACTUAL_TRAILING_MONTHS = 6;
  const investedByMonth = new Map<string, number>();
  for (const t of transactions) {
    const mk = monthKey(reportDate(t));
    if (mk >= budgetMonthKey) continue;
    const amount = investedAmount(t);
    if (amount === 0) continue;
    investedByMonth.set(mk, (investedByMonth.get(mk) ?? 0) + amount);
  }
  const investedSeries = [...investedByMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
  const actualMonthlyInvested = investedSeries.length > 0 ? mean(investedSeries.slice(-ACTUAL_TRAILING_MONTHS)) : 0;

  function mean(values: number[]): number {
    return values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
  }

  // --- Emergency buffer target (same formula Goals uses) — prefer a real
  // user-set goal if one exists, else the computed suggestion. ---
  const essentialByCategory = transactions.filter((t) => {
    const cat = one(t.category);
    const mk = monthKey(reportDate(t));
    return (
      mk >= monthKey(dateStr(new Date(budgetMonthDate.getFullYear(), budgetMonthDate.getMonth() - 3, 1))) &&
      mk < budgetMonthKey &&
      cat?.is_commitment
    );
  });
  const essentialTotal = essentialByCategory.reduce((s, t) => s + spendAmount(t), 0);
  const monthlyEssential = essentialTotal / 3;
  const suggestedBuffer = Math.round(monthlyEssential * 3);
  const emergencyBufferGoal = goalByKind.get("emergency_buffer");
  const emergencyBufferTarget = emergencyBufferGoal?.target_value ?? suggestedBuffer;

  const currentLiquid = (accounts ?? [])
    .filter((a) => a.type === "checking" || a.type === "savings")
    .reduce((sum, a) => sum + (a.balance ?? 0), 0);
  const currentInvested = (accounts ?? [])
    .filter((a) => isInvestmentAccountType(a.type))
    .reduce((sum, a) => sum + (a.balance ?? 0), 0);

  // Every expense category's budget line, discretionary and fixed alike —
  // shared with Overview so the two pages' "total expense budget" figures
  // can never drift into two different numbers. `budgetMonthDate` stands in
  // for "today" here so the trailing-complete-months cutoff matches the
  // grace-period logic above.
  const { discretionary, fixedCosts } = buildExpenseCategoryBudgets(budgetTransactions, categories ?? [], budgetByCategory, budgetMonthDate);

  // A grace-period budget month is, by definition, already closed — the
  // pace read is 100%, not however far real-today happens to be into the
  // *new* month.
  const daysInBudgetMonth = new Date(budgetMonthDate.getFullYear(), budgetMonthDate.getMonth() + 1, 0).getDate();
  const daysElapsedInBudgetMonth = isGracePeriod ? daysInBudgetMonth : today.getDate();
  const monthElapsedPct = Math.round((daysElapsedInBudgetMonth / daysInBudgetMonth) * 100);

  // --- Headroom: how much trimming every discretionary category down to
  // its suggested amount would free up, as a % of monthly income — feeds
  // the savings-rate recommendation. ---
  const totalActual = discretionary.reduce((s, c) => s + c.actualLastMonth, 0);
  const totalSuggested = discretionary.reduce((s, c) => s + c.suggestedAmount, 0);
  const headroom = Math.max(0, totalActual - totalSuggested);
  const headroomPct = income.monthly > 0 ? (headroom / income.monthly) * 100 : 0;

  const recommendedSavingsPct = recommendedSavingsRate(actualSavingsRate, headroomPct);
  const recommendedInvestPercent = recommendedInvestPct(currentLiquid, emergencyBufferTarget);

  const savingsGoal = goalByKind.get("savings_rate");
  const investGoal = goalByKind.get("monthly_investing");

  // --- Net worth today + a fixed "year end" horizon (Dec 31) alongside the
  // usual 1yr/5yr, for the projection panel. Includes the Splitwise/manual
  // IOU net the same way Overview/Insights/Goals do — accounts-only was
  // silently undercounting real net worth (and so the "next milestone"
  // marker) by whatever's currently owed to/from friends. ---
  const [friendBalances, manualBalance, work] = await Promise.all([
    splitwiseBalancesPromise,
    manualBalancePromise,
    loadWorkReceivables(supabase),
  ]);
  const splitwiseNet =
    friendBalances.length > 0
      ? friendBalances.reduce((s, f) => s + f.amount, 0)
      : manualBalance != null
        ? manualBalance.owed_to_you - manualBalance.you_owe
        : 0;
  const netWorthNow = (accounts ?? []).reduce((s, a) => s + (a.balance ?? 0), 0) + splitwiseNet + work.total;
  const yearEnd = new Date(today.getFullYear(), 11, 31);
  const yearsToYearEnd = Math.max(1, Math.round((yearEnd.getTime() - today.getTime()) / 86_400_000)) / 365;
  const yearEndLabel = `Dec ${today.getFullYear()}`;

  // --- "Vs last month" deltas for the net worth projection panel ---
  // The RATE assumption here is your savings/invest TARGET, held constant —
  // deliberately the same, non-fluctuating number every month (mirrors
  // BudgetDashboard's own default, pre-slider-drag monthlyInvestment/
  // monthlyOtherSavings math exactly, so this matches what actually renders
  // above it on a fresh load). Only the PRINCIPAL (currentInvested/otherNow,
  // your real net worth right now) is allowed to move month to month — and
  // it should: if this month's real saving/investing beat the target, your
  // actual net worth already sits higher than the plan assumed by this
  // point, and that higher starting point is a real, factual shift, not an
  // estimate. That's what this delta is meant to isolate: how much did your
  // ACTUAL August decisions move Z, holding the forward plan fixed —
  // not "what if I now assume a different forward rate," which is what
  // swapping in a trailing-actual rate here was doing (and which is also
  // just noisy: a 3-6 month average projected out 5 years multiplies any
  // single strong/weak month's noise by 60). Computed as its own pair of
  // values (current + previous), never diffed against the live interactive
  // number, so dragging the funnel sliders never moves this delta.
  const defaultSavingsPct = savingsGoal?.target_value ?? recommendedSavingsPct;
  const defaultMonthlySavings = (income.monthly * defaultSavingsPct) / 100;
  const defaultInvestPct =
    investGoal?.target_value != null && defaultMonthlySavings > 0
      ? Math.min(100, (investGoal.target_value / defaultMonthlySavings) * 100)
      : recommendedInvestPercent;
  const defaultMonthlyInvestment = (defaultMonthlySavings * defaultInvestPct) / 100;
  const defaultMonthlyOtherSavings = Math.max(0, defaultMonthlySavings - defaultMonthlyInvestment);
  const otherNow = Math.max(0, netWorthNow - currentInvested);

  const PROJECTION_RATES = [12, 15];
  const projectionHorizons = [
    { label: yearEndLabel, years: yearsToYearEnd },
    { label: "1 year", years: 1 },
    { label: "5 years", years: 5 },
  ];
  const currentProjectionRows = projectionHorizons.flatMap((h) =>
    PROJECTION_RATES.map((rate) => ({
      horizon_label: h.label,
      rate_pct: rate,
      projected_value: Math.round(
        projectNetWorth(currentInvested, otherNow, defaultMonthlyInvestment, defaultMonthlyOtherSavings, h.years, rate),
      ),
    })),
  );

  // Upserted every render for the *current* month — stays live and
  // accurate all month (net worth and actual savings both keep moving),
  // and naturally freezes into an immutable comparison point the moment
  // next month starts snapshotting under a new key instead.
  const previousMonthDate = new Date(budgetMonthDate.getFullYear(), budgetMonthDate.getMonth() - 1, 1);
  const previousMonthKey = dateStr(previousMonthDate).slice(0, 7);
  const [, { data: previousProjectionRows }] = await Promise.all([
    supabase.from("net_worth_projection_snapshots").upsert(
      currentProjectionRows.map((r) => ({ ...r, snapshot_month: budgetMonthKey })),
      { onConflict: "owner_id,snapshot_month,horizon_label,rate_pct" },
    ),
    supabase
      .from("net_worth_projection_snapshots")
      .select("horizon_label, rate_pct, projected_value")
      .eq("snapshot_month", previousMonthKey),
  ]);
  const previousProjections: ProjectionSnapshot[] = previousProjectionRows ?? [];
  const currentProjections: ProjectionSnapshot[] = currentProjectionRows;

  return (
    <>
      <header className="flex items-start justify-between gap-3 px-4 md:px-8 pt-6">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-[var(--font-display)] text-[27px] font-semibold tracking-tight">Budget</h1>
            <span className="text-[12px] font-semibold text-accent bg-[var(--accent-soft)] rounded-full px-2.5 py-1">{budgetMonthLabel}</span>
          </div>
          <p className="font-[var(--font-display)] italic text-muted text-[14px] mt-1 max-w-2xl">
            Plan the month: what comes in, what you save, and a budget for the rest.
            <InfoTip label="About this page" className="ml-1">
              Income in, savings and investing out, and a budget for everything discretionary, with recommendations
              grounded in your own trends, and what today&rsquo;s decisions turn into down the road.
            </InfoTip>
          </p>
          {isGracePeriod && (
            <p className="text-2nd text-muted mt-1.5">
              Still showing {budgetMonthLabel} — expenses take a few days to fully post, so this switches to the new
              month on the {MONTH_ROLLOVER_GRACE_DAYS + 1}
              {ordinalSuffix(MONTH_ROLLOVER_GRACE_DAYS + 1)}.
            </p>
          )}
        </div>
        <PageActions status={<ConnectionsStatus />}>
          <Link href="/settings" className="rounded-xl bg-accent text-paper text-[14px] font-semibold px-4 py-2 text-center">
            Manage accounts
          </Link>
        </PageActions>
      </header>

      <main className="px-4 md:px-8 pb-10 pt-5">
        <BudgetDashboard
          income={income}
          actualSavingsRate={actualSavingsRate}
          recommendedSavingsPct={recommendedSavingsPct}
          savingsTargetPct={savingsGoal?.target_value ?? recommendedSavingsPct}
          actualMonthlyInvested={Math.round(actualMonthlyInvested)}
          recommendedInvestPercent={recommendedInvestPercent}
          investTargetAmount={investGoal?.target_value}
          currentInvested={Math.round(currentInvested)}
          discretionary={discretionary}
          fixedCosts={fixedCosts}
          monthElapsedPct={monthElapsedPct}
          daysElapsedInBudgetMonth={daysElapsedInBudgetMonth}
          daysInBudgetMonth={daysInBudgetMonth}
          netWorthNow={Math.round(netWorthNow)}
          yearsToYearEnd={yearsToYearEnd}
          yearEndLabel={yearEndLabel}
          previousProjections={previousProjections}
          currentProjections={currentProjections}
          actualSavedThisMonth={Math.round(actualSavedThisMonth)}
          incomeSoFarThisMonth={Math.round(thisMonthIncomeActual)}
          realSpentThisMonth={Math.round(thisMonthExpenseActual)}
          spreadPaidThisMonth={spreadPaidInMonth(amortizations ?? [], budgetMonthKey)}
          stillToCount={spreadStillToCount(amortizations ?? [], budgetMonthKey)}
          spreadSlicesThisMonth={spreadSlicesInMonth(amortizations ?? [], budgetMonthKey)}
          ytdActualSavings={Math.round(ytdActualSavings)}
          monthsRemainingInYear={monthsRemainingInYear}
          completedMonthsLabel={completedMonthsLabel}
          currentMonthShortLabel={shortMonth(budgetMonthDate.getMonth())}
        />
      </main>
    </>
  );
}
