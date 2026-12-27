-- Categories gain a `kind` classification (income/expense/transfer/
-- investment) so the Budget tab can partition the ledger cleanly: income
-- categories feed the income figure, investment categories feed the
-- invested-% funnel, transfer-like categories (already excludes_from_
-- cashflow) are ignored entirely, and only expense categories are ever
-- budgetable. Orthogonal to is_commitment (fixed-vs-discretionary, already
-- used by the emergency-buffer goal) and excludes_from_cashflow (real-
-- money-movement-or-not) — kind adds direction, neither existing flag did.
alter table categories add column if not exists kind text not null default 'expense'
  check (kind in ('income', 'expense', 'transfer', 'investment'));

update categories set kind = 'income' where name = 'Income';
update categories set kind = 'investment' where name = 'Investing';
update categories set kind = 'transfer' where name in
  ('Transfers', 'Settle-up', 'Splitwise covered', 'Reimbursement', 'Loan');
-- Everything else (Groceries, Dining & takeout, Rent, Utilities, Family
-- remittance, Shopping, Entertainment, Gifting, Subscriptions,
-- Transportation, Travel & other, Other, and any custom category) keeps
-- the 'expense' default.

-- Per-category discretionary budget, editable from the Budget tab. Only
-- kind='expense' and is_commitment=false categories are meant to be
-- budgeted here (fixed costs like Rent/Utilities are excluded by design)
-- — enforced in application code, not a DB constraint, since is_commitment
-- can still change over a category's lifetime.
create table if not exists budgets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  category_id uuid not null references categories(id) on delete cascade,
  monthly_amount numeric(12, 2) not null,
  updated_at timestamptz not null default now(),
  unique (owner_id, category_id)
);

alter table budgets enable row level security;
drop policy if exists "owner_all" on budgets;
create policy "owner_all" on budgets for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
