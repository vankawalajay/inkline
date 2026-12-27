-- USD/INR support for manual account balances (e.g. an INR savings account),
-- so a foreign-currency balance stays accurate instead of a one-time
-- conversion that silently drifts. Weekly rates come from Alpha Vantage's
-- FX_WEEKLY endpoint (same key already used for ticker price history).
--
-- Deliberately no owner_id on fx_rates, same reasoning as
-- ticker_price_history — an exchange rate on a given day isn't user-owned
-- data. RLS still requires an authenticated session.
create table if not exists fx_rates (
  id uuid primary key default gen_random_uuid(),
  pair text not null, -- e.g. 'USD/INR' — rate = units of quote currency per 1 USD
  rate_date date not null,
  rate numeric not null,
  created_at timestamptz not null default now(),
  unique (pair, rate_date)
);

create index if not exists fx_rates_pair_idx on fx_rates (pair);

alter table fx_rates enable row level security;
drop policy if exists "authenticated_all" on fx_rates;
create policy "authenticated_all" on fx_rates for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- accounts.balance stays the canonical USD figure every net-worth
-- calculation already reads — for an INR account it becomes a derived
-- value (native_balance / latest fx_rate) recomputed by
-- /api/sync/fx-rates, rather than something entered directly.
alter table accounts
  add column if not exists currency text not null default 'USD' check (currency in ('USD', 'INR')),
  add column if not exists native_balance numeric;
