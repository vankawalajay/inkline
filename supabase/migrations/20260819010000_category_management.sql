-- Custom categories: users can now add/delete their own categories from
-- Settings. The 15 names below are referenced literally by name elsewhere
-- (confirm_splitwise_match, apply_known_vendor_patterns,
-- map_splitwise_category, setTransfer() in transactions/actions.ts, and
-- the "Investing" check in the Overview page) — deleting one of these
-- would silently break that logic, so they're marked is_system and
-- protected by a trigger rather than relying on the UI alone to remember.
alter table categories add column if not exists is_system boolean not null default false;

update categories set is_system = true where name in (
  'Splitwise covered', 'Settle-up', 'Loan', 'Family remittance', 'Reimbursement',
  'Groceries', 'Dining & takeout', 'Transportation', 'Travel & other', 'Utilities',
  'Rent', 'Shopping', 'Other', 'Transfers', 'Investing'
);

create or replace function prevent_system_category_delete() returns trigger
language plpgsql as $$
begin
  if old.is_system then
    raise exception 'This category is required by Inkline''s automation and can''t be deleted.';
  end if;
  return old;
end;
$$;

drop trigger if exists categories_protect_system on categories;
create trigger categories_protect_system before delete on categories
  for each row execute function prevent_system_category_delete();

-- Per-category "if a merchant contains this word, categorize it here"
-- rules — a user-facing counterpart to the hardcoded regexes in
-- apply_known_vendor_patterns(). One word maps to exactly one category
-- (unique per owner) to avoid ambiguous double-mapping.
create table if not exists category_match_words (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  category_id uuid not null references categories(id) on delete cascade,
  word text not null,
  created_at timestamptz not null default now(),
  unique (owner_id, word)
);

alter table category_match_words enable row level security;
drop policy if exists "owner_all" on category_match_words;
create policy "owner_all" on category_match_words for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- apply_category_rules() now also considers word-match candidates,
-- unioned with the existing exact-merchant category_rules candidates —
-- extending the existing function (not adding a parallel one) means every
-- current caller (sync/simplefin, sync/splitwise, CSV/PDF import) picks up
-- word-matching automatically. Exact taught rules always outrank word
-- matches when both apply to the same transaction (specificity >= 1000
-- vs. word length, realistically under 100). %/_ in a user-typed word are
-- escaped so they can't act as accidental SQL wildcards.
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
