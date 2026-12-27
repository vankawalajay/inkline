-- Who may use what, spelled out. These tables used to rely on Supabase handing
-- every new table to the API roles by default; new projects don't do that any
-- more, and an install without these grants fails with "permission denied".
--
-- Row-level security still decides which rows a signed-in user sees. Someone
-- who isn't signed in (anon) gets nothing: no screen needs data before login.
grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;

alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke all on functions from anon;

-- Server only. See 20260829000000 for the first two.
revoke execute on function seed_default_categories(uuid) from public, anon, authenticated;
revoke execute on function handle_new_user_categories() from public, anon, authenticated;
revoke execute on function latest_migration() from public, anon, authenticated;
revoke all on table app_owner from anon, authenticated;
