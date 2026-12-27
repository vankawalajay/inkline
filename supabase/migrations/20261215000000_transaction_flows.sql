-- "Counts as": one value per transaction that says how it affects totals,
-- separate from its category (which only says what it was). Replaces four
-- overlapping mechanisms — the is_transfer flag, the transfer-kind
-- bookkeeping categories (Transfers, Splitwise covered, Settle-up, Loan,
-- Reimbursement, Split expense), the Investing category, and "anything on
-- an investment account" — that could each disagree with the others.
--
-- This migration is additive only: it adds the columns and the two
-- functions that fill them (pair_transfers, classify_flows). Nothing in the
-- app reads them yet, so running it changes no totals. A follow-up
-- migration switches the app over once the dry-run diff has been reviewed.
--
--   spend                money out that counts as spending (incl. your share of a split)
--   refund               money back that reduces spending in its category
--   income               money in that counts as income
--   covered              a full card charge superseded by your share row (Splitwise / manual split)
--   card_payment         paying off a credit card — the purchases already counted
--   transfer             between your own accounts
--   invest_in            cash moved into investment accounts (counts toward Invested)
--   invest_out           cash withdrawn from investment accounts
--   investment_internal  activity inside an investment account (buys, sells, dividends, fees)
--   settle_up            settling a Splitwise balance
--   lent                 money fronted for someone that you're owed back
--   repaid               someone paying you back

alter table transactions
  add column if not exists flow text
    check (flow in ('spend', 'refund', 'income', 'covered', 'card_payment', 'transfer', 'invest_in', 'invest_out',
                    'investment_internal', 'settle_up', 'lent', 'repaid')),
  add column if not exists flow_source text not null default 'auto' check (flow_source in ('auto', 'manual')),
  add column if not exists flow_reason text,
  add column if not exists transfer_partner_id uuid references transactions(id) on delete set null,
  add column if not exists flow_review boolean not null default false;

create index if not exists transactions_flow_idx on transactions (owner_id, flow);
create index if not exists transactions_transfer_partner_idx on transactions (transfer_partner_id);

-- What a description suggests about money movement. Order matters:
-- person-to-person and in-account activity are checked first so "Zelle
-- payment from…" or "Buy Shares of Vanguard…" never read as a card payment
-- or a brokerage transfer.
create or replace function transfer_text_hint(p_text text) returns text
language sql
immutable
as $$
  select case
    when p_text ~* '\y(zelle|venmo|paypal|splitwise)\y|cash\s*app|apple\s*cash' then 'p2p'
    when p_text ~* 'dividend|reinvest|buy\s+shares|stock\s+lending|\ysale\y|\yinterest\y|capital\s+gain|administrative\s+fee|service\s+charge'
      then 'internal'
    when p_text ~* 'robinhood|fidelity|schwab|vanguard|raymond\s+james|natl\s+fin\s+svc|e\*?trade|wealthfront|betterment|transamerica|acorns|webull|merrill'
      then 'brokerage'
    when p_text ~* '\ycontribution\y|periodic\s+investment|payroll\s+deduction|\yemployer\y' then 'contribution'
    when p_text ~* '\ypayment\y|\ypmt\y|autopay|auto\s+pay|thank\s+you|credit\s+card|\ycrd\y|card\s*services|cardmember|epay|bill\s*pay|internet\s+transfer\s+from'
      then 'card_payment'
    when p_text ~* '\ytransfer\y|\ytrnsfr\y|\yxfer\y|\ysavings\y|\ychecking\y|des:transfer' then 'transfer'
    else null
  end;
$$;

-- A bank-side "payment" only means a card payment when it names a card —
-- "COUNTY PMT" (a local tax bill) and other generic payments stay spending.
create or replace function is_card_payment_text(p_text text) returns boolean
language sql
immutable
as $$
  select coalesce(p_text ~* 'credit\s*card|\ycrd\y|card\s*services|cardmember|american\s+express|\yamex\y|chase\s+credit|citi\s*card|\ydiscover\y|capital\s+one|apple\s*card|applecard|sapphire|card\s+payment|\yepay\y|autopay', false);
$$;

create or replace function account_flow_class(p_type text) returns text
language sql
immutable
as $$
  select case
    when p_type in ('checking', 'savings') then 'bank'
    when p_type = 'credit_card' then 'card'
    when p_type in ('brokerage', 'hsa', '401k', 'roth_ira', 'ira') then 'inv'
    else null
  end;
$$;

