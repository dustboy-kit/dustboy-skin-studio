# DustBoy Skin Studio

Design the screen of a DustBoy air-quality sensor in the browser, preview it live, and send it to
the board. The firmware keeps all the logic (sensors, Wi-Fi, clock); a design only decides how the
values look.

**Boards**

| Board | Screen | Status |
|---|---|---|
| DustBoy NC28 (ESP32-S3) | 320x240 colour touch, LVGL | works: Studio preview, upload, drawn natively by the firmware |
| DustBoy Kit (ESP32-C3) | SSD1306 OLED 128x32, one colour | planned: board picker + a small mono engine |

Quick start (Studio):

```
git clone --depth 1 --branch v9.6.0 https://github.com/lvgl/lvgl ../lvgl
LVGL_DIR=../lvgl ./build.sh engine            # needs Emscripten (emcc): dist/engine.skin.wasm
(cd studio && bun install && bun run build)
python3 -m http.server 8983 --bind 127.0.0.1
# open http://127.0.0.1:8983/studio/dist/
```

Build the skins and tests: [docs/BUILD.md](docs/BUILD.md).

## How it works

A **skin** is one `.skin.wasm`: LVGL + UI code + every image and font, packed. It imports
nothing. The firmware (C++) reads the sensors and pushes values in. The skin draws 320x240
RGB565 into its own memory, and the host copies the changed rectangle to the panel.
The contract is `sdk/nc28_skin.h`: ABI 1, plus the SAFETY rules every host enforces.

```
sdk/            nc28_skin.h (contract) · skin_runtime.c (exports, LVGL, assets) · pack.py · bundle.py · lv_conf.h
skins/classic/  the firmware's own screen written in C (ui.c + assets/)
skins/engine/   a generic skin that draws a design.json bundle (used by the Studio)
designs/classic the same screen as design.json: the Studio's starter
viewer/         plain web page: run any skin, compare it with docs/proof shots
studio/         React + Tailwind Skin Studio: page tabs, select/drag, build, dry run, upload
host/           C++ host (WAMR): validate, dry run, time budgets, fallback, nc28-render CLI
host/native/    the same engine compiled natively (what the NC28 firmware runs), desktop render
docs/proof/     reference screenshots from the firmware simulator
tests/          49 broken skins + run.sh (every one must be contained)
```

How to build and test: [docs/BUILD.md](docs/BUILD.md).

Measured 2026-11-28:
- `classic` = 662 KB, 0 imports. Matches the firmware simulator: boxes and colours exact, text within 1 px.
- `engine` + `designs/classic` = 0 px different from the C `classic` in all 8 proof states.
- A skin built in the Studio and rendered by the C++ host = 0 px different from the browser.
- `tests/run.sh`: 49/49 contained (traps, infinite loops, bad pointers, oversized memory, garbage files).

## License

Code: MIT ([LICENSE](LICENSE)). Fonts in `skins/*/assets/`: Kanit under the SIL Open Font License 1.1
([LICENSES/Kanit-OFL.txt](LICENSES/Kanit-OFL.txt)); Material Design Icons under the Pictogrammers
Free License ([LICENSES/MaterialDesignIcons-LICENSE.txt](LICENSES/MaterialDesignIcons-LICENSE.txt)).
Partner logos in `skins/classic/assets/logos.png` belong to their owners and are not covered by the
MIT license.
