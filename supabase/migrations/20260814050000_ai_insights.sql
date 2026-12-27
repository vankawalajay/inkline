-- Weekly AI Insights card on Overview — real content replacing the static
-- placeholder that's sat there since day one. Content is a nested,
-- narrative structure (5 sections, each a short list of items) purely for
-- display, never filtered/queried at the SQL level, so this is the first
-- jsonb column in this schema — a deliberate exception to the otherwise
-- relational convention rather than modeling 5 tables nobody will query.
create table if not exists ai_insights (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  generated_at timestamptz not null default now(),
  content jsonb not null
);

alter table ai_insights enable row level security;
drop policy if exists "owner_all" on ai_insights;
create policy "owner_all" on ai_insights for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
