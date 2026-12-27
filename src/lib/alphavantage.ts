// Server-only. Backs per-ticker historical price charts on the Investments
// tab, and weekly exchange rates for manual foreign-currency account
// balances — SimpleFIN only ever reports today's snapshot, never history,
// so both come from Alpha Vantage's free API instead (25 calls/day, 5/min
// on the free tier, shared across both use cases).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getAnyCredential } from "@/lib/credentials";

/** Keeps calls under the free tier's 5 a minute. */
export const CALL_SPACING_MS = 13_000;

export interface DailyPricePoint {
  date: string; // YYYY-MM-DD
  close: number;
}

export type FetchDailyPricesResult =
  | { kind: "ok"; points: DailyPricePoint[] }
  | { kind: "unsupported" } // unknown symbol / no data — expected for money-market funds, obscure tickers
  | { kind: "rate_limited" };

// The key saved in Settings, or the server's ALPHA_VANTAGE_API_KEY. With the
// service-role client (scheduled runs) that's any user's key: prices and rates
// are the same for everyone and are fetched once. Null when there's neither.
export async function alphaVantageKey(db: SupabaseClient<Database>): Promise<string | null> {
  return (await getAnyCredential(db, "alphavantage")) ?? (process.env.ALPHA_VANTAGE_API_KEY || null);
}

async function fetchAndParse(url: string, seriesKey: string, closeField: string): Promise<FetchDailyPricesResult> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    return { kind: "unsupported" };
  }

  const data = await res.json();

  if (data["Note"] || data["Information"]) {
    return { kind: "rate_limited" };
  }

  const series = data[seriesKey];
  if (!series || typeof series !== "object") {
    return { kind: "unsupported" };
  }

  const points: DailyPricePoint[] = Object.entries(series)
    .map(([date, values]) => {
      const close = parseFloat((values as Record<string, string>)[closeField]);
      return { date, close };
    })
    .filter((p) => !Number.isNaN(p.close))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (points.length === 0) {
    return { kind: "unsupported" };
  }

  return { kind: "ok", points };
}

// Note: "full" (multi-year history) is a premium-only parameter on Alpha
// Vantage's free tier — confirmed by hitting it directly, not documented
// upfront. The free tier only ever returns "compact" (last ~100 trading
// days) regardless of which value is passed here.
export async function fetchDailyPrices(
  apiKey: string,
  symbol: string,
  outputsize: "compact" | "full",
): Promise<FetchDailyPricesResult> {
  const url = `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(symbol)}&outputsize=${outputsize}&apikey=${apiKey}`;
  return fetchAndParse(url, "Time Series (Daily)", "4. close");
}

// Uses Alpha Vantage's default output size (no outputsize param) rather
// than risking the same premium-only trap outputsize=full turned out to be
// above — the default already returns ~100 weeks, far more than needed for
// a weekly-tracked rate. `close` on each point is the exchange rate: units
// of `toSymbol` per 1 `fromSymbol`.
export async function fetchWeeklyFxRate(apiKey: string, fromSymbol: string, toSymbol: string): Promise<FetchDailyPricesResult> {
  const url = `https://www.alphavantage.co/query?function=FX_WEEKLY&from_symbol=${encodeURIComponent(fromSymbol)}&to_symbol=${encodeURIComponent(toSymbol)}&apikey=${apiKey}`;
  return fetchAndParse(url, "Time Series FX (Weekly)", "4. close");
}
