# Wake words

The wake words a DustBoy NC28 board can switch to: **Settings › Wake word** on the board, or
`http://<board>/wakeword` in a browser. The firmware is built with one ("dust boy"); the board downloads
one of these, checks it, saves it and listens for it instead.

| Wake word | File | From |
|---|---|---|
| Okay Nabu | `okay_nabu.tflite` | [esphome/micro-wake-word-models](https://github.com/esphome/micro-wake-word-models) (Kevin Ahrendt) |
| Hey Jarvis | `hey_jarvis.tflite` | same |
| Alexa | `alexa.tflite` | same |
| Hey Mycroft | `hey_mycroft.tflite` | same |

These four are under the Apache License 2.0 (`LICENSE-micro-wake-word-models`), unchanged.

## What the board checks

1. The file's sha256 against `index.json`.
2. The file is a TFLite model (flatbuffers verifier), at most 256 KB.
3. One test run on the board, with the same layers as ESPHome's wake word engine. A model that would not
   load there is refused before it is used.
4. The new wake word is tried for 60 s. If the board crashes while it is tried, it goes back to "dust boy".

The model must listen in 10 ms steps (`feature_step_size: 10`), like every model here.

## Adding one

Put the ESPHome manifest (`<name>.json`) and its `.tflite` file here, then run:

```
python3 tools/wakewords.py
```

It writes `index.json` (the list the board reads). `<name>` becomes the model's id on the board: use 1-31
characters of `a-z 0-9 _ -`.

## Your own repository

A repository added on the board (**Settings › Skins › repositories**, or `http://<board>/skin/repos`) can
have wake words too: put the files and the `index.json` from `tools/wakewords.py` in its `wakewords/` folder.
The board reads `https://raw.githubusercontent.com/<owner>/<repo>/<branch>/wakewords/index.json`.

You can also upload a model straight to one board, from its page (`http://<board>/wakeword`, "Upload a model").
