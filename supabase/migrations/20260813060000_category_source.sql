-- category_source distinguishes how a transaction's current category_id was
-- set: 'manual' (a human picked it via the UI for this specific
-- transaction), 'rule' (apply_category_rules()/apply_known_vendor_
-- patterns() propagated it from a merchant pattern), 'splitwise'
-- (confirm_splitwise_match() set it). This lets Splitwise matching safely
-- reclaim rule-propagated categories — e.g. a generic "Whole Foods" ->
-- Groceries rule, when Splitwise actually knows your real share of that
-- specific run — while still never touching a category a human explicitly
-- chose for that transaction.
--
-- Retroactive provenance for rows categorized before this column existed is
-- genuinely ambiguous: a category_rules entry existing for a merchant
-- doesn't prove a given row was rule-propagated rather than the original
-- manual pick that created the rule in the first place. Defaulting every
-- pre-existing categorized row to 'manual' is the conservative, honest
-- choice — nothing already in the ledger gets silently reclassified as
-- fair game for Splitwise to override. That includes the historical
-- shared grocery/dining/utility charges already categorized by the
-- rule engine before this feature existed, same as the two hand-tagged
-- Zelle settle-up rows — both are a deliberate later backfill (flip
-- category_source to 'rule' for the rows it's safe to reopen, or null
-- category_id outright), not something this migration does automatically.
alter table transactions
  add column if not exists category_source text not null default 'manual'
    check (category_source in ('manual', 'rule', 'splitwise'));

-- ---------------------------------------------------------------------------
-- Re-stamp category_source = 'rule' wherever these two functions assign a
-- category from here on.
-- ---------------------------------------------------------------------------
create or replace function apply_category_rules() returns integer
language sql
security invoker
as $$
  with candidates as (
    select
      t.id as tx_id,
      r.category_id,
      r.display_name,
      (case when r.account_id is not null then 1 else 0 end)
        + (case when r.amount is not null then 1 else 0 end) as specificity
    from transactions t
    join category_rules r
      on r.owner_id = t.owner_id
     and r.merchant = t.merchant
     and (r.account_id is null or r.account_id = t.account_id)
     and (r.amount is null or r.amount = t.amount)
    where t.category_id is null
  ),
  best as (
    select distinct on (tx_id) tx_id, category_id, display_name
    from candidates
    order by tx_id, specificity desc
  ),
  updated as (
    update transactions t
    set category_id = b.category_id,
        category_source = 'rule',
        display_name = coalesce(b.display_name, t.display_name)
    from best b
    where t.id = b.tx_id
    returning t.id
  )
  select count(*)::integer from updated;
$$;

create or replace function apply_known_vendor_patterns() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
  batch integer;
  remittance_cat_id uuid;
  reimbursement_cat_id uuid;
  dining_cat_id uuid;
  shopping_cat_id uuid;
begin
  select id into remittance_cat_id from categories where owner_id = auth.uid() and name = 'Family remittance' limit 1;
  select id into reimbursement_cat_id from categories where owner_id = auth.uid() and name = 'Reimbursement' limit 1;
  select id into dining_cat_id from categories where owner_id = auth.uid() and name = 'Dining & takeout' limit 1;
  select id into shopping_cat_id from categories where owner_id = auth.uid() and name = 'Shopping' limit 1;

  if remittance_cat_id is not null then
    with updated as (
      update transactions
      set category_id = remittance_cat_id,
          category_source = 'rule'
      where category_id is null
        and (
          merchant ~* '\ywise\y'
          or merchant ~* '\yremitly\y'
          or merchant ~* '\yxoom\y'
          or merchant ~* '\yworldremit\y'
          or merchant ~* 'western\s+union'
          or merchant ~* '\ymoneygram\y'
          or merchant ~* 'ria\s+money'
        )
      returning id
    )
    select count(*) into batch from updated;
    affected := affected + batch;
  end if;

  if reimbursement_cat_id is not null then
    with updated as (
      update transactions
      set category_id = reimbursement_cat_id,
          category_source = 'rule'
      where category_id is null
        and merchant ~* '\ysplitwise\y'
      returning id
    )
    select count(*) into batch from updated;
    affected := affected + batch;
  end if;

  if dining_cat_id is not null then
    with updated as (
      update transactions
      set category_id = dining_cat_id,
          category_source = 'rule'
      where category_id is null
        and merchant ~* '\yrestaurant\y'
      returning id
    )
    select count(*) into batch from updated;
    affected := affected + batch;
  end if;

  if shopping_cat_id is not null then
    with updated as (
      update transactions
      set category_id = shopping_cat_id,
          category_source = 'rule'
      where category_id is null
        and merchant ~* '^Monthly Installments\s*\('
      returning id
    )
    select count(*) into batch from updated;
    affected := affected + batch;
  end if;

  return affected;
end;
$$;

-- ---------------------------------------------------------------------------
-- confirm_splitwise_match() stamps category_source = 'splitwise'.
-- ---------------------------------------------------------------------------
create or replace function confirm_splitwise_match(p_suggestion_id uuid) returns void
language plpgsql
security invoker
as $$
declare
  s record;
  target_category_id uuid;
  linked_row_id uuid;
begin
  select * into s from splitwise_match_suggestions where id = p_suggestion_id;
  if not found then
    return;
  end if;

  if s.match_type = 'expense' then
    select id into linked_row_id
    from transactions
    where owner_id = s.owner_id and source = 'splitwise' and source_ref = s.splitwise_id::text;

    if linked_row_id is not null then
      select id into target_category_id from categories where owner_id = s.owner_id and name = 'Splitwise covered';
    else
      select id into target_category_id from categories where owner_id = s.owner_id and name = 'Loan';
    end if;

    update transactions
    set category_id = target_category_id,
        category_source = 'splitwise',
        linked_transaction_id = linked_row_id,
        note = coalesce(note || ' · ', '') || 'Splitwise: ' || s.splitwise_description
    where id = s.transaction_id;
  else
    select id into target_category_id from categories where owner_id = s.owner_id and name = 'Settle-up';

    update transactions
    set category_id = target_category_id,
        category_source = 'splitwise',
        note = coalesce(note || ' · ', '') || 'Splitwise settle-up' || coalesce(' · ' || s.counterparty, '')
    where id = s.transaction_id;
  end if;

  update splitwise_match_suggestions set status = 'confirmed' where id = p_suggestion_id;
end;
$$;

create or replace function reject_splitwise_match(p_suggestion_id uuid) returns void
language plpgsql
security invoker
as $$
declare
  s record;
begin
  select * into s from splitwise_match_suggestions where id = p_suggestion_id;
  if not found then
    return;
  end if;

  if s.status = 'confirmed' then
    update transactions
    set category_id = null,
        category_source = 'manual',
        linked_transaction_id = null
    where id = s.transaction_id;
  end if;

  update splitwise_match_suggestions set status = 'rejected' where id = p_suggestion_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- suggest_splitwise_expense_matches() / suggest_splitwise_payment_matches():
-- candidates now include category_id is null (never categorized) OR
-- category_source = 'rule' (generic auto-categorization, safe to reclaim) —
-- never category_source = 'manual' or 'splitwise'.
-- ---------------------------------------------------------------------------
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
        and (t.category_id is null or t.category_source = 'rule')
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
        and (t.category_id is null or t.category_source = 'rule')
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
