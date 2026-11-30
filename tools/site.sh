#!/usr/bin/env bash
# Assemble the static site (GitHub Pages) in _site/ from an existing build:
#   ./build.sh && (cd studio && bun run build) && tools/site.sh
# The Studio loads ../../dist/engine.skin.wasm and ../../designs/ relative to studio/dist/.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f dist/engine.skin.wasm ] || { echo "dist/engine.skin.wasm missing: run ./build.sh first" >&2; exit 1; }
[ -f studio/dist/index.html ] || { echo "studio/dist missing: run bun run build in studio/" >&2; exit 1; }
rm -rf _site && mkdir -p _site/studio _site/docs
cp -R studio/dist _site/studio/dist
cp -R dist _site/dist
cp -RL designs _site/designs          # follow the assets symlinks
cp -R viewer _site/viewer
cp -R docs/proof _site/docs/proof
cat > _site/index.html <<'HTML'
<!doctype html><meta charset="utf-8"><title>DustBoy Skin Studio</title>
<meta http-equiv="refresh" content="0; url=studio/dist/?view=gallery">
<a href="studio/dist/?view=gallery">DustBoy Skin Studio: gallery</a>
HTML
touch _site/.nojekyll
du -sh _site
