-- A transaction you'd already manually categorized was being excluded from
-- Splitwise match candidates entirely — meant to protect your manual
-- category choice, but it also blocked linking, which is what actually
-- prevents double-counting (once no bank-side match is found, the sync
-- falls back to materializing your share as its own transaction, so the
-- original card charge AND the materialized share both count as spend).
-- Splits those two concerns apart: manual categorization is now preserved
-- inside confirm_splitwise_match itself (only overwritten when it wasn't
-- manual), while the candidate filter no longer excludes manually
-- categorized transactions from being linked in the first place.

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
        e.my_paid_share as my_paid_share,
        e.date as sw_date,
        abs(abs(t.amount) - e.my_paid_share) as amount_diff,
        count(*) over (partition by t.id) as entries_matching_tx,
        count(*) over (partition by e.splitwise_id) as txs_matching_entry
      from transactions t
      join splitwise_entries e
        on e.owner_id = t.owner_id
       and e.payment = false
       and e.deleted = false
       and e.currency_code = 'USD'
       and e.my_paid_share > 0
       and abs(t.amount) between e.my_paid_share - 0.02 and e.my_paid_share + 0.02
       and t.posted_date between e.date - 2 and e.date + 10
      where t.source in ('simplefin', 'csv', 'pdf')
        and t.linked_transaction_id is null
        and t.is_transfer = false
        and t.amount < 0
        and not exists (
          select 1 from splitwise_match_suggestions s
          where s.owner_id = t.owner_id
            and (s.transaction_id = t.id or s.splitwise_id = e.splitwise_id)
        )
    ),
    inserted as (
      insert into splitwise_match_suggestions
        (owner_id, transaction_id, match_type, splitwise_id, splitwise_description, splitwise_amount, splitwise_date, score, status)
      select owner_id, tx_id, 'expense', splitwise_id, description, my_paid_share, sw_date,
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

create or replace function suggest_splitwise_payment_matches() returns integer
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
        (case when e.my_paid_share > 0 then e.my_paid_share else e.my_owed_share end) as sw_amount,
        e.date as sw_date,
        nullif(array_to_string(e.counterparty_names, ', '), '') as counterparty,
        abs(abs(t.amount) - (case when e.my_paid_share > 0 then e.my_paid_share else e.my_owed_share end)) as amount_diff,
        exists (
          select 1 from unnest(e.counterparty_names) n
          where t.merchant ilike '%' || n || '%' or coalesce(t.note, '') ilike '%' || n || '%'
        ) as name_matches,
        count(*) over (partition by t.id) as entries_matching_tx,
        count(*) over (partition by e.splitwise_id) as txs_matching_entry
      from transactions t
      join splitwise_entries e
        on e.owner_id = t.owner_id
       and e.payment = true
       and e.deleted = false
       and e.currency_code = 'USD'
       and (
         (e.my_paid_share > 0 and t.amount < 0 and abs(t.amount) between e.my_paid_share - 0.02 and e.my_paid_share + 0.02)
         or
         (e.my_owed_share > 0 and t.amount > 0 and abs(t.amount) between e.my_owed_share - 0.02 and e.my_owed_share + 0.02)
       )
       and t.posted_date between e.date - 2 and e.date + 10
      where (t.merchant ilike '%zelle%' or coalesce(t.note, '') ilike '%zelle%')
        and t.is_transfer = false
        and not exists (
          select 1 from splitwise_match_suggestions s
          where s.owner_id = t.owner_id
            and (s.transaction_id = t.id or s.splitwise_id = e.splitwise_id)
        )
    ),
    inserted as (
      insert into splitwise_match_suggestions
        (owner_id, transaction_id, match_type, splitwise_id, splitwise_description, splitwise_amount, splitwise_date, counterparty, score, status)
      select owner_id, tx_id, 'payment', splitwise_id, description, sw_amount, sw_date, counterparty,
             round((100 - amount_diff * 1000 + (case when name_matches then 20 else 0 end))::numeric, 2), 'pending'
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
    else
      -- Fronted money you're fully owed back (my_owed_share ~ 0, e.g. the
      -- "Rounding adjustment" expenses some import tools create): no
      -- Splitwise-sourced row was materialized, so there's nothing to link
      -- to — this bank charge is a receivable, not group spend.
      select id into target_category_id from categories where owner_id = s.owner_id and name = 'Loan';
    end if;

    update transactions
    set category_id = case when existing_category_source = 'manual' then category_id else target_category_id end,
        linked_transaction_id = linked_row_id,
        note = coalesce(note || ' · ', '') || 'Splitwise: ' || s.splitwise_description
    where id = s.transaction_id;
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
