-- Group-spending reconciliation. Splitwise expenses become the ledger's
-- source of truth for what group spending actually cost (source='splitwise',
-- amount = your share, splitwise_total = full cost — wiring up the column
-- that's existed unused since the initial schema). The paired bank charge
-- and any matched Zelle settlement get excluded from cash flow the same way
-- Transfers/Reimbursement/Loan already are, instead of double-counting.
--
-- Zelle is purely the cash-flow layer and Splitwise is purely the P&L
-- layer: Zelle transactions are only ever matched against Splitwise
-- `payment`-type entries (lump-sum balance settlements), never against
-- individual expenses — settling up doesn't happen per-expense in practice.

-- ---------------------------------------------------------------------------
-- Two new categories, seeded like Loan (20260813023000_loan_category.sql).
-- ---------------------------------------------------------------------------
insert into categories (owner_id, name, color_slot, is_commitment, excludes_from_cashflow)
select id, 'Splitwise covered', 3, false, true
from auth.users
on conflict (owner_id, name) do nothing;

insert into categories (owner_id, name, color_slot, is_commitment, excludes_from_cashflow)
select id, 'Settle-up', 1, false, true
from auth.users
on conflict (owner_id, name) do nothing;

-- ---------------------------------------------------------------------------
-- linked_transaction_id: points from a suppressed bank charge to the
-- Splitwise-sourced row that superseded it. Only used for the expense-match
-- case — a matched Zelle settlement has no synthetic row to point to (there's
-- nothing to net, the Zelle amount is already correct), so it stays null
-- there and the link lives only in splitwise_match_suggestions.
-- ---------------------------------------------------------------------------
alter table transactions
  add column if not exists linked_transaction_id uuid references transactions(id) on delete set null;

create index if not exists transactions_linked_idx on transactions (owner_id, linked_transaction_id);

-- ---------------------------------------------------------------------------
-- splitwise_entries: a verbatim staging mirror of the Splitwise API
-- response, not a ledger table. Having both operands (bank transactions and
-- Splitwise entries) live in Postgres lets matching run as plain SQL/RPCs,
-- same as every other piece of business logic in this schema, instead of
-- juggling an API response against Postgres rows in TypeScript.
-- ---------------------------------------------------------------------------
create table if not exists splitwise_entries (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default auth.uid() references auth.users(id),
  splitwise_id       bigint not null,
  description        text not null,
  cost               numeric(12, 2) not null,
  currency_code      text not null,
  date               date not null,
  payment            boolean not null default false,
  deleted            boolean not null default false,
  group_id           bigint,
  my_paid_share      numeric(12, 2) not null default 0,
  my_owed_share      numeric(12, 2) not null default 0,
  counterparty_names text[] not null default '{}',
  category_name      text,
  updated_at         timestamptz,
  synced_at          timestamptz not null default now(),
  unique (owner_id, splitwise_id)
);

alter table splitwise_entries enable row level security;
drop policy if exists "owner_all" on splitwise_entries;
create policy "owner_all" on splitwise_entries for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- splitwise_match_suggestions: the review queue. transactions stays the
-- source of truth for the ledger effect; this table is the source of truth
-- for "have we already asked about this pair" — rejected rows are kept as
-- tombstones so a re-sync never re-proposes a dismissed match.
-- ---------------------------------------------------------------------------
create table if not exists splitwise_match_suggestions (
  id                    uuid primary key default gen_random_uuid(),
  owner_id              uuid not null default auth.uid() references auth.users(id),
  transaction_id        uuid not null references transactions(id) on delete cascade,
  match_type            text not null check (match_type in ('expense', 'payment')),
  splitwise_id          bigint not null,
  splitwise_description text not null,
  splitwise_amount      numeric(12, 2) not null,
  splitwise_date        date not null,
  counterparty          text,
  score                 numeric,
  status                text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  created_at            timestamptz not null default now(),
  unique (owner_id, transaction_id, splitwise_id)
);

alter table splitwise_match_suggestions enable row level security;
drop policy if exists "owner_all" on splitwise_match_suggestions;
create policy "owner_all" on splitwise_match_suggestions for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- The composite unique above only stops duplicate *suggestions*; these two
-- partial indexes are what actually prevent one Splitwise entry from
-- suppressing two bank rows, or one bank row being confirmed against two
-- entries. Also: this is what makes N:1 lump-sum settlements (one Zelle
-- covering several payment entries) fall through to manual review instead of
-- silently picking one — a deliberate v1 limitation, not an oversight.
create unique index if not exists splitwise_match_confirmed_tx_idx
  on splitwise_match_suggestions (owner_id, transaction_id) where status = 'confirmed';
create unique index if not exists splitwise_match_confirmed_sw_idx
  on splitwise_match_suggestions (owner_id, splitwise_id) where status = 'confirmed';

-- ---------------------------------------------------------------------------
-- mark_transfers() fix — required before any Splitwise row exists, not just
-- for this feature. Splitwise-sourced rows have account_id = null, and
-- `null is distinct from <anything>` is true in Postgres, so the existing
-- pairing condition would match a -$45 Splitwise row against ANY +$45
-- transaction on ANY account within 3 days (e.g. an unrelated Zelle credit)
-- and wrongly mark both is_transfer = true, deleting real spend from the
-- dashboard the moment Splitwise rows start materializing.
-- ---------------------------------------------------------------------------
create or replace function mark_transfers() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer;
begin
  with pairs as (
    select t1.id as id1, t2.id as id2
    from transactions t1
    join transactions t2
      on t2.id > t1.id
     and t2.account_id is distinct from t1.account_id
     and t2.amount = -t1.amount
     and t1.amount <> 0
     and abs(t2.posted_date - t1.posted_date) <= 3
    where t1.is_transfer = false
      and t2.is_transfer = false
      and t1.source <> 'splitwise'
      and t2.source <> 'splitwise'
  ),
  updated as (
    update transactions
    set is_transfer = true
    where id in (select id1 from pairs) or id in (select id2 from pairs)
    returning id
  )
  select count(*) into affected from updated;
  return affected;
end;
$$;

-- ---------------------------------------------------------------------------
-- Splitwise category -> Inkline category. This is apply_known_vendor_
-- patterns()-class knowledge (ships with the app, never taught), not
-- category_rules-class (learned) — applied only when Splitwise's own
-- subcategory carries real signal. Tools that create expenses
-- through the API often leave category_id: 0 (General/Other) on
-- everything, so most expenses fall through to null here and
-- get picked up for free by apply_category_rules() once materialized, same
-- as any other uncategorized transaction.
-- ---------------------------------------------------------------------------
create or replace function map_splitwise_category(p_category_name text) returns text
language sql
immutable
as $$
  select case p_category_name
    when 'Groceries' then 'Groceries'
    when 'Dining out' then 'Dining & takeout'
    when 'Liquor' then 'Dining & takeout'
    when 'Gas/fuel' then 'Transportation'
    when 'Parking' then 'Transportation'
    when 'Car' then 'Transportation'
    when 'Bus/train' then 'Transportation'
    when 'Taxi' then 'Transportation'
    when 'Bicycle' then 'Transportation'
    when 'Hotel' then 'Travel & other'
    when 'Plane' then 'Travel & other'
    when 'Hostel' then 'Travel & other'
    when 'Electricity' then 'Utilities'
    when 'Heat/gas' then 'Utilities'
    when 'Water' then 'Utilities'
    when 'TV/Phone/Internet' then 'Utilities'
    when 'Trash' then 'Utilities'
    when 'Cleaning' then 'Utilities'
    when 'Rent' then 'Rent'
    when 'Mortgage' then 'Rent'
    when 'Furniture' then 'Shopping'
    when 'Household supplies' then 'Shopping'
    when 'Electronics' then 'Shopping'
    when 'Clothing' then 'Shopping'
    when 'Gifts' then 'Shopping'
    when 'Movies' then 'Other'
    when 'Games' then 'Other'
    when 'Music' then 'Other'
    when 'Sports' then 'Other'
    when 'Medical' then 'Other'
    when 'Medical expenses' then 'Other'
    when 'Insurance' then 'Other'
    when 'Education' then 'Other'
    else null
  end;
$$;

-- ---------------------------------------------------------------------------
-- sync_splitwise_expenses(): materializes splitwise_entries into
-- transactions. amount = -my_owed_share regardless of who paid — a friend-
-- paid expense (e.g. rent a roommate fronts) recognizes your share the moment
-- it happens on Splitwise, same as one you paid yourself. Payments, deleted
-- entries, non-USD entries, and the old bulk-import script's 1-cent
-- placeholder shares (still produced by some third-party tools
-- for expenses that don't include the API user) are
-- all skipped.
-- ---------------------------------------------------------------------------
create or replace function sync_splitwise_expenses() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
begin
  -- Splitwise-side deletes: un-suppress whatever bank charge had been linked
  -- to this expense before removing the materialized row itself.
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

  with materialized as (
    insert into transactions (owner_id, posted_date, merchant, amount, category_id, source, source_ref, splitwise_total, note)
    select
      e.owner_id,
      e.date,
      e.description,
      -e.my_owed_share,
      (select c.id from categories c where c.owner_id = e.owner_id and c.name = map_splitwise_category(e.category_name)),
      'splitwise',
      e.splitwise_id::text,
      e.cost,
      case when coalesce(array_length(e.counterparty_names, 1), 0) > 0
        then 'Splitwise · with ' || array_to_string(e.counterparty_names, ', ')
        else 'Splitwise'
      end
    from splitwise_entries e
    where e.payment = false
      and e.deleted = false
      and e.currency_code = 'USD'
      and e.my_owed_share > 0.01
    on conflict (owner_id, source, source_ref) do update
      set posted_date = excluded.posted_date,
          merchant = excluded.merchant,
          amount = excluded.amount,
          category_id = excluded.category_id,
          splitwise_total = excluded.splitwise_total,
          note = excluded.note
    returning id
  )
  select count(*) into affected from materialized;

  return affected;
end;
$$;

-- ---------------------------------------------------------------------------
-- confirm_splitwise_match(): the single definition of "what confirming
-- does" — called both by the suggest_* RPCs' auto-confirm path and by the
-- manual review action, so the two can never drift.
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
      -- Fronted money you're fully owed back (my_owed_share ~ 0, e.g. the
      -- "Rounding adjustment" expenses some import tools create): no
      -- Splitwise-sourced row was materialized, so there's nothing to link
      -- to — this bank charge is a receivable, not group spend.
      select id into target_category_id from categories where owner_id = s.owner_id and name = 'Loan';
    end if;

    update transactions
    set category_id = target_category_id,
        linked_transaction_id = linked_row_id,
        note = coalesce(note || ' · ', '') || 'Splitwise: ' || s.splitwise_description
    where id = s.transaction_id;
  else
    select id into target_category_id from categories where owner_id = s.owner_id and name = 'Settle-up';

    update transactions
    set category_id = target_category_id,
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
        linked_transaction_id = null
    where id = s.transaction_id;
  end if;

  update splitwise_match_suggestions set status = 'rejected' where id = p_suggestion_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- suggest_splitwise_expense_matches(): candidates are bank charges your own
-- card/account paid in full, matched against Splitwise expenses you paid for.
-- Matches on paid_share (not cost — for multi-payer expenses what hit your
-- card is your paid share, not the total), 2-cent tolerance (absorbs the old
-- import script's 1-cent rounding-adjustment quirk), asymmetric date window
-- (card posting lags the Splitwise entry, statement dates lag further).
-- Only considers category_id is null rows — same "don't touch what a human
-- already decided" guard apply_category_rules()/apply_known_vendor_
-- patterns() already use, so historical hand-categorized rows are left
-- alone rather than silently reclassified. Auto-confirms only when the pair
-- is 1:1 in both directions and the amount matches within a cent.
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
        and t.category_id is null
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

-- ---------------------------------------------------------------------------
-- suggest_splitwise_payment_matches(): Zelle rows matched only against
-- Splitwise `payment` entries (lump-sum settle-ups), never individual
-- expenses. Sign-gated by direction so a sent and a received settle-up of
-- the same round amount can't cross-match. Counterparty-name overlap with
-- the bank memo is a score bonus, never a filter or an auto-confirm
-- requirement — some banks render Zelle memos with no name at all, and
-- Splitwise/bank name spellings can differ (e.g. "Jon" vs
-- "John") — those must still reach the review queue, not be silently
-- excluded. Auto-confirm needs the same both-directions-1:1 property as
-- expense matching, since round settle-up amounts ($200, $500, ...) recur
-- and are genuinely ambiguous on amount+date alone.
-- ---------------------------------------------------------------------------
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
        and t.category_id is null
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
