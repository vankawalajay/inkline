import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { alphaVantageKey, CALL_SPACING_MS, fetchDailyPrices } from "@/lib/alphavantage";
import { recordCronRun, recordCronRunFor } from "@/lib/cron-runs";
import { cronOnly, isCronRequest } from "@/lib/cron-auth";
import { fetchAllRows } from "@/lib/paginate";
import { isDemoSymbol } from "@/lib/demo/symbols";

// Alpha Vantage free tier: 5 calls/min, 25/day, and — discovered only by
// trying it — outputsize=full is a premium-only parameter on this tier, so
// every call here uses "compact" (last ~100 trading days). That's the same
// window on a first-time fetch as on a refresh, so there's no separate
// backfill-vs-refresh branch; "compact" every time is both correct and the
// only option available. Space calls out to stay under the per-minute cap;
// the per-day cap is handled by skipping symbols whose stored history is
// still fresh (see FRESH_WITHIN_DAYS below), so a second run same-day costs
// close to nothing instead of re-spending quota.
const FRESH_WITHIN_DAYS = 3;

function daysAgo(dateStr: string): number {
  const then = new Date(dateStr + "T00:00:00Z").getTime();
  const now = Date.now();
  return (now - then) / (1000 * 60 * 60 * 24);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Hobby caps real function duration at 60s regardless of this value — at
// 13s of forced spacing per fetch, one invocation only has budget for
// ~4 symbols. `group`/`groups` query params split the (sorted, so stable)
// symbol list across several cron entries instead of hardcoding which
// tickers go where — membership is derived from whatever's actually in
// `holdings` right now, so it stays correct as positions are added or
// removed. Omitting both (a manual "Sync price history" click) processes
// everyone, same as before this existed.
export const maxDuration = 60;

// Prices are shared market data, so the scheduled run fetches each symbol once
// for everyone who holds it; the button fetches only the signed-in user's.
export async function POST(request: Request) {
  const isCron = isCronRequest(request);
  const supabase = isCron ? createAdminClient() : await createClient();

  if (!isCron) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  const apiKey = await alphaVantageKey(supabase);
  if (!apiKey) {
    const error = "Add an Alpha Vantage key in Settings to get price history";
    // Optional, so a scheduled run without one isn't a failure.
    return isCron ? NextResponse.json({ skipped: error }) : NextResponse.json({ error }, { status: 400 });
  }

  const url = new URL(request.url);
  const groupCount = Math.max(1, parseInt(url.searchParams.get("groups") ?? "1", 10) || 1);
  const groupIndex = Math.min(groupCount - 1, Math.max(0, parseInt(url.searchParams.get("group") ?? "0", 10) || 0));

  const holdingRows = await fetchAllRows((from, to) =>
    supabase.from("holdings").select("id, owner_id, symbol").order("id", { ascending: true }).range(from, to),
  );
  const allSymbols = [...new Set(holdingRows.map((h) => h.symbol).filter((s) => !isDemoSymbol(s)))].sort();
  const symbols = groupCount > 1 ? allSymbols.filter((_, i) => i % groupCount === groupIndex) : allSymbols;

  let symbolsProcessed = 0;
  let symbolsSkipped = 0;
  let symbolsFailed = 0;
  let pricePointsUpserted = 0;
  let rateLimited = false;

  for (let i = 0; i < symbols.length; i++) {
    if (rateLimited) break;
    const symbol = symbols[i];

    const { data: latest } = await supabase
      .from("ticker_price_history")
      .select("price_date")
      .eq("symbol", symbol)
      .order("price_date", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (latest && daysAgo(latest.price_date) < FRESH_WITHIN_DAYS) {
      symbolsSkipped += 1;
      continue;
    }

    if (i > 0) await sleep(CALL_SPACING_MS);

    const result = await fetchDailyPrices(apiKey, symbol, "compact");

    if (result.kind === "rate_limited") {
      rateLimited = true;
      break;
    }
    if (result.kind === "unsupported") {
      symbolsFailed += 1;
      continue;
    }

    const rows = result.points.map((p) => ({ symbol, price_date: p.date, close: p.close }));
    const { error, count } = await supabase
      .from("ticker_price_history")
      .upsert(rows, { onConflict: "symbol,price_date", count: "exact" });

    if (!error) {
      pricePointsUpserted += count ?? rows.length;
      symbolsProcessed += 1;
    } else {
      symbolsFailed += 1;
    }
  }

  if (isCron) {
    await recordCronRunFor(supabase, "daily_prices", [...new Set(holdingRows.map((h) => h.owner_id))]);
  } else {
    await recordCronRun(supabase, "daily_prices");
  }

  return NextResponse.json({
    group: `${groupIndex + 1}/${groupCount}`,
    symbolsInGroup: symbols.length,
    symbolsProcessed,
    symbolsSkipped,
    symbolsFailed,
    pricePointsUpserted,
    rateLimited,
  });
}

// Vercel Cron always sends GET, never POST.
export const GET = cronOnly(POST);
