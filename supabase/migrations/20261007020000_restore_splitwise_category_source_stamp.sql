-- confirm_splitwise_match() stopped stamping category_source = 'splitwise'
-- at some point across its rewrites (an earlier migration's own comment
-- says it should — but already-confirmed
-- Splitwise matches show category_source = 'manual', not 'splitwise',
-- because the function's UPDATE never sets it). Left uncorrected, this
-- would keep undermining the manual-protection fix in the prior migration:
-- a transaction Splitwise legitimately categorized would misreport itself
-- as "manually chosen," wrongly protecting it from a future legitimate
-- re-match (e.g. the underlying Splitwise entry's amount gets edited).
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
        category_source = case when existing_category_source = 'manual' and existing_category_id is not null then existing_category_source else 'splitwise' end,
        linked_transaction_id = linked_row_id,
        note = coalesce(note || ' · ', '') || 'Splitwise: ' || s.splitwise_description
    where id = s.transaction_id;
  else
    select id into target_category_id from categories where owner_id = s.owner_id and name = 'Settle-up';

    update transactions
    set category_id = case when existing_category_source = 'manual' and existing_category_id is not null then category_id else target_category_id end,
        category_source = case when existing_category_source = 'manual' and existing_category_id is not null then existing_category_source else 'splitwise' end,
        note = coalesce(note || ' · ', '') || 'Splitwise settle-up' || coalesce(' · ' || s.counterparty, '')
    where id = s.transaction_id;
  end if;

  update splitwise_match_suggestions set status = 'confirmed' where id = p_suggestion_id;
end;
$$;
