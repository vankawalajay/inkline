-- confirm_splitwise_match() was protecting "manually categorized" rows from
-- having their category overwritten — but category_source defaults to
-- 'manual' on every row (its own column default), including rows that have
-- NEVER been categorized at all (category_id still null). So a genuinely
-- uncategorized Zelle settle-up that matched cleanly against the real
-- Splitwise ledger would get marked status='confirmed' in
-- splitwise_match_suggestions, yet its category_id stayed null forever —
-- there was nothing to "protect," but the guard fired anyway because it
-- only checked category_source, never whether a category had actually been
-- chosen. Only protect when category_id is actually set.
create or replace function confirm_splitwise_match(p_suggestion_id uuid) returns void
language plpgsql
security invoker
as $$
declare
  s record;
  target_category_id uuid;
  linked_row_id uuid;
  existing_category_source text;
  existing_category_id uuid;
begin
  select * into s from splitwise_match_suggestions where id = p_suggestion_id;
  if not found then
    return;
  end if;

  select category_source, category_id into existing_category_source, existing_category_id
  from transactions where id = s.transaction_id;

  if s.match_type = 'expense' then
    select id into linked_row_id
    from transactions
    where owner_id = s.owner_id and source = 'splitwise' and source_ref = s.splitwise_id::text;

    if linked_row_id is not null then
      select id into target_category_id from categories where owner_id = s.owner_id and name = 'Splitwise covered';
    else
      -- Fronted money you're fully owed back (my_owed_share ~ 0, e.g. the
      -- "Rounding adjustment" expenses some import tools create): no
      -- Splitwise-sourced row was materialized, so there's nothing to link
      -- to — this bank charge is a receivable, not group spend.
      select id into target_category_id from categories where owner_id = s.owner_id and name = 'Loan';
    end if;

    update transactions
    set category_id = case when existing_category_source = 'manual' and existing_category_id is not null then category_id else target_category_id end,
        linked_transaction_id = linked_row_id,
        note = coalesce(note || ' · ', '') || 'Splitwise: ' || s.splitwise_description
    where id = s.transaction_id;
  else
    select id into target_category_id from categories where owner_id = s.owner_id and name = 'Settle-up';

    update transactions
    set category_id = case when existing_category_source = 'manual' and existing_category_id is not null then category_id else target_category_id end,
        note = coalesce(note || ' · ', '') || 'Splitwise settle-up' || coalesce(' · ' || s.counterparty, '')
    where id = s.transaction_id;
  end if;

  update splitwise_match_suggestions set status = 'confirmed' where id = p_suggestion_id;
end;
$$;
