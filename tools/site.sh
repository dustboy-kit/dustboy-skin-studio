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
# every design ready for a board to download (POST /skin/fetch, MQTT <prefix>/skin):
# skins/<name>.skin.wasm + skins/<name>.skin.wasm.sha256, and skins/index.json
mkdir -p _site/skins
python3 - <<'PY'
import hashlib, json, subprocess
idx = json.load(open("designs/index.json"))
out = []
for e in idx:
    n = e["name"]
    f = f"_site/skins/{n}.skin.wasm"
    subprocess.run(["python3", "sdk/bundle.py", f"designs/{n}", "dist/engine.skin.wasm", f], check=True, stdout=subprocess.DEVNULL)
    h = hashlib.sha256(open(f, "rb").read()).hexdigest()
    open(f + ".sha256", "w").write(h + "\n")
    out.append({**e, "path": f"skins/{n}.skin.wasm", "sha256": h})
json.dump(out, open("_site/skins/index.json", "w"), ensure_ascii=False, indent=1)
print(f"skins/: {len(out)} designs")
PY
cat > _site/index.html <<'HTML'
<!doctype html><meta charset="utf-8"><title>DustBoy Skin Studio</title>
<meta http-equiv="refresh" content="0; url=studio/dist/?view=gallery">
<a href="studio/dist/?view=gallery">DustBoy Skin Studio: gallery</a>
HTML
touch _site/.nojekyll
du -sh _site
