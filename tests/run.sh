#!/usr/bin/env bash
# Prove a broken skin can't take the host down.
#   tests/run.sh            build host (normal + ASan/UBSan), generate broken skins, run all cases
# Exit 0 only if every case got its expected verdict, the good skin survived every bad upload
# pixel-identical, and neither test process crashed or hung.
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SKIN="$(cd "$HERE/.." && pwd)"
DEPS=/opt/tmp/nc28-skin-deps
WAMR_TAG=WAMR-2.4.6
CLASSIC="$SKIN/dist/classic.skin.wasm"
GEN="$SKIN/build/broken"
TIMEOUT="$(command -v gtimeout || command -v timeout || true)"

fail() { echo "FAIL: $*" >&2; exit 1; }

# ---- deps (outside the repo)
if [ ! -d "$DEPS/wamr" ]; then
  git clone --depth 1 --branch "$WAMR_TAG" https://github.com/bytecodealliance/wasm-micro-runtime "$DEPS/wamr" || fail "clone WAMR"
fi
[ "$(git -C "$DEPS/wamr" describe --tags 2>/dev/null)" = "$WAMR_TAG" ] || fail "WAMR at $DEPS/wamr is not $WAMR_TAG"
if [ ! -f "$DEPS/stb/stb_image_write.h" ]; then
  mkdir -p "$DEPS/stb" && curl -sSfL -o "$DEPS/stb/stb_image_write.h" https://raw.githubusercontent.com/nothings/stb/master/stb_image_write.h || fail "fetch stb_image_write.h"
fi
command -v wat2wasm >/dev/null || fail "wat2wasm not found (brew install wabt)"
[ -f "$CLASSIC" ] || fail "$CLASSIC missing - run ./build.sh classic first"

# ---- build: release + sanitized
echo "== build host"
cmake -S "$SKIN/host" -B "$SKIN/build/host" -G Ninja -DCMAKE_BUILD_TYPE=Release >/dev/null || fail "cmake (release)"
cmake --build "$SKIN/build/host" || fail "build (release)"
cmake -S "$SKIN/host" -B "$SKIN/build/host-asan" -G Ninja -DCMAKE_BUILD_TYPE=Debug -DNC28_SANITIZE=ON >/dev/null || fail "cmake (asan)"
cmake --build "$SKIN/build/host-asan" || fail "build (asan)"

# ---- broken skins
echo "== generate broken skins"
rm -rf "$GEN" && mkdir -p "$GEN"
python3 "$HERE/broken/gen.py" "$GEN" "$CLASSIC" || fail "gen.py"
for w in "$GEN"/*.wat; do
  wat2wasm "$w" -o "${w%.wat}.wasm" || fail "wat2wasm $(basename "$w")"
done

run_cases() {  # $1 = binary, $2 = label
  echo
  echo "== $2"
  printf '%-26s %-15s %-15s %11s  %s\n' CASE EXPECTED ACTUAL TIME REASON
  local rc
  if [ -n "$TIMEOUT" ]; then
    "$TIMEOUT" -k 5 600 "$1" "$GEN/cases.txt" "$CLASSIC"; rc=$?
  else
    "$1" "$GEN/cases.txt" "$CLASSIC"; rc=$?
  fi
  case $rc in
    0) echo "-> $2: all cases as expected" ;;
    1) echo "-> $2: some cases WRONG"; return 1 ;;
    124|137) echo "-> $2: HUNG (killed by timeout)"; return 1 ;;
    *) echo "-> $2: CRASHED (exit $rc)"; return 1 ;;
  esac
}

ok=0
run_cases "$SKIN/build/host/nc28-skintest" "release build" || ok=1
ASAN_OPTIONS=detect_leaks=0:abort_on_error=1 UBSAN_OPTIONS=halt_on_error=1:print_stacktrace=1 \
  run_cases "$SKIN/build/host-asan/nc28-skintest" "ASan + UBSan build (host memory errors abort the run)" || ok=1

# ---- classic renders through the safe host
echo
echo "== render classic through the host"
"$SKIN/build/host/nc28-render" "$CLASSIC" --state 03-home-moderate --out "$SKIN/build/host-03-home-moderate.png" --bench 20 || ok=1

echo
[ $ok = 0 ] && echo "PASS" || echo "FAIL"
exit $ok
