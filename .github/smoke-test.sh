#!/usr/bin/env bash
# Starts a fresh Inkline from an image and checks that it works:
#   .github/smoke-test.sh inkline:dev
# Runs next to a real install without touching it: own name, port, folder and data.
set -euo pipefail

IMAGE=${1:?Usage: smoke-test.sh <image>}
REPO=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
export INKLINE_IMAGE=$IMAGE INKLINE_PORT=${SMOKE_PORT:-3899} INKLINE_BIND=127.0.0.1
BASE=http://localhost:$INKLINE_PORT

cp "$REPO/docker-compose.yml" "$WORK/"
mkdir "$WORK/backups"
cd "$WORK"
compose() { docker compose -p inkline-smoke "$@"; }
sql() { compose exec -T db psql -U postgres -d inkline -tAc "$1" | tr -d '\r'; }
fail() { echo "FAIL: $*" >&2; exit 1; }
finish() {
  status=$?
  [ "$status" = 0 ] || compose logs --tail 40 || true
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  # The backups belong to the container's user, so this can fail on Linux.
  cd / && rm -rf "$WORK" 2>/dev/null || true
  exit "$status"
}
trap finish EXIT

# Applies every database change to an empty database on the way up.
compose up -d --quiet-pull
for _ in $(seq 90); do
  [ "$(curl -s "$BASE/api/health" || true)" = '{"ok":true}' ] && break
  sleep 2
done
[ "$(curl -s "$BASE/api/health")" = '{"ok":true}' ] || fail "Inkline didn't become healthy"
echo "ok: started, database built from nothing"

expected=$(find "$REPO/supabase/migrations" -name '*.sql' | wc -l | tr -d ' ')
applied=$(sql "select count(*) from supabase_migrations.schema_migrations")
[ "$applied" = "$expected" ] || fail "$applied of $expected database changes applied"
echo "ok: all $expected database changes applied"

open_tables=$(sql "select string_agg(relname, ', ') from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity")
[ -z "$open_tables" ] || fail "tables without row-level security: $open_tables"
leaky_views=$(sql "select string_agg(relname, ', ') from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v' and not coalesce('security_invoker=true' = any(reloptions) or 'security_invoker=on' = any(reloptions), false)")
[ -z "$leaky_views" ] || fail "views that skip row-level security: $leaky_views"
anon=$(sql "select string_agg(distinct table_name, ', ') from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'PUBLIC')")
[ -z "$anon" ] || fail "readable without signing in: $anon"
definers=$(sql "select string_agg(proname, ', ') from pg_proc where pronamespace = 'public'::regnamespace and prosecdef and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute'))")
[ -z "$definers" ] || fail "functions that skip row-level security and can be called from the browser: $definers"
no_step=$(sql "select string_agg(distinct p.tablename, ', ') from pg_policies p where p.schemaname = 'public' and not exists (select 1 from pg_policies s where s.schemaname = 'public' and s.tablename = p.tablename and s.policyname = 'second_step' and s.permissive = 'RESTRICTIVE')")
[ -z "$no_step" ] || fail "tables that skip two-step login: $no_step"
echo "ok: database rules"

# Every endpoint except health must turn away someone who isn't signed in.
count=0
while read -r file; do
  path=${file#"$REPO/src/app"}
  path=${path%/route.ts}
  [ "$path" = /api/health ] && continue
  for method in GET POST; do
    for auth in "X-None: 1" "Authorization: Bearer wrong"; do
      answer=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -X "$method" -H "$auth" "$BASE$path")
      case "$answer" in
        "307 "*/login | "401 "*) ;;
        *) fail "$method $path answered \"$answer\" without signing in" ;;
      esac
    done
  done
  count=$((count + 1))
done < <(find "$REPO/src/app" -name route.ts)
[ "$count" -gt 0 ] || fail "found no endpoints to check"
echo "ok: $count endpoints need signing in"

compose exec -T worker inkline backup >/dev/null
[ -n "$(compose exec -T worker inkline backups | grep MB)" ] || fail "no backup was saved"
echo "ok: backup"
echo "All good."
