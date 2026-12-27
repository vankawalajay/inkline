-- "Needs review" only counts a pending Splitwise suggestion you could
-- still act on: not on a card charge already covered by a share, not on a
-- row that already has a confirmed match, and not for a Splitwise entry
-- already confirmed against another row. Those leftovers (two identical
-- Splitwise entries cross-suggested, say) would double-link if confirmed.
-- The Transactions page applies the same rule to the inline suggestions.
--
-- Same function as 20261216000000_transactions_views.sql otherwise.
create or replace function filter_transactions_v2(
  p_search text default null,
  p_category_id uuid default null,
  p_uncategorized boolean default false,
  p_account_id uuid default null,
  p_splitwise_only boolean default false,
  p_account_type text default null,
  p_view text default 'all',
  p_show_investment boolean default false,
  p_date_from date default null,
  p_date_to date default null,
  p_limit int default 50,
  p_offset int default 0
)
returns table (id uuid, total_count bigint, hidden_investment_count bigint)
language sql
security invoker
stable
as $$
  with base as (
    select
      t.id,
      t.merchant,
      t.display_name,
      t.posted_date,
      t.created_at,
      t.flow,
      case
        when t.flow = 'covered' and t.linked_transaction_id is not null then t.linked_transaction_id
        when p.id is not null and (
          (t.flow = 'transfer' and p.flow is distinct from 'transfer')
          or (t.flow is not distinct from p.flow and t.amount > 0)
        ) then p.id
      end as primary_id
    from transactions t
    left join accounts a on a.id = t.account_id
    left join transactions p on p.id = t.transfer_partner_id and p.owner_id = t.owner_id
    where t.owner_id = auth.uid()
      and (
        p_search is null or p_search = '' or
        t.merchant ilike '%' || p_search || '%' or
        t.display_name ilike '%' || p_search || '%' or
        t.merchant % p_search or
        t.display_name % p_search
      )
      and (p_category_id is null or t.category_id = p_category_id)
      and (not p_uncategorized or t.category_id is null)
      and (p_account_id is null or t.account_id = p_account_id)
      and (not p_splitwise_only or (t.account_id is null and t.source = 'splitwise'))
      and (p_account_type is null or a.type::text = p_account_type)
      and (p_date_from is null or t.posted_date >= p_date_from)
      and (p_date_to is null or t.posted_date <= p_date_to)
      and (
        p_view is null or p_view = 'all'
        or (p_view = 'spending' and t.flow in ('spend', 'refund'))
        or (p_view = 'income' and t.flow = 'income')
        or (p_view = 'moved' and t.flow in ('transfer', 'card_payment')
            and coalesce(p.flow, '') not in ('invest_in', 'invest_out'))
        or (p_view = 'investing' and t.flow in ('invest_in', 'invest_out', 'investment_internal'))
        or (p_view = 'shared' and (
              t.source = 'splitwise'
              or t.flow in ('lent', 'repaid', 'settle_up', 'covered')
              or t.flow_reason in ('splitwise', 'split')))
        or (p_view = 'review' and (
              t.flow_review
              or (t.flow in ('spend', 'refund') and t.category_id is null)
              or (t.linked_transaction_id is null and exists (
                select 1 from splitwise_match_suggestions s
                where s.transaction_id = t.id
                  and s.status = 'pending'
                  and not exists (
                    select 1 from splitwise_match_suggestions c
                    where c.status = 'confirmed'
                      and (c.transaction_id = t.id or c.splitwise_id = s.splitwise_id))))))
      )
  ),
  inv_hidden as (
    select b.id
    from base b
    where b.flow = 'investment_internal'
      and not p_show_investment
      and coalesce(p_view, 'all') <> 'investing'
      and p_account_id is null
      and coalesce(p_account_type, '') not in ('brokerage', 'hsa', '401k', 'roth_ira', 'ira')
  ),
  shown as (
    select b.*
    from base b
    where not exists (select 1 from inv_hidden h where h.id = b.id)
  ),
  visible as (
    select s.*
    from shown s
    where s.primary_id is null or not exists (select 1 from shown s2 where s2.id = s.primary_id)
  ),
  paged as (
    select
      v.id,
      count(*) over () as total_count,
      row_number() over (
        order by
          case when p_search is not null and p_search <> ''
            then greatest(similarity(v.merchant, p_search), similarity(coalesce(v.display_name, ''), p_search))
          end desc nulls last,
          v.posted_date desc,
          v.created_at desc,
          v.id
      ) as rn
    from visible v
  ),
  page as (
    select * from paged order by rn limit p_limit offset p_offset
  )
  -- An empty page still returns one row (id null) so the caller learns how
  -- many investment-account rows were hidden — a search that only matches
  -- brokerage activity should offer the toggle, not just say "no results".
  select x.id, x.total_count, (select count(*) from inv_hidden) as hidden_investment_count
  from (
    select id, total_count, rn from page
    union all
    select null::uuid, 0::bigint, 0::bigint where not exists (select 1 from page)
  ) x
  order by x.rn;
$$;
