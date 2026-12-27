-- AI investment insights card on the Investments tab — mirrors ai_insights
-- (see 20260814050000_ai_insights.sql) but kept as its own table since the
-- two digests are generated independently and shouldn't clobber each other's
-- "latest" row.
create table if not exists ai_investment_insights (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  generated_at timestamptz not null default now(),
  content jsonb not null
);

alter table ai_investment_insights enable row level security;
drop policy if exists "owner_all" on ai_investment_insights;
create policy "owner_all" on ai_investment_insights for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
