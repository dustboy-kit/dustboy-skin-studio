#!/usr/bin/env bash
# Desktop build of the firmware's native design engine + LVGL (same lv_conf as the wasm skins).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
LVGL_DIR="${LVGL_DIR:-/opt/tmp/dustboy-kit-oracle/lvgl-src}"
OBJ="$HERE/build/native-lvgl"; mkdir -p "$OBJ"
CF=(-O1 -DNC28_NATIVE_HEAP -DLV_CONF_INCLUDE_SIMPLE -I"$HERE/sdk" -I"$LVGL_DIR" -Wno-\#warnings -Wno-deprecated-declarations)
find "$LVGL_DIR/src" -name '*.c' | sort | while read -r s; do rel="${s#"$LVGL_DIR"/}"; o="$OBJ/${rel%.c}.o"; [ -f "$o" ] && [ "$o" -nt "$s" ] && [ "$o" -nt "$HERE/sdk/lv_conf.h" ] || echo "$s"; done |
  xargs -P "$(sysctl -n hw.ncpu)" -I{} sh -c 's="$1"; rel="${s#'"$LVGL_DIR"'/}"; mkdir -p "$(dirname "'"$OBJ"'/$rel")"; cc '"${CF[*]}"' -c "$s" -o "'"$OBJ"'/${rel%.c}.o"' _ {}
mkdir -p "$HERE/build/host"
cc "${CF[@]}" -fsanitize=address,undefined -g "$HERE/host/native/nc28_native_render.c" "$HERE/sdk/native_runtime.c" $(find "$OBJ" -name '*.o') -lm -o "$HERE/build/host/nc28-native-render"
echo "built build/host/nc28-native-render"
