-- One row per background job, upserted on every successful run — the
-- "last imported"/"last synced" lines shown on each tab read from here
-- rather than a proxy data column (e.g. accounts.balance_updated_at),
-- since a run that finds nothing new to import wouldn't otherwise touch
-- any data timestamp even though the job did run.
create table if not exists cron_runs (
  job text primary key check (job in (
    'daily_accounts', 'daily_prices', 'weekly_fx', 'weekly_insights', 'weekly_investment_insights'
  )),
  owner_id uuid not null default auth.uid() references auth.users(id),
  ran_at timestamptz not null default now()
);

alter table cron_runs enable row level security;
drop policy if exists "owner_all" on cron_runs;
create policy "owner_all" on cron_runs for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
