#!/usr/bin/env bash
# Checks the harness against the researcher's states (they are not in the repo:
# roms/ is ignored by git). Prints PASS/FAIL per check; scratch files go to a
# temporary directory.
#
#   tools/research/mgba/selftest.sh [roms-dir]      # default: <repo>/roms
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROMS="${1:-$HERE/../../../roms}"
ROM="$ROMS/AdvanceWars1.gba"
STATE="$ROMS/saves/AW1_Max_strikes-01_ghost-city_after-Air-Ace.sgm"
[ -f "$ROM" ] && [ -f "$STATE" ] || { echo "selftest: need $ROM and $STATE" >&2; exit 2; }
EW="$HERE/ewmgba.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fail=0
check() { if [ "$2" = "ok" ]; then echo "PASS $1"; else echo "FAIL $1"; fail=1; fi; }

out="$("$EW" --rom "$ROM" --state "$STATE" --frames 60 --screenshot "$TMP/a.png" \
  --dump 0x02019E7A:28 --dump 0x02017132:4 --units)"
# 60 frames ran, and the row-offset table holds 0,19,38,...,209,216,234
echo "$out" | grep -q '^ran 60 frames' && check "runs 60 frames" ok || check "runs 60 frames" no
echo "$out" | grep -q '02019E7A: 00 00 13 00 26 00 39 00 4C 00 5F 00 72 00 85 00' \
  && check "row-offset table (rows 0-7)" ok || check "row-offset table (rows 0-7)" no
echo "$out" | grep -q 'D8 00 EA 00' && check "row-offset table (rows 12-13 are Air Ace's)" ok \
  || check "row-offset table (rows 12-13 are Air Ace's)" no
echo "$out" | grep -q 'unit army=1 slot=1 .*type=1(infantry) x=1 y=7 hp=100' \
  && check "unit table" ok || check "unit table" no

"$EW" --rom "$ROM" --state "$STATE" --frames 1 --screenshot "$TMP/b.png" >/dev/null
python3 -I "$HERE/compare_frame.py" "$STATE" "$TMP/b.png" && check "frame equals VBA's" ok \
  || check "frame equals VBA's" no

# The computer's turn starts after the player ends his: the AI state byte moves.
log="$("$EW" --rom "$ROM" --state "$STATE" --frames 1300 \
  --press 10:B --press 30:RIGHT --press 45:A --press 60:DOWN --press 68:DOWN --press 76:DOWN \
  --press 84:DOWN --press 95:A $(for f in $(seq 330 40 1200); do printf -- '--press %s:A ' "$f"; done) \
  --watch-write 0x030051B0:2)"
echo "$log" | grep -q 'write pc=.* new=0x1$' && check "AI turn starts (watchpoint fires)" ok \
  || check "AI turn starts (watchpoint fires)" no
exit "$fail"
