-- Every category to date has only ever been provisioned by a migration's
-- one-time `insert ... select from auth.users` backfill, run once against
-- whoever already existed at push time. There has never been an ongoing
-- seed path for a signup that happens AFTER that push — so anyone who
-- signed up between two category-adding migrations only ever got whichever
-- categories were added by migrations that landed after their signup, and
-- none of the ones that predate it. Accounts caught by this had
-- only the single "Split expense" category (added by yesterday's
-- 20260825000000 migration) and nothing else — no Groceries, no Rent, no
-- Family remittance, and critically none of the categories
-- apply_known_vendor_patterns()/the Budget tab/Overview's "Investing" check
-- rely on by name. This adds a real signup-time seed (a trigger on
-- auth.users) so this never recurs, plus a one-time backfill for
-- accounts already caught by the gap.
--
-- Full list mirrors scripts/seed-demo.js's CATEGORIES array exactly (kept
-- in sync there deliberately, per that file's own comment) and is_system
-- mirrors 20260819010000_category_management.sql's 15 names plus
-- "Split expense" (added afterward, is_system at insert time).
create or replace function seed_default_categories(p_owner_id uuid) returns void
language sql
security definer
set search_path = public
as $$
  insert into categories (owner_id, name, color_slot, is_commitment, excludes_from_cashflow, kind, is_irregular, is_system)
  values
    (p_owner_id, 'Dining & takeout',   2, false, false, 'expense',    false, true),
    (p_owner_id, 'Entertainment',      5, false, false, 'expense',    false, false),
    (p_owner_id, 'Family remittance',  6, true,  false, 'expense',    true,  true),
    (p_owner_id, 'Gifting',            2, false, false, 'expense',    true,  false),
    (p_owner_id, 'Groceries',          3, false, false, 'expense',    false, true),
    (p_owner_id, 'Income',             3, false, false, 'income',     false, false),
    (p_owner_id, 'Investing',          1, true,  false, 'investment', false, true),
    (p_owner_id, 'Loan',               4, false, true,  'transfer',   false, true),
    (p_owner_id, 'Other',              4, false, false, 'expense',    false, true),
    (p_owner_id, 'Reimbursement',      3, false, true,  'transfer',   false, true),
    (p_owner_id, 'Rent',               1, true,  false, 'expense',    false, true),
    (p_owner_id, 'Settle-up',          1, false, true,  'transfer',   false, true),
    (p_owner_id, 'Shopping',           5, false, false, 'expense',    false, true),
    (p_owner_id, 'Split expense',      4, false, true,  'transfer',   false, true),
    (p_owner_id, 'Splitwise covered',  3, false, true,  'transfer',   false, true),
    (p_owner_id, 'Subscriptions',      4, false, false, 'expense',    false, false),
    (p_owner_id, 'Transfers',          1, false, true,  'transfer',   false, true),
    (p_owner_id, 'Transportation',     2, false, false, 'expense',    false, true),
    (p_owner_id, 'Travel & other',     5, false, false, 'expense',    true,  true),
    (p_owner_id, 'Utilities',          6, true,  false, 'expense',    false, true)
  on conflict (owner_id, name) do nothing;
$$;

create or replace function handle_new_user_categories() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform seed_default_categories(new.id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_categories on auth.users;
create trigger on_auth_user_created_categories
  after insert on auth.users
  for each row execute function handle_new_user_categories();

-- One-time backfill for every account the gap already affected — this is
-- exactly the same `on conflict do nothing` shape as every prior
-- category-adding migration, so it's a no-op for accounts that already have the full set.
do $$
declare
  u record;
begin
  for u in select id from auth.users loop
    perform seed_default_categories(u.id);
  end loop;
end $$;
