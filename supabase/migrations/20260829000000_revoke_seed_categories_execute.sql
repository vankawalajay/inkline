-- seed_default_categories(p_owner_id uuid) is security definer (runs with
-- the elevated privileges of the function owner, bypassing RLS) so the
-- on-signup trigger can seed a brand-new user's categories before any
-- session exists for them. Every function created in the public schema is
-- automatically callable via PostgREST's RPC endpoint
-- (POST /rest/v1/rpc/seed_default_categories) by any authenticated user
-- unless execute is explicitly revoked — this migration was pushed without
-- that revoke, meaning any signed-in user could call it with an arbitrary
-- p_owner_id and insert this fixed category set into a different account.
-- In practice this is a low-severity gap (on conflict do nothing means it
-- can only add rows, never overwrite or read anything), but it's a real
-- unauthorized cross-account write and the wrong pattern to leave standing.
--
-- The trigger (handle_new_user_categories) keeps working after this: a
-- function's owner always retains execute on it regardless of grants to
-- other roles, and the trigger itself runs as its own security definer
-- context, not as the invoking client.
revoke execute on function seed_default_categories(uuid) from public, anon, authenticated;
revoke execute on function handle_new_user_categories() from public, anon, authenticated;
