# Build and test

All commands run from the repo root.

## The split: who owns what

```
board firmware (C++, ESPHome)                     design (Studio, user content)
  reads PM2.5 / temperature / Wi-Fi / clock  --->   values in: skin_set_num(KEY, value)
  wake word, voice, MQTT, settings page             decides only how the values look
  draws the design with its own LVGL         <---   actions out: SETTINGS / CLICK
```

Logic and sensors stay in the firmware. A design only decides how values look. The contract is
`sdk/nc28_skin.h` (ABI 1 + the SAFETY block). Never move sensor logic into a design.

## Dependencies

- LVGL v9.6.0: `git clone --depth 1 --branch v9.6.0 https://github.com/lvgl/lvgl <dir>`, then
  `LVGL_DIR=<dir>` (default `/opt/tmp/dustboy-kit-oracle/lvgl-src`).
- Emscripten (`emcc`) and Python 3 with Pillow (`pip install pillow`) for the wasm skins.
- bun for the Studio.
- For the C++ host and the safety suite: WAMR-2.4.6 and stb headers
  (`cmake -DWAMR_ROOT_DIR=... -DSTB_DIR=...`, default `/opt/tmp/nc28-skin-deps/`).

## Commands

| What | Command | Output |
|---|---|---|
| C skins + engine | `./build.sh` (or `./build.sh classic engine`) | `dist/<name>.skin.wasm`, prints size + `imports: 0` |
| Design folder to skin, no compiler | `python3 sdk/bundle.py designs/classic dist/engine.skin.wasm dist/classic-studio.skin.wasm` | engine + bundle data segment |
| Studio | `cd studio && bun install && bun run build` | `studio/dist/` |
| C++ host | `cmake -S host -B build/host -G Ninja && ninja -C build/host` | `nc28-render`, `nc28-skintest` |
| Native engine (what the NC28 firmware runs) | `host/native/build.sh` | `build/host/nc28-native-render` (ASan + UBSan) |
| Safety suite | `bash tests/run.sh` | 49 broken skins, must end `PASS` |
| Native fuzz | `python3 tests/native_fuzz.py` | 625 hostile designs, must end `PASS` |
| Render one state | `./build/host/nc28-render <skin.wasm> --state 03-home-moderate --out x.png` | PNG + timings |
| Serve | `python3 -m http.server 8983 --bind 127.0.0.1` | viewer `/viewer/`, Studio `/studio/dist/` |
| Studio checks | `cd studio && bun test && bunx tsc -p .` | 135 tests (formats both ways, checks, the wasm build), strict types |
| Design compiler | `bun tools/nc28c.ts build my.yaml --assets designs/x/assets -o my.skin.wasm` | YAML/XML/JSON/JS to `.skin.wasm`; see `docs/COMPILER.md` |
| Design compiler as WASM | `compiler/build.sh` (zig 0.16) | `dist/nc28c.wasm`, 54 KB, no imports; `bun tools/nc28c-wasm.ts convert …` |

## Verify before saying "done" (numbers, not adjectives)

1. `imports: 0` for every skin from `build.sh`.
2. Pixel parity: viewer `?skin=classic&state=<id>` vs `docs/proof/<id>.png` (firmware simulator):
   boxes exact, text within 1 px. C classic vs `classic-studio` = **0 px**. A Studio-built file
   rendered by `nc28-render` vs the browser = **0 px**. `nc28-native-render` vs `nc28-render` = **0 px**.
3. `tests/run.sh` = PASS. A new safety rule goes in `sdk/nc28_skin.h`, `host/nc28_skin_host.cpp`
   AND `studio/src/lib/skinfile.ts` (the three checkers must agree), plus a case in `tests/broken/gen.py`.
4. Studio: Build, the report says `accepted`; drag + Ctrl/Cmd+Z restores.

## Traps already hit

- `jn` collides with libm's Bessel `jn()`: engine JSON tokens are `jt`.
- JSON strings: copy raw UTF-8 bytes; re-encoding each byte breaks Thai, µ and icons.
- LVGL tiny_ttf truncates line metrics; ESPHome/FreeType rounds the ascender up.
  `sdk/ttf_metrics.h` `freetype_metrics()` fixes the 1 px drift. Keep it.
- The browser canvas premultiplies alpha: decode PNGs with `studio/src/lib/png.ts`, never canvas,
  or logo edges differ from `pack.py`.
- stb_truetype `assert` pulls 3 WASI imports: `__assert_fail` is overridden in the runtime.
- The `skin_tick` loop in the browser uses `setInterval`, not rAF (rAF stalls in background tabs).
- wasm section headers can use padded LEBs: keep the original header bytes when patching.

## On the NC28 board

- **The board never runs wasm.** `POST /skin` takes the Studio `.skin.wasm`, pulls the design
  bundle out (CRC-checked) and builds it with `sdk/native_runtime.c` + `sdk/engine_core.c` on the
  firmware's own LVGL. `skins/engine/ui.c` (wasm) includes the same `engine_core.c`: change the
  engine there once and both builds follow.
- A skin written in C (`skins/classic`) is preview/desktop only; the board refuses it (no bundle).
- Fonts on the board: Kanit 400/500/600 + MDI only (size + CRC list in `sdk/native_runtime.c` AND
  `studio/src/lib/skinfile.ts` `BOARD_FONTS`; keep both in sync). Other fonts are refused at upload.
- Accept on the board = parse + font check + a timed real render of every page (warm redraw
  <= 300 ms, first draw <= 2 s; classic measured 148 / 243 ms).
- Studio "Flow" tab (`studio/src/Flow.tsx`): pages as rendered cards, arrows for tap (on_click),
  wake word (show_on), timeout / 45 s idle, board settings and back; "Set link" edits on_click.
- Things that move (`sdk/engine_core.c`, "animation"): one engine timer (50 ms) drives them; the
  design only sets numbers and the engine caps them. `blink_ms` on any widget (also in "when"),
  `typing_ms` on a text (types itself each time its page shows), `type: "rain"` falling letters
  (`chars`, `color` incl. band, `speed` 2..20 rows/s, `density` 0..1, `trail` 2..16; max 4 per
  design, 48 x 32 letters). Only the page on screen moves. Example: `designs/matrix`.

## Kit mode (DustBoy Kit, OLED 128x32)

- Code: `studio/src/kit/`. `model.ts` turns a Kit design into ONE ESPHome display lambda and a
  `packages/oled.yaml`; `run.ts` previews that lambda by translating it to JS and drawing it with
  `vendor/oled-canvas-engine.js` (the Kit repo's renderer, fonts baked from a real ESPHome build,
  self-test 15/15 against ESPHome text metrics).
- Generated code avoids what C++ and JS disagree on: no integer division (`(x - x % n) / n`),
  no float suffixes, no arrays, no runtime strings. Keep it that way when adding a widget.
- The boot splash, "CHECKING SENSOR..." and "SENSOR ERROR" screens are always emitted first:
  they are firmware logic, not design.
- Fonts are limited to the four the Kit ships (`vendor/fonts.yaml`). A character outside a font
  is a hollow box on the OLED; the Studio lists every such character before download.
- Check a change: download `oled.yaml`, copy it over `packages/oled.yaml` in a checkout of
  dustboy-kit/esp32c3-pm25-monitor, `esphome config dbk.yaml` and `esphome compile dbk.yaml`.
- Vendored files come from esp32c3-pm25-monitor (commit in each file's first line). Refresh them
  when the Kit's fonts or engine change.
