-- Refunds on Splitwise. Splitwise has no negative expenses: its Refund
-- button records one by swapping roles — everyone "paid" their share of the
-- refund and the person who received it "owes" the whole amount. So an
-- entry where you owe the full cost but paid only part of it is a refund
-- that landed in your account; a description saying "refund" marks the
-- rarer case where none of it is yours.
--
-- Until now those entries were treated as ordinary expenses: materialized
-- as -my_owed_share (the full refund, as if spent) and matched by
-- my_paid_share against bank CHARGES — so a $2.00 refund share could pair
-- with an unrelated $2.00 charge, while the real +$10.00 deposit never
-- matched at all.

alter table splitwise_entries
  add column if not exists is_refund boolean generated always as (
    payment = false
    and abs(my_owed_share - cost) <= 0.01
    and (
      (my_paid_share > 0.01 and my_paid_share < cost - 0.01)
      or description ~* '\yrefund'
    )
  ) stored;

-- A refund's ledger row is your share of the money coming back (+), so it
-- nets against the original charge's category instead of adding to it.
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
      case when e.is_refund then e.my_paid_share else -e.my_owed_share end as amount,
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
      and (case when e.is_refund then e.my_paid_share else e.my_owed_share end) > 0.01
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
          category_id = case
            when transactions.category_source = 'manual' then transactions.category_id
            when exists (select 1 from transactions bank where bank.linked_transaction_id = transactions.id) then transactions.category_id
            else excluded.category_id
          end,
          category_source = case
            when transactions.category_source = 'manual' then transactions.category_source
            when exists (select 1 from transactions bank where bank.linked_transaction_id = transactions.id) then transactions.category_source
            else excluded.category_source
          end
    returning id
  )
  select count(*) into affected from materialized;

  return affected;
end;
$$;

-- Charges match what you paid (my_paid_share); refunds match the full
-- deposit that landed in your account (cost). Both go through the same
-- 'expense' confirm path: the bank row becomes Splitwise covered and links
-- to the materialized share row.
create or replace function suggest_splitwise_expense_matches() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
  r record;
begin
  for r in
    with candidates as (
      select
        t.id as tx_id,
        t.owner_id as owner_id,
        e.splitwise_id as splitwise_id,
        e.description as description,
        e.matched_amount as matched_amount,
        e.date as sw_date,
        abs(abs(t.amount) - e.matched_amount) as amount_diff,
        count(*) over (partition by t.id) as entries_matching_tx,
        count(*) over (partition by e.splitwise_id) as txs_matching_entry
      from transactions t
      join (
        select se.*,
               case when se.is_refund then se.cost else se.my_paid_share end as matched_amount
        from splitwise_entries se
      ) e
        on e.owner_id = t.owner_id
       and e.payment = false
       and e.deleted = false
       and e.currency_code = 'USD'
       and e.matched_amount > 0
       and abs(t.amount) between e.matched_amount - 0.02 and e.matched_amount + 0.02
       and t.posted_date between e.date - 2 and e.date + 10
       and (case when e.is_refund then t.amount > 0 else t.amount < 0 end)
      where t.source in ('simplefin', 'csv', 'pdf')
        and t.linked_transaction_id is null
        and t.is_transfer = false
        and not exists (
          select 1 from splitwise_match_suggestions s
          where s.owner_id = t.owner_id
            and (s.transaction_id = t.id or s.splitwise_id = e.splitwise_id)
        )
    ),
    inserted as (
      insert into splitwise_match_suggestions
        (owner_id, transaction_id, match_type, splitwise_id, splitwise_description, splitwise_amount, splitwise_date, score, status)
      select owner_id, tx_id, 'expense', splitwise_id, description, matched_amount, sw_date,
             round((100 - amount_diff * 1000)::numeric, 2), 'pending'
      from candidates
      returning id, transaction_id, splitwise_id
    )
    select i.id as id,
           (c.entries_matching_tx = 1 and c.txs_matching_entry = 1 and c.amount_diff <= 0.01) as auto_confirm
    from inserted i
    join candidates c on c.tx_id = i.transaction_id and c.splitwise_id = i.splitwise_id
  loop
    affected := affected + 1;
    if r.auto_confirm then
      perform confirm_splitwise_match(r.id);
    end if;
  end loop;

  return affected;
end;
$$;
