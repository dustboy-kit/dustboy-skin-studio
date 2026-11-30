#!/usr/bin/env bash
# Build NC28 skins: skins/<name>/{ui.c, assets/} -> dist/<name>.skin.wasm
#   ./build.sh            every skin
#   ./build.sh classic    one skin
#   LVGL_DIR=/path/to/lvgl ./build.sh   (LVGL v9.6.0)
# LVGL is compiled once into build/lvgl-obj and shared by every skin.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
LVGL_DIR="${LVGL_DIR:-/opt/tmp/dustboy-kit-oracle/lvgl-src}"
OBJ="$HERE/build/lvgl-obj"
OUT="$HERE/dist"

[ -f "$LVGL_DIR/lvgl.h" ] || {
  echo "LVGL not found at $LVGL_DIR" >&2
  echo "git clone --depth 1 --branch v9.6.0 https://github.com/lvgl/lvgl \"$LVGL_DIR\"" >&2
  exit 1
}
command -v emcc >/dev/null || { echo "emcc not on PATH (install Emscripten)" >&2; exit 1; }

CFLAGS=(-O2 -DLV_CONF_INCLUDE_SIMPLE -I"$HERE/sdk" -I"$LVGL_DIR" -I"$LVGL_DIR/include/lvgl" -Wno-\#warnings -Wno-deprecated-declarations)
mkdir -p "$OBJ" "$OUT"

# LVGL objects (incremental)
objs=(); stale=()
while IFS= read -r src; do
  rel="${src#"$LVGL_DIR"/}"; obj="$OBJ/${rel%.c}.o"; objs+=("$obj")
  if [ ! -f "$obj" ] || [ "$src" -nt "$obj" ] || [ "$HERE/sdk/lv_conf.h" -nt "$obj" ]; then
    mkdir -p "$(dirname "$obj")"; stale+=("$src")
  fi
done < <(find "$LVGL_DIR/src" -name '*.c' | sort)
if [ "${#stale[@]}" -gt 0 ]; then
  echo "compiling ${#stale[@]} LVGL files"
  export LVGL_DIR OBJ CFLAGS_STR="${CFLAGS[*]}"
  printf '%s\n' "${stale[@]}" | xargs -P "$(sysctl -n hw.ncpu 2>/dev/null || nproc)" -I{} \
    sh -c 'src="$1"; rel="${src#"$LVGL_DIR"/}"; emcc $CFLAGS_STR -c "$src" -o "$OBJ/${rel%.c}.o"' _ {}
fi

skins=("$@")
[ "${#skins[@]}" -gt 0 ] || skins=($(ls "$HERE/skins"))

for s in "${skins[@]}"; do
  dir="$HERE/skins/$s"; gen="$HERE/build/$s"
  [ -f "$dir/ui.c" ] || { echo "skins/$s/ui.c missing" >&2; exit 1; }
  mkdir -p "$gen" "$dir/assets"
  echo "== $s"
  python3 "$HERE/sdk/pack.py" "$dir/assets" "$gen/assets.c"
  emcc "${CFLAGS[@]}" \
    "$HERE/sdk/skin_runtime.c" "$dir/ui.c" "$gen/assets.c" "${objs[@]}" \
    -sSTANDALONE_WASM --no-entry \
    -sFILESYSTEM=0 -sALLOW_MEMORY_GROWTH=0 -sINITIAL_MEMORY=2MB -sSTACK_SIZE=128KB \
    ${EXTRA_LDFLAGS:-} -o "$OUT/$s.skin.wasm"
  imports="$(wasm-objdump -x -j Import "$OUT/$s.skin.wasm" 2>/dev/null | grep -c ' <- ' || true)"
  echo "   dist/$s.skin.wasm  $(wc -c < "$OUT/$s.skin.wasm" | tr -d ' ') B, imports: $imports"
done
