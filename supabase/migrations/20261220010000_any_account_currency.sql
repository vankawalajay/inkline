-- Accounts could only be in USD or INR. Any currency works now: its balance is
-- still converted to USD by /api/sync/fx-rates, using the 'USD/<currency>' pair.
alter table accounts drop constraint if exists accounts_currency_check;
alter table accounts add constraint accounts_currency_check check (currency ~ '^[A-Z]{3}$');
