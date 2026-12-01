# Firmware

## NC28 (ESP32-S3, 2.8" 320x240 touch): `nc28/`

The ESPHome firmware of the DustBoy NC28. It reads PM2.5/PM10 (PMS), temperature and humidity
(BME280), keeps Wi-Fi, clock, MQTT, OTA, a wake word and voice, and draws the Studio's designs
natively with its own LVGL (`nc28/components/nc28_skin`, which compiles `sdk/` from this repo).

```
cd firmware/nc28
pip install esphome jinja2
python3 gen.py nc- 901 901                # config/nc-901.yml
NC28_PUBLIC=1 python3 gen.py nc- 901 901  # config/nc-901-public.yml: no secrets inside
cp config/secrets.yaml.example config/secrets.yaml   # fill in your own values
cd config && esphome run nc-901.yml
```

- Device numbers: NC-901 to NC-998.
- The first flash with the `skin` partition table (`templates/partitions_skin.csv`, 4 MB) must
  go over USB; later updates can go over the air.
- `secrets.yaml` holds your MQTT broker and login, the sound API address, the OTA image URL, the
  OTA password and the API encryption key. It is never committed.
- `00_commons/` holds the shared ESPHome blocks (globals, MQTT, sensors, buttons) the templates include.
- Simulator (ESPHome host + SDL): `esphome compile sim/nc28-sim.yml`, then `zsh sim/proof.sh`;
  for designs, `sim/nc28-skin-sim.yml` and `zsh sim/skin-proof.sh`.

Install a design from the Gallery: the board downloads it from this repo's GitHub Pages site
itself and checks it. Only paths inside `https://dustboy-kit.github.io/dustboy-skin-studio/` are
accepted; the file must match its sha256 (the caller's, or the site's `<path>.sha256`), then gets
the same check as an upload. Three ways to ask:

- Gallery: **Send to board** opens `http://<board>/skin/install?...`, which asks before it installs.
- HTTP: `curl -X POST -H 'Content-Type: application/json' -d '{"path":"skins/face.skin.wasm"}' http://<board>/skin/fetch`, then `GET /skin` (`fetch`).
- MQTT: publish `{"path":"skins/face.skin.wasm"}` to `<mqtt_topic_prefix>/skin` (optional `"sha256"`).

Upload a design: `POST http://<board>/skin` with the Studio's `.skin.wasm` (Content-Type
`application/wasm`), or press Upload in the Studio when it runs on your own computer.
See `nc28/components/nc28_skin/README.md`.

Change the wake word: the firmware listens for "dust boy" (built in). **Settings › Skin & Voice › Wake word** on
the board, or `http://<board>/wakeword`, lists the wake words on this repo's site (`wakewords/`) and in the
repositories added on the board. Pick one and the board downloads it, checks it (sha256, the TFLite file, one
test run with the wake word engine's layers), saves it and listens for it instead. Upload your own ESPHome
micro_wake_word model from that page, or:

```
curl -X POST -H 'Content-Type: application/octet-stream' --data-binary @my_word.tflite \
  'http://<board>/wakeword/upload?name=my_word&word=my%20word&cutoff=0.97&window=5&arena=26080&step=10'
```

The numbers come from the model's manifest (`micro`: probability_cutoff, sliding_window_size,
tensor_arena_size, feature_step_size). A crash while a new wake word is being tried brings "dust boy" back.

Sensitivity: Normal (the model's own cutoff), Higher or Highest, from the same page or
`curl -X POST http://<board>/wakeword/sensitivity/higher`. More sensitive hears quieter and farther voices and wakes
by mistake a little more often. The board answers about 1.4 s after the word ends and cannot hear for about a second
after it answers (the microphone and the speaker share one I2S bus).

## DustBoy Kit (ESP32-C3, OLED 128x32)

The Kit firmware lives in [dustboy-kit/esp32c3-pm25-monitor](https://github.com/dustboy-kit/esp32c3-pm25-monitor).
The Studio's Kit mode (`?board=kit`) writes a `packages/oled.yaml` for it: save that file over
the one in the Kit repo, then `esphome run dbk.yaml`.
