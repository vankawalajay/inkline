-- Follow-up to 20260814160000: preserving the manually-categorized bank
-- transaction's category on a Splitwise match was correct, but it left
-- BOTH sides counting as cash flow — the bank charge (kept its real manual
-- category, e.g. "Dining & takeout") and the materialized Splitwise-sourced
-- row (kept whatever the Splitwise category mapping gave it, e.g.
-- "Groceries"), neither excluded. Whichever side represents the "extra"
-- once a match exists needs to be excluded; when the bank side was set by
-- hand, that's now the materialized row instead of the bank charge.
create or replace function confirm_splitwise_match(p_suggestion_id uuid) returns void
language plpgsql
security invoker
as $$
declare
  s record;
  target_category_id uuid;
  linked_row_id uuid;
  existing_category_source text;
begin
  select * into s from splitwise_match_suggestions where id = p_suggestion_id;
  if not found then
    return;
  end if;

  select category_source into existing_category_source from transactions where id = s.transaction_id;

  if s.match_type = 'expense' then
    select id into linked_row_id
    from transactions
    where owner_id = s.owner_id and source = 'splitwise' and source_ref = s.splitwise_id::text;

    if linked_row_id is not null then
      select id into target_category_id from categories where owner_id = s.owner_id and name = 'Splitwise covered';

      if existing_category_source = 'manual' then
        -- Bank-side category was set by hand — keep it as the real spend
        -- record, and exclude the materialized row instead, since it's
        -- now the duplicate.
        update transactions
        set linked_transaction_id = linked_row_id,
            note = coalesce(note || ' · ', '') || 'Splitwise: ' || s.splitwise_description
        where id = s.transaction_id;

        update transactions set category_id = target_category_id where id = linked_row_id;
      else
        update transactions
        set category_id = target_category_id,
            linked_transaction_id = linked_row_id,
            note = coalesce(note || ' · ', '') || 'Splitwise: ' || s.splitwise_description
        where id = s.transaction_id;
      end if;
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
