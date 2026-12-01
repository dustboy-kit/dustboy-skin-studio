# nc28_skin: Skin Studio designs on the NC28 screen, drawn natively

The firmware keeps every piece of logic: PMS/BME280, Wi-Fi, clock, OTA, wake word and voice.
A design made in the Skin Studio (this repo: `studio/`, `sdk/`) only decides how the values look.

```
POST /skin (.skin.wasm or raw bundle)
  -> HTTP task: find the design bundle in the file (CRC-checked), drop the wasm code around it
  -> main loop: nc28n_load() = parse design.json, check fonts, build LVGL widgets on the top layer
  -> 200 ACCEPT (+ stored in the "skin" partition) | 400 REJECT + reason (the previous design stays)
sensors / clock / Wi-Fi -> nc28n_set_num/str -> nc28n_update() changes only the widgets that use them
```

- **The board never executes wasm.** The `.skin.wasm` is the Studio's preview engine plus the
  design as data; the board takes only the data and runs the same engine source
  (`skin/sdk/engine_core.c`) compiled natively (`skin/sdk/native_runtime.c`). A design costs what
  the built-in screen costs, and it cannot run code, hang the loop or starve Wi-Fi/MQTT/audio.
- **Fonts:** only Kanit 400/500/600 and the MDI icon font, matched by size + CRC-32. The font
  rasteriser (stb_truetype via LVGL tiny_ttf) is not hardened against hostile files and there is
  no sandbox on the board, so other fonts are refused at upload. The Studio previews any font
  and warns before upload. The component turns on `LV_USE_TINY_TTF`.
- **Safety tests (desktop, ASan + UBSan):** `skin/tests/native_fuzz.py`: 625 hostile designs
  with valid checksums (bad JSON, nesting, 5000 widgets, huge numbers, broken conditions, bad
  images, unknown/changed fonts). Each one is drawn or refused; none crash.
- **Same pixels:** `skin/build/host/nc28-native-render` (this engine on the desktop) vs the wasm
  build: 0 px difference on all 8 preset states.
- **HTTP:** on port 80 through ESPHome's web server, all with CORS:
  - `POST /skin`: upload a design (Studio `.skin.wasm`)
  - `GET /skin`: status (`engine: native`, load time, worst update time, PSRAM)
  - `POST /skin/remove` or `DELETE /skin`: remove it
  - `POST /skin/enable`: bring a disabled design back
  - `POST /skin/fetch` (`{"path","sha256","repo"}`): download a design from the site or an added repository
  - `POST /skin/index`, `POST /skin/index/pick/N`: the list the board's Skins page shows
  - `GET /skin/repos` (page), `GET /skin/repos.json`, `POST /skin/repos`, `POST /skin/repos/remove`: repositories
  - `GET /wakeword` (page), `GET /wakeword.json`, `POST /wakeword/index`, `POST /wakeword/pick/N` (0 = built in),
    `POST /wakeword/upload?name=&word=&cutoff=&window=&arena=&step=` (body: the `.tflite`,
    `Content-Type: application/octet-stream`): the wake word, see `firmware/README.md`

  The simulator listens on `127.0.0.1:8080` and adds `POST /skin/sim/wake` and `/skin/sim/home`.
- **Files** (each about 300 lines): `skin_component.cpp` setup and storage, `skin_design.cpp` a design on
  screen and uploads, `skin_fetch.cpp` downloads, `skin_index.cpp` the list and repositories, `skin_http.cpp`
  routes and pages, `skin_loop.cpp` the main loop, `wakeword*.cpp` wake words; shared bits in `skin_util.h`
  and `wakeword_util.h`.
- **Boot rule:** the stored design is loaded 3 s after boot, marked "trying" first and "good" after
  60 s on screen. A reset while "trying" = the next boot skips it and uses the built-in screen.
- **Escape:** hold the screen for 5 s. The design is disabled and the built-in settings page opens.
  `POST /skin/enable` undoes it.
- **History:** the first version ran the wasm in WAMR on the board. It was far too slow on the
  ESP32-S3 (first frame over 500 ms, 11.9 s checks, Wi-Fi/MQTT/audio starved). That component is
  kept in `skin/host/firmware-wamr/`; `idf_components/nc28_wamr/` belongs to it and is no longer built.
