#!/usr/bin/env python3
"""Broken and hostile designs through the firmware's NATIVE engine (no wasm sandbox there).

Every case is a bundle with a VALID checksum (so it gets past the CRC and into the parser),
run by build/host/nc28-native-render under ASan + UBSan. A case passes when the engine either
draws or refuses with a reason (exit 0 or 2). Anything else (crash, sanitizer report, hang) fails.

  python3 tests/native_fuzz.py [--n 400] [--seed 1]
"""
import json
import os
import random
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "sdk"))
from bundle import KIND_BLOB, KIND_FONT, KIND_IMAGE, pack_entries  # noqa: E402
from pack import rgb565a8  # noqa: E402

BIN = os.path.join(ROOT, "build", "host", "nc28-native-render")
OUT = os.path.join(ROOT, "build", "native-fuzz")
DESIGN = os.path.join(ROOT, "designs", "classic")


def base_entries():
    design = open(os.path.join(DESIGN, "design.json"), "rb").read()
    ents = [["design.json", KIND_BLOB, 0, 0, design]]
    adir = os.path.join(DESIGN, "assets")
    for name in sorted(os.listdir(adir)):
        p = os.path.join(adir, name)
        if name.endswith(".png"):
            w, h, d = rgb565a8(p)
            ents.append([name, KIND_IMAGE, w, h, d])
        elif name.endswith(".ttf"):
            ents.append([name, KIND_FONT, 0, 0, open(p, "rb").read()])
    return ents


def with_design(ents, data):
    e = [list(x) for x in ents]
    e[0][4] = data if isinstance(data, bytes) else data.encode()
    return e


