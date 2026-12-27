-- Investments tab support: per-account holdings and a daily balance
-- snapshot history. Neither existed before — accounts.balance was a single
-- column overwritten on every sync, with no time series, and SimpleFIN's
-- account payload was assumed to be balance-only. Checking live
-- accounts showed this assumption was wrong: SimpleFIN returns a
-- full `holdings` array (symbol, shares, market_value, purchase_price) for
-- brokerage/IRA accounts. A pooled 401k can return holdings: []
-- (expected — pooled employer plans commonly don't expose fund-level detail
-- through aggregators), which both tables handle fine as "no rows".
--
-- SimpleFIN reports the full current state on every sync, not a diff, so
-- `holdings` is treated as a snapshot table (sync deletes and reinserts per
-- account) rather than something upserted/diffed row by row.

create table if not exists holdings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  account_id uuid not null references accounts(id) on delete cascade,
  simplefin_holding_id text not null,
  symbol text not null,
  description text,
  shares numeric,
  market_value numeric,
  purchase_price numeric,
  currency text,
  updated_at timestamptz not null default now()
);

create index if not exists holdings_account_id_idx on holdings (account_id);

alter table holdings enable row level security;
drop policy if exists "owner_all" on holdings;
create policy "owner_all" on holdings for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- One row per account per calendar day (`unique` below), so re-syncing the
-- same day updates the existing snapshot instead of accumulating
-- duplicates. This is the time series the portfolio-growth chart reads.
-- Recorded for every synced account, not just type='investment' — same
-- loop, zero extra cost, and it becomes the foundation for a future
-- net-worth-history chart across all accounts.
create table if not exists account_balance_snapshots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  account_id uuid not null references accounts(id) on delete cascade,
  snapshot_date date not null,
  balance numeric not null,
  created_at timestamptz not null default now(),
  unique (account_id, snapshot_date)
);

create index if not exists account_balance_snapshots_account_id_idx on account_balance_snapshots (account_id);

alter table account_balance_snapshots enable row level security;
drop policy if exists "owner_all" on account_balance_snapshots;
create policy "owner_all" on account_balance_snapshots for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
