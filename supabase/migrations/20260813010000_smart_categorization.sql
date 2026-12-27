-- "Other" category, for small charges you've identified but don't want a
-- dedicated bucket for.
insert into categories (owner_id, name, color_slot, is_commitment)
select id, 'Other', 4, false
from auth.users
on conflict (owner_id, name) do nothing;

-- ---------------------------------------------------------------------------
-- category_rules grows two optional match dimensions (account_id, amount)
-- plus an optional display_name override. A rule with both null still
-- matches on merchant alone, same as before — this is additive.
--
-- The old unique(owner_id, merchant) constraint is dropped: it's exactly
-- wrong once a merchant can have multiple rules at different amounts (e.g.
-- "Apple" at $9.99 vs $15.99 are different subscriptions). Uniqueness is now
-- managed in application code (find-or-update by the exact dimensions in
-- play) rather than the database.
-- ---------------------------------------------------------------------------
alter table category_rules drop constraint if exists category_rules_owner_id_merchant_key;
alter table category_rules
  add column if not exists account_id uuid references accounts(id) on delete set null,
  add column if not exists amount numeric(12, 2),
  add column if not exists display_name text;

create index if not exists category_rules_owner_merchant_idx on category_rules (owner_id, merchant);

alter table transactions add column if not exists display_name text;

-- Re-apply, preferring the most specific matching rule per transaction:
-- account+amount beats amount-only beats merchant-only.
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
        display_name = coalesce(b.display_name, t.display_name)
    from best b
    where t.id = b.tx_id
    returning t.id
  )
  select count(*)::integer from updated;
$$;

-- ---------------------------------------------------------------------------
-- Known-vendor patterns: a maintained list of remittance-service name
-- fragments, checked automatically — unlike category_rules, you never taught
-- these, they ship with the app. Currently one class (remittance ->
-- Family remittance); extend the ilike list here as more patterns come up.
-- ---------------------------------------------------------------------------
create or replace function apply_known_vendor_patterns() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
  remittance_cat_id uuid;
begin
  select id into remittance_cat_id from categories where owner_id = auth.uid() and name = 'Family remittance' limit 1;

  if remittance_cat_id is not null then
    with updated as (
      update transactions
      set category_id = remittance_cat_id
      where category_id is null
        and (
          merchant ilike '%wise%'
          or merchant ilike '%remitly%'
          or merchant ilike '%xoom%'
          or merchant ilike '%worldremit%'
          or merchant ilike '%western union%'
          or merchant ilike '%moneygram%'
          or merchant ilike '%ria money%'
        )
      returning id
    )
    select count(*) into affected from updated;
  end if;

  return affected;
end;
$$;
