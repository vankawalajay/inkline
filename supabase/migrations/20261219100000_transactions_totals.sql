-- Totals for whatever the Transactions page is filtered to: how many rows,
-- spending (spend net of refunds) and income among them. Built on
-- filter_transactions_v2 itself, so the totals always describe exactly the
-- rows the list shows — no second copy of the filter rules to drift.
-- Reimbursable rows are left out, same as isCashFlow() in tx-helpers.ts.
--
-- The page treats a missing function as "no totals line", so this can be
-- applied whenever.
--
-- Rollback:
--   drop function if exists filter_transactions_totals(text, uuid, boolean, uuid, boolean, text, text, boolean, date, date);

create or replace function filter_transactions_totals(
  p_search text default null,
  p_category_id uuid default null,
  p_uncategorized boolean default false,
  p_account_id uuid default null,
  p_splitwise_only boolean default false,
  p_account_type text default null,
  p_view text default 'all',
  p_show_investment boolean default false,
  p_date_from date default null,
  p_date_to date default null
)
returns table (matched bigint, spent numeric, income numeric)
language sql
security invoker
stable
as $$
  select
    count(*)::bigint as matched,
    coalesce(sum(-t.amount) filter (
      where t.flow in ('spend', 'refund') and not coalesce(t.is_reimbursable, false)
    ), 0) as spent,
    coalesce(sum(t.amount) filter (
      where t.flow = 'income' and not coalesce(t.is_reimbursable, false)
    ), 0) as income
  from filter_transactions_v2(
    p_search, p_category_id, p_uncategorized, p_account_id, p_splitwise_only,
    p_account_type, p_view, p_show_investment, p_date_from, p_date_to,
    2147483647, 0
  ) f
  join transactions t on t.id = f.id;
$$;