def cases(rng, n):
    ents = base_entries()
    design = ents[0][4]
    doc = json.loads(design)
    # hand-written hostile designs
    yield "deep-nesting", with_design(ents, "[" * 5000 + "]" * 5000)
    yield "deep-object", with_design(ents, '{"a":' * 3000 + "1" + "}" * 3000)
    yield "not-object", with_design(ents, "[1,2,3]")
    yield "empty", with_design(ents, "")
    yield "huge-number", with_design(ents, json.dumps({**doc, "pages": [{"widgets": [{"type": "box", "x": 1e308, "y": -1e308, "w": 1e30, "h": 1e30}]}]}))
    yield "nan-literal", with_design(ents, design.decode().replace('"x": 16', '"x": NaN', 1))
    many = [{"type": "box", "x": i % 300, "y": i % 220, "w": 10, "h": 10, "bg": "#ff0000"} for i in range(5000)]
    yield "5000-widgets", with_design(ents, json.dumps({"pages": [{"widgets": many}]}))
    deep = {"type": "box"}
    for _ in range(50):
        deep = {"type": "box", "children": [deep]}
    yield "widget-depth-50", with_design(ents, json.dumps({"pages": [{"widgets": [deep]}]}))
    yield "50-pages", with_design(ents, json.dumps({"pages": [{"widgets": []}] * 50}))
    yield "missing-image", with_design(ents, json.dumps({"pages": [{"widgets": [{"type": "image", "src": "nope.png"}]}]}))
    yield "missing-font", with_design(ents, json.dumps({"pages": [{"widgets": [{"type": "text", "text": "x", "font": "nope.ttf", "size": 20}]}]}))
    yield "font-size-huge", with_design(ents, json.dumps({"pages": [{"widgets": [{"type": "text", "text": "ดีมาก 123", "font": "kanit600.ttf", "size": 200}]}]}))
    yield "long-text", with_design(ents, json.dumps({"pages": [{"widgets": [{"type": "text", "text": "{pm25}" * 4000, "font": "kanit400.ttf", "size": 11}]}]}))
    yield "brace-soup", with_design(ents, json.dumps({"pages": [{"widgets": [{"type": "text", "text": "{" * 300 + "{clock}" + "}" * 300}]}]}))
    yield "bad-utf8", with_design(ents, b'{"pages":[{"widgets":[{"type":"text","text":"\xff\xfe\xc3"}]}]}')
    yield "bad-escape", with_design(ents, '{"pages":[{"widgets":[{"type":"text","text":"\\ud800\\u12"}]}]}')
    yield "when-flood", with_design(ents, json.dumps({"pages": [{"widgets": [{"type": "box", "when": [{"if": "band==%d" % (i % 6), "x": i} for i in range(2000)]}]}]}))
    yield "bad-conditions", with_design(ents, json.dumps({"pages": [{"widgets": [{"type": "box", "when": [{"if": c} for c in ["", "band", "band==", "pm25>=x", "hum<-", ">=3", "wifi!=1.2.3", None, 5]]}]}]}))
    yield "on-click-junk", with_design(ents, json.dumps({"pages": [{"id": "a", "timeout_ms": -5, "widgets": [{"type": "box", "on_click": "page:" + "x" * 500}]}, {"id": "a", "show_on": "wake", "timeout_ms": 1e12}]}))
    rain = {"type": "rain", "x": -50, "y": -50, "w": 640, "h": 640, "font": "kanit400.ttf", "size": 4, "speed": 1e9, "density": -3, "trail": 1e6}
    yield "rain-extreme", with_design(ents, json.dumps({"pages": [{"widgets": [rain, dict(rain, size=200, chars=""), dict(rain, chars="\u0e31\u0e48" * 300), dict(rain, w=0, h=0), dict(rain, chars="x")]}]}))
    yield "rain-bad-utf8", with_design(ents, b'{"pages":[{"widgets":[{"type":"rain","w":320,"h":240,"chars":"\xff\xfe\xc3\xe0\x80"}]}]}')
    yield "anim-flood", with_design(ents, json.dumps({"pages": [{"widgets": [{"type": "text", "text": "{clock}" * 40, "typing_ms": -1, "blink_ms": 1, "when": [{"if": "pm25>=0", "blink_ms": 1e9}]} for _ in range(60)]}]}))
    yield "typing-pages", with_design(ents, json.dumps({"pages": [{"id": "p%d" % i, "show_on": "wake" if i == 3 else None, "widgets": [{"type": "text", "text": "ดีมาก {pm25} " * 20, "font": "kanit500.ttf", "typing_ms": 20}, {"type": "rain", "w": 320, "h": 240}]} for i in range(12)]}))
    yield "colors-junk", with_design(ents, json.dumps({"palette": {"a": "#"}, "bands": {"colors": ["#", "#zzzzzz", 5], "limits": ["a", 1e40], "names_th": [1]}, "pages": [{"bg": "$a", "widgets": [{"type": "box", "bg": "band9", "color": "$missing", "border_color": "#1234567890"}]}]}))
    # entry-level damage (checksum recomputed by pack_entries)
    e = [list(x) for x in ents]
    for x in e:
        if x[1] == KIND_IMAGE:
            x[4] = x[4][:-7]
    yield "image-size-wrong", e
    e = [list(x) for x in ents]
    for x in e:
        if x[1] == KIND_IMAGE:
            x[2], x[3] = 0, 0
    yield "image-zero-dims", e
    e = [list(x) for x in ents]
    for x in e:
        if x[0] == "kanit600.ttf":
            b = bytearray(x[4]); b[1000] ^= 0xFF; x[4] = bytes(b)
    yield "font-one-byte-changed", e
    e = [list(x) for x in ents] + [["evil.ttf", KIND_FONT, 0, 0, os.urandom(4000)]]
    yield "unknown-font", e
    yield "no-design-json", [list(x) for x in ents[1:]]
    # random mutations of the real design (valid checksum, broken content)
    for i in range(n):
        b = bytearray(design)
        kind = rng.choice(["flip", "delete", "insert", "truncate", "dup"])
        for _ in range(rng.randint(1, 12)):
            if not b:
                break
            p = rng.randrange(len(b))
            if kind == "flip":
                b[p] = rng.randrange(256)
            elif kind == "delete":
                del b[p:p + rng.randint(1, 40)]
            elif kind == "insert":
                b[p:p] = rng.choice([b"{", b"[", b'"', b"\\", b"}", b"]", b",", b":", b"-1e99", b"\\u", b"\xe0\xb8", b"null"])
            elif kind == "truncate":
                del b[p:]
            elif kind == "dup":
                q = rng.randrange(len(b)); b[p:p] = b[q:q + rng.randint(1, 200)]
        yield f"mut-{i:04d}-{kind}", with_design(ents, bytes(b))
    # structure-aware: valid JSON, hostile values in real places
    junk = [None, True, -1, 0, 1e9, -1e9, 3.5, "", "x" * 300, "#", "#ffffff", "band", "rain", "text", "band0", "band6", "$x",
            "{clock}{pm25}{nope}", "page:", "settings", "home", [], {}, [1, [2, [3]]], {"if": "band==1"}]
    def walk(o):
        if isinstance(o, dict):
            for k in list(o):
                if rng.random() < 0.08:
                    o[k] = rng.choice(junk)
                else:
                    walk(o[k])
            if rng.random() < 0.03:
                o[rng.choice(["x", "w", "h", "text", "font", "size", "src", "when", "children", "on_click", "bg", "radius", "border_w", "align", "type", "blink_ms", "typing_ms", "speed", "density", "trail", "chars"])] = rng.choice(junk)
        elif isinstance(o, list):
            for j in range(len(o)):
                if rng.random() < 0.08:
                    o[j] = rng.choice(junk)
                else:
                    walk(o[j])
            if o and rng.random() < 0.05:
                o.extend(o[: rng.randint(1, len(o))])
    for i in range(n):
        d = json.loads(design)
        walk(d)
        yield f"struct-{i:04d}", with_design(ents, json.dumps(d, ensure_ascii=rng.random() < 0.5))


