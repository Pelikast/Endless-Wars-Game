#!/bin/bash
# Runs every command of scripts/moderate.sh against the test database (run.sh calls it after the SQL
# tests, with MODERATE_PSQL set to its psql command line): the same SQL the owner runs on the project.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
moderate() { bash "$here/../../scripts/moderate.sh" --local "$@"; }
sql() { $MODERATE_PSQL -X -A -t -c "$1"; }
fail() { echo "FAILED (moderate.sh): $1" >&2; exit 1; }
# Fails unless the output of the last command ($out) contains the text.
expect() { grep -qF -- "$1" <<<"$out" || fail "$2: no \"$1\" in: $out"; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

map=40000000-0000-0000-0000-0000000000c1
name="Kim's \$\$ isle'); drop table maps; --"
sql "insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000c01', 'kim@example.com')" >/dev/null
# Kim has chosen a name (a new profile is "Player" and the start of its id).
sql "update profiles set name = 'kim' where id = '00000000-0000-0000-0000-000000000c01'" >/dev/null
sql "insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000040' || i)::uuid, 'k' || i || '@x.org' from generate_series(1, 5) i" >/dev/null
sql "insert into maps (id, owner, name, base, width, height, players, data) values ('$map', '00000000-0000-0000-0000-000000000c01', \$n\$$name\$n\$, 'aw2', 5, 5, 2, '{}')" >/dev/null
sql "insert into reports (map_id, user_id, reason) select '$map', ('00000000-0000-0000-0000-00000000040' || i)::uuid, 'offensive name' from generate_series(1, 5) i" >/dev/null
problem=$(sql "select submit_problem_report('00000000-0000-0000-0000-000000000c01', '0.9.2', 'stuck on day 4', '{\"app\":\"0.9.2\",\"errors\":[],\"game\":{\"log\":[1,2]}}')")

out=$(moderate reports)
expect "$map" 'reports lists the map'
expect 'offensive name' 'reports shows the reasons'
out=$(moderate show "$map")
expect 'hidden       yes' 'show: five reports hid it'
expect ', open: offensive name' 'show: the reports'
out=$(moderate restore "$map")
expect 'visible' 'restore'
[ "$(sql "select hidden from maps where id = '$map'")" = f ] || fail 'restore: still hidden'
out=$(moderate hide "$map")
expect 'hidden' 'hide'
[ "$(sql "select hidden from maps where id = '$map'")" = t ] || fail 'hide: still visible'
out=$(moderate player KIM)
expect "$map" 'player: their map, any case'
out=$(moderate player '00000000-0000-0000-0000-000000000401')
expect 'offensive name (handled)' 'player: the reports they sent, by id'
out=$(moderate player "x'); drop table maps; --")
expect '(nothing)' 'player: a name is data, never SQL'

# Ids are checked; a wrong name removes nothing; the exact name, quotes and all, removes the map.
if moderate show "$map'; drop table maps; --" 2>/dev/null; then fail 'show: a bad id is refused'; fi
if moderate remove "$map" <<<"Kim" >/dev/null 2>&1; then fail 'remove: a wrong name is refused'; fi
if moderate remove "$map" </dev/null >/dev/null 2>&1; then fail 'remove: no answer cancels'; fi
[ "$(sql "select count(*) from maps where id = '$map'")" = 1 ] || fail 'remove: the map was removed without its name'
out=$(moderate remove "$map" <<<"$name")
expect "$map" 'remove'
[ "$(sql "select count(*) from maps where id = '$map'")" = 0 ] || fail 'remove: the map is still there'
if moderate show "$map" 2>/dev/null; then fail 'show: an unknown map is an error'; fi

out=$(moderate problems 5)
expect 'stuck on day 4' 'problems lists the latest'
out=$(cd "$tmp" && moderate problem "$problem")
expect 'message: stuck on day 4' 'problem prints the report'
[ "$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).game.log.length)' "$tmp/problem-$problem.json")" = 2 ] ||
  fail 'problem: the document is written to problem-<id>.json'
if moderate problem 999999 "$tmp/none.json" 2>/dev/null; then fail 'problem: an unknown report is an error'; fi

# Texts players write never reach the terminal as escape sequences (a clear screen, a hidden line).
esc_map=40000000-0000-0000-0000-0000000000c2
sql "insert into maps (id, owner, name, base, width, height, players, data) values ('$esc_map', '00000000-0000-0000-0000-000000000c01', 'Nice'||chr(27)||'[2J'||chr(8238)||'map', 'aw2', 5, 5, 2, '{}')" >/dev/null
sql "insert into reports (map_id, user_id, reason) values ('$esc_map', '00000000-0000-0000-0000-000000000401', 'see'||chr(27)||']52;c;cm0gLXJmIH4=' || chr(7))" >/dev/null
escaped=$(sql "select submit_problem_report('00000000-0000-0000-0000-000000000401', null, 'line one'||chr(10)||'line'||chr(27)||'[8mtwo', '{}')")
for out in "$(moderate reports)" "$(moderate show "$esc_map")" "$(cd "$tmp" && moderate problem "$escaped")"; do
  if grep -q $'\x1b\|\x07\|\u202e' <<<"$out"; then fail "a control character reached the terminal: $out"; fi
done
out=$(moderate show "$esc_map")
expect 'Nice\u001b[2J\u202emap' 'show: control characters printed as escapes'
out=$(cd "$tmp" && moderate problem "$escaped")
expect $'line one\nline\\u001b[8mtwo' 'problem: the message keeps its lines, not its escapes'
if moderate problems "1; drop table maps" 2>/dev/null; then fail 'problems: a bad count is refused'; fi
[ "$(sql "select count(*) > 0 from maps")" = t ] || fail 'the maps are all still there'
