-- Manual Splitwise balance tracking — for anyone without a live Splitwise
-- connection who still wants "you're owed / you owe / net" reflected on
-- the Splitwise page and folded into net worth, the same way a live
-- connection's balances already are. One row per owner (a single running
-- pair of totals, not per-friend — matches how a user hand-tracking this
-- would actually think about it).
--
-- Net is deliberately NOT its own stored column — it's always
-- owed_to_you - you_owe, computed wherever it's read. The edit UI still
-- lets someone type directly into a "Net" field for convenience (see
-- src/components/manual-splitwise-balances.tsx), but that's reconciled
-- against owed_to_you/you_owe at save time in application code, not
-- persisted as a third, independently-driftable number.
create table if not exists manual_splitwise_balances (
  owner_id uuid primary key default auth.uid() references auth.users(id),
  owed_to_you numeric(12, 2) not null default 0,
  you_owe numeric(12, 2) not null default 0,
  updated_at timestamptz not null default now()
);

alter table manual_splitwise_balances enable row level security;
create policy "owner_all" on manual_splitwise_balances for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
