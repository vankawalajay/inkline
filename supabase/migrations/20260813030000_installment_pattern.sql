-- Apple Card installment-plan charges recur monthly but change text each
-- time ("MONTHLY INSTALLMENTS (4 OF 6)", "(5 OF 6)", ...) — exact-merchant
-- rules never re-match across months, so this needs its own pattern.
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

  if shopping_cat_id is not null then
    with updated as (
      update transactions
      set category_id = shopping_cat_id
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
