-- Splitting a transaction was showing TWO visible rows for one real
-- purchase: the original bank charge (dimmed, "Split expense") sitting
-- right alongside its own net-share row — read as a duplicate entry, not a
-- clarification. The original row's amount/category were never meant to
-- be looked at again once split (they exist purely so a future SimpleFIN
-- re-sync has something safe to write into), so the UI should just stop
-- showing it — the net-share row already carries a "your $X of $Y total"
-- caption, which is exactly where the original amount belongs.
--
-- That means editing/removing a split now happens FROM the net-share row
-- instead of the (now-hidden) original row, so update_transaction_split()
-- and remove_transaction_split() are re-pointed to take the SHARE row's
-- own id, not the original's. mark_transaction_split() is unchanged — a
-- fresh split still starts from the one (only) row that exists at that
-- point, the original bank charge.

create or replace function update_transaction_split(
  p_transaction_id uuid,
  p_share_amount numeric,
  p_category_id uuid default null
) returns void
language plpgsql
security invoker
as $$
declare
  share record;
begin
  select * into share from transactions where id = p_transaction_id and owner_id = auth.uid();
  if not found then
    raise exception 'Transaction not found';
  end if;
  if share.split_total_amount is null then
    raise exception 'Transaction is not a split share';
  end if;
  if p_share_amount is null or p_share_amount <= 0 or p_share_amount > share.split_total_amount then
    raise exception 'Share amount must be greater than 0 and no more than the original total';
  end if;

  update transactions
  set amount = -p_share_amount,
      category_id = p_category_id,
      category_source = 'manual'
  where id = p_transaction_id;
end;
$$;

create or replace function remove_transaction_split(p_transaction_id uuid) returns void
language plpgsql
security invoker
as $$
declare
  share record;
  orig_id uuid;
begin
  select * into share from transactions where id = p_transaction_id and owner_id = auth.uid();
  if not found then
    raise exception 'Transaction not found';
  end if;
  if share.split_total_amount is null then
    raise exception 'Transaction is not a split share';
  end if;

  select id into orig_id from transactions where linked_transaction_id = p_transaction_id and owner_id = auth.uid();

  if orig_id is not null then
    -- Case A (an existing bank charge was split): restore the original
    -- row to its normal, cash-flow-counted state, then remove the share
    -- row it was superseded by.
    update transactions
    set category_id = share.category_id,
        category_source = 'manual',
        linked_transaction_id = null
    where id = orig_id;
    delete from transactions where id = p_transaction_id;
  else
    -- Case B (a from-scratch manual entry for money that never hit any
    -- account): there's no original row to fall back to, so there's
    -- nothing to restore — just stop treating this row as a split. It
    -- becomes an ordinary manual transaction at its current share amount
    -- rather than being destroyed outright.
    update transactions set split_total_amount = null where id = p_transaction_id;
  end if;
end;
$$;
