#!/bin/bash
# Moderation of the online space by the project's owner (supabase/README.md, "Modération"): reports
# on maps, hide / restore / remove a map, a player's maps and reports, the problem reports players
# sent. Runs the `moderation.*` SQL functions (migrations 20261203140000 and 20261203150000) through
# the Supabase management API, like scripts/deploy-functions.sh: needs SUPABASE_ACCESS_TOKEN in the
# environment (never in the repository), curl and node.
#
# Usage: bash scripts/moderate.sh [--local] <command> [argument]
#   reports                  maps with open reports (most reported first), then the hidden ones
#   show <map id>            one map, and each report on it
#   hide <map id>            hides a map (its author still sees it); closes its reports
#   restore <map id>         shows a map again; its reports count as handled and no longer hide it
#   remove <map id>          removes a map that breaks the rules (asks to type its name)
#   player <name or id>      a player's maps and the reports they sent
#   problems [count]         the latest problem reports (30 by default)
#   problem <id> [file]      one problem report: its document goes to a file (problem-<id>.json)
# --local: runs the SQL with $MODERATE_PSQL (a psql command line) instead, for the tests.
set -euo pipefail
project=zzaqfkwehwphuzzwtbhy
use_local=0
if [ "${1:-}" = --local ]; then use_local=1; shift; fi

usage() {
  sed -n 's/^# \{0,1\}//; 8,17p' "$0" >&2
  exit 2
}

# One SQL query (a select), its rows printed as a JSON array.
query() {
  if [ $use_local -eq 1 ]; then
    ${MODERATE_PSQL:?MODERATE_PSQL is not set} -X -A -t -c "select coalesce(json_agg(r), '[]'::json) from ($1) r"
  else
    : "${SUPABASE_ACCESS_TOKEN:?SUPABASE_ACCESS_TOKEN is not set}"
    node -e 'process.stdout.write(JSON.stringify({ query: process.argv[1] }))' "$1" |
      curl -sS -X POST "https://api.supabase.com/v1/projects/$project/database/query" \
        -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H 'Content-Type: application/json' --data-binary @-
  fi
}

# JavaScript that reads the rows on stdin into `rows`: an answer that is not rows is the database's
# error, printed (psql has printed its own already, leaving nothing here), and the script fails.
read_rows='
  const text = require("fs").readFileSync(0, "utf8");
  let rows;
  try { rows = JSON.parse(text); } catch { rows = text; }
  if (!Array.isArray(rows)) {
    if (text.trim()) console.error("error:", rows?.message ?? text.trim());
    process.exit(1);
  }
  // Players write the names, descriptions, reasons and messages printed here: their control
  // characters (terminal escape sequences) and direction overrides are shown as \u escapes, never
  // sent to the terminal, so a text cannot hide itself, rewrite the screen or reach the clipboard.
  const plain = (s, keep = "") =>
    s.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) =>
      keep.includes(c) ? c : "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
'

# Prints the rows read on stdin as a table (the last column whole, the others cut at 40 characters).
table() {
  node -e "$read_rows"'
    if (!rows.length) { console.log("(nothing)"); process.exit(0); }
    const cols = Object.keys(rows[0]);
    const cell = (v) => plain((v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)).replace(/\s+/g, " "));
    const cut = (s, last) => (last || s.length <= 40 ? s : s.slice(0, 39) + "…");
    const width = cols.map((c, i) => Math.max(c.length, ...rows.map((r) => cut(cell(r[c]), i === cols.length - 1).length)));
    const line = (values) => values.map((v, i) => (i === cols.length - 1 ? v : v.padEnd(width[i]))).join("  ").trimEnd();
    console.log(line(cols));
    console.log(line(width.map((w) => "-".repeat(w))));
    for (const r of rows) console.log(line(cols.map((c, i) => cut(cell(r[c]), i === cols.length - 1))));
  '
}

# Values put in SQL: checked by pattern, or (free text) sent as hexadecimal, so nothing typed is ever read
# as SQL. Always assigned to a variable first (`id=$(uuid "$1")`): set -e stops the script there on a bad
# value, which it would not do inside a longer command.
uuid() {
  [[ ${1:-} =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]] || { echo "not a map id: ${1:-}" >&2; exit 2; }
  printf "'%s'::uuid" "$1"
}
count() {
  [[ ${1:-} =~ ^[0-9]{1,9}$ ]] || { echo "not a number: ${1:-}" >&2; exit 2; }
  printf '%s' "$1"
}
text() {
  printf "convert_from(decode('%s', 'hex'), 'UTF8')" "$(printf '%s' "$1" | od -An -v -tx1 | tr -d ' \n')"
}

when="'YYYY-MM-DD HH24:MI'"
command=${1:-}
[ $# -gt 0 ] && shift
case "$command" in
  reports)
    query "select map_id as id, name, author, open_reports as open, all_reports as total, case when hidden then 'yes' else '' end as hidden, reasons
      from moderation.reports()" | table ;;
  show)
    id=$(uuid "${1:-}")
    query "select field, value from moderation.map($id)" | table ;;
  hide | restore)
    id=$(uuid "${1:-}")
    query "select map_id as id, name, case when hidden then 'hidden' else 'visible' end as now, reports_closed from moderation.$command($id)" | table ;;
  remove)
    id=$(uuid "${1:-}")
    query "select field, value from moderation.map($id)" | table
    echo
    IFS= read -r -p "To remove this map for good, type its name exactly (anything else cancels): " typed || typed=''
    [ -n "$typed" ] || { echo "cancelled: nothing removed"; exit 1; }
    typed=$(text "$typed")
    query "select removed as id, name from moderation.remove($id, $typed)" | table ;;
  player)
    [ -n "${1:-}" ] || usage
    who=$(text "$1")
    query "select player, kind, map, detail, to_char(at, $when) as at, map_id, player_id from moderation.player($who)" | table ;;
  problems)
    n=$(count "${1:-30}")
    query "select id, to_char(sent, $when) as sent, sender, app, errors, case when game then 'yes' else '' end as game, kib, message
      from moderation.problems($n)" | table ;;
  problem)
    id=$(count "${1:-}")
    file=${2:-problem-$id.json}
    # The document goes to the file whole; the rest is printed.
    query "select id, to_char(sent, $when) as sent, sender, message, document from moderation.problem($id)" | node -e "$read_rows"'
      const { document, ...report } = rows[0];
      for (const [k, v] of Object.entries(report)) console.log(`${k}: ${plain(String(v ?? ""), "\n")}`);
      require("fs").writeFileSync(process.argv[1], JSON.stringify(document, null, 2) + "\n");
      console.log(`document: ${process.argv[1]} (replay its game: npm run -s replay:report -- ${process.argv[1]})`);
    ' "$file" ;;
  *)
    usage ;;
esac
