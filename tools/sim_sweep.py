#!/usr/bin/env python3
"""Render every design in designs/ on the firmware's native engine (build/host/nc28-native-render),
in every state (sensor readings, no sensor, cold boot, extremes) and on every page.

  python3 tools/sim_sweep.py [out_dir] [design ...]

Writes <out>/<design>/<state>[-p<page>].png, one contact sheet per design (<out>/<design>.png)
and <out>/report.txt. Exit 1 if any render crashed, was refused or ASan/UBSan said anything.
"""
import json, os, subprocess, sys, zlib, struct

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RENDER = os.path.join(ROOT, "build/host/nc28-native-render")
ENGINE = os.path.join(ROOT, "dist/engine.skin.wasm")
STATES = ["01-home-excellent", "03-home-moderate", "05-home-very-unhealthy", "06-home-wifi-countdown",
          "07a-home-ap-blink", "14-wake-word-hi", "20-nosensor", "21-nosensor-wifi-down", "22-nosensor-ap",
          "23-nosensor-wake", "24-cold-boot", "25-pm-only", "30-extreme-high", "31-zero", "32-long-name"]
PAGE_STATES = ["03-home-moderate", "20-nosensor"]   # every page is also shown in these


def png(ppm, out):
    d = open(ppm, "rb").read()
    head, px = d.split(b"\n", 3)[:3], d.split(b"\n", 3)[3]
    w, h = map(int, head[1].split())
    raw = b"".join(b"\0" + px[y * w * 3:(y + 1) * w * 3] for y in range(h))
    ch = lambda t, b: struct.pack(">I", len(b)) + t + b + struct.pack(">I", zlib.crc32(t + b) & 0xFFFFFFFF)
    open(out, "wb").write(b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
                          + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b""))


def sheet(shots, out, cols=4):
    """Contact sheet: every render with its name under it (PIL, no system fonts needed)."""
    from PIL import Image, ImageDraw
    w, h, pad, lab = 320, 240, 6, 16
    rows = (len(shots) + cols - 1) // cols
    im = Image.new("RGB", (cols * (w + pad) + pad, rows * (h + lab + pad) + pad), (34, 34, 34))
    dr = ImageDraw.Draw(im)
    for i, s in enumerate(shots):
        x, y = pad + (i % cols) * (w + pad), pad + (i // cols) * (h + lab + pad)
        im.paste(Image.open(s), (x, y))
        dr.text((x, y + h + 3), os.path.basename(s)[:-4], fill=(220, 220, 220))
    im.save(out)


def main():
    a = sys.argv[1:]
    out = a.pop(0) if a and "/" in a[0] else "/tmp/nc28-sweep"   # a path, not a design name
    names = a or sorted(n for n in os.listdir(os.path.join(ROOT, "designs"))
                        if os.path.isfile(os.path.join(ROOT, "designs", n, "design.json")))
    os.makedirs(out, exist_ok=True)
    bad, lines = 0, []
    env = dict(os.environ, ASAN_OPTIONS="detect_leaks=0")
    for n in names:
        d = os.path.join(out, n)
        os.makedirs(d, exist_ok=True)
        wasm = os.path.join(d, n + ".skin.wasm")
        subprocess.run(["python3", "sdk/bundle.py", f"designs/{n}", ENGINE, wasm], cwd=ROOT, check=True,
                       stdout=subprocess.DEVNULL)
        pages = len(json.load(open(os.path.join(ROOT, "designs", n, "design.json")))["pages"])
        jobs = [(s, None) for s in STATES] + [(s, p) for s in PAGE_STATES for p in range(pages)]
        shots = []
        for s, p in jobs:
            tag = s if p is None else f"{s}-p{p}"
            ppm = os.path.join(d, tag + ".ppm")
            r = subprocess.run([RENDER, wasm, s, ppm] + ([str(p)] if p is not None else []),
                               capture_output=True, text=True, env=env)
            noise = [l for l in r.stderr.splitlines() if not l.startswith("info ")]
            if r.returncode or noise:
                bad += 1
                lines.append(f"FAIL {n} {tag} rc={r.returncode} {' | '.join(noise)[:300]}")
                continue
            png(ppm, os.path.join(d, tag + ".png"))
            os.remove(ppm)
            shots.append(os.path.join(d, tag + ".png"))
        lines.append(f"ok   {n}: {len(shots)}/{len(jobs)} renders, {pages} pages")
        if shots:
            sheet(shots, os.path.join(out, n + ".png"))
    open(os.path.join(out, "report.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))
    print("FAIL" if bad else "PASS", f"({bad} bad)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
