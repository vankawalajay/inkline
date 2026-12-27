-- Per-user API credentials for the integrations this app calls (SimpleFIN,
-- Splitwise, Anthropic). Each person running their own instance brings their
-- own keys — one row per (owner_id, provider) rather than fixed columns so a
-- future 4th integration is an insert, not a migration. ciphertext is
-- AES-256-GCM produced by src/lib/crypto.ts using CREDENTIAL_ENCRYPTION_KEY,
-- a Vercel-only env var that never enters this database — RLS alone would
-- still let a user read their own row's ciphertext, so app-level encryption
-- is what keeps it opaque even at the Postgres layer.
create type credential_provider as enum ('simplefin', 'splitwise', 'anthropic');

create table if not exists user_credentials (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  provider credential_provider not null,
  ciphertext text not null,
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, provider)
);

alter table user_credentials enable row level security;
drop policy if exists "owner_all" on user_credentials;
create policy "owner_all" on user_credentials for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- cron_runs.job was a bare primary key even though the table also carries
-- owner_id — harmless with one user, but with more than one it means every
-- user's cron run stomps the same global "last synced" row instead of each
-- user seeing their own. Widen the key to (owner_id, job).
alter table cron_runs drop constraint cron_runs_pkey;
alter table cron_runs add primary key (owner_id, job);
