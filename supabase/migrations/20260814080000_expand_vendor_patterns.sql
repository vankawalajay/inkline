-- CSV and Excel imports bring in raw bank description text (e.g.
-- "VERIZON DES:PAYMENTREC ID:0000000000000 INDN:...") that never matches an
-- existing category_rule taught against SimpleFIN's cleaner merchant names
-- ("Verizon"). apply_known_vendor_patterns already carried one such list
-- (remittance services) — this generalizes it into a data-driven rule table
-- instead of one hardcoded block per category, and adds everyday vendors
-- recognizable regardless of which raw description format they arrived in.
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
