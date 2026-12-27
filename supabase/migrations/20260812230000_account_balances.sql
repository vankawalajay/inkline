-- Account balances, populated by the SimpleFIN sync. Manually-imported
-- accounts (Apple Card/Savings) just leave these null — the Overview page
-- treats null as "no balance data" rather than zero.
alter table accounts
  add column if not exists balance numeric(12, 2),
  add column if not exists balance_updated_at timestamptz;
