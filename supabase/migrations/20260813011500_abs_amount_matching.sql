-- Match rule amounts by magnitude, not signed value. A rule taught from a
-- $20.99 charge should match a $20.99 charge regardless of whether it's
-- stored as -20.99 (an expense, the normal case) or someone hand-enters a
-- rule with the "obvious" positive number — abs() removes that whole class
-- of sign-mismatch mistake instead of relying on everyone remembering the
-- convention.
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
     and (r.amount is null or abs(r.amount) = abs(t.amount))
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
        display_name = coalesce(b.display_name, t.display_name)
    from best b
    where t.id = b.tx_id
    returning t.id
  )
  select count(*)::integer from updated;
$$;
