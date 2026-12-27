-- "Transfers" becomes a real category (not just the is_transfer flag) so it
-- shows up cleanly in the category dropdown instead of "Uncategorized".
-- Cash-flow exclusion still keys off is_transfer, not this category — this
-- is purely a labeling improvement.
insert into categories (owner_id, name, color_slot, is_commitment)
select id, 'Transfers', 1, false
from auth.users
on conflict (owner_id, name) do nothing;

update transactions t
set category_id = c.id
from categories c
where t.is_transfer = true
  and t.category_id is null
  and c.owner_id = t.owner_id
  and c.name = 'Transfers';

create or replace function mark_transfers() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer;
  transfers_cat_id uuid;
begin
  select id into transfers_cat_id from categories where owner_id = auth.uid() and name = 'Transfers' limit 1;

  with pairs as (
    select t1.id as id1, t2.id as id2
    from transactions t1
    join transactions t2
      on t2.id > t1.id
     and t2.account_id is distinct from t1.account_id
     and t2.amount = -t1.amount
     and t1.amount <> 0
     and abs(t2.posted_date - t1.posted_date) <= 3
    where t1.is_transfer = false
      and t2.is_transfer = false
  ),
  updated as (
    update transactions
    set is_transfer = true,
        category_id = coalesce(transfers_cat_id, category_id)
    where id in (select id1 from pairs) or id in (select id2 from pairs)
    returning id
  )
  select count(*) into affected from updated;
  return affected;
end;
$$;

-- ---------------------------------------------------------------------------
-- category_rules: a self-learning merchant -> category mapping. Every manual
-- categorization (single-row or bulk) teaches a rule here; apply_category_rules()
-- replays them against currently-uncategorized rows, and the sync/import
-- routes call it after every run so future transactions from a merchant
-- you've already categorized are auto-categorized going forward, not just
-- retroactively.
--
-- Matching is exact-string on merchant. Works well for repetitive, stable
-- names (subscriptions, grocery chains, common payees). Bank ACH descriptions
-- that embed a per-transaction reference number won't generalize across
-- instances — a known limitation, not a bug, and a candidate for fuzzy or
-- LLM-based matching later.
-- ---------------------------------------------------------------------------
create table if not exists category_rules (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users(id),
  merchant    text not null,
  category_id uuid not null references categories(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (owner_id, merchant)
);

alter table category_rules enable row level security;
drop policy if exists "owner_all" on category_rules;
create policy "owner_all" on category_rules for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create or replace function apply_category_rules() returns integer
language sql
security invoker
as $$
  with updated as (
    update transactions t
    set category_id = r.category_id
    from category_rules r
    where t.merchant = r.merchant
      and t.owner_id = r.owner_id
      and t.category_id is null
    returning t.id
  )
  select count(*)::integer from updated;
$$;
