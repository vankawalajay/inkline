-- More everyday categories, so transit, fuel and parking don't get lost in
-- "Travel & other".
insert into categories (owner_id, name, color_slot, is_commitment)
select id, 'Transportation', 2, false from auth.users
on conflict (owner_id, name) do nothing;

insert into categories (owner_id, name, color_slot, is_commitment)
select id, 'Shopping', 5, false from auth.users
on conflict (owner_id, name) do nothing;

insert into categories (owner_id, name, color_slot, is_commitment)
select id, 'Utilities', 6, true from auth.users
on conflict (owner_id, name) do nothing;

-- A "Pooled Employer Plan" account is a 401k, not a checking account — the
-- sync's type-inference heuristic missed the "Pooled Employer Plan" signal.
update accounts set type = 'investment' where name ilike '%pooled employer plan%';

-- Dining gets a pattern too.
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
begin
  select id into remittance_cat_id from categories where owner_id = auth.uid() and name = 'Family remittance' limit 1;
  select id into reimbursement_cat_id from categories where owner_id = auth.uid() and name = 'Reimbursement' limit 1;
  select id into dining_cat_id from categories where owner_id = auth.uid() and name = 'Dining & takeout' limit 1;

  if remittance_cat_id is not null then
    with updated as (
      update transactions
      set category_id = remittance_cat_id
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
      set category_id = reimbursement_cat_id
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
      set category_id = dining_cat_id
      where category_id is null
        and merchant ~* '\yrestaurant\y'
      returning id
    )
    select count(*) into batch from updated;
    affected := affected + batch;
  end if;

  return affected;
end;
$$;
