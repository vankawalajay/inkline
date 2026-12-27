-- sync_splitwise_expenses() already unlinks and deletes the materialized
-- transaction for a Splitwise entry that gets deleted upstream, but never
-- cleaned up the corresponding splitwise_match_suggestions row — a
-- 'confirmed' suggestion for that (transaction_id, splitwise_id) pair sits
-- there forever, permanently squatting on both partial-unique-index slots
-- (splitwise_match_confirmed_tx_idx / _sw_idx) and blocking any future
-- correct match for that same bank transaction from ever confirming.
create or replace function sync_splitwise_expenses() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
begin
  delete from splitwise_match_suggestions s
  using splitwise_entries e
  where e.owner_id = s.owner_id
    and e.splitwise_id = s.splitwise_id
    and e.deleted = true;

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
