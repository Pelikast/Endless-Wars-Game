#!/bin/bash
# Redeploys the Supabase edge functions (CLAUDE.md, "Production"): they embed the
# engine, the AI and packages/online, so any change there needs this. Needs
# SUPABASE_ACCESS_TOKEN in the environment (never in the repository) and
# supabase/functions/_shared/awm.js built by `npm run build:functions`.
# Usage: bash scripts/deploy-functions.sh [function ...]   (default: all)
set -u
cd "$(dirname "$0")/../supabase/functions" || exit 1
: "${SUPABASE_ACCESS_TOKEN:?SUPABASE_ACCESS_TOKEN is not set}"
project=zzaqfkwehwphuzzwtbhy
names=("$@")
[ ${#names[@]} -eq 0 ] && names=(submit-run publish-map submit-mission-run delete-account report-problem match push match-tick)
# Every shared file goes with each function (a function imports only what it needs).
shared=()
for f in _shared/*; do shared+=(-F "file=@$f;filename=$f"); done
status=0
for name in "${names[@]}"; do
  ok=0
  # match-tick is called by the database's cron, with no player's token: it checks its own secret.
  verify=true
  [ "$name" = match-tick ] && verify=false
  # "Bundle generation timed out" happens: retry a few times.
  for try in 1 2 3; do
    out=$(curl -sS -X POST "https://api.supabase.com/v1/projects/$project/functions/deploy?slug=$name" \
      -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
      -F "metadata={\"entrypoint_path\":\"$name/index.ts\",\"name\":\"$name\",\"verify_jwt\":$verify};type=application/json" \
      -F "file=@$name/index.ts;filename=$name/index.ts" \
      "${shared[@]}")
    if echo "$out" | grep -q '"version"'; then
      echo "$name: deployed version $(echo "$out" | sed -n 's/.*"version":\([0-9]*\).*/\1/p')"
      ok=1
      break
    fi
    echo "$name: try $try failed: $(echo "$out" | head -c 200)"
    sleep 5
  done
  [ $ok -eq 1 ] || status=1
done
exit $status
