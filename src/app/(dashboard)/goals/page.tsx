import { createClient } from "@/lib/supabase/server";
import { GoalsManager } from "@/components/goals-manager";
import { incomeAmount, investedAmount, isCashFlow, one, reportDate, spendAmount } from "@/lib/tx-helpers";
import { rollingSavingsRate, type DailyFlow } from "@/lib/bucketing";
import { fetchFriendBalancesSafe } from "@/lib/splitwise";
import { loadWorkReceivables } from "@/lib/trips-data";
import { fetchAllRows } from "@/lib/paginate";
import { localToday, activeMonthStart } from "@/lib/local-time";
import { getUserSettings } from "@/lib/user-settings";
import { getUserCredential } from "@/lib/credentials";
import { PageActions } from "@/components/page-actions";
import { ConnectionsStatus } from "@/components/connections-status";
import Link from "next/link";

// `new Date("2026-08-01")` parses a date-only string as UTC midnight — see
// the same comment on Overview/Budget/Insights' own copy of this helper.
function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export default async function GoalsPage() {
  const supabase = await createClient();

  const today = localToday((await getUserSettings()).timeZone);
  // Same grace-period anchor Overview/Budget/Insights use (src/lib/local-
  // time.ts) — this essential/buffer formula is meant to match Overview's
  // "Same formula as there" comment exactly, so it needs the same anchor.
  const activeMonthDate = activeMonthStart(today);
  const threeMonthsAgo = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - 3, 1);

  // Isolated from the main batch, same reason as every other page that
  // uses it — Splitwise is optional, a missing/unconfigured key or outage
  // should degrade to "$0 contribution," not fail this page.
  const splitwiseKey = await getUserCredential(supabase, "splitwise");
  const splitwiseBalancesPromise = splitwiseKey ? fetchFriendBalancesSafe(splitwiseKey) : Promise.resolve([]);

  const [essentialTx, { data: accounts }, { data: goals }, { data: suggestions }] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select("amount, posted_date, effective_date, flow, is_reimbursable, category:categories(name, is_commitment)")
        .gte("posted_date", threeMonthsAgo.toISOString().slice(0, 10))
        .order("posted_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase.from("accounts").select("type, balance").eq("is_active", true),
    supabase.from("goals").select("id, kind, label, target_value, suggested_value, target_date").order("updated_at", { ascending: false }),
    supabase
      .from("spend_suggestions")
      .select("id, category_id, title, detail, suggested_target, category:categories(name)")
      .order("created_at", { ascending: false }),
  ]);

  const [friendBalances, work] = await Promise.all([splitwiseBalancesPromise, loadWorkReceivables(supabase)]);
  const netWorth =
    (accounts ?? []).reduce((sum, a) => sum + (a.balance ?? 0), 0) + friendBalances.reduce((s, f) => s + f.amount, 0) + work.total;

  // Essential = fixed/necessary costs you'd still owe in an emergency
  // (rent, utilities, family remittance). Spending only — refunds net
  // against it, and investment contributions aren't a category any more.
  const essentialTotal = essentialTx
    .filter((t) => {
      const cat = one(t.category);
      // Closed 3-month window ending at the active month's own start — see
      // Overview's identical comment on why this can't be left unbounded.
      return cat?.is_commitment && parseLocalDate(reportDate(t)) < activeMonthDate;
    })
    .reduce((sum, t) => sum + spendAmount(t), 0);
  const monthlyEssential = essentialTotal / 3;
  const suggestedBuffer = Math.round(monthlyEssential * 3);

  // Actuals for the savings-rate and monthly-investing goals — the same
  // figures Overview's Goals card shows: savings rate over the last 90 days,
  // investing in the last completed month.
  const flowByDay = new Map<string, { income: number; expense: number }>();
  for (const t of essentialTx.filter(isCashFlow)) {
    const key = reportDate(t);
    const e = flowByDay.get(key) ?? { income: 0, expense: 0 };
    e.income += incomeAmount(t);
    e.expense += spendAmount(t);
    flowByDay.set(key, e);
  }
  const dailyFlow: DailyFlow[] = [];
  for (let d = new Date(threeMonthsAgo); d <= today; d.setDate(d.getDate() + 1)) {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const e = flowByDay.get(key) ?? { income: 0, expense: 0 };
    dailyFlow.push({ date: key, income: e.income, expense: e.expense });
  }
  const rollingRates = rollingSavingsRate(dailyFlow, 90);
  const savingsRate = rollingRates.length > 0 ? rollingRates[rollingRates.length - 1].value : 0;
  const lastMonthStart = new Date(activeMonthDate.getFullYear(), activeMonthDate.getMonth() - 1, 1);
  const investedLastMonth = essentialTx
    .filter((t) => {
      const d = parseLocalDate(reportDate(t));
      return d >= lastMonthStart && d < activeMonthDate;
    })
    .reduce((s, t) => s + investedAmount(t), 0);

  const currentLiquid = (accounts ?? [])
    .filter((a) => a.type === "checking" || a.type === "savings")
    .reduce((sum, a) => sum + (a.balance ?? 0), 0);

  const suggestionRows = (suggestions ?? []).map((s) => ({
    id: s.id,
    category_id: s.category_id,
    category_name: one(s.category)?.name ?? null,
    title: s.title,
    detail: s.detail,
    suggested_target: s.suggested_target,
  }));

  return (
    <>
      <header className="flex items-start justify-between gap-3 px-4 md:px-8 pt-6">
        <div>
          <h1 className="font-[var(--font-display)] text-[27px] font-semibold tracking-tight">Goals</h1>
          <p className="font-[var(--font-display)] italic text-muted text-[14px] mt-1 max-w-2xl">
            Your safety buffer, your targets, and how you&rsquo;re tracking against them.
          </p>
        </div>
        <PageActions status={<ConnectionsStatus />}>
          <Link href="/settings" className="rounded-xl bg-accent text-paper text-[14px] font-semibold px-4 py-2 text-center">
            Manage accounts
          </Link>
        </PageActions>
      </header>

      <main className="px-4 md:px-8 pb-10 pt-5 max-w-6xl">
        <GoalsManager
          goals={goals ?? []}
          suggestions={suggestionRows}
          suggestedBuffer={suggestedBuffer}
          monthlyEssential={Math.round(monthlyEssential)}
          currentLiquid={currentLiquid}
          netWorth={netWorth}
          actuals={{
            savingsRate,
            investedLastMonth: Math.round(investedLastMonth),
            lastMonthLabel: lastMonthStart.toLocaleDateString("en-US", { month: "long" }),
          }}
        />
      </main>
    </>
  );
}
