-- Per-ticker daily closing prices, backing the per-holding sparkline charts
-- and period-based (1D/1W/1M/...) gain/loss on the Investments tab.
-- SimpleFIN only ever reports today's holding snapshot (no history), so
-- this is sourced from Alpha Vantage's TIME_SERIES_DAILY instead, via
-- /api/sync/ticker-prices.
--
-- Deliberately no owner_id, unlike every other table in this schema — a
-- ticker's closing price on a given day isn't user-owned data, it's the
-- same value for anyone who held that symbol. Duplicating it per-owner
-- would be pointless in this single-user app and actively wrong the moment
-- this became multi-account. RLS still requires an authenticated session,
-- matching every other table's access bar, just not owner-scoped.
create table if not exists ticker_price_history (
  id uuid primary key default gen_random_uuid(),
  symbol text not null,
  price_date date not null,
  close numeric not null,
  created_at timestamptz not null default now(),
  unique (symbol, price_date)
);

create index if not exists ticker_price_history_symbol_idx on ticker_price_history (symbol);

alter table ticker_price_history enable row level security;
drop policy if exists "authenticated_all" on ticker_price_history;
create policy "authenticated_all" on ticker_price_history for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