-- Every plausible (money out, money in) pairing among rows not yet paired.
create or replace function transfer_pair_candidates()
returns table (out_id uuid, in_id uuid, gap integer)
language sql
stable
security invoker
as $$
  with legs as (
    select
      t.id,
      t.account_id,
      t.amount,
      t.posted_date,
      account_flow_class(a.type) as cls,
      transfer_text_hint(t.merchant || ' ' || coalesce(t.display_name, '') || ' ' || coalesce(t.note, '')) as hint
    from transactions t
    join accounts a on a.id = t.account_id
    where t.owner_id = auth.uid()
      and t.transfer_partner_id is null
      and t.amount <> 0
      and t.source <> 'splitwise'
      and t.split_total_amount is null
      and t.linked_transaction_id is null
      and not (t.flow_source = 'manual' and t.flow not in ('transfer', 'card_payment', 'invest_in', 'invest_out'))
      and not exists (
        select 1 from splitwise_match_suggestions m
        where m.transaction_id = t.id and m.status = 'confirmed'
      )
  )
  select
    o.id as out_id,
    i.id as in_id,
    abs(o.posted_date - i.posted_date) as gap
  from legs o
  join legs i
    on i.amount = -o.amount
   and o.amount < 0
   and i.account_id <> o.account_id
   and abs(o.posted_date - i.posted_date) <= case when o.hint is not null and i.hint is not null then 6 else 4 end
  where o.cls is not null
    and i.cls is not null
    and o.cls <> 'card'
    and coalesce(o.hint, '') not in ('p2p', 'internal')
    and coalesce(i.hint, '') not in ('p2p', 'internal')
    and (o.hint is not null or i.hint is not null)
    and not (o.cls = 'inv' and coalesce(o.hint, '') not in ('transfer', 'brokerage', 'contribution'));
$$;

-- ---------------------------------------------------------------------------
-- pair_transfers(): links the two legs of a move between your own accounts
-- (both rows point at each other through transfer_partner_id). Stricter
-- than the old mark_transfers(), which paired ANY equal-and-opposite
-- amounts 3 days apart — that hid real purchases (a dinner paired with a
-- friend's Zelle for the same amount, a stock buy paired with an unrelated
-- deposit). A pair now needs:
--   * at least one leg whose description looks like money movement, and
--     neither leg person-to-person or in-account investment activity;
--   * money leaving a credit card is a purchase, never a transfer leg;
--   * money leaving an investment account only when it says so;
--   * an unambiguous best match: each leg's closest candidate is the
--     other, with no tie. Anything else is flagged for review instead of
--     guessed.
-- Rows you set by hand to something other than a transfer-type flow are
-- never paired, which is also how "Not a transfer" sticks.
-- ---------------------------------------------------------------------------
create or replace function pair_transfers() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
begin
  -- Drop links that are no longer valid: partner deleted or unlinked, or
  -- either side hand-set to a non-transfer flow.
  update transactions t
  set transfer_partner_id = null
  where t.owner_id = auth.uid()
    and t.transfer_partner_id is not null
    and (
      (t.flow_source = 'manual' and t.flow not in ('transfer', 'card_payment', 'invest_in', 'invest_out'))
      or not exists (
        select 1 from transactions p
        where p.id = t.transfer_partner_id
          and p.transfer_partner_id = t.id
          and not (p.flow_source = 'manual' and p.flow not in ('transfer', 'card_payment', 'invest_in', 'invest_out'))
      )
    );

  with ranked as (
    select
      c.*,
      rank() over (partition by out_id order by gap) as out_rank,
      count(*) over (partition by out_id, gap) as out_ties,
      rank() over (partition by in_id order by gap) as in_rank,
      count(*) over (partition by in_id, gap) as in_ties
    from transfer_pair_candidates() c
  ),
  accepted as (
    select out_id, in_id
    from ranked
    where out_rank = 1 and out_ties = 1 and in_rank = 1 and in_ties = 1
  )
  update transactions t
  set transfer_partner_id = case when t.id = a.out_id then a.in_id else a.out_id end
  from accepted a
  where t.id in (a.out_id, a.in_id);

  -- Anything still a candidate after linking had no unambiguous match.
  with leftover as (
    select out_id as id from transfer_pair_candidates()
    union
    select in_id from transfer_pair_candidates()
  )
  update transactions t
  set flow_review = (t.flow_source = 'auto' and t.id in (select id from leftover))
  where t.owner_id = auth.uid()
    and (t.flow_review or t.id in (select id from leftover));

  select count(*) into affected from transactions where owner_id = auth.uid() and transfer_partner_id is not null;
  return affected;
end;
$$;

-- ---------------------------------------------------------------------------
-- classify_flows(): decides "counts as" for every row not set by hand.
-- Strongest evidence first: links the app itself made (split / Splitwise
-- matches / transfer pairs), then the account type, then the legacy
-- bookkeeping categories, then the description, then the sign.
-- Description rules only apply when the row has no real spending category,
-- so a purchase you categorized is never reinterpreted from its text.
-- ---------------------------------------------------------------------------
create or replace function classify_flows() returns integer
language plpgsql
security invoker
as $$
declare
  affected integer := 0;
