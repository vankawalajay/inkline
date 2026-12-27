import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { alphaVantageKey, CALL_SPACING_MS, fetchWeeklyFxRate } from "@/lib/alphavantage";
import { recordCronRun, recordCronRunFor } from "@/lib/cron-runs";
import { cronOnly, isCronRequest } from "@/lib/cron-auth";
import { fxPair, HOME_CURRENCY } from "@/lib/currencies";

export const maxDuration = 60;

// Free Vercel plans cut a run off at 60 seconds, and calls are 13 seconds
// apart, so each run does the currencies whose rate is oldest first.
const MAX_CURRENCIES_PER_RUN = 4;

// Converts every foreign-currency account at the latest rate. Rates are shared
// market data, so the scheduled run covers every user's accounts at once; the
// button on the Accounts screen covers only the signed-in user's.
export async function POST(request: Request) {
  const isCron = isCronRequest(request);
  const db = isCron ? createAdminClient() : await createClient();

  if (!isCron) {
    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  const { data: accounts, error: accountsError } = await db
    .from("accounts")
    .select("id, owner_id, currency, native_balance")
    .neq("currency", HOME_CURRENCY);
  if (accountsError) return NextResponse.json({ error: accountsError.message }, { status: 500 });

  const currencies = [...new Set((accounts ?? []).map((a) => a.currency))];
  if (currencies.length === 0) return NextResponse.json({ rates: {}, accountsRecalculated: 0 });

  const apiKey = await alphaVantageKey(db);
  if (!apiKey) {
    const error = "Add an Alpha Vantage key in Settings to get exchange rates";
    // Optional, so a scheduled run without one isn't a failure.
    return isCron ? NextResponse.json({ skipped: error }) : NextResponse.json({ error }, { status: 400 });
  }

  const lastDates = await Promise.all(
    currencies.map(async (currency) => {
      const { data } = await db
        .from("fx_rates")
        .select("rate_date")
        .eq("pair", fxPair(currency))
        .order("rate_date", { ascending: false })
        .limit(1)
        .maybeSingle();
      return { currency, rateDate: data?.rate_date ?? "" };
    }),
  );
  const due = lastDates.sort((a, b) => a.rateDate.localeCompare(b.rateDate)).slice(0, MAX_CURRENCIES_PER_RUN);

  const rates: Record<string, number> = {};
  const failed: string[] = [];
  let rateLimited = false;
  let accountsRecalculated = 0;

  for (const [i, { currency }] of due.entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, CALL_SPACING_MS));

    const result = await fetchWeeklyFxRate(apiKey, HOME_CURRENCY, currency);
    if (result.kind === "rate_limited") {
      rateLimited = true;
      break;
    }
    if (result.kind === "unsupported") {
      failed.push(currency);
      continue;
    }

    const { error } = await db.from("fx_rates").upsert(
      result.points.map((p) => ({ pair: fxPair(currency), rate_date: p.date, rate: p.close })),
      { onConflict: "pair,rate_date" },
    );
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const latest = result.points[result.points.length - 1].close;
    rates[currency] = latest;
    for (const a of accounts ?? []) {
      if (a.currency !== currency || a.native_balance == null) continue;
      const { error: updateError } = await db
        .from("accounts")
        .update({ balance: a.native_balance / latest, balance_updated_at: new Date().toISOString() })
        .eq("id", a.id);
      if (!updateError) accountsRecalculated += 1;
    }
  }

  if (Object.keys(rates).length === 0) {
    return rateLimited
      ? NextResponse.json({ error: "Alpha Vantage rate limit hit — try again later" }, { status: 429 })
      : NextResponse.json({ error: `Couldn't fetch a rate for ${failed.join(", ")}` }, { status: 502 });
  }

  if (isCron) {
    const owners = new Set((accounts ?? []).filter((a) => a.currency in rates).map((a) => a.owner_id));
    await recordCronRunFor(db, "weekly_fx", [...owners]);
  } else {
    await recordCronRun(db, "weekly_fx");
  }

  return NextResponse.json({ rates, accountsRecalculated, failed, rateLimited });
}

// Scheduled runs always send GET, never POST.
export const GET = cronOnly(POST);
