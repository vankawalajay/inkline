-- A transaction can be marked to "spread" across several months for
-- BUDGET PURPOSES ONLY — e.g. a twice-yearly insurance payment that really
-- covers six months shouldn't count as one month's spend against a
-- budget sized for normal months. The real transaction (amount, date,
-- account, category) is never touched — net worth, cash flow, Splitwise,
-- category trends, everything else keeps seeing the real amount on its
-- real date. Only buildExpenseCategoryBudgets() (src/lib/budget-totals.ts)
-- reads this table, to replace that one transaction with `months` equal
-- synthetic monthly shares (this month forward) when computing budget
-- actuals/suggestions — see applyAmortizations() there.
create table if not exists transaction_amortizations (
  transaction_id uuid primary key references transactions(id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users(id),
  months integer not null check (months between 2 and 24),
  created_at timestamptz not null default now()
);

alter table transaction_amortizations enable row level security;
drop policy if exists "owner_all" on transaction_amortizations;
create policy "owner_all" on transaction_amortizations for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
