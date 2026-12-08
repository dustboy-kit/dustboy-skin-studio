#!/usr/bin/env python3
"""Write the NC28 example designs (designs/<name>/design.json) and the gallery index.

    python3 tools/examples.py          # writes every example + designs/index.json

Each example is plain data: the same design.json the Studio saves. They only use what the
board draws natively: box, text, image and rain widgets; blink_ms and typing_ms; Kanit 400/500/600 and the board's MDI icon
subset; {pm25} {pm10} {temp} {temp.1} {hum} {rssi} {band} {band_th} {band_en} {clock}
{device} {version} {ip}; "when" overrides on band / pm25 / pm10 / temp / hum / hour / wifi /
nodata; taps that go to a page, home or the board's settings.
"""
import json
import os

from examples_glance import traffic_light, face, desk_clock, tiles, meter
from examples_fusion import fusion, prime_fusion, prime_fusion_neon, prime_fusion_dance, prime_fusion_cross
from examples_duo import prime_fusion_duo
from examples_apps import weather, classroom, menu, poster, terminal, matrix, matrix_full

HERE = os.path.dirname(os.path.abspath(__file__))
DESIGNS = os.path.join(HERE, "..", "designs")

EXAMPLES = {
    "traffic-light": (traffic_light, "Red, yellow, green: can the kids play outside?", ["kids", "school"]),
    "face": (face, "A face that smiles in clean air and wears a mask in bad air.", ["kids", "fun"]),
    "classroom": (classroom, "Today's air for a classroom: play outside, open windows, masks.", ["school", "thai"]),
    "desk-clock": (desk_clock, "A big clock that dims after 8 pm, with the air on a strip below.", ["clock"]),
    "tiles": (tiles, "Four tiles. Tap one to open its own page; it comes back by itself.", ["dashboard", "pages"]),
    "menu": (menu, "A menu: buttons that open Air, Weather and About pages.", ["pages", "app"]),
    "meter": (meter, "The PM2.5 scale with a dot on where the air is now.", ["chart"]),
    "weather": (weather, "Temperature with a thermometer that fills up, and a comfort hint.", ["weather"]),
    "poster": (poster, "One huge number on the colour of the air.", ["minimal"]),
    "terminal": (terminal, "A green phosphor terminal with scan lines.", ["retro"]),
    "matrix": (matrix, "Moving: digital rain on the right, typed text, a blinking cursor. The rain turns red in bad air.", ["animated", "retro"]),
    "prime-fusion-duo": (prime_fusion_duo, "The fusion dance over two screens: a cat on each board, paws touch at the seam, one golden cat as wide as both screens, then two again.", ["fusion", "animated", "bluetooth"]),
    "prime-fusion-cross": (prime_fusion_cross, "One scene over two screens: a cat on each board, they cross the seam, crash, flash, PRIME, and split back.", ["fusion", "animated", "bluetooth"]),
    "prime-fusion-dance": (prime_fusion_dance, "An original cat fusion dance: run in, three mirrored poses, paws meet, flash, the golden PRIME cat.", ["fusion", "animated", "bluetooth"]),
    "prime-fusion-neon": (prime_fusion_neon, "Prime Fusion as a solar power-flow screen: two neon rings, a marching power line, then ONE.", ["fusion", "animated", "bluetooth"]),
    "prime-fusion": (prime_fusion, "Two boards, two cats: they walk together as the boards come close, fuse, and become ONE.", ["fusion", "animated", "bluetooth"]),
    "fusion": (fusion, "Two DustBoys side by side: the fusion page comes up when another board comes close.", ["fusion", "bluetooth"]),
    "matrix-full": (matrix_full, "Matrix with the rain over the whole screen, flowing around the text.", ["animated", "retro"]),
}
EXISTING = {
    "classic": ("Classic", "The NC28's own screen: colour hero card, temperature, humidity.", ["original"]),
    "night": ("Night", "The classic layout in dark colours.", ["original", "dark"]),
    "vfd": ("VFD", "Black glass and glowing digits, with a five-band meter.", ["retro"]),
    "retro-blue": ("Retro Blue", "An 8-bit home computer boot screen.", ["retro"]),
    "isense": ("i-Senses", "The isense White screen: a face for the air, the big PM2.5 number, the colour bar.", ["original", "dark"]),
}


def main():
    index = []
    for name, (title, desc, tags) in EXISTING.items():
        d = json.load(open(os.path.join(DESIGNS, name, "design.json"), encoding="utf-8"))
        index.append({"name": name, "title": title, "desc": desc, "tags": tags, "pages": len(d["pages"])})
    for name, (fn, desc, tags) in EXAMPLES.items():
        d = fn()
        folder = os.path.join(DESIGNS, name)
        os.makedirs(folder, exist_ok=True)
        link = os.path.join(folder, "assets")
        if not os.path.lexists(link):
            os.symlink("../../skins/classic/assets", link)
        with open(os.path.join(folder, "design.json"), "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, indent=1)
            f.write("\n")
        index.append({"name": name, "title": d["title"].split(":")[0], "desc": desc, "tags": tags, "pages": len(d["pages"])})
        print(f"designs/{name}/design.json  {len(d['pages'])} pages")
    with open(os.path.join(DESIGNS, "index.json"), "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"designs/index.json  {len(index)} designs")


if __name__ == "__main__":
    main()
