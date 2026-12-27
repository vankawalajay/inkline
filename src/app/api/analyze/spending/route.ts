import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { analyzeSpending, type CategoryTrendInput, type RecurringChargeInput } from "@/lib/anthropic";
import { detectRecurringCharges } from "@/lib/recurring-charges";
import { isCashFlow, one, reportDate, spendAmount } from "@/lib/tx-helpers";
import { fetchAllRows } from "@/lib/paginate";
import { localToday } from "@/lib/local-time";
import { userSettingsFor } from "@/lib/user-settings";
import { getUserCredential } from "@/lib/credentials";

const TREND_THRESHOLD_PCT = 20;

// `new Date("2026-08-01")` parses a date-only string as UTC midnight, but
// the boundaries below are built with `new Date(y, m, d)` (local midnight)
// — on a UTC server (Vercel) those coincide, but on a local dev machine in
// any other timezone they don't, silently shifting day-1 transactions into
// the wrong bucket. Parsing the string's own y/m/d components sidesteps it.
function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  const anthropicKey = await getUserCredential(supabase, "anthropic");
  if (!anthropicKey) {
    return NextResponse.json({ error: "Anthropic API key not configured — add it in Settings" }, { status: 400 });
  }

  const today = localToday((await userSettingsFor(supabase)).timeZone);
  const sixMonthsAgo = new Date(today.getFullYear(), today.getMonth() - 6, 1);

  const [allTx, { data: categories }] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select(
          "posted_date, effective_date, amount, merchant, display_name, account_id, flow, is_reimbursable, category:categories(name), account:accounts(name, type)",
        )
        .gte("posted_date", sixMonthsAgo.toISOString().slice(0, 10))
        .order("posted_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase.from("categories").select("id, name"),
  ]);

  const transactions = allTx;
  const categoryIdByName = new Map((categories ?? []).map((c) => [c.name, c.id]));

  // --- Trend vs. each category's own trailing baseline (not a same-period
  // ranking) — last 3 months vs. the 3 months before that.
  const recentStart = new Date(today.getFullYear(), today.getMonth() - 3, 1);
  const priorStart = new Date(today.getFullYear(), today.getMonth() - 6, 1);

  const recentTotals = new Map<string, number>();
  const priorTotals = new Map<string, number>();
  for (const t of transactions) {
    const amt = spendAmount(t);
    const cat = one(t.category);
    if (amt === 0 || !cat?.name) continue;

    const d = parseLocalDate(reportDate(t));
    if (d >= recentStart && d < today) {
      recentTotals.set(cat.name, (recentTotals.get(cat.name) ?? 0) + amt);
    } else if (d >= priorStart && d < recentStart) {
      priorTotals.set(cat.name, (priorTotals.get(cat.name) ?? 0) + amt);
    }
  }

  const trending: CategoryTrendInput[] = [];
  for (const [name, recentTotal] of recentTotals.entries()) {
    const priorTotal = priorTotals.get(name) ?? 0;
    const recentAvg = recentTotal / 3;
    const priorAvg = priorTotal / 3;
    if (priorAvg <= 0) continue; // no baseline to compare against yet
    const pctChange = ((recentAvg - priorAvg) / priorAvg) * 100;
    if (Math.abs(pctChange) >= TREND_THRESHOLD_PCT) {
      trending.push({ categoryName: name, recentAvg: Math.round(recentAvg), priorAvg: Math.round(priorAvg), pctChange: Math.round(pctChange) });
    }
  }

  // --- Recurring charges / subscriptions, confident ones only (seen 3+
  // times) — same detector Insights uses, so this isn't reimplemented.
  const recurring: RecurringChargeInput[] = detectRecurringCharges(transactions.filter(isCashFlow))
    .filter((c) => c.cadence === "Monthly" && c.count >= 3)
    .map((c) => ({ name: c.name, categoryName: c.categoryName, cadence: c.cadence, avgAmount: Math.round(c.avgAmount) }));

  let suggestions: Awaited<ReturnType<typeof analyzeSpending>> = [];
  try {
    suggestions = await analyzeSpending(anthropicKey, { trending, recurring });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Analysis failed" }, { status: 502 });
  }

  await supabase.from("spend_suggestions").delete().neq("id", "00000000-0000-0000-0000-000000000000");

  if (suggestions.length > 0) {
    const rows = suggestions.map((s) => ({
      category_id: s.categoryName ? (categoryIdByName.get(s.categoryName) ?? null) : null,
      title: s.title,
      detail: s.detail,
      suggested_target: s.suggestedTarget,
    }));
    await supabase.from("spend_suggestions").insert(rows);
  }

  return NextResponse.json({ suggestionsGenerated: suggestions.length });
}
