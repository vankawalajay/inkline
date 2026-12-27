-- Expands account types beyond the original 4. "investment" is renamed to
-- "brokerage" (after-tax voluntary investing, as distinct from the new
-- tax-advantaged types) and 4 new investment-like types are added: hsa,
-- 401k, roth_ira, ira. Which types get "full investment treatment" (net
-- worth's invested bucket, the Investments tab, cash-flow exclusion) is
-- centralized in src/lib/account-types.ts's INVESTMENT_ACCOUNT_TYPES, not
-- hardcoded per-type here — this migration only widens what's a valid
-- value.
-- Drop first — the old constraint doesn't allow 'brokerage' yet, so the
-- rename below would fail against it if run in the other order.
alter table accounts drop constraint accounts_type_check;

update accounts set type = 'brokerage' where type = 'investment';

alter table accounts add constraint accounts_type_check
  check (type in ('checking', 'savings', 'credit_card', 'brokerage', 'hsa', '401k', 'roth_ira', 'ira'));
