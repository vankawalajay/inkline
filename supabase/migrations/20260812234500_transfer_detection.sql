-- Internal transfers (credit card payments, savings<->checking moves) get
-- reported by SimpleFIN as a real transaction on BOTH accounts, which
-- double-counts them as income AND expense for the same dollar. This marks
-- both legs of a detected transfer so the dashboard can exclude them from
-- cash-flow totals while still keeping them in the raw ledger.
--
-- Investment-account noise (buying shares with cash already in the account,
-- funding transfers) is handled separately, in application code, by
-- excluding account.type = 'investment' from cash-flow sums entirely —
-- not here, since that money SHOULD still show as an outflow on whichever
-- checking/savings account funded it.

alter table transactions
  add column if not exists is_transfer boolean not null default false;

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
