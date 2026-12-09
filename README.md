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

## Pair an AI agent

An AI agent on your computer (Claude Code, Codex, any MCP client) can work in the Studio with you:
it edits the design while you watch, looks at the preview, sets the sensors, runs the board's checks
and sends the skin to the board on your network.

1. Once, give the agent the Studio's tools, from a checkout of this repo (Node 22 or newer):

   ```
   claude mcp add nc28 -- node "$PWD/tools/nc28-peer.mjs"
   ```

   The first run installs `node-datachannel` (WebRTC for Node) into `~/.cache/nc28-peer`.
2. In the Studio press **Pair AI**, then **Make a pairing code**.
3. Tell the agent: *"pair with the NC28 Skin Studio, code 7KQ2-M9XD-PL4C, and make the clock bigger"*.

```
Studio page (browser) ── WebRTC data channel ── tools/nc28-peer.mjs ── MCP (stdio) ── the agent
        │
        └─ HTTP on your network ─► NC28 board (upload, wake page, wake word)
   pairing only: a WebSocket relay that sees ciphertext
```

- The code is 60 random bits. The relay room is `sha256("nc28-room:" + code)` and every pairing
  message is AES-GCM with a key from the code, so the relay passes only ciphertext and keeps
  nothing. After the offer and the answer, calls go between the page and the machine directly.
