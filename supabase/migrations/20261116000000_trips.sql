-- Trips: group real spending by a named trip window. A transaction joins a
-- trip either by hand ("Add to trip") or automatically when it lands inside
-- the window in a trip-eligible category (food, transport, shopping,
-- travel, entertainment — never rent, subscriptions, remittances).
--
-- Business trips: the expenses are paid out of pocket but reimbursed, so
-- they shouldn't count as regular spending. Rather than recategorizing
-- (which would throw away the Flights/Dining/etc. breakdown the trip view
-- needs), a denormalized transactions.is_reimbursable flag — maintained
-- entirely by the triggers below — lets isCashFlow() and the budget math
-- skip them the same way they already skip transfers.

create table if not exists trips (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users(id),
  name        text not null check (length(trim(name)) > 0),
  start_date  date not null,
  end_date    date not null,
  kind        text not null default 'personal' check (kind in ('personal', 'business')),
  people      text[] not null default '{}',
  created_at  timestamptz not null default now(),
  check (end_date >= start_date)
);

create index if not exists trips_owner_dates_idx on trips (owner_id, start_date, end_date);

alter table trips enable row level security;
drop policy if exists "owner_all" on trips;
create policy "owner_all" on trips for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- status = 'excluded' is a tombstone: the user removed this transaction
-- from this trip (or dismissed it as a suggestion), so auto-assignment must
-- never re-add it here. `reimbursable` only means anything on a business
-- trip — it lets one personal purchase on a work trip still count as spend.
create table if not exists trip_transactions (
  trip_id         uuid not null references trips(id) on delete cascade,
  transaction_id  uuid not null references transactions(id) on delete cascade,
  owner_id        uuid not null default auth.uid() references auth.users(id),
  source          text not null check (source in ('auto', 'manual')),
  status          text not null default 'included' check (status in ('included', 'excluded')),
  reimbursable    boolean not null default true,
  created_at      timestamptz not null default now(),
  primary key (trip_id, transaction_id)
);

create unique index if not exists trip_transactions_one_trip_idx on trip_transactions (transaction_id) where status = 'included';
create index if not exists trip_transactions_owner_idx on trip_transactions (owner_id);

alter table trip_transactions enable row level security;
drop policy if exists "owner_all" on trip_transactions;
create policy "owner_all" on trip_transactions for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

alter table categories add column if not exists trip_eligible boolean not null default false;

update categories
set trip_eligible = true
where kind = 'expense'
  and not is_commitment
  and name in ('Dining & takeout', 'Entertainment', 'Groceries', 'Shopping', 'Transportation', 'Travel & other');

alter table transactions add column if not exists is_reimbursable boolean not null default false;

-- ---------------------------------------------------------------------------
-- is_reimbursable maintenance. A row is reimbursable when it's included in
-- a business trip with reimbursable = true — OR when it's the share row a
-- trip-linked bank charge was superseded by (Splitwise match / manual
-- split), since that share row is the one cash-flow math actually counts.
-- ---------------------------------------------------------------------------
create or replace function refresh_trip_reimbursable(p_ids uuid[]) returns void
language sql
security invoker
as $$
  update transactions t
  set is_reimbursable = r.flag
  from (
    select x.id,
           exists (
             select 1
             from trip_transactions l
             join trips tr on tr.id = l.trip_id
             join transactions src on src.id = l.transaction_id
             where l.status = 'included'
               and l.reimbursable
               and tr.kind = 'business'
               and (src.id = x.id or src.linked_transaction_id = x.id)
           ) as flag
    from unnest(p_ids) as x(id)
  ) r
  where t.id = r.id
    and t.is_reimbursable is distinct from r.flag;
$$;

create or replace function trip_transactions_refresh_reimbursable() returns trigger
language plpgsql
security invoker
as $$
declare
  tx_ids uuid[];
begin
  tx_ids := array_remove(array[
    case when tg_op <> 'DELETE' then new.transaction_id end,
    case when tg_op <> 'INSERT' then old.transaction_id end
  ], null);

  perform refresh_trip_reimbursable(
    tx_ids || coalesce(
      (select array_agg(linked_transaction_id) from transactions where id = any(tx_ids) and linked_transaction_id is not null),
      '{}'
    )
  );
  return null;
