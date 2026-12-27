-- confirm_splitwise_match()'s "bank side was manually categorized" branch
-- had the exclusion backwards: it kept the manual category on the bank
-- charge (the FULL fronted amount) and excluded the materialized row (your
-- actual share) instead. Only your real share is genuine cash flow — the
-- bank charge includes money fronted for someone else — so the bank side
-- must always be the one excluded via "Splitwise covered", regardless of
-- which side happened to get manually categorized first. A manual category
-- is still real signal worth keeping; it just needs to land on the row
-- that actually counts.
create or replace function confirm_splitwise_match(p_suggestion_id uuid) returns void
language plpgsql
security invoker
as $$
declare
  s record;
  target_category_id uuid;
  linked_row_id uuid;
  existing_category_id uuid;
  existing_category_source text;
begin
  select * into s from splitwise_match_suggestions where id = p_suggestion_id;
  if not found then
    return;
  end if;

  select category_id, category_source into existing_category_id, existing_category_source
  from transactions where id = s.transaction_id;

  if s.match_type = 'expense' then
    select id into linked_row_id
    from transactions
    where owner_id = s.owner_id and source = 'splitwise' and source_ref = s.splitwise_id::text;

    if linked_row_id is not null then
      select id into target_category_id from categories where owner_id = s.owner_id and name = 'Splitwise covered';

      if existing_category_source = 'manual' then
        -- Carry the manual category over to the materialized row (the one
        -- that actually counts as spend) instead of leaving it on the
        -- bank side, which is about to be excluded either way.
        update transactions
        set category_id = existing_category_id, category_source = 'manual'
        where id = linked_row_id;
      end if;

      update transactions
      set category_id = target_category_id,
          linked_transaction_id = linked_row_id,
          note = coalesce(note || ' · ', '') || 'Splitwise: ' || s.splitwise_description
      where id = s.transaction_id;
    else
      -- Fronted money you're fully owed back (my_owed_share ~ 0, e.g. the
      -- "Rounding adjustment" expenses some import tools create): no
      -- Splitwise-sourced row was materialized, so there's nothing to
      -- redirect the exclusion to — preserve a manual category same as
      -- the settle-up branch below.
      select id into target_category_id from categories where owner_id = s.owner_id and name = 'Loan';

      update transactions
      set category_id = case when existing_category_source = 'manual' then category_id else target_category_id end,
          linked_transaction_id = linked_row_id,
          note = coalesce(note || ' · ', '') || 'Splitwise: ' || s.splitwise_description
      where id = s.transaction_id;
    end if;
  else
    select id into target_category_id from categories where owner_id = s.owner_id and name = 'Settle-up';

    update transactions
    set category_id = case when existing_category_source = 'manual' then category_id else target_category_id end,
        note = coalesce(note || ' · ', '') || 'Splitwise settle-up' || coalesce(' · ' || s.counterparty, '')
    where id = s.transaction_id;
  end if;

  update splitwise_match_suggestions set status = 'confirmed' where id = p_suggestion_id;
end;
$$;

-- Backfill: repair every already-confirmed expense match currently stuck
-- in the buggy state (bank side holding a real category, not "Splitwise
-- covered" — the telltale sign, since the correct/default path always
-- excludes the bank side).
do $$
declare
  r record;
  splitwise_covered_id uuid;
begin
  for r in
    select b.id as bank_id, b.owner_id, b.category_id as bank_category_id, b.linked_transaction_id as materialized_id
    from transactions b
    join categories c on c.id = b.category_id
    where b.linked_transaction_id is not null
      and c.name <> 'Splitwise covered'
  loop
    select id into splitwise_covered_id from categories where owner_id = r.owner_id and name = 'Splitwise covered';

    update transactions
    set category_id = r.bank_category_id, category_source = 'manual'
    where id = r.materialized_id;

    update transactions
    set category_id = splitwise_covered_id
    where id = r.bank_id;
  end loop;
end $$;
