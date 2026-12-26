#!/bin/sh
# Loads the migrations into a throw-away PostgreSQL (16+) and runs the test files, in order, on it.
# Usage: sh supabase/tests/run.sh   (needs initdb/postgres on the machine; run as root it uses the postgres user)
set -e
here=$(cd "$(dirname "$0")" && pwd)
bin=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1)
[ -n "$bin" ] && PATH="$bin:$PATH"
dir=$(mktemp -d)
as() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/sh -c "PATH=$PATH; $*"; else sh -c "$*"; fi; }
[ "$(id -u)" = 0 ] && chown postgres "$dir"
as "initdb -D $dir/db -U postgres >/dev/null 2>&1 && pg_ctl -D $dir/db -o '-k $dir -p 54329 -c listen_addresses=' -l $dir/log start -w >/dev/null"
trap 'as "pg_ctl -D $dir/db stop -m immediate >/dev/null"; rm -rf "$dir"' EXIT
psql="psql -h $dir -p 54329 -U postgres -v ON_ERROR_STOP=1 -q"
$psql -f "$here/stub-auth.sql"
for f in "$here"/../migrations/*.sql; do $psql -f "$f"; done
for t in tests.sql account-deletion.sql moderation.sql problem-reports.sql matches.sql devices.sql push.sql kept-scores.sql daily.sql bug-fixes.sql; do $psql -o /dev/null -f "$here/$t"; done
MODERATE_PSQL="$psql" bash "$here/moderate.sh"
(cd "$here/../.." && MATCH_PSQL="$psql" npx vite-node supabase/tests/match-play.ts)
(cd "$here/../.." && MATCH_PSQL="$psql" npx vite-node supabase/tests/runs-play.ts)
echo "supabase: all SQL tests passed"
