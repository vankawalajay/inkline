-- Powers a "vs last month" delta on the Budget tab's "Where this puts you"
-- projections — each of those $ figures (by year-end/1yr/5yr, at 12%/15%)
-- is recomputed from scratch on every page load, so there's nothing to
-- diff against without persisting what it said last time. One row per
-- (owner, month, horizon, rate) — upserted every time the Budget page
-- renders for the *current* month (so it stays live and accurate all
-- month), which naturally freezes into an immutable comparison point for
-- next month once the calendar rolls over.
create table if not exists net_worth_projection_snapshots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  snapshot_month text not null,   -- 'YYYY-MM', keyed off the same active-month concept as the rest of the Budget tab (src/lib/local-time.ts), not the raw calendar month
  horizon_label text not null,    -- e.g. 'Dec 2026', '1 year', '5 years'
  rate_pct int not null,          -- 12 or 15
  projected_value numeric(14, 2) not null,
  created_at timestamptz not null default now(),
  unique (owner_id, snapshot_month, horizon_label, rate_pct)
);

alter table net_worth_projection_snapshots enable row level security;
drop policy if exists "owner_all" on net_worth_projection_snapshots;
create policy "owner_all" on net_worth_projection_snapshots for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
