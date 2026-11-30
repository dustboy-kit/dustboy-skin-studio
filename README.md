# DustBoy Skin Studio

Design the screen of a DustBoy air-quality sensor in the browser, preview it live, and send it to
the board. The firmware keeps all the logic (sensors, Wi-Fi, clock); a design only decides how the
values look.

**Boards**

| Board | Screen | Status |
|---|---|---|
| DustBoy NC28 (ESP32-S3) | 320x240 colour touch, LVGL | Studio preview, `.skin.wasm`, upload; drawn natively by the firmware in [`firmware/nc28`](firmware/) |
| DustBoy Kit (ESP32-C3) | SSD1306 OLED 128x32, one colour | Studio Kit mode (`?board=kit`): pages, big numbers, bars; downloads a `packages/oled.yaml` for [esp32c3-pm25-monitor](https://github.com/dustboy-kit/esp32c3-pm25-monitor) |

Open it: **https://dustboy-kit.github.io/dustboy-skin-studio/**. It starts on the **Gallery**:
every ready-made screen, drawn live by the same engines as the boards, with the air you pick
(good, moderate, very unhealthy, no reading yet). Press **Open in Studio** on one to start from it.

The Kit preview runs the generated ESPHome lambda itself, with the Kit's own renderer and the
fonts baked from a real ESPHome build (`studio/src/kit/vendor/`), so what you see is the code that
is flashed.

## Gallery

**NC28: 14 designs** (`designs/`, list in `designs/index.json`)

![NC28 gallery](docs/gallery/nc28.png)

| Design | What it shows |
|---|---|
| Classic, Night | The NC28's own screen, light and dark |
| VFD, Retro Blue | Glowing digits on black glass; an 8-bit boot screen |
| Traffic light | Red, yellow or green lamp and "can we play outside?" in Thai |
| DustBoy face | Smiles in clean air, frowns, then wears a mask |
| Classroom board | Play outside, open windows, wear masks: yes / less / no |
| Desk clock | A big clock that turns amber after 8 pm |
| Dashboard tiles | Four tiles; tap one for its own page (5 pages) |
| Menu app | Buttons that open Air, Weather and About pages (4 pages) |
| Scale meter | The PM2.5 scale with a dot where the air is now |
| Weather station | A thermometer that fills up, and a comfort hint |
| Poster | One huge number on the colour of the air |
| Green terminal | A phosphor terminal with scan lines |

**Sponsor logos are part of the engine, not the design.** The engine draws them itself, top left
on a white plate (x 6-121, y 6-41), over every page of every design, from a picture compiled into
the firmware (`sdk/sponsor_logos.inc`, made by `tools/logos.py`). A design cannot leave them out,
cover them or swap the picture, so keep that corner free.

The ten new ones are written as data by `tools/examples.py` (run it to rebuild them). Each one
passes the firmware's native engine (ASan) and the WAMR sandbox in every test state.

**Kit: 9 screens** (`studio/src/kit/model.ts`, `KIT_TEMPLATES`)

![Kit gallery](docs/gallery/kit.png)

Big PM2.5 + all three, the original Kit screen, VFD clock, smiley face, traffic light, bar meter,
poster number, three big pages (PM1 / PM2.5 / PM10) and a desk clock. Each becomes ESPHome C++.

The retro looks were inspired by [Phosphor](https://github.com/melihkoray/phosphor), Melih Koray's
retro firmware for a Waveshare bar display. They are our own designs; no Phosphor code is used.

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
designs/        ready-made designs as design.json (classic is the Studio's starter); index.json = the Gallery
tools/          examples.py (writes the example designs), site.sh (GitHub Pages)
viewer/         plain web page: run any skin, compare it with docs/proof shots
studio/         React + Tailwind Skin Studio: gallery, page tabs, select/drag, build, dry run, upload
host/           C++ host (WAMR): validate, dry run, time budgets, fallback, nc28-render CLI
firmware/       NC28 ESPHome firmware (firmware/README.md)
studio/src/kit/ Kit mode: model + C++ generator, preview runner, vendored Kit OLED engine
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
The Kit OLED renderer and font list in `studio/src/kit/vendor/` come from
[dustboy-kit/esp32c3-pm25-monitor](https://github.com/dustboy-kit/esp32c3-pm25-monitor) (MIT).
Partner logos in `skins/classic/assets/logos.png` belong to their owners and are not covered by the
MIT license.
