#!/usr/bin/env bash
# Runs ewmgba, building it first when needed:  tools/research/mgba/ewmgba.sh --help
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN="${EW_MGBA_CACHE:-$HOME/.cache/ew-mgba}/bin/ewmgba"
[ -x "$BIN" ] || "$HERE/build.sh" >&2
exec "$BIN" "$@"
