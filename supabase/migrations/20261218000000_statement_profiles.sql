-- Remembered statement formats, so an uploaded statement can be matched to
-- its account on its own.
--
-- Each successful import records the file's format signature (its kind
-- plus its column headers, or the PDF layout it was read as) for the
-- account it went into, with the column mapping and sign convention used.
-- The next file with the same signature is matched to that account and
-- set up the same way. The user still confirms or changes the account
-- before anything is saved.

create table if not exists statement_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  signature text not null,
  kind text not null check (kind in ('csv', 'xlsx', 'pdf')),
  mapping jsonb,
  amount_sign text not null default 'as-is' check (amount_sign in ('as-is', 'flip')),
  sheet_name text,
  last_used_at timestamptz not null default now(),
  unique (owner_id, account_id, signature)
);

create index if not exists statement_profiles_owner_signature_idx on statement_profiles (owner_id, signature);

alter table statement_profiles enable row level security;
drop policy if exists "owner_all" on statement_profiles;
create policy "owner_all" on statement_profiles for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
