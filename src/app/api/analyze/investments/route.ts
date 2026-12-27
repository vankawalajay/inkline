import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { generateInvestmentInsights, type InvestmentInsights } from "@/lib/anthropic";
import { pctChange, pointsInRange, type PricePoint } from "@/lib/ticker-range";
import type { Database, Json } from "@/lib/database.types";
import { recordCronRun } from "@/lib/cron-runs";
import { cronOnly, isCronRequest } from "@/lib/cron-auth";
import { getCronScopedClient } from "@/lib/cron-session";
import { listUsersWithCredential } from "@/lib/cron-fanout";
import { getUserCredential } from "@/lib/credentials";
import { INVESTMENT_ACCOUNT_TYPES } from "@/lib/account-types";

export const maxDuration = 300;

type RunResult = { ok: true; generatedAt: string } | { ok: false; status: number; error: string };

async function runForUser(supabase: SupabaseClient<Database>): Promise<RunResult> {
  const anthropicKey = await getUserCredential(supabase, "anthropic");
  if (!anthropicKey) {
    return { ok: false, status: 400, error: "Anthropic API key not configured — add it in Settings" };
  }

  const [{ data: accounts }, { data: priorInsightsRow }] = await Promise.all([
    supabase.from("accounts").select("id, name, institution, balance").in("type", INVESTMENT_ACCOUNT_TYPES).eq("is_active", true),
    supabase.from("ai_investment_insights").select("content").order("generated_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

  const accountIds = (accounts ?? []).map((a) => a.id);

  type HoldingRow = {
    account_id: string;
    symbol: string;
    description: string | null;
    shares: number | null;
    market_value: number | null;
    purchase_price: number | null;
  };

  const { data: holdings } = accountIds.length
    ? await supabase
        .from("holdings")
        .select("account_id, symbol, description, shares, market_value, purchase_price")
        .in("account_id", accountIds)
    : { data: [] as HoldingRow[] };

  const symbols = [...new Set((holdings ?? []).map((h) => h.symbol))];
  const { data: priceHistory } = symbols.length
    ? await supabase.from("ticker_price_history").select("symbol, price_date, close").in("symbol", symbols).order("price_date", { ascending: true })
    : { data: [] as { symbol: string; price_date: string; close: number }[] };

  const priceHistoryBySymbol = new Map<string, PricePoint[]>();
  for (const p of priceHistory ?? []) {
    const list = priceHistoryBySymbol.get(p.symbol) ?? [];
    list.push({ date: p.price_date, close: p.close });
    priceHistoryBySymbol.set(p.symbol, list);
  }

  const accountsByName = new Map((accounts ?? []).map((a) => [a.id, a.institution ?? a.name]));
  const totalValue = (accounts ?? []).reduce((s, a) => s + (a.balance ?? 0), 0);

  const holdingsList = (holdings ?? []).map((h) => {
    const history = priceHistoryBySymbol.get(h.symbol) ?? [];
    const change7d = pctChange(pointsInRange(history, "1W"));
    const change30d = pctChange(pointsInRange(history, "1M"));
    const cost = h.purchase_price != null && h.shares != null ? h.purchase_price * h.shares : null;
    const gainLossPct = cost != null && cost > 0 ? (((h.market_value ?? 0) - cost) / cost) * 100 : null;
    return {
      account: accountsByName.get(h.account_id) ?? "Unknown account",
      symbol: h.symbol,
      description: h.description,
      shares: h.shares,
      marketValue: h.market_value != null ? Math.round(h.market_value) : null,
      priceChangePct7d: change7d != null ? Math.round(change7d * 10) / 10 : null,
      priceChangePct30d: change30d != null ? Math.round(change30d * 10) / 10 : null,
      allTimeGainLossPct: gainLossPct != null ? Math.round(gainLossPct * 10) / 10 : null,
    };
  });

  const previousInsights = priorInsightsRow?.content as InvestmentInsights | undefined;
  const previouslySurfaced = previousInsights
    ? Object.fromEntries(
        Object.entries(previousInsights).map(([section, items]) => [section, (items as { title: string }[]).map((i) => i.title)]),
      )
    : null;

  const snapshot = {
    totalPortfolioValue: Math.round(totalValue),
    accounts: (accounts ?? []).map((a) => ({ name: a.institution ?? a.name, balance: a.balance != null ? Math.round(a.balance) : null })),
    holdings: holdingsList,
    previouslySurfaced,
  };

  if (holdingsList.length === 0) {
    return { ok: false, status: 400, error: "No holdings to analyze yet — sync an investment account first" };
  }

  let insights;
  try {
    insights = await generateInvestmentInsights(anthropicKey, snapshot);
  } catch (err) {
    return { ok: false, status: 502, error: err instanceof Error ? err.message : "Insights generation failed" };
  }

  await supabase.from("ai_investment_insights").delete().neq("id", "00000000-0000-0000-0000-000000000000");
  await supabase.from("ai_investment_insights").insert({ content: insights as unknown as Json });
  await recordCronRun(supabase, "weekly_investment_insights");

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
