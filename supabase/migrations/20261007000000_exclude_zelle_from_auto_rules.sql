-- A Zelle payment's merchant string is a person's name, not a vendor — the
-- same person sends money for rent, a gym-fee settle-up, a group grocery
-- run, or a remittance, all under one identical merchant string. Both
-- apply_category_rules() (exact-merchant and taught-word matching) and
-- apply_known_vendor_patterns() (hardcoded vendor regexes) were blind to
-- this: the first would replay whatever category a Zelle-from-that-person
-- was EVER manually set to onto every future payment from them regardless
-- of purpose, and the second's `\ywise\y` pattern (meant for the Wise
-- remittance service) false-matched the literal word "Wise" inside a
-- Splitwise-generated memo like '...Split Wise Balance' — confirmed
-- against a real transaction. suggest_splitwise_payment_matches() is the
-- one function that's actually purpose-aware for Zelle rows (it matches
-- against the real Splitwise ledger, not merchant text), so Zelle/P2P
-- transfers are now excluded from both generic auto-categorizers entirely
-- — left for Splitwise matching or a manual choice instead of a guess.
create or replace function apply_category_rules() returns integer
language sql
security invoker
as $$
  with rule_candidates as (
    select
      t.id as tx_id,
      r.category_id,
      r.display_name,
      1000 + (case when r.account_id is not null then 1 else 0 end)
           + (case when r.amount is not null then 1 else 0 end) as specificity
    from transactions t
    join category_rules r
      on r.owner_id = t.owner_id
     and r.merchant = t.merchant
     and (r.account_id is null or r.account_id = t.account_id)
     and (r.amount is null or r.amount = t.amount)
    where t.category_id is null
      and not (t.merchant ilike '%zelle%' or coalesce(t.note, '') ilike '%zelle%')
  ),
  word_candidates as (
    select
      t.id as tx_id,
      w.category_id,
      null::text as display_name,
      length(w.word) as specificity
    from transactions t
    join category_match_words w
      on w.owner_id = t.owner_id
     and t.merchant ilike '%' || replace(replace(w.word, '%', '\%'), '_', '\_') || '%' escape '\'
    where t.category_id is null
      and not (t.merchant ilike '%zelle%' or coalesce(t.note, '') ilike '%zelle%')
  ),
  candidates as (
    select * from rule_candidates
    union all
    select * from word_candidates
  ),
  best as (
    select distinct on (tx_id) tx_id, category_id, display_name
    from candidates
    order by tx_id, specificity desc
  ),
  updated as (
    update transactions t
    set category_id = b.category_id,
        category_source = 'rule',
        display_name = coalesce(b.display_name, t.display_name)
    from best b
    where t.id = b.tx_id
    returning t.id
  )
  select count(*)::integer from updated;
$$;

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
      and merchant ~* rule.pattern
      and not (merchant ilike '%zelle%' or coalesce(note, '') ilike '%zelle%');
    get diagnostics batch = row_count;
    affected := affected + batch;
  end loop;

  return affected;
end;
$$;