def main():
    n = 400
    seed = 1
    a = sys.argv[1:]
    if "--n" in a:
        n = int(a[a.index("--n") + 1])
    if "--seed" in a:
        seed = int(a[a.index("--seed") + 1])
    if not os.path.exists(BIN):
        sys.exit("build/host/nc28-native-render missing: run host/native/build.sh")
    os.makedirs(OUT, exist_ok=True)
    rng = random.Random(seed)
    drawn = refused = 0
    bad = []
    env = dict(os.environ, ASAN_OPTIONS="detect_leaks=0:abort_on_error=0", UBSAN_OPTIONS="halt_on_error=1:print_stacktrace=1")
    reasons = {}
    for name, ents in cases(rng, n):
        try:
            blob = pack_entries([tuple(x) for x in ents])
        except SystemExit:
            continue
        path = os.path.join(OUT, name + ".bin")
        open(path, "wb").write(blob)
        try:
            r = subprocess.run([BIN, path, "03-home-moderate", os.path.join(OUT, "last.ppm")], capture_output=True, text=True, timeout=30, env=env)
        except subprocess.TimeoutExpired:
            bad.append((name, "timeout")); continue
        err = r.stderr
        if "runtime error" in err or "AddressSanitizer" in err or r.returncode not in (0, 2):
            bad.append((name, f"rc={r.returncode} " + err.strip().splitlines()[-1][:200] if err.strip() else f"rc={r.returncode}"))
        elif r.returncode == 0:
            drawn += 1
        else:
            refused += 1
            why = err.split(":", 1)[-1].strip()[:70]
            reasons[why] = reasons.get(why, 0) + 1
        if not name.startswith(("mut-", "struct-")):
            print(f"  {name:24s} {'drawn' if r.returncode == 0 else 'refused' if r.returncode == 2 else 'FAIL'}  {err.strip().splitlines()[0][:90] if err.strip() else ''}")
    print(f"\ncases {drawn + refused + len(bad)}: drawn {drawn}, refused {refused}, FAILED {len(bad)}")
    for why, c in sorted(reasons.items(), key=lambda x: -x[1])[:8]:
        print(f"  {c:4d}  {why}")
    for name, why in bad[:20]:
        print("FAIL", name, why)
    print("PASS" if not bad else "FAIL")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
