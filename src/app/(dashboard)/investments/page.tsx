import { createClient } from "@/lib/supabase/server";
import { InfoTip } from "@/components/ui/info-tip";
import type { PortfolioValuePoint } from "@/components/portfolio-value-chart";
import { TickerPriceSyncButton } from "@/components/ticker-price-sync-button";
import { PageActions } from "@/components/page-actions";
import { ConnectionsStatus } from "@/components/connections-status";
import { InvestmentsView, type AccountViewData } from "@/components/investments-view";
import type { PricePoint } from "@/lib/ticker-range";
import { getCronRunTimes } from "@/lib/cron-runs";
import { formatRelativeTime } from "@/lib/format-relative-time";
import { INVESTMENT_ACCOUNT_TYPES } from "@/lib/account-types";

export default async function InvestmentsPage() {
  const supabase = await createClient();

  const [{ data: accounts }, cronRuns] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, institution, balance")
      .in("type", INVESTMENT_ACCOUNT_TYPES)
      .eq("is_active", true)
      .order("name"),
    getCronRunTimes(supabase),
  ]);


  const accountIds = (accounts ?? []).map((a) => a.id);

  type HoldingRow = {
    id: string;
    account_id: string;
    symbol: string;
    description: string | null;
    shares: number | null;
    market_value: number | null;
    purchase_price: number | null;
  };
  type SnapshotRow = { account_id: string; snapshot_date: string; balance: number };

  const [{ data: holdings }, { data: snapshots }]: [{ data: HoldingRow[] | null }, { data: SnapshotRow[] | null }] =
    accountIds.length > 0
      ? await Promise.all([
          supabase
            .from("holdings")
            .select("id, account_id, symbol, description, shares, market_value, purchase_price")
            .in("account_id", accountIds)
            .order("market_value", { ascending: false }),
          supabase
            .from("account_balance_snapshots")
            .select("account_id, snapshot_date, balance")
            .in("account_id", accountIds)
            .order("snapshot_date", { ascending: true }),
        ])
      : [{ data: [] as HoldingRow[] }, { data: [] as SnapshotRow[] }];

  const holdingsByAccount = new Map<string, HoldingRow[]>();
  for (const h of holdings ?? []) {
    const list = holdingsByAccount.get(h.account_id) ?? [];
    list.push(h);
    holdingsByAccount.set(h.account_id, list);
  }

  const snapshotsByAccount = new Map<string, { date: string; balance: number }[]>();
  for (const s of snapshots ?? []) {
    const list = snapshotsByAccount.get(s.account_id) ?? [];
    list.push({ date: s.snapshot_date, balance: s.balance });
    snapshotsByAccount.set(s.account_id, list);
  }

  const symbols = [...new Set((holdings ?? []).map((h) => h.symbol))];
  const { data: priceHistory } =
    symbols.length > 0
      ? await supabase.from("ticker_price_history").select("symbol, price_date, close").in("symbol", symbols).order("price_date", { ascending: true })
      : { data: [] as { symbol: string; price_date: string; close: number }[] };

  const priceHistoryBySymbol = new Map<string, PricePoint[]>();
  for (const p of priceHistory ?? []) {
    const list = priceHistoryBySymbol.get(p.symbol) ?? [];
    list.push({ date: p.price_date, close: p.close });
    priceHistoryBySymbol.set(p.symbol, list);
  }

  // Composite portfolio value: sum every account's balance per calendar day.
  const totalsByDate = new Map<string, number>();
  for (const s of snapshots ?? []) {
    totalsByDate.set(s.snapshot_date, (totalsByDate.get(s.snapshot_date) ?? 0) + s.balance);
  }
  const compositePoints: PortfolioValuePoint[] = [...totalsByDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({
      key: date,
      label: new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
      value,
    }));

  return (
    <>
      <header className="px-4 md:px-8 pt-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-[var(--font-display)] text-[27px] font-semibold tracking-tight">Investments</h1>
          <p className="font-[var(--font-display)] italic text-muted text-[14px] mt-1 max-w-2xl">
            Your investment accounts, synced a few times a day.
            <InfoTip label="About these figures" className="ml-1">
              Synced from SimpleFIN a few times a day, so prices aren&rsquo;t live. Ticker charts show closing price history only, not your past position value, since only
              today&rsquo;s share count is known.
            </InfoTip>
          </p>
          <p className="text-cap text-muted mt-1">Prices last synced {formatRelativeTime(cronRuns.daily_prices)}</p>
        </div>
        <PageActions status={<ConnectionsStatus />}>
          <TickerPriceSyncButton />
        </PageActions>
      </header>

      <main className="px-4 md:px-8 pb-10 pt-5 flex flex-col gap-5">
          <InvestmentsView
            portfolioHistory={compositePoints}
            accounts={(accounts ?? []).map(
              (a): AccountViewData => ({
                id: a.id,
                name: a.name,
                institution: a.institution,
                balance: a.balance,
                dailyBalances: (snapshotsByAccount.get(a.id) ?? [])
                  .slice()
                  .sort((x, y) => x.date.localeCompare(y.date))
                  .map((s) => ({ date: s.date, value: s.balance })),
                sparklineValues: (snapshotsByAccount.get(a.id) ?? [])
                  .slice()
                  .sort((x, y) => x.date.localeCompare(y.date))
                  .map((s) => s.balance),
                holdings: (holdingsByAccount.get(a.id) ?? []).map((h) => ({
                  id: h.id,
                  symbol: h.symbol,
                  description: h.description,
                  shares: h.shares,
                  marketValue: h.market_value,
                  purchasePrice: h.purchase_price,
                  priceHistory: priceHistoryBySymbol.get(h.symbol) ?? [],
                })),
              }),
            )}
          />
      </main>
    </>
  );
}
