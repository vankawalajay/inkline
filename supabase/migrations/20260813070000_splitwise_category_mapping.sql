-- Lets a Splitwise subcategory be remapped to a different Inkline category
-- from the UI instead of editing map_splitwise_category()'s hardcoded CASE
-- directly, and fixes a real bug surfaced while designing that: re-syncing
-- Splitwise currently overwrites a manually-recategorized source='splitwise'
-- row's category back to the default on every re-sync (the ON CONFLICT
-- clause updates category_id unconditionally). Both fixes share the same
-- underlying guarantee: a category_source = 'manual' row is never touched
-- by anything automatic, sync included.

-- ---------------------------------------------------------------------------
-- splitwise_category_map: taught overrides, same shape/RLS pattern as
-- category_rules — a user correction that should win over the shipped
-- default in map_splitwise_category().
-- ---------------------------------------------------------------------------
create table if not exists splitwise_category_map (
  id                     uuid primary key default gen_random_uuid(),
  owner_id               uuid not null default auth.uid() references auth.users(id),
  splitwise_category_name text not null,
  category_id            uuid not null references categories(id) on delete cascade,
  created_at             timestamptz not null default now(),
  unique (owner_id, splitwise_category_name)
);

alter table splitwise_category_map enable row level security;
drop policy if exists "owner_all" on splitwise_category_map;
create policy "owner_all" on splitwise_category_map for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- sync_splitwise_expenses(): three changes from the original version.
-- 1. Category resolution checks the taught override first, falls back to
--    the shipped default — same "taught beats shipped" precedent
--    category_rules already has over apply_known_vendor_patterns().
-- 2. Explicitly stamps category_source = 'rule' on assignment (previously
--    left at the column default of 'manual', which was harmless only
--    because nothing read it for source='splitwise' rows — it matters now
--    that retroactive remapping needs to tell "auto-assigned, safe to
--    touch" apart from "a human picked this for this transaction").
-- 3. The ON CONFLICT branch no longer overwrites category_id/category_
--    source when the existing row is category_source = 'manual' — a
--    human's choice on a specific transaction now survives re-sync.
--    merchant/posted_date/amount/splitwise_total/note still always update:
--    those are facts about the expense, not a categorization choice.
-- ---------------------------------------------------------------------------
create or replace function sync_splitwise_expenses() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
begin
  update transactions t
  set linked_transaction_id = null,
      category_id = null
  from transactions sw
  join splitwise_entries e
    on e.owner_id = sw.owner_id and e.splitwise_id::text = sw.source_ref
  where sw.source = 'splitwise'
    and e.deleted = true
    and t.linked_transaction_id = sw.id;

  delete from transactions t
  using splitwise_entries e
  where t.source = 'splitwise'
    and e.owner_id = t.owner_id
    and e.splitwise_id::text = t.source_ref
    and e.deleted = true;

  with resolved as (
    select
      e.owner_id,
      e.date,
      e.description,
      -e.my_owed_share as amount,
      e.splitwise_id,
      e.cost,
      case when coalesce(array_length(e.counterparty_names, 1), 0) > 0
        then 'Splitwise · with ' || array_to_string(e.counterparty_names, ', ')
        else 'Splitwise'
      end as note,
      coalesce(
        (select m.category_id from splitwise_category_map m
         where m.owner_id = e.owner_id and m.splitwise_category_name = e.category_name),
        (select c.id from categories c
         where c.owner_id = e.owner_id and c.name = map_splitwise_category(e.category_name))
      ) as category_id
    from splitwise_entries e
    where e.payment = false
      and e.deleted = false
      and e.currency_code = 'USD'
      and e.my_owed_share > 0.01
  ),
  materialized as (
    insert into transactions (owner_id, posted_date, merchant, amount, category_id, category_source, source, source_ref, splitwise_total, note)
    select owner_id, date, description, amount, category_id, 'rule', 'splitwise', splitwise_id::text, cost, note
    from resolved
    on conflict (owner_id, source, source_ref) do update
      set posted_date = excluded.posted_date,
          merchant = excluded.merchant,
          amount = excluded.amount,
          splitwise_total = excluded.splitwise_total,
          note = excluded.note,
          category_id = case when transactions.category_source = 'manual' then transactions.category_id else excluded.category_id end,
          category_source = case when transactions.category_source = 'manual' then transactions.category_source else excluded.category_source end
    returning id
  )
  select count(*) into affected from materialized;

  return affected;
end;
$$;

-- ---------------------------------------------------------------------------
-- set_splitwise_category_mapping(): teach (or change) the override for one
-- Splitwise subcategory, optionally re-categorizing existing rows that are
-- still on the old mapping. Returns the number of rows retroactively
-- updated (0 when p_retroactive is false).
-- ---------------------------------------------------------------------------
create or replace function set_splitwise_category_mapping(
  p_splitwise_category_name text,
  p_category_id uuid,
  p_retroactive boolean default true
) returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
begin
  insert into splitwise_category_map (owner_id, splitwise_category_name, category_id)
  values (auth.uid(), p_splitwise_category_name, p_category_id)
  on conflict (owner_id, splitwise_category_name) do update set category_id = excluded.category_id;

  if p_retroactive then
    with updated as (
      update transactions t
      set category_id = p_category_id,
          category_source = 'rule'
      from splitwise_entries e
      where t.owner_id = e.owner_id
        and t.source = 'splitwise'
        and t.source_ref = e.splitwise_id::text
        and e.category_name = p_splitwise_category_name
        and (t.category_id is null or t.category_source = 'rule')
      returning t.id
    )
    select count(*) into affected from updated;
  end if;

  return affected;
end;
$$;
