import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { generateWeeklyInsights, type WeeklyInsights } from "@/lib/anthropic";
import type { Database, Json } from "@/lib/database.types";
import { recordCronRun } from "@/lib/cron-runs";
import { cronOnly, isCronRequest } from "@/lib/cron-auth";
import { getCronScopedClient } from "@/lib/cron-session";
import { listUsersWithCredential } from "@/lib/cron-fanout";
import { getUserCredential } from "@/lib/credentials";
import { detectRecurringCharges } from "@/lib/recurring-charges";
import { rollingSavingsRate, type DailyFlow } from "@/lib/bucketing";
import { incomeAmount, isCashFlow, one, reportDate, spendAmount } from "@/lib/tx-helpers";
import { fetchFriendBalancesSafe } from "@/lib/splitwise";
import { fetchAllRows } from "@/lib/paginate";
import { localToday, activeMonthStart } from "@/lib/local-time";
import { userSettingsFor } from "@/lib/user-settings";
import { isInvestmentAccountType } from "@/lib/account-types";

function dateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// `new Date("2026-08-01")` parses a date-only string as UTC midnight, but
// boundaries below (threeMonthsAgo, now) are local-timezone values — on a
// UTC server (Vercel) those coincide, but not on a local dev machine in
// any other timezone. Parsing the string's own y/m/d components sidesteps
// the mismatch entirely.
function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export const maxDuration = 300;

type RunResult = { ok: true; generatedAt: string } | { ok: false; status: number; error: string };