begin
  with base as (
    select
      t.id,
      t.amount,
      t.source,
      t.merchant,
      t.flow as old_flow,
      t.flow_reason as old_reason,
      account_flow_class(a.type) as cls,
      c.name as cname,
      c.kind as ckind,
      (c.id is null or c.kind in ('transfer', 'investment')) as uncategorized,
      transfer_text_hint(t.merchant || ' ' || coalesce(t.display_name, '') || ' ' || coalesce(t.note, '')) as hint,
      account_flow_class(pa.type) as pcls,
      (p.id is not null) as paired,
      (t.linked_transaction_id is not null) as superseded,
      lt.source as superseded_by_source,
      exists (
        select 1 from splitwise_match_suggestions m
        where m.transaction_id = t.id and m.status = 'confirmed' and m.match_type = 'payment'
      ) as sw_payment,
      exists (
        select 1 from splitwise_match_suggestions m
        where m.transaction_id = t.id and m.status = 'confirmed' and m.match_type = 'expense'
      ) as sw_expense
    from transactions t
    left join accounts a on a.id = t.account_id
    left join categories c on c.id = t.category_id
    left join transactions p on p.id = t.transfer_partner_id
    left join accounts pa on pa.id = p.account_id
    left join transactions lt on lt.id = t.linked_transaction_id
    where t.owner_id = auth.uid()
      and t.flow_source = 'auto'
  ),
  decided as (
    select
      id,
      old_flow,
      old_reason,
      case
        when superseded then 'covered'
        when sw_payment then 'settle_up'
        when sw_expense then case when amount < 0 then 'lent' else 'repaid' end
        when paired then case
          when cls = 'bank' and pcls = 'card' then 'card_payment'
          when cls = 'card' and pcls = 'bank' then 'card_payment'
          when cls = 'bank' and pcls = 'inv' then case when amount < 0 then 'invest_in' else 'invest_out' end
          else 'transfer'
        end
        when source = 'splitwise' then case
          when merchant ~* 'settle\s+all\s+balances' then 'settle_up'
          when amount > 0 then 'refund'
          else 'spend'
        end
        when cls = 'inv' then case
          when amount > 0 and hint in ('brokerage', 'contribution', 'transfer') then 'invest_in'
          when amount < 0 and hint = 'transfer' then 'invest_out'
          else 'investment_internal'
        end
        when cname = 'Settle-up' then 'settle_up'
        when cname in ('Loan', 'Reimbursement') then case when amount < 0 then 'lent' else 'repaid' end
        when cname in ('Splitwise covered', 'Split expense') then 'covered'
        when amount > 0 and merchant ~* '\ysplitwise\y' then 'repaid'
        when uncategorized and cls = 'card' and amount > 0 and hint in ('card_payment', 'transfer') then 'card_payment'
        when uncategorized and cls = 'bank' and amount < 0 and hint = 'card_payment' and is_card_payment_text(merchant) then 'card_payment'
        when uncategorized and cls = 'bank' and amount < 0 and hint in ('brokerage', 'contribution') then 'invest_in'
        when uncategorized and cls = 'bank' and amount > 0 and hint = 'brokerage' then 'invest_out'
        when uncategorized and cls = 'bank' and hint = 'transfer' then 'transfer'
        when cname = 'Transfers' then 'transfer'
        when cname = 'Investing' then case when amount < 0 then 'invest_in' else 'invest_out' end
        when ckind = 'income' and amount > 0 then 'income'
        when amount > 0 and (cls = 'card' or ckind = 'expense') then 'refund'
        when amount > 0 then 'income'
        else 'spend'
      end as flow,
      case
        when superseded then case when superseded_by_source = 'splitwise' then 'splitwise' else 'split' end
        when sw_payment or sw_expense then 'splitwise'
        when paired then 'pair'
        when source = 'splitwise' then 'splitwise'
        when cls = 'inv' then 'account'
        when cname in ('Settle-up', 'Loan', 'Reimbursement', 'Splitwise covered', 'Split expense') then 'category'
        when amount > 0 and merchant ~* '\ysplitwise\y' then 'text'
        when uncategorized and cls in ('card', 'bank') and (
          (cls = 'card' and amount > 0 and hint in ('card_payment', 'transfer'))
          or (cls = 'bank' and amount < 0 and hint = 'card_payment' and is_card_payment_text(merchant))
          or (cls = 'bank' and amount < 0 and hint in ('brokerage', 'contribution'))
          or (cls = 'bank' and amount > 0 and hint = 'brokerage')
          or (cls = 'bank' and hint = 'transfer')
        ) then 'text'
        when cname in ('Transfers', 'Investing') or (ckind = 'income' and amount > 0) then 'category'
        else 'default'
      end as reason
    from base
  ),
  updated as (
    update transactions t
    set flow = d.flow, flow_reason = d.reason
    from decided d
    where t.id = d.id
      and (d.old_flow is distinct from d.flow or d.old_reason is distinct from d.reason)
    returning t.id
  )
  select count(*) into affected from updated;

  update transactions set flow_reason = 'manual' where owner_id = auth.uid() and flow_source = 'manual' and flow_reason is distinct from 'manual';

  return affected;
end;
$$;

-- The one call sites make: pair first (pairs feed classification).
create or replace function refresh_transaction_flows() returns integer
language plpgsql
security invoker
as $$
begin
  perform pair_transfers();
  return classify_flows();
end;
$$;
