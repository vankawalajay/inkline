-- Two-step login, enforced where the data is. Someone who turned it on and has
-- only entered their password gets no rows from any table, however they ask.
-- Accounts without it aren't affected.

-- Not reachable from the browser: the API only serves the public schema.
create schema if not exists private;
grant usage on schema private to authenticated;

-- Scheduled syncs sign in as the user from the server, with nobody there to
-- type a code. The server lists those sessions here; nobody else can.
create table scheduled_sessions (
  session_id uuid primary key,
  created_at timestamptz not null default now()
);
alter table scheduled_sessions enable row level security;
revoke all on table scheduled_sessions from anon, authenticated;

create or replace function private.second_step_done() returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with token as (select nullif(current_setting('request.jwt.claims', true), '')::jsonb as claims)
  select coalesce(claims ->> 'aal' = 'aal2', false)
    or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
    or exists (select 1 from public.scheduled_sessions s where s.session_id::text = claims ->> 'session_id')
  from token;
$$;
revoke execute on function private.second_step_done() from public;
grant execute on function private.second_step_done() to authenticated;

-- Lets the app send someone back to the code screen instead of showing empty pages.
create or replace function needs_second_step() returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select not (select private.second_step_done());
$$;
revoke execute on function needs_second_step() from public, anon;
grant execute on function needs_second_step() to authenticated;

-- Restrictive: applies on top of each table's own rule. A new table needs this too.
do $$
declare
  t text;
begin
  for t in select distinct tablename from pg_policies where schemaname = 'public' loop
    execute format(
      'create policy "second_step" on public.%I as restrictive for all to authenticated using ((select private.second_step_done())) with check ((select private.second_step_done()))',
      t
    );
  end loop;
end $$;
