-- Switches the app over to transactions.flow ("counts as") as the single
-- source of truth for how a row affects totals. See
-- 20261215000000_transaction_flows.sql for the flow values and the
-- functions that fill them.
--
-- 1. Fill flows for every user.
-- 2. Keep what the old bookkeeping categories meant: a row whose treatment
--    came from Loan / Reimbursement / Settle-up / Transfers / Investing
--    becomes an explicit (manual) flow, so it doesn't change once those
--    categories are gone.
-- 3. Give rows that only had a bookkeeping category a real one where we
--    can: Splitwise share rows (their Splitwise category, or how the same
--    merchant is categorized elsewhere) and the card charges they cover.
-- 4. Remove the bookkeeping categories (Transfers, Splitwise covered,
--    Settle-up, Loan, Reimbursement, Split expense, Investing). A category
--    now only says what something was.
-- 5. is_transfer becomes a generated column derived from flow, so older
--    SQL that reads it keeps working and can never disagree with flow.
-- 6. Every function that used to assign those categories now relies on
--    links + classify_flows() instead.

-- Run statements as each user, so auth.uid()-scoped functions work here.
create or replace function pg_temp.as_user(p_user uuid) returns void
language sql
as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- 1 ------------------------------------------------------------------------
do $$
declare
  u record;
begin
  for u in select id from auth.users loop
    perform pg_temp.as_user(u.id);
    perform refresh_transaction_flows();
  end loop;
end $$;

-- 2 ------------------------------------------------------------------------
update transactions t
set flow_source = 'manual', flow_reason = 'manual'
from categories c
where c.id = t.category_id
  and c.kind in ('transfer', 'investment')
  and t.flow_source = 'auto'
  and t.flow_reason = 'category';

-- 3 ------------------------------------------------------------------------
update transactions t
set category_id = x.new_category_id,
    category_source = 'rule'
from (
  select
    t.id,
    coalesce(
      (select m.category_id from splitwise_category_map m
       join categories mc on mc.id = m.category_id and mc.kind = 'expense'
       where m.owner_id = t.owner_id and m.splitwise_category_name = e.category_name),
      (select c.id from categories c
       where c.owner_id = t.owner_id and c.kind = 'expense' and c.name = map_splitwise_category(e.category_name)),
      (select t2.category_id from transactions t2
       join categories c2 on c2.id = t2.category_id and c2.kind = 'expense'
       where t2.owner_id = t.owner_id and lower(t2.merchant) = lower(t.merchant)
       group by t2.category_id order by count(*) desc limit 1)
    ) as new_category_id
  from transactions t
  join categories c on c.id = t.category_id and c.kind in ('transfer', 'investment')
  left join splitwise_entries e on e.owner_id = t.owner_id and e.splitwise_id::text = t.source_ref
  where t.source = 'splitwise'
) x
where t.id = x.id
  and x.new_category_id is not null;

-- The covered card charge (Splitwise match or manual split) carries the
-- same category as the share row that replaced it.
update transactions bank
set category_id = share.category_id,
    category_source = 'rule'
from transactions share, categories c
where bank.linked_transaction_id = share.id
  and c.id = bank.category_id
  and c.kind in ('transfer', 'investment')
  and share.category_id is not null;

-- 4 ------------------------------------------------------------------------
update transactions t
set category_id = null
from categories c
where c.id = t.category_id
  and c.kind in ('transfer', 'investment');

update spend_suggestions s
set category_id = null
from categories c
where c.id = s.category_id
  and c.kind in ('transfer', 'investment');

update categories set is_system = false where kind in ('transfer', 'investment');
delete from categories where kind in ('transfer', 'investment');

-- 5 ------------------------------------------------------------------------
alter table transactions drop column if exists is_transfer;
alter table transactions add column is_transfer boolean
  generated always as (coalesce(flow in ('transfer', 'card_payment', 'invest_in', 'invest_out'), false)) stored;

-- 6 ------------------------------------------------------------------------
drop function if exists mark_transfers();
drop function if exists apply_investment_account_categorization();