- The protocol and the relay are OraclePet's pet-peer
  ([lab/pet-peer](https://github.com/Soul-Brews-Studio/oraclepet/tree/main/lab/pet-peer),
  `tools/signal`). `?relay=wss://...` (remembered; `?relay=default` forgets it) or `NC28_RELAY` picks
  another relay (your own copy of `tools/signal`). The Studio then names it in the request, and `studio_pair`
  takes it.
- **Fast loop.** `design_snapshot` gives the page as text, one line per widget, like an ARIA
  snapshot: `@ref`, type and id, the text as drawn, font and size, the colour resolved, the box
  from the engine's own layout, `hidden`, and which `when` rules hold now. So it matches the
  picture in a few hundred tokens:

  ```
  - @8 text#pm25 "33" kanit600/64 #FFAA00 [140,49 68x96] when(nodata)
  - @3 image#face_b1 isense_face5.png hidden when(band==1)
  ```

  `design_do` takes many edits as lines of skin script and applies them as one undo step and
  one redraw, then returns the new snapshot:

  ```
  @14 size=20 font=kanit500          change (@ref, id, or a path like 0.13; key= removes a key)
  +text x=214 y=40 text="AI live"    add (in=@16 puts it inside a box, at=N sets its place)
  -@20                               delete; @9 front | back | at=3 changes the drawing order
  sim preset=Good                    also: page 1, pageset bg=#101010, design version=1.0.2, undo
  ```
- **While paired**, the dialog closes and the canvas shows the agent the way a design tool shows
  a collaborator. Its cursor goes to the widget it is changing, with a dashed outline while it
  works and a solid one when it is done, and the action written beside it. A light bar floats
  over the canvas area with its last actions and a toggle: Cursor + feed, Cursor, or Off.
- Tools: `design_snapshot`, `design_do`, `design_view` (outline and a picture), `design_screenshot`, `design_get` / `set` / `update`,
  `widget_add` / `update` / `delete` / `move`, `page_add` / `update` / `delete` / `goto`, `sim_set`,
  `build_check`, `start_from`, `undo`, `redo`, `board_address` / `upload` / `status` / `wake` / `home`,
  `wakeword_list` / `send` / `sensitivity`, `studio_call`.
- Board actions (upload, status, wake page) go from the agent's machine when it is on the board's
  network: the page builds and checks the `.skin.wasm` and hands it over. Otherwise the page does
  them, and then it must reach the board itself (a page served over https cannot call the board's
  http API, so use a local http server).
- `node tools/nc28-peer-test.mjs` pairs two Node peers through the relay and checks calls both
  ways and a 200 KB result in pieces.

### Lean mode (off by default)

Every tool costs room in the agent's context. With `NC28_TOOLS=lean` (or `--lean`) the server lists 10 tools
instead of all of them: `studio_pair`, `studio_status`, `studio_where`, `studio_navigate`, `studio_call` (any
page action by name), `design_screenshot`, `build_check`, `board_upload` (the `.skin.wasm`), `kit_preview`,
`kit_yaml`. Nothing else changes; leave it unset for the full set.

```
claude mcp add nc28 -e NC28_TOOLS=lean -- node "$PWD/tools/nc28-peer.mjs"
```

### The link follows you across the Studio

Every view has **Pair AI**: the Gallery, the NC28 editor and the Kit editor. The pairing code is kept for the
browser tab, so when the page moves to another view the agents join again by themselves (about 1 s).
A duplicated tab copies that code too, so both tabs would offer it: press Stop in one of them.

| Tool | What it does |
|---|---|
| `studio_where` | which view is open (`gallery`, `nc28`, `kit`), its address, and the actions it takes |
| `studio_navigate` | go to `gallery`, `nc28` or `kit` (`start`: a ready-made design to open); returns the new view |
| `design_view` / `design_screenshot` / `design_get` / `design_set` / `start_from` / `page_goto` / `sim_set` | the same tools in every view: in the Kit editor they work on the Kit design (picture = the OLED at 4×); in the Gallery `design_view` lists both boards' designs and `design_screenshot {board, name}` draws a card |
| `kit_live_yaml` | the `oled.yaml` of the design open in the Kit editor |

### DustBoy Kit screens from the agent (no pairing)

The same MCP server has five `kit_*` tools for the Kit's 128×32 OLED. They run the Studio's own Kit code
(`studio/src/kit`) in Node, so the picture and the `oled.yaml` are the ones the Kit mode makes. They need
Node 22.18+ or 23.6+ (TypeScript type stripping, `module.registerHooks`) and load only when called, so the
NC28 tools keep working on Node 22. `kit_yaml out` writes only a file named `oled.yaml` or a `.yaml` that
already exists.

| Tool | What it does |
|---|---|
| `kit_templates` | the ready-made Kit screens (smiley face, traffic light, ...) |
| `kit_design` | a template as design JSON, to edit |
| `kit_preview` | a picture of a design or template, air `good` / `fair` / `bad` or a PM2.5 value, `time_ms` for a moment of the cycle, and any characters a font lacks |
| `kit_yaml` | the `packages/oled.yaml`; with `out` it writes the file into a kit checkout |
| `kit_wasm` | the design as a `.kit.wasm`, for a Kit with the screen engine (no flashing) |

Two ways to put a screen on a Kit:

- **`.kit.wasm`, no flashing.** A Kit whose firmware has the screen engine (`kit_engine`, proposed for
  esp32c3-pm25-monitor) takes the design as a file. Like the NC28's `.skin.wasm` it is a valid WebAssembly
  module used only as a container: one data segment holds `DBKKIT01`, the JSON length and CRC-32, and the
  design JSON. The Kit checks it, keeps it across reboots and draws it natively. Send it with **Send to Kit**
  in the Kit editor (Chrome or Edge, Web Bluetooth; shift-click goes back to the built-in screen), or
  `curl -X POST -H 'Content-Type: application/octet-stream' --data-binary @x.kit.wasm http://<kit>/kit`.
- **`oled.yaml`, a new firmware.** After `kit_yaml`, flash `dbk.yaml` from the kit checkout
  (`esphome run dbk.yaml`, or Wi-Fi OTA with `esphome upload dbk.yaml --device <kit IP>`).

Pages play left to right, each for its time in 0.1 s steps (the strip under the screen; Play runs it in real
time). A page with a "show when" plays only while that holds, so good air and bad air can have their own pages.
The Sprite widget is 1-bit frames drawn pixel by pixel (onion skin, mirror, from an image) at its ms per frame;
a design that moves faster than once a second redraws every 100 ms. A paired agent draws sprites live, op by op
(`studio_call` action `sprite`: ellipse, circle, rect, line, poly, px, copy, shift, clear), so the person watches. `node tools/kit-tools-test.mjs` checks every
template.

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
boards/         index.json: the boards the Studio designs for (screen size, engine build, limits)
tools/          examples.py (writes the example designs), site.sh (GitHub Pages), paper/ (Paper sketches -> a design)
viewer/         plain web page: run any skin, compare it with docs/proof shots
studio/         React + Tailwind Skin Studio: gallery, page tabs, select/drag, build, dry run, upload
host/           C++ host (WAMR): validate, dry run, time budgets, fallback, nc28-render CLI
firmware/       NC28 ESPHome firmware (firmware/README.md)
studio/src/kit/ Kit mode: model + C++ generator, preview runner, vendored Kit OLED engine
host/native/    the same engine compiled natively (what the NC28 firmware runs), desktop render
docs/proof/     reference screenshots from the firmware simulator
tests/          49 broken skins + run.sh (every one must be contained)
```

### Boards

The board picker in the Studio comes from `boards/index.json`. Each board names its screen, the
editor (the LVGL design engine or the Kit OLED editor), the engine build that draws it and its limits.
Add an entry and the board is in the list; a design in `designs/index.json` with `"board": "<id>"` shows
under that board in the Gallery.

| Board | Screen | Engine | Limits | Status |
|---|---|---|---|---|
| `nc28` DustBoy NC28 | 320 x 240 colour touch | `dist/engine.skin.wasm` (2 MB) | 12 pages, 400 widgets | shipping |
| `kit` DustBoy Kit | 128 x 32 OLED | Kit editor | | shipping |
| `panel4` Wall panel 4.0" | 480 x 480 colour touch | `dist/engine-480.skin.wasm` (4 MB) | 24 pages, 800 widgets | mockup, no firmware |

`designs/wall-panel` holds all 19 wall panel screens, converted from the Paper sketches by `tools/paper/`
(measured 2026-12-09: 304 widgets, Build accepted, init 6.9 ms, worst frame 8.4 ms).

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
