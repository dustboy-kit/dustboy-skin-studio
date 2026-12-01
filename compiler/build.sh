#!/usr/bin/env bash
# Build the design compiler's core (compiler/nc28c.zig) to WebAssembly: dist/nc28c.wasm (no imports, no WASI).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$HERE/dist"
zig build-exe "$HERE/compiler/nc28c.zig" -target wasm32-freestanding -fno-entry -rdynamic -O ReleaseSmall -femit-bin="$HERE/dist/nc28c.wasm"
rm -f "$HERE/dist/nc28c.wasm.o"
echo "built dist/nc28c.wasm ($(wc -c < "$HERE/dist/nc28c.wasm" | tr -d ' ') bytes)"