-- Confirming a match links rows; classify_flows() turns the link into
-- covered / settle_up / lent. The card charge's own category is carried to
-- the share row (it's the row that counts), unless the share row was
-- categorized by hand.
create or replace function confirm_splitwise_match(p_suggestion_id uuid) returns void
language plpgsql
security invoker
as $$
declare
  s record;
  bank record;
  linked_row_id uuid;
begin
  select * into s from splitwise_match_suggestions where id = p_suggestion_id;
  if not found then
    return;
  end if;

  select * into bank from transactions where id = s.transaction_id;

  if s.match_type = 'expense' then
    select id into linked_row_id
    from transactions
    where owner_id = s.owner_id and source = 'splitwise' and source_ref = s.splitwise_id::text;

    if linked_row_id is not null and bank.category_id is not null then
      update transactions
      set category_id = bank.category_id, category_source = 'manual'
      where id = linked_row_id and category_source <> 'manual';
    end if;

    update transactions
    set linked_transaction_id = linked_row_id,
        transfer_partner_id = null,
        flow_source = 'auto',
        note = coalesce(note || ' · ', '') || 'Splitwise: ' || s.splitwise_description
    where id = s.transaction_id;
  else
    update transactions
    set transfer_partner_id = null,
        flow_source = 'auto',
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
    set linked_transaction_id = null,
        flow_source = 'auto'
    where id = s.transaction_id;
  end if;

  update splitwise_match_suggestions set status = 'rejected' where id = p_suggestion_id;
end;
$$;

-- Same as 20261117000000, except a Splitwise-side delete only unlinks the
-- card charge (it keeps its real category now) instead of clearing it.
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
      flow_source = 'auto'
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

-- Manual split: the original charge keeps its category and just links to
-- the share row (classify_flows() keeps it covered).
create or replace function mark_transaction_split(
  p_transaction_id uuid,
  p_share_amount numeric,
  p_category_id uuid default null
) returns uuid
language plpgsql
security invoker
as $$
declare
  orig record;
  new_id uuid;
begin
  select * into orig from transactions where id = p_transaction_id and owner_id = auth.uid();
  if not found then
    raise exception 'Transaction not found';
  end if;
  if orig.amount >= 0 then
    raise exception 'Only expenses can be split';
  end if;
  if orig.linked_transaction_id is not null then
    raise exception 'Transaction is already linked — use update_transaction_split instead';
  end if;
  if orig.split_total_amount is not null then
    raise exception 'This transaction is already a split share — it cannot be split again';
  end if;
  if p_share_amount is null or p_share_amount <= 0 or p_share_amount > abs(orig.amount) then
    raise exception 'Share amount must be greater than 0 and no more than the full transaction amount';
  end if;

  insert into transactions (
    owner_id, account_id, posted_date, effective_date, merchant, display_name, amount,
    category_id, category_source, source, split_total_amount, flow, flow_reason
  ) values (
    orig.owner_id, null, orig.posted_date, orig.effective_date, orig.merchant, orig.display_name, -p_share_amount,
    coalesce(p_category_id, orig.category_id), 'manual', 'manual', abs(orig.amount), 'spend', 'split'
  ) returning id into new_id;

  update transactions
  set linked_transaction_id = new_id,
      transfer_partner_id = null,
      flow = 'covered',
      flow_source = 'auto',
      flow_reason = 'split'
  where id = p_transaction_id;

  return new_id;
end;
$$;

create or replace function remove_transaction_split(p_transaction_id uuid) returns void
language plpgsql
security invoker
as $$
declare
  share record;
  orig_id uuid;
begin
  select * into share from transactions where id = p_transaction_id and owner_id = auth.uid();
  if not found then
    raise exception 'Transaction not found';
  end if;
  if share.split_total_amount is null then
    raise exception 'Transaction is not a split share';
  end if;

  select id into orig_id from transactions where linked_transaction_id = p_transaction_id and owner_id = auth.uid();

  if orig_id is not null then
    -- Restore the original charge: it counts again, with whatever category
    -- the share row ended up with.
    update transactions
    set category_id = coalesce(share.category_id, category_id),
        category_source = 'manual',
        linked_transaction_id = null,
        flow = null,
        flow_source = 'auto'
    where id = orig_id;
    delete from transactions where id = p_transaction_id;
  else
    update transactions set split_total_amount = null where id = p_transaction_id;
  end if;
end;
$$;

-- Trips: eligibility now reads flow. Covered card charges are skipped (their
-- share row is the one that counts); on a business trip, money you fronted
-- (flow = lent — what the old "Reimbursement" category was used for) counts.
create or replace function apply_trip_auto_assignment() returns integer
language plpgsql
security invoker
as $$
declare
  added integer := 0;
begin
  delete from trip_transactions l
  using trips tr, transactions t
    left join categories c on c.id = t.category_id
  where l.owner_id = auth.uid()
    and l.trip_id = tr.id
    and l.transaction_id = t.id
    and l.source = 'auto'
    and l.status = 'included'
    and not coalesce((
      coalesce(t.effective_date, t.posted_date) between tr.start_date and tr.end_date
      and t.amount < 0
      and (
        (t.flow = 'spend' and c.kind = 'expense' and not c.is_commitment and c.trip_eligible)
        or (tr.kind = 'business' and t.flow = 'lent')
      )
    ), false);

  insert into trip_transactions (trip_id, transaction_id, owner_id, source, status)
  select distinct on (t.id) tr.id, t.id, tr.owner_id, 'auto', 'included'
  from trips tr
  join transactions t
    on t.owner_id = tr.owner_id
   and coalesce(t.effective_date, t.posted_date) between tr.start_date and tr.end_date
  left join categories c on c.id = t.category_id
  where tr.owner_id = auth.uid()
    and t.amount < 0
    and (
      (t.flow = 'spend' and c.kind = 'expense' and not c.is_commitment and c.trip_eligible)
      or (tr.kind = 'business' and t.flow = 'lent')
    )
    and not exists (
      select 1 from trip_transactions x
      where x.transaction_id = t.id
        and (x.status = 'included' or x.trip_id = tr.id)
    )
  order by t.id, tr.start_date desc
  on conflict do nothing;
  get diagnostics added = row_count;

  return added;
end;
$$;

create or replace function seed_default_categories(p_owner_id uuid) returns void
language sql
security definer
set search_path = public
as $$
  insert into categories (owner_id, name, color_slot, is_commitment, excludes_from_cashflow, kind, is_irregular, is_system)
  values
    (p_owner_id, 'Dining & takeout',   2, false, false, 'expense', false, true),
    (p_owner_id, 'Entertainment',      5, false, false, 'expense', false, false),
    (p_owner_id, 'Family remittance',  6, true,  false, 'expense', true,  true),
    (p_owner_id, 'Gifting',            2, false, false, 'expense', true,  false),
    (p_owner_id, 'Groceries',          3, false, false, 'expense', false, true),
    (p_owner_id, 'Income',             3, false, false, 'income',  false, false),
    (p_owner_id, 'Other',              4, false, false, 'expense', false, true),
    (p_owner_id, 'Rent',               1, true,  false, 'expense', false, true),
    (p_owner_id, 'Shopping',           5, false, false, 'expense', false, true),
    (p_owner_id, 'Subscriptions',      4, false, false, 'expense', false, false),
    (p_owner_id, 'Transportation',     2, false, false, 'expense', false, true),
    (p_owner_id, 'Travel & other',     5, false, false, 'expense', true,  true),
    (p_owner_id, 'Utilities',          6, true,  false, 'expense', false, true)
  on conflict (owner_id, name) do nothing;
$$;

-- Finally: refresh flows (nothing should move after step 2) and trips.
do $$
declare
  u record;
begin
  for u in select id from auth.users loop
    perform pg_temp.as_user(u.id);
    perform refresh_transaction_flows();
    perform apply_trip_auto_assignment();
  end loop;
end $$;
