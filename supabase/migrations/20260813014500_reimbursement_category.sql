-- Cash-flow exclusion becomes a category-level property instead of being
-- hardcoded to the is_transfer flag alone. Transfers and Reimbursements are
-- both "money that isn't real income or spending" for different reasons
-- (internal movement vs. money you were already owed) — this generalizes
-- to future cases without inventing a new boolean column each time.
alter table categories add column if not exists excludes_from_cashflow boolean not null default false;

update categories set excludes_from_cashflow = true where name = 'Transfers';

insert into categories (owner_id, name, color_slot, is_commitment, excludes_from_cashflow)
select id, 'Reimbursement', 3, false, true
from auth.users
on conflict (owner_id, name) do nothing;

-- Generalize the pattern-matcher: each block below is one more class of
-- "auto-detectable without being taught" categorization. Splitwise memos
-- reference whichever friend paid you back, so an exact-merchant rule would
-- never generalize across different names the way this pattern does.
create or replace function apply_known_vendor_patterns() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
  batch integer;
  remittance_cat_id uuid;
  reimbursement_cat_id uuid;
begin
  select id into remittance_cat_id from categories where owner_id = auth.uid() and name = 'Family remittance' limit 1;
  select id into reimbursement_cat_id from categories where owner_id = auth.uid() and name = 'Reimbursement' limit 1;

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

  return affected;
end;
$$;
