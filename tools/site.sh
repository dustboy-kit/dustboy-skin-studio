#!/usr/bin/env bash
# Assemble the static site (GitHub Pages) in _site/ from an existing build:
#   ./build.sh && (cd studio && bun run build) && tools/site.sh
# The Studio loads ../../dist/engine.skin.wasm and ../../designs/ relative to studio/dist/.
#
# The site is built in _site.next/ and swapped in at the end, so a server already serving _site/ (a local
# preview) never shows a half-copied site. Seen 2026-12-01: a "Start from…" picker opened during the copy
# got 404 for 13 of the 15 designs, and their previews stayed on "drawing…".
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f dist/engine.skin.wasm ] || { echo "dist/engine.skin.wasm missing: run ./build.sh first" >&2; exit 1; }
[ -f studio/dist/index.html ] || { echo "studio/dist missing: run bun run build in studio/" >&2; exit 1; }
OUT=_site.next
rm -rf "$OUT" && mkdir -p "$OUT/studio" "$OUT/docs"
cp -R studio/dist "$OUT/studio/dist"
# A tab opened before this build asks for its chunks by their old hashed names (the engine worker, the code
# view); without them it cannot start a worker at all. Keep the previous build's chunks beside the new ones
# for a day, so that tab keeps working until it reloads (the Studio shows "New version · Reload").
# A fresh checkout (CI) has no previous build, so nothing is carried.
if [ -d _site/studio/dist/assets ]; then
  cp -pn _site/studio/dist/assets/* "$OUT/studio/dist/assets/" 2>/dev/null || true
  find "$OUT/studio/dist/assets" -type f -mtime +0 -delete   # carried more than 24 h ago
fi
cp -R dist "$OUT/dist"
cp -RL designs "$OUT/designs"          # follow the assets symlinks
cp -R boards "$OUT/boards"            # board profiles (the Studio's board list)
cp -R wakewords "$OUT/wakewords"      # the wake word list a board reads (tools/wakewords.py)
cp -R viewer "$OUT/viewer"
cp -R docs/proof "$OUT/docs/proof"
# every design ready for a board to download (POST /skin/fetch, MQTT <prefix>/skin):
# skins/<name>.skin.wasm + skins/<name>.skin.wasm.sha256, and skins/index.json
mkdir -p "$OUT/skins"
OUT="$OUT" python3 - <<'PY'
import hashlib, json, os, subprocess
out_dir = os.environ["OUT"]
idx = json.load(open("designs/index.json"))
out = []
for e in idx:
    if e.get("board", "nc28") != "nc28":   # the NC28 downloads from this list: other boards' designs stay out
        continue
    n = e["name"]
    f = f"{out_dir}/skins/{n}.skin.wasm"
    subprocess.run(["python3", "sdk/bundle.py", f"designs/{n}", "dist/engine.skin.wasm", f], check=True, stdout=subprocess.DEVNULL)
    h = hashlib.sha256(open(f, "rb").read()).hexdigest()
    open(f + ".sha256", "w").write(h + "\n")
    out.append({**e, "path": f"skins/{n}.skin.wasm", "sha256": h})
json.dump(out, open(f"{out_dir}/skins/index.json", "w"), ensure_ascii=False, indent=1)
print(f"skins/: {len(out)} designs")
PY
cat > "$OUT/index.html" <<'HTML'
<!doctype html><meta charset="utf-8"><title>DustBoy Skin Studio</title>
<script>if (location.search || location.hash) location.replace("studio/dist/" + location.search + location.hash);</script>
<meta http-equiv="refresh" content="0; url=studio/dist/?view=gallery">
<a href="studio/dist/?view=gallery">DustBoy Skin Studio: gallery</a>
HTML
touch "$OUT/.nojekyll"
# Swap in with one atomic exchange of the two folders, so a server never sees _site missing or half built.
# Two `mv` commands left a gap of about 2 ms: a hammer of requests during a rebuild still got 6 x 404.
python3 - "$OUT" _site <<'PY'
import ctypes, os, sys
new, live = sys.argv[1], sys.argv[2]
if not os.path.exists(live):
    os.rename(new, live); sys.exit()
libc = ctypes.CDLL(None, use_errno=True)
if sys.platform == "darwin" and libc.renamex_np(new.encode(), live.encode(), 0x2) == 0:   # RENAME_SWAP
    sys.exit()
if sys.platform.startswith("linux") and hasattr(libc, "renameat2") and libc.renameat2(-100, new.encode(), -100, live.encode(), 2) == 0:   # AT_FDCWD, RENAME_EXCHANGE
    sys.exit()
os.rename(live, new + ".old"); os.rename(new, live); os.rename(new + ".old", new)   # no exchange here: back to back
PY
rm -rf "$OUT"   # now holds the previous site
du -sh _site
