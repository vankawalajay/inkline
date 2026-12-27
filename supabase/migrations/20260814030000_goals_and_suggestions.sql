-- Goals page: an automatic emergency-buffer goal (computed from essential
-- spend, not typed in by hand — specific self-picked targets can
-- demotivate people when they fall behind) and AI-suggested goals
-- (grounded in trend-vs-own-baseline and recurring-charge signals, never
-- "this is your biggest category" — being careful isn't the same as being
-- frugal).

alter table goals drop constraint if exists goals_kind_check;
alter table goals add constraint goals_kind_check
  check (kind in ('savings_rate', 'monthly_investing', 'custom', 'emergency_buffer'));

-- One analysis run's output, replaced wholesale by the next run — the
-- current suggestions are what matters, not a history of past ones, same
-- pattern as holdings/ticker_price_history.
create table if not exists spend_suggestions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  category_id uuid references categories(id),
  title text not null,
  detail text not null,
  suggested_target numeric,
  created_at timestamptz not null default now()
);

alter table spend_suggestions enable row level security;
drop policy if exists "owner_all" on spend_suggestions;
create policy "owner_all" on spend_suggestions for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
