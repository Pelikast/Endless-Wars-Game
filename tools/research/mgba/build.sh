#!/usr/bin/env bash
# Builds ewmgba, the headless mGBA harness, from a fresh container.
#
#   tools/research/mgba/build.sh            # clone mGBA, build libmgba, build ewmgba
#
# Everything lands in a cache directory outside the repository, so no ROM-derived
# or build file can be committed by accident:
#   $EW_MGBA_CACHE (default $HOME/.cache/ew-mgba)/{mgba,build,bin/ewmgba}
#
# Needs: git, cmake, a C compiler, zlib and libpng headers
#   (apt-get install -y git cmake build-essential zlib1g-dev libpng-dev).
set -euo pipefail

TAG="${EW_MGBA_TAG:-0.10.3}"   # pinned: has the ARM debugger watchpoint API we use
CACHE="${EW_MGBA_CACHE:-$HOME/.cache/ew-mgba}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$CACHE/mgba"
BUILD="$CACHE/build"
BIN="$CACHE/bin/ewmgba"

need() { command -v "$1" >/dev/null 2>&1 || { echo "build.sh: missing '$1' ($2)" >&2; exit 1; }; }
need git "apt-get install git"
need cmake "apt-get install cmake"
need cc "apt-get install build-essential"
for header in zlib.h png.h; do
  [ -e "/usr/include/$header" ] || [ -e "/usr/local/include/$header" ] || {
    echo "build.sh: missing $header (apt-get install zlib1g-dev libpng-dev)" >&2; exit 1; }
done

mkdir -p "$CACHE/bin"
if [ ! -d "$SRC/.git" ]; then
  # git clone works through the sandbox proxy; GitHub archive downloads do not.
  git clone -q -c advice.detachedHead=false --depth 1 --branch "$TAG" https://github.com/mgba-emu/mgba.git "$SRC"
fi
[ "$(git -C "$SRC" describe --tags --exact-match 2>/dev/null)" = "$TAG" ] || {
  echo "build.sh: $SRC is not at tag $TAG (delete it to re-clone)" >&2; exit 1; }

# A static libmgba with the debugger and PNG states but no frontend and none of
# the optional dependencies (Qt, SDL, ffmpeg, libzip, sqlite, lua, ...).
cmake -S "$SRC" -B "$BUILD" -DCMAKE_BUILD_TYPE=Release -DBUILD_LTO=OFF \
  -DBUILD_QT=OFF -DBUILD_SDL=OFF -DBUILD_SHARED=OFF -DBUILD_STATIC=ON \
  -DBUILD_GL=OFF -DBUILD_GLES2=OFF -DBUILD_GLES3=OFF -DUSE_EPOXY=OFF \
  -DUSE_FFMPEG=OFF -DUSE_MINIZIP=OFF -DUSE_LIBZIP=OFF -DUSE_SQLITE3=OFF \
  -DUSE_ELF=OFF -DUSE_LUA=OFF -DUSE_LZMA=OFF -DUSE_DISCORD_RPC=OFF \
  -DENABLE_SCRIPTING=OFF -DUSE_EDITLINE=OFF -DUSE_GDB_STUB=OFF \
  -DUSE_DEBUGGERS=ON -DUSE_ZLIB=ON -DUSE_PNG=ON -DM_CORE_GB=OFF >"$CACHE/cmake.log" 2>&1 \
  || { tail -20 "$CACHE/cmake.log" >&2; exit 1; }
# mGBA's own compiler warnings are noise here: keep them in a log.
cmake --build "$BUILD" --target mgba -j "$(nproc)" >"$CACHE/build.log" 2>&1 \
  || { tail -30 "$CACHE/build.log" >&2; exit 1; }

# Same defines as libmgba itself, otherwise struct layouts in its headers differ.
cc -O2 -Wall -Wextra -std=gnu11 -D_GNU_SOURCE -DM_CORE_GBA -DUSE_DEBUGGERS -DUSE_PNG -DUSE_ZLIB \
  -I"$SRC/include" -I"$BUILD/include" -I"$SRC/src" \
  "$HERE/ewmgba.c" "$HERE/sgm.c" "$HERE/trace.c" "$HERE/units.c" \
  "$BUILD/libmgba.a" -lpng -lz -lm -lpthread -o "$BIN"
echo "built $BIN"