end;
$$;

drop trigger if exists trip_transactions_reimbursable on trip_transactions;
create trigger trip_transactions_reimbursable
  after insert or update or delete on trip_transactions
  for each row execute function trip_transactions_refresh_reimbursable();

create or replace function trips_refresh_reimbursable() returns trigger
language plpgsql
security invoker
as $$
begin
  perform refresh_trip_reimbursable(coalesce((
    select array_agg(id)
    from (
      select l.transaction_id as id from trip_transactions l where l.trip_id = new.id
      union
      select t.linked_transaction_id from trip_transactions l
      join transactions t on t.id = l.transaction_id
      where l.trip_id = new.id and t.linked_transaction_id is not null
    ) ids
  ), '{}'));
  return null;
end;
$$;

drop trigger if exists trips_kind_reimbursable on trips;
create trigger trips_kind_reimbursable
  after update of kind on trips
  for each row execute function trips_refresh_reimbursable();

-- A trip-linked bank charge can get superseded AFTER it was linked (a
-- Splitwise match confirmed, or a manual split) — the flag has to follow
-- it onto the new share row, and come off whatever it pointed at before.
create or replace function transactions_link_refresh_reimbursable() returns trigger
language plpgsql
security invoker
as $$
begin
  if exists (select 1 from trip_transactions where transaction_id = new.id) then
    perform refresh_trip_reimbursable(array_remove(array[old.linked_transaction_id, new.linked_transaction_id], null));
  end if;
  return null;
end;
$$;

drop trigger if exists transactions_link_reimbursable on transactions;
create trigger transactions_link_reimbursable
  after update of linked_transaction_id on transactions
  for each row
  when (old.linked_transaction_id is distinct from new.linked_transaction_id)
  execute function transactions_link_refresh_reimbursable();

-- ---------------------------------------------------------------------------
-- apply_trip_auto_assignment(): attach in-window, trip-eligible expenses to
-- the trip they fall inside, and detach auto-attached rows that stopped
-- qualifying (trip dates edited, recategorized, marked as a transfer, or
-- superseded by a Splitwise match/split — the share row qualifies instead).
-- Manual links and tombstones are never touched. On a business trip,
-- charges the user already tagged "Reimbursement" (how business travel was
-- handled before trips existed) count too.
-- ---------------------------------------------------------------------------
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
    left join accounts a on a.id = t.account_id
  where l.owner_id = auth.uid()
    and l.trip_id = tr.id
    and l.transaction_id = t.id
    and l.source = 'auto'
    and l.status = 'included'
    and not coalesce((
      coalesce(t.effective_date, t.posted_date) between tr.start_date and tr.end_date
      and t.amount < 0
      and not t.is_transfer
      and coalesce(a.type, '') not in ('brokerage', 'hsa', '401k', 'roth_ira', 'ira')
      and (
        (c.kind = 'expense' and not c.is_commitment and c.trip_eligible and not c.excludes_from_cashflow)
        or (tr.kind = 'business' and c.name = 'Reimbursement')
      )
    ), false);

  insert into trip_transactions (trip_id, transaction_id, owner_id, source, status)
  select distinct on (t.id) tr.id, t.id, tr.owner_id, 'auto', 'included'
  from trips tr
  join transactions t
    on t.owner_id = tr.owner_id
   and coalesce(t.effective_date, t.posted_date) between tr.start_date and tr.end_date
  join categories c on c.id = t.category_id
  left join accounts a on a.id = t.account_id
  where tr.owner_id = auth.uid()
    and t.amount < 0
    and not t.is_transfer
    and coalesce(a.type, '') not in ('brokerage', 'hsa', '401k', 'roth_ira', 'ira')
    and (
      (c.kind = 'expense' and not c.is_commitment and c.trip_eligible and not c.excludes_from_cashflow)
      or (tr.kind = 'business' and c.name = 'Reimbursement')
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

-- New signups get the same trip-eligible defaults as the backfill above.
create or replace function handle_new_user_categories() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform seed_default_categories(new.id);
  update categories
  set trip_eligible = true
  where owner_id = new.id
    and name in ('Dining & takeout', 'Entertainment', 'Groceries', 'Shopping', 'Transportation', 'Travel & other');
  return new;
end;
$$;
