-- Phase 2 of the UI overhaul: server-side pagination + full filtering for
-- the Transactions page. pg_trgm gives typo-tolerant fuzzy matching that a
-- plain ILIKE can't (e.g. "Amzn" still finds "Amazon"), and folding
-- filter + sort + paginate into one RPC keeps that logic in a single place
-- instead of a hand-built query-builder chain per filter combination.
create extension if not exists pg_trgm;

create index if not exists transactions_merchant_trgm_idx on transactions using gin (merchant gin_trgm_ops);
create index if not exists transactions_display_name_trgm_idx on transactions using gin (display_name gin_trgm_ops);

-- Returns the page of matching transaction ids plus the total match count
-- (via count(*) over(), so one query serves both the page and "N results").
-- Callers re-fetch the full joined rows by id afterward — this function only
-- decides which ids, in which order.
create or replace function filter_transactions(
  p_search text default null,
  p_category_id uuid default null,
  p_uncategorized boolean default false,
  p_account_id uuid default null,
  p_splitwise_only boolean default false,
  p_account_type text default null,
  p_transfer text default 'all', -- 'all' | 'only' | 'exclude'
  p_source text default null,
  p_date_from date default null,
  p_date_to date default null,
  p_limit int default 50,
  p_offset int default 0
)
returns table (id uuid, total_count bigint)
language sql
security invoker
stable
as $$
  select t.id, count(*) over() as total_count
  from transactions t
  left join accounts a on a.id = t.account_id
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
    and (p_account_type is null or a.type = p_account_type)
    and (
      p_transfer = 'all'
      or (p_transfer = 'only' and t.is_transfer)
      or (p_transfer = 'exclude' and not t.is_transfer)
    )
    and (p_source is null or t.source = p_source)
    and (p_date_from is null or t.posted_date >= p_date_from)
    and (p_date_to is null or t.posted_date <= p_date_to)
  order by
    case when p_search is not null and p_search <> ''
      then greatest(similarity(t.merchant, p_search), similarity(coalesce(t.display_name, ''), p_search))
    end desc nulls last,
    t.posted_date desc,
    t.created_at desc
  limit p_limit offset p_offset;
$$;
