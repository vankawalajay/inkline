-- Budget history, so past months are judged against the budget you had
-- then rather than today's (budgets change: a raise, a new lease, a trim).
--
-- budgets keeps only the current amount per category; every insert,
-- change or removal is now also appended here by a trigger, whatever code
-- path made it. A null monthly_amount means the budget was cleared and the
-- category went back to its suggested amount.
--
-- The app reads a month's budget as it stood at the end of that month
-- (see budgetsAsOfMonthEnd in src/lib/budget-totals.ts).

create table if not exists budget_changes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category_id uuid not null references categories(id) on delete cascade,
  monthly_amount numeric(12, 2),
  changed_at timestamptz not null default now()
);

create index if not exists budget_changes_owner_category_idx on budget_changes (owner_id, category_id, changed_at);

alter table budget_changes enable row level security;
drop policy if exists "owner_all" on budget_changes;
create policy "owner_all" on budget_changes for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create or replace function log_budget_change() returns trigger
language plpgsql
security invoker
as $$
begin
  if tg_op = 'DELETE' then
    -- A budget removed because its category is being deleted has no
    -- history worth keeping (and the category row is already gone).
    if not exists (select 1 from categories where id = old.category_id) then
      return null;
    end if;
    insert into budget_changes (owner_id, category_id, monthly_amount)
    values (old.owner_id, old.category_id, null);
  else
    insert into budget_changes (owner_id, category_id, monthly_amount)
    values (new.owner_id, new.category_id, new.monthly_amount);
  end if;
  return null;
end;
$$;

drop trigger if exists budgets_log_insert_delete on budgets;
create trigger budgets_log_insert_delete
  after insert or delete on budgets
  for each row execute function log_budget_change();

drop trigger if exists budgets_log_update on budgets;
create trigger budgets_log_update
  after update of monthly_amount on budgets
  for each row
  when (old.monthly_amount is distinct from new.monthly_amount)
  execute function log_budget_change();

-- What's already knowable: each current budget has been in place since it
-- was last changed. Earlier values were never recorded.
insert into budget_changes (owner_id, category_id, monthly_amount, changed_at)
select b.owner_id, b.category_id, b.monthly_amount, b.updated_at
from budgets b
where not exists (
  select 1 from budget_changes c
  where c.owner_id = b.owner_id and c.category_id = b.category_id
);
