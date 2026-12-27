-- "%wise%" as a plain substring also matches "splitwise" (Zelle memos
-- referencing Splitwise reimbursements from friends), which just got
-- wrongly filed as Family remittance. Switch to word-boundary regex so
-- "Wise" matches as a standalone word but "splitwise" doesn't.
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
    select count(*) into affected from updated;
  end if;

  return affected;
end;
$$;
