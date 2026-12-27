-- mark_transaction_split() already rejected re-splitting a row that's
-- already superseded by something (linked_transaction_id not null), but
-- didn't reject the mirror case: splitting a row that IS ITSELF already
-- someone's net share (split_total_amount not null — either Case A's own
-- child row, or a from-scratch Case B manual split entry). The client-side
-- `canSplit` check already guards against this, but the RPC should too —
-- it's a real data-integrity rule, not just a UI nicety, and shouldn't
-- depend solely on the UI never offering the button.
create or replace function mark_transaction_split(
  p_transaction_id uuid,
  p_share_amount numeric,
  p_category_id uuid default null
) returns uuid
language plpgsql
security invoker
as $$
declare
  orig record;
  split_cat_id uuid;
  new_id uuid;
begin
  select * into orig from transactions where id = p_transaction_id and owner_id = auth.uid();
  if not found then
    raise exception 'Transaction not found';
  end if;
  if orig.amount >= 0 then
    raise exception 'Only expenses can be split';
  end if;
  if orig.linked_transaction_id is not null then
    raise exception 'Transaction is already linked — use update_transaction_split instead';
  end if;
  if orig.split_total_amount is not null then
    raise exception 'This transaction is already a split share — it cannot be split again';
  end if;
  if p_share_amount is null or p_share_amount <= 0 or p_share_amount > abs(orig.amount) then
    raise exception 'Share amount must be greater than 0 and no more than the full transaction amount';
  end if;

  select id into split_cat_id from categories where owner_id = orig.owner_id and name = 'Split expense';

  insert into transactions (
    owner_id, account_id, posted_date, merchant, display_name, amount,
    category_id, category_source, source, split_total_amount
  ) values (
    orig.owner_id, null, orig.posted_date, orig.merchant, orig.display_name, -p_share_amount,
    p_category_id, 'manual', 'manual', abs(orig.amount)
  ) returning id into new_id;

  update transactions
  set category_id = split_cat_id,
      category_source = 'manual',
      linked_transaction_id = new_id
  where id = p_transaction_id;

  return new_id;
end;
$$;
