#!/bin/zsh
# Build the simulator, run its proof tour and screenshot every "SHOT <name>" into ../docs/proof/.
# Needs: esphome, SDL2, and a window-id helper (WINID, default /tmp/winid: prints "<id> <title>").
HERE="${0:A:h}"; cd "$HERE/.." || exit 1
OUT="${PROOF_OUT:-$HERE/../../../docs/proof}"; mkdir -p "$OUT"
WINID="${WINID:-/tmp/winid}"
esphome compile sim/nc28-sim.yml 2>&1 | grep -E " error|Successfully compiled"; [ ${pipestatus[1]} = 0 ] || exit 2
LOG=/tmp/nc28-proof.log; : > "$LOG"
# a pty keeps the program line-buffered; into a plain file its log arrives late in bursts
script -q /dev/null "sim/.esphome/build/nc28-sim/.pioenvs/nc28-sim/program" > "$LOG" 2>&1 &
PID=$!
W=""; for i in {1..40}; do W=$("$WINID" | grep nc28-sim | head -1 | awk '{print $1}'); [ -n "$W" ] && break; sleep 0.25; done
[ -n "$W" ] || { kill $PID; exit 3; }
N=0
tail -n +1 -F "$LOG" 2>/dev/null | while read -r line; do
  case "$line" in
    *"SHOT END"*) break ;;
    *"SHOT "*) name=$(print -r -- "$line" | sed -E 's/.*SHOT ([A-Za-z0-9._-]+).*/\1/'); screencapture -x -o -l "$W" "$OUT/$name.png" & N=$((N+1)); echo "shot $name" ;;   # background: a slow capture must not delay the next marker
  esac
done
kill $PID 2>/dev/null; pkill -f "nc28-sim/program" 2>/dev/null; wait   # sim first: wait only for the screenshot jobs
ls "$OUT"/*.png | wc -l | tr -d ' '
# Check the home shots really show their band: sample an empty corner of the PM2.5 billboard
# (screen 170,176 = 340,352 in the 2x frame) and require the nearest band colour to be the expected
# one (macOS screenshots are colour-managed, so exact RGB values shift).
python3 - "$OUT" <<'PY' || exit 4
import glob, subprocess, sys
bands = [(59,204,255), (146,208,80), (255,255,0), (255,162,0), (255,58,55)]   # Air4Thai
bad = 0
for i in range(5):
    f = glob.glob(f"{sys.argv[1]}/0{i+1}-home-*.png")[0]
    px = subprocess.run(["magick", f, "-gravity", "south", "-crop", "640x480+0+0", "+repage", "-format",
        "%[fx:int(255*p{340,352}.r)],%[fx:int(255*p{340,352}.g)],%[fx:int(255*p{340,352}.b)]", "info:"],
        capture_output=True, text=True).stdout
    c = tuple(map(int, px.split(",")))
    near = min(range(5), key=lambda k: sum((a - b) ** 2 for a, b in zip(c, bands[k])))
    ok = near == i
    bad += not ok
    print(("ok  " if ok else "BAD ") + f.split("/")[-1], c, "nearest band", near + 1, "want", i + 1)
sys.exit(1 if bad else 0)
PY

