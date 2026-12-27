-- "DES:RENT" is literally the bank's own ACH transaction-type code — as
-- unambiguous a signal as a merchant string carries.
create or replace function apply_known_vendor_patterns() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
  batch integer;
  cat_id uuid;
  rule record;
begin
  for rule in
    select * from (values
      -- The full list is in 20261217000000_generic_vendor_patterns.sql.
      ('Groceries', '\ysupermarket\y')
    ) as p(category_name, pattern)
  loop
    select id into cat_id from categories where owner_id = auth.uid() and name = rule.category_name limit 1;
    if cat_id is null then
      continue;
    end if;

    update transactions
    set category_id = cat_id
    where owner_id = auth.uid()
      and category_id is null
      and merchant ~* rule.pattern;
    get diagnostics batch = row_count;
    affected := affected + batch;
  end loop;

  return affected;
end;
$$;
