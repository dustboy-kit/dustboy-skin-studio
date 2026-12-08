# Fusion mascot artwork provenance

## Recovered walking cats

Relic session `aae16fbd-c204-41aa-971d-6b611f5de09a` recovered the two
previous ESP32 mascot sources and their original licensing work.

- `cream-cat-walk-source.png` is the Cat-5 walk strip from **Pet Cats Pack**
  by LuizMelo, published under **CC0 1.0**:
  <https://luizmelo.itch.io/pet-cat-pack>. It is the same source documented in
  `esp32-oracle/lab/buddy/characters/cat-pet/PROVENANCE.md`.
- `orange-cat-walk-source.png` is a derived eight-frame strip from **Orange Fat
  Cat**, published under **CC0 1.0**:
  <https://opengameart.org/content/orange-fat-cat>. It takes frames 1, 3, 5, 7,
  9, 11, 13 and 15 from the recovered Walk sequence documented in
  `esp32-oracle/lab/buddy/characters/cat-orange/PROVENANCE.md`.

Both licenses were previously verified on 2026-05-31. The original sources are
preserved here so `tools/generate_mascot_frames.py` can reproduce the embedded
RGB565 run-length sprites without relying on another checkout.

## Prime fusion cat

`prime-cat-generated.png` was generated with OpenAI's built-in image tool on
2026-09-26 from the user-approved cream/blue + orange/pink prime-fusion
storyboard. The exact prompt is embedded in the PNG (`impeccable:prompt`) and
also stored in `prime-cat-generated.prompt.txt`. It is original project artwork,
not an existing anime character.

The checked-in `fusion_mascot_frames.h` is a deterministic generated derivative
of these three PNGs. ImageMagick is needed only to regenerate the header; it is
not a firmware build dependency.

## Neon scenes (neon-two.png, neon-fuse.png, neon-one.png)

Generated 2026-12-08 with the Codex CLI built-in image_gen (dustboy-ble), using cream0.png, orange0.png and
prime.png as reference images. Prompt style: flat vector solar power-flow dashboard, dark navy, neon rings,
dashed glowing connectors, no text. Downscaled to 320x240 and quantized to 96 colours (ImageMagick).

## Dance frames (dance01.png .. dance11.png)

Two 6-frame sprite sheets generated 2026-12-08 with the Codex CLI built-in image_gen (dustboy-ble), with
cream0.png, orange0.png and prime.png as reference images: an original two-cat fusion dance (mirrored
poses, paws meet, flash, the PRIME cat). Cut into cells, resized to 144x144, quantized to 128 colours.
