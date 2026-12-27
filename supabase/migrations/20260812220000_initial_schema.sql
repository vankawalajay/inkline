-- Inkline initial schema.
-- Single-user app, but every table is owner-scoped with RLS so the data
-- stays private even if the anon key ever leaks.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- accounts: one row per bank/card/investment account, however it's ingested.
-- ---------------------------------------------------------------------------
create table if not exists accounts (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users(id),
  name          text not null,                 -- "Rewards Visa •1234"
  institution   text,                           -- "Chase"
  type          text not null check (type in ('checking', 'savings', 'credit_card', 'investment')),
  last4         text,
  sync_mode     text not null default 'manual' check (sync_mode in ('auto', 'manual')),
  simplefin_id  text,                           -- SimpleFIN account id, when sync_mode = 'auto'
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- categories: fixed small set + room for custom ones. color_slot maps to the
-- Inkline categorical palette (--cat-1 … --cat-6) in the UI.
-- ---------------------------------------------------------------------------
create table if not exists categories (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users(id),
  name        text not null,
  color_slot  int not null default 1 check (color_slot between 1 and 6),
  is_commitment boolean not null default false, -- true for rent / family remittance-style fixed costs
  created_at  timestamptz not null default now(),
  unique (owner_id, name)
);

-- ---------------------------------------------------------------------------
-- transactions: the unified ledger. `source` records where the row came
-- from so the UI can show "Splitwise · your share" / "Apple Card · manual".
-- ---------------------------------------------------------------------------
create table if not exists transactions (
  id                  uuid primary key default gen_random_uuid(),
  owner_id            uuid not null default auth.uid() references auth.users(id),
  account_id          uuid references accounts(id) on delete set null,
  posted_date         date not null,
  merchant            text not null,
  amount              numeric(12, 2) not null,   -- negative = expense, positive = income
  category_id         uuid references categories(id) on delete set null,
  source               text not null check (source in ('simplefin', 'csv', 'splitwise', 'manual')),
  source_ref          text,                       -- external id (SimpleFIN txn id, Splitwise expense id, ...)
  splitwise_total      numeric(12, 2),             -- full expense amount before your share, when source = 'splitwise'
  note                text,
  created_at          timestamptz not null default now(),
  unique (owner_id, source, source_ref)            -- de-dupe re-imports / re-syncs
);

create index if not exists transactions_owner_date_idx on transactions (owner_id, posted_date desc);

-- ---------------------------------------------------------------------------
-- goals: savings-rate / monthly-investing targets, suggested after enough
-- observed history exists, editable by hand at any time.
-- ---------------------------------------------------------------------------
create table if not exists goals (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null default auth.uid() references auth.users(id),
  kind            text not null check (kind in ('savings_rate', 'monthly_investing', 'custom')),
  label           text not null,
  target_value    numeric(12, 2) not null,
  suggested_value numeric(12, 2),                 -- what the app computed before any manual edit
  updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- family_commitments: one row per month, tracks target vs. what actually
-- went out, so the sustainability strip on the dashboard can be computed
-- straight from the table instead of re-deriving it from transactions.
-- ---------------------------------------------------------------------------
create table if not exists family_commitments (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null default auth.uid() references auth.users(id),
  month           date not null,                  -- first of month, e.g. 2026-08-01
  target_amount   numeric(12, 2) not null,
  funded_amount   numeric(12, 2) not null default 0,
  unique (owner_id, month)
);

-- ---------------------------------------------------------------------------
-- RLS: every table is owner-scoped to the signed-in user.
-- ---------------------------------------------------------------------------
alter table accounts enable row level security;
alter table categories enable row level security;
alter table transactions enable row level security;
alter table goals enable row level security;
alter table family_commitments enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['accounts', 'categories', 'transactions', 'goals', 'family_commitments']
  loop
    execute format('drop policy if exists "owner_all" on %I', t);
    execute format(
      'create policy "owner_all" on %I for all using (owner_id = auth.uid()) with check (owner_id = auth.uid())',
      t
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Seed categories for every existing auth user. This is a migration run via
-- `supabase db push` (a service-role-equivalent connection), not the SQL
-- Editor's superuser session with no JWT — so unlike a manual paste, there's
-- no auth.uid() to rely on. Cross-joining auth.users sidesteps needing a
-- hardcoded UUID entirely, which also keeps this migration replayable on a
-- fresh project without editing it first.
-- ---------------------------------------------------------------------------
insert into categories (owner_id, name, color_slot, is_commitment)
select u.id, v.name, v.color_slot, v.is_commitment
from auth.users u
cross join (
  values
    ('Rent', 1, true),
    ('Family remittance', 6, true),
    ('Groceries', 3, false),
    ('Dining & takeout', 2, false),
    ('Subscriptions', 4, false),
    ('Travel & other', 5, false),
    ('Investing', 1, true),
    ('Income', 3, false)
) as v(name, color_slot, is_commitment)
on conflict (owner_id, name) do nothing;
