-- Splitwise's net balance has no daily history the way accounts do (it's
-- only ever fetched live from the API) — so the Insights day-over-day KPI
-- delta could never show a Splitwise comparison. Capture one snapshot per
-- day, taken opportunistically whenever the Insights page loads (there's
-- no dedicated Splitwise sync cron to hook into), so a comparison becomes
-- possible from the next day the page is visited onward.
create table if not exists splitwise_balance_snapshots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  snapshot_date date not null,
  net_balance numeric not null,
  created_at timestamptz not null default now(),
  unique (owner_id, snapshot_date)
);

alter table splitwise_balance_snapshots enable row level security;
drop policy if exists "owner_all" on splitwise_balance_snapshots;
create policy "owner_all" on splitwise_balance_snapshots for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
