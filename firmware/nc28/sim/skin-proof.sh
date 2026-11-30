#!/bin/zsh
# Native design engine in the simulator: upload Studio designs over HTTP, screenshot each step.
#   zsh sim/skin-proof.sh      (after: esphome compile sim/nc28-skin-sim.yml)
# Output: ../docs/skin-proof-native/*.png + upload replies in replies.txt
HERE="${0:A:h}"; cd "$HERE/.." || exit 1
SKIN="$HERE/../../.."   # repo root (dist/, designs/)
OUT="${PROOF_OUT:-$HERE/../../../docs/skin-proof-native}"; mkdir -p "$OUT"; rm -f "$OUT"/*.png
WINID="${WINID:-/tmp/winid}"
PROG="sim/.esphome/build/nc28-skin-sim/.pioenvs/nc28-skin-sim/program"
STORE=/tmp/nc28-skin-sim-store.bin
rm -f "$STORE"
LOG=/tmp/nc28-skin-proof.log
R="$OUT/replies.txt"; : > "$R"
start() {
  script -q /dev/null "$PROG" > "$LOG" 2>&1 &
  PID=$!
  W=""; for i in {1..60}; do W=$("$WINID" | grep nc28-skin-sim | head -1 | awk '{print $1}'); [ -n "$W" ] && break; sleep 0.25; done
  [ -n "$W" ] || { echo "no window"; kill $PID; exit 3; }
  for i in {1..40}; do curl -s -m 1 http://127.0.0.1:8080/skin >/dev/null && break; sleep 0.25; done
}
stop() { kill $PID 2>/dev/null; wait $PID 2>/dev/null; pkill -f nc28-skin-sim/program 2>/dev/null; sleep 0.5; }
shot() { sleep ${2:-1.2}; screencapture -x -o -l "$W" "$OUT/$1.png"; echo "shot $1"; }
post() { echo "== $1" >> "$R"; curl -s -m 30 -X POST --data-binary @"$2" -H 'Content-Type: application/wasm' http://127.0.0.1:8080/skin >> "$R"; echo >> "$R"; }

start
shot 01-builtin 3
post "classic-studio (Studio file)" "$SKIN/dist/classic-studio.skin.wasm"; shot 02-native-classic
post "night (Studio file)" "$SKIN/dist/night.skin.wasm"; shot 03-native-night
post "classic.skin.wasm (C code: must be refused, night stays)" "$SKIN/dist/classic.skin.wasm"; shot 04-refused-c-skin-night-stays
post "fuzz: bad JSON (refused, night stays)" "$SKIN/build/native-fuzz/not-object.bin"
post "fuzz: unknown font (refused)" "$SKIN/build/native-fuzz/unknown-font.bin"
curl -s -X POST http://127.0.0.1:8080/skin/sim/wake >/dev/null; shot 05-wake-hi-page 0.8
echo "== status" >> "$R"; curl -s http://127.0.0.1:8080/skin >> "$R"; echo >> "$R"
echo "running 62 s so the design is marked good (a reset before that = skipped on next boot)"; sleep 62
echo "== status after 62 s" >> "$R"; curl -s http://127.0.0.1:8080/skin >> "$R"; echo >> "$R"
stop
# reboot: the stored design comes back
start
shot 06-after-reboot 6
echo "== status after reboot" >> "$R"; curl -s http://127.0.0.1:8080/skin >> "$R"; echo >> "$R"
stop
grep -E "nc28_skin" "$LOG" | tail -5 >> "$R"
ls "$OUT"/*.png | wc -l | tr -d ' '
