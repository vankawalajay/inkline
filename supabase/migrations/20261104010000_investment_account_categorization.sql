-- A stock purchase's payee/description is often just the company's name
-- ("Amazon" for an AMZN trade) — identical to a real retail merchant.
-- Trades on a
-- brokerage account got stamped "Shopping" by apply_category_rules()'s
-- exact-merchant match, because the SAME merchant string "Amazon" had
-- already been taught from genuine Amazon.com purchases elsewhere. Same
-- root cause as the Zelle exclusion: merchant text isn't a reliable signal
-- for this account type, so transactions on an investment-type account
-- (brokerage/hsa/401k/roth_ira/ira — same list isCashFlow() already uses)
-- are now excluded from both generic auto-categorizers, the same way
-- Zelle/P2P rows already are.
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
    left join accounts a on a.id = t.account_id
    where t.category_id is null
      and not (t.merchant ilike '%zelle%' or coalesce(t.note, '') ilike '%zelle%')
      and coalesce(a.type, '') not in ('brokerage', 'hsa', '401k', 'roth_ira', 'ira')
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
    left join accounts a on a.id = t.account_id
    where t.category_id is null
      and not (t.merchant ilike '%zelle%' or coalesce(t.note, '') ilike '%zelle%')
      and coalesce(a.type, '') not in ('brokerage', 'hsa', '401k', 'roth_ira', 'ira')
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

    update transactions t
    set category_id = cat_id
    from (
      select tx.id, coalesce(acc.type, '') as account_type
      from transactions tx
      left join accounts acc on acc.id = tx.account_id
      where tx.owner_id = auth.uid()
    ) as scoped
    where t.id = scoped.id
      and t.category_id is null
      and t.merchant ~* rule.pattern
      and not (t.merchant ilike '%zelle%' or coalesce(t.note, '') ilike '%zelle%')
      and scoped.account_type not in ('brokerage', 'hsa', '401k', 'roth_ira', 'ira');
    get diagnostics batch = row_count;
    affected := affected + batch;
  end loop;

  return affected;
end;
$$;

-- An investment account's own activity IS the investing, independent of
-- merchant text — a purchase/fee leaving the account (negative amount,
-- not a transfer) is always "Investing," which is a stronger, more
-- specific signal than any text match could be. Only touches
-- category_source = 'rule' or unset rows (same manual-protection pattern
-- confirm_splitwise_match already uses) — a transaction the user
-- genuinely hand-categorized on purpose is left alone. Deposits/dividends
-- (positive amounts) are untouched — those already get their own real
-- category (Income, etc.) and aren't "spending" to begin with.
create or replace function apply_investment_account_categorization() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
  cat_id uuid;
begin
  select id into cat_id from categories where owner_id = auth.uid() and name = 'Investing' limit 1;
  if cat_id is null then
    return 0;
  end if;

  update transactions t
  set category_id = cat_id,
      category_source = 'rule'
  from accounts a
  where t.owner_id = auth.uid()
    and t.account_id = a.id
    and a.type in ('brokerage', 'hsa', '401k', 'roth_ira', 'ira')
    and t.is_transfer = false
    and t.amount < 0
    and not (t.category_source = 'manual' and t.category_id is not null)
    and t.category_id is distinct from cat_id;
  get diagnostics affected = row_count;

  return affected;
end;
$$;
