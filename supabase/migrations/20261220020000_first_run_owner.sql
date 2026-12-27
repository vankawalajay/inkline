-- Who owns this install. The first-run screen (/setup) creates one account and
-- records it here; while this is empty the screen is open, and once it's filled
-- it's closed for good. The single-row primary key means two people finishing
-- setup at the same moment can't both become the owner.
create table if not exists app_owner (
  only_row boolean primary key default true check (only_row),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- No policies on purpose: only the server (service role) reads or writes it.
alter table app_owner enable row level security;

-- An install that already has people on it is already set up.
insert into app_owner (owner_id)
select id from auth.users
where coalesce(raw_app_meta_data ->> 'is_demo', 'false') <> 'true'
order by created_at
limit 1
on conflict do nothing;

-- Lets /api/health say which database changes have been applied, which catches
-- "the app was updated but the database wasn't".
create or replace function latest_migration() returns text
language sql
stable
security definer
set search_path = ''
as $$
  select max(version) from supabase_migrations.schema_migrations;
$$;