async function runForUser(supabase: SupabaseClient<Database>): Promise<RunResult> {
  const anthropicKey = await getUserCredential(supabase, "anthropic");
  if (!anthropicKey) {
    return { ok: false, status: 400, error: "Anthropic API key not configured — add it in Settings" };
  }
  const splitwiseKey = await getUserCredential(supabase, "splitwise");

  const now = new Date();
  const settings = await userSettingsFor(supabase);
  const today = localToday(settings.timeZone);
  // Same grace-period anchor the Overview/Budget/Insights pages use
  // (src/lib/local-time.ts) — this weekly digest's own "trailing 3/6
  // months" figures should describe the same active month those pages are
  // currently showing, not a barely-started new one still filling in
  // (exactly the class of bug this route was debugged for earlier: a
  // partial month reading as a real trend to the model).
  const activeMonthDate = activeMonthStart(today);
  const sixMonthsAgo = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - 6, 1);
  const threeMonthsAgo = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - 3, 1);

  const splitwiseBalancesPromise = splitwiseKey ? fetchFriendBalancesSafe(splitwiseKey) : Promise.resolve([]);

  const [allTx, { data: accounts }, { data: priorInsightsRow }, { data: goalRows }] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select(
          "posted_date, effective_date, amount, merchant, display_name, account_id, flow, is_reimbursable, category:categories(name, is_commitment), account:accounts(type, name)",
        )
        .gte("posted_date", sixMonthsAgo.toISOString().slice(0, 10))
        .order("posted_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase.from("accounts").select("id, name, institution, type, balance").eq("is_active", true),
    // Read before this run overwrites it, so the new generation can avoid
    // repeating the same observations verbatim.
    supabase.from("ai_insights").select("content").order("generated_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("goals").select("kind, target_value").in("kind", ["savings_rate", "monthly_investing", "emergency_buffer"]),
  ]);

  const transactions = allTx;
  const cashFlowTx = transactions.filter(isCashFlow);
  const friendBalances = await splitwiseBalancesPromise;
  const splitwiseNet = friendBalances.reduce((s, f) => s + f.amount, 0);

  // Which accounts have ever actually received a paycheck/income deposit —
  // a weak but useful signal for telling "this is the working account, some
  // buffer is expected here" apart from a balance with no obvious purpose.
  const accountIdsWithIncome = new Set(
    cashFlowTx.filter((t) => incomeAmount(t) > 0 && t.account_id).map((t) => t.account_id as string),
  );
  const accountsList = (accounts ?? [])
    .filter((a) => a.balance !== null)
    .map((a) => ({
      name: a.name,
      institution: a.institution,
      type: a.type,
      balance: Math.round(a.balance ?? 0),
      receivesIncome: accountIdsWithIncome.has(a.id),
    }));
  const totalCash = accountsList.filter((a) => a.type === "checking" || a.type === "savings").reduce((s, a) => s + a.balance, 0);
  const totalInvestments = accountsList.filter((a) => isInvestmentAccountType(a.type)).reduce((s, a) => s + a.balance, 0);
  const totalDebt = accountsList.filter((a) => a.type === "credit_card").reduce((s, a) => s + Math.max(0, -a.balance), 0);
  const netWorth = totalCash + totalInvestments - totalDebt + splitwiseNet;

  // Rolling 90-day savings rate — same smoothing as Overview's own tile.
  // The single latest reading can look worse than reality right before a
  // paycheck posts (income lands biweekly/monthly, not daily) — sending the
  // recent trend and days-since-last-income lets the model catch that
  // instead of reporting a cycle-boundary dip as a stable, alarming fact.
  const flowByDay = new Map<string, { income: number; expense: number }>();
  for (const t of cashFlowTx) {
    const key = reportDate(t);
    const e = flowByDay.get(key) ?? { income: 0, expense: 0 };
    e.income += incomeAmount(t);
    e.expense += spendAmount(t);
    flowByDay.set(key, e);
  }
  const dailyFlow: DailyFlow[] = [];
  for (let d = new Date(sixMonthsAgo); d <= now; d.setDate(d.getDate() + 1)) {
    const key = dateStr(d);
    const e = flowByDay.get(key) ?? { income: 0, expense: 0 };
    dailyFlow.push({ date: key, income: e.income, expense: e.expense });
  }
  const rollingRates = rollingSavingsRate(dailyFlow, 90);
  const savingsRate = rollingRates.length > 0 ? rollingRates[rollingRates.length - 1].value : 0;
  const savingsRateTrend = [];
  for (let i = rollingRates.length - 1; i >= 0 && savingsRateTrend.length < 8; i -= 7) {
    savingsRateTrend.unshift({ date: rollingRates[i].date, value: rollingRates[i].value });
  }

  const lastIncomeTx = [...cashFlowTx].filter((t) => incomeAmount(t) > 0).sort((a, b) => b.posted_date.localeCompare(a.posted_date))[0];
  const daysSinceLastIncome = lastIncomeTx
    ? Math.round((now.getTime() - parseLocalDate(lastIncomeTx.posted_date).getTime()) / 86400000)
    : null;

  // Trailing 3-month average income — previously only the derived savings
  // RATE was ever sent, never the actual income number behind it. This is
  // net money actually received into tracked accounts, not a gross salary
  // or household-income figure (see the system prompt's caveat on comparing
  // it to published income statistics, which use a different basis).
  const income3moTotal = cashFlowTx
    .filter((t) => parseLocalDate(reportDate(t)) >= threeMonthsAgo && parseLocalDate(reportDate(t)) < activeMonthDate)
    .reduce((s, t) => s + incomeAmount(t), 0);
  const trailingMonthlyIncome = Math.round(income3moTotal / 3);

  // How much real history the rolling 90-day savings rate actually has to
  // work with (capped by the 6-month fetch window above, which is fine —
  // this only needs to distinguish "well under 90 days" from "plenty").
  // Without this, a rate climbing from near-zero shortly after tracking
  // began is indistinguishable to the model from a genuine multi-week
  // behavioral trend — it's actually just the rolling window filling in
  // with real data for the first time.
  const daysOfTransactionHistory = transactions.length
    ? Math.round((now.getTime() - parseLocalDate(transactions[0].posted_date).getTime()) / 86400000)
    : 0;

  // Category spend, last 3 completed months — aggregated totals only.
  // spendAmount() only counts spending (your share of anything split, net
  // of refunds) — never covered card charges or internal transfers, so
  // these totals are genuinely personal spend, not other people's cost.
  const categoryTotals = new Map<string, number>();
  for (const t of transactions) {
    const amount = spendAmount(t);
    if (amount === 0) continue;
    const d = parseLocalDate(reportDate(t));
    // Closed window, not just a lower bound — "last 3 completed months"
    // (per this section's own name) means excluding whatever's still
    // actively posting for the active month, same reasoning as the Overview
    // page's identical fix.
    if (d < threeMonthsAgo || d >= activeMonthDate) continue;
    const name = one(t.category)?.name ?? "Uncategorized";
    categoryTotals.set(name, (categoryTotals.get(name) ?? 0) + amount);
  }
  const categorySpendLast3Months = [...categoryTotals.entries()]
    .map(([name, total]) => ({ category: name, total: Math.round(total) }))
    .sort((a, b) => b.total - a.total);

  // Fixed monthly costs (Rent, Utilities, Family remittance — is_commitment
  // categories), as an actual per-month average, not a 3-month total to
  // divide in its head. categorySpendLast3Months above only ever gives a
  // 3-month SUM inside an unlabeled list — a real monthly figure here is
  // what "X is like N months of rent"-style comparisons need to ground
  // against, instead of inferring or guessing one.
  const fixedMonthlyCostTotals = new Map<string, number>();
  for (const t of transactions) {
    const amount = spendAmount(t);
    if (amount === 0) continue;
    const d = parseLocalDate(reportDate(t));
    if (d < threeMonthsAgo || d >= activeMonthDate) continue;
    const cat = one(t.category);
    if (!cat?.is_commitment) continue;
    fixedMonthlyCostTotals.set(cat.name, (fixedMonthlyCostTotals.get(cat.name) ?? 0) + amount);
  }
  const fixedMonthlyCosts = [...fixedMonthlyCostTotals.entries()]
    .map(([name, total3mo]) => ({ category: name, monthlyAvg: Math.round(total3mo / 3) }))
    .sort((a, b) => b.monthlyAvg - a.monthlyAvg);

  // Family remittance trend, last 3 completed months.
  const familyTotal = transactions
    .filter((t) => {
      const d = parseLocalDate(reportDate(t));
      return d >= threeMonthsAgo && d < activeMonthDate && one(t.category)?.name === "Family remittance";
    })
    .reduce((s, t) => s + spendAmount(t), 0);

  const recurring = detectRecurringCharges(transactions)
    .filter((c) => c.cadence === "Monthly" && c.count >= 3)
    .map((c) => ({ name: c.name, categoryName: c.categoryName, avgAmount: Math.round(c.avgAmount) }));

  // Their own targets, if set — lets "comparisons" measure against a
  // personal goal instead of only a national average. savingsRateRolling90Day
  // pairs with kind='savings_rate', trailingMonthlyIncome-derived investing
  // with kind='monthly_investing', liquidCash with kind='emergency_buffer'.
  const goalLabels: Record<string, string> = {
    savings_rate: "savings rate target (%)",
    monthly_investing: "monthly investing target ($)",
    emergency_buffer: "emergency fund target ($)",
  };
  const goals = (goalRows ?? []).map((g) => ({ goal: goalLabels[g.kind] ?? g.kind, target: g.target_value }));

  const previousInsights = priorInsightsRow?.content as WeeklyInsights | undefined;
  const previouslySurfaced = previousInsights
    ? Object.fromEntries(
        Object.entries(previousInsights).map(([section, items]) => [section, (items as { title: string }[]).map((i) => i.title)]),
      )
    : null;

  const snapshot = {
    netWorth: Math.round(netWorth),
    accounts: accountsList,
    liquidCash: Math.round(totalCash),
    investments: Math.round(totalInvestments),
    creditCardStatementBalance: Math.round(totalDebt),
    creditCardNote: "The balance on the day it was synced, which includes charges not due yet. Nothing here says whether it's paid in full each month, so don't assume it's debt accruing interest, or that it isn't.",
    splitwiseNet: Math.round(splitwiseNet),
    savingsRateRolling90Day: savingsRate,
    savingsRateTrend, // weekly-spaced readings of the same rolling rate, oldest to newest
    daysOfTransactionHistory, // if well under 90, the rolling 90-day rate above is still filling in, not a settled figure
    daysSinceLastIncome,
    trailingMonthlyIncome, // 3-month average net income actually received — not gross salary or a household-income figure, see system prompt caveat
    categorySpendLast3Months,
    categorySpendNote: "Already excludes Splitwise-covered group expenses (counted at actual share only) and internal transfers — this is personal spend.",
    fixedMonthlyCosts, // real per-month figures (Rent, Utilities, etc.) — use THESE for any "X is like N months of rent" comparison, not a division against categorySpendLast3Months' 3-month totals
    ...(settings.trackFamilyRemittances ? { familyRemittanceLast3MonthsTotal: Math.round(familyTotal) } : {}),
    recurringMonthlyCharges: recurring,
    goals, // this person's own targets, if set — prefer these over a national-average comparison when both apply and there's a real gap or milestone
    previouslySurfaced,
  };

  let insights;
  try {
    insights = await generateWeeklyInsights(anthropicKey, snapshot);
  } catch (err) {
    return { ok: false, status: 502, error: err instanceof Error ? err.message : "Insights generation failed" };
  }

  await supabase.from("ai_insights").delete().neq("id", "00000000-0000-0000-0000-000000000000");
  await supabase.from("ai_insights").insert({ content: insights as unknown as Json });
  await recordCronRun(supabase, "weekly_insights");

  return { ok: true, generatedAt: new Date().toISOString() };
}

export async function POST(request: Request) {
  if (isCronRequest(request)) {
    const users = await listUsersWithCredential("anthropic");
    const results = [];
    for (const u of users) {
      const supabase = await getCronScopedClient(u.email);
      results.push({ email: u.email, ...(await runForUser(supabase)) });
    }
    return NextResponse.json({ results });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  const result = await runForUser(supabase);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ generatedAt: result.generatedAt });
}

// Vercel Cron always sends GET, never POST.
export const GET = cronOnly(POST);
