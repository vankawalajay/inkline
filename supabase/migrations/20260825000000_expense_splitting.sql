-- Manual expense splitting: record only your own dollar share of a shared
-- expense, with no IOU/debt tracking of any kind — deliberately simpler
-- than the Splitwise integration, which does real balance reconciliation.
-- Works independently of whether Splitwise is connected; it's gated per
-- transaction, not per account.
--
-- Reuses the exact two-row pattern Splitwise reconciliation already
-- established (20260813050000_splitwise_reconciliation.sql): the original
-- bank-synced row's `amount` is NEVER mutated. SimpleFIN's re-sync upsert
-- (src/app/api/sync/simplefin/route.ts) only sends account_id, posted_date,
-- merchant, amount, source, source_ref, note — ON CONFLICT DO UPDATE would
-- silently clobber a mutated `amount` back to the bank's number on the very
-- next sync. Instead, a second row holds the real net share; the original
-- row's category flips to an excludes_from_cashflow category and links to
-- it via linked_transaction_id. isCashFlow() (src/lib/tx-helpers.ts)
-- already excludes any row whose category has that flag, so this needs no
-- changes anywhere cash flow is calculated.

-- The full amount before a split, set only on the row that actually counts
-- as spend (the new net-share row from mark_transaction_split(), or a
-- from-scratch "someone else paid, split a total" manual entry). Its own
-- column, not a reuse of splitwise_total — that one stays exclusively
-- Splitwise's, so the two features never share ambiguous state.
alter table transactions add column if not exists split_total_amount numeric(12, 2);

insert into categories (owner_id, name, color_slot, is_commitment, excludes_from_cashflow, kind, is_system)
select id, 'Split expense', 4, false, true, 'transfer', true
from auth.users
on conflict (owner_id, name) do nothing;

-- mark_transaction_split(): "I paid, others owe me part of it." Inserts a
-- new net-share row (real category, amount = -share, account_id = null —
-- deliberately not copied from the original: src/app/(dashboard)/insights/
-- page.tsx reconstructs per-account balance history by summing raw amount
-- grouped by account_id with no cash-flow filtering, so carrying the
-- original account_id here would double-decrement that account's real
-- balance history), then flips the original row to "Split expense" and
-- links it. No column records which of the three input modes (equal/
-- percent/fixed) produced p_share_amount — the app resolves that
-- client-side (src/lib/split-amount.ts) before ever calling this; once
-- committed, only the resulting dollars matter.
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
  split_cat_id uuid;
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
  if p_share_amount is null or p_share_amount <= 0 or p_share_amount > abs(orig.amount) then
    raise exception 'Share amount must be greater than 0 and no more than the full transaction amount';
  end if;

  select id into split_cat_id from categories where owner_id = orig.owner_id and name = 'Split expense';

  insert into transactions (
    owner_id, account_id, posted_date, merchant, display_name, amount,
    category_id, category_source, source, split_total_amount
  ) values (
    orig.owner_id, null, orig.posted_date, orig.merchant, orig.display_name, -p_share_amount,
    p_category_id, 'manual', 'manual', abs(orig.amount)
  ) returning id into new_id;

  update transactions
  set category_id = split_cat_id,
      category_source = 'manual',
      linked_transaction_id = new_id
  where id = p_transaction_id;

  return new_id;
end;
$$;

-- update_transaction_split(): re-edit an active split's share/category.
-- The original row's amount is the always-current, authoritative total
-- (never mutated by this feature or by re-syncs), so this re-reads it
-- fresh rather than trusting a client-cached copy.
create or replace function update_transaction_split(
  p_transaction_id uuid,
  p_share_amount numeric,
  p_category_id uuid default null
) returns void
language plpgsql
security invoker
as $$
declare
  orig record;
begin
  select * into orig from transactions where id = p_transaction_id and owner_id = auth.uid();
  if not found then
    raise exception 'Transaction not found';
  end if;
  if orig.linked_transaction_id is null then
    raise exception 'Transaction is not currently split';
  end if;
  if p_share_amount is null or p_share_amount <= 0 or p_share_amount > abs(orig.amount) then
    raise exception 'Share amount must be greater than 0 and no more than the full transaction amount';
  end if;

  update transactions
  set amount = -p_share_amount,
      category_id = p_category_id,
      category_source = 'manual',
      split_total_amount = abs(orig.amount)
  where id = orig.linked_transaction_id;
end;
$$;

-- remove_transaction_split(): undo. The net-share row's own category_id is
-- exactly what the original row's category should become again (copied
-- forward at split time, or hand-edited since) — no extra bookkeeping
-- column needed to remember it, the same trick reject_splitwise_match()
-- already relies on for its own linked rows.
create or replace function remove_transaction_split(p_transaction_id uuid) returns void
language plpgsql
security invoker
as $$
declare
  orig record;
begin
  select * into orig from transactions where id = p_transaction_id and owner_id = auth.uid();
  if not found then
    raise exception 'Transaction not found';
  end if;
  if orig.linked_transaction_id is null then
    raise exception 'Transaction is not currently split';
  end if;

  update transactions t
  set category_id = share.category_id,
      category_source = 'manual',
      linked_transaction_id = null
  from (select category_id from transactions where id = orig.linked_transaction_id) share
  where t.id = p_transaction_id;

  delete from transactions where id = orig.linked_transaction_id;
end;
$$;
