#!/usr/bin/env python3
"""s-pages.json (from paper2design.py) -> two Studio designs for the 480x480 wall panel board.

  assemble.py <s-pages.json> <designs dir>
wall-panel          S1-S6 + S17-S19 (everyday screens)
wall-panel-setup    S7-S16 (settings and lifecycle)
The engine allows 12 pages and 400 widgets per design, so 19 screens are two designs.
Live values: the sample PM2.5 and clock texts become {pm25} / {clock}; band words follow the band.
"""
import json, sys, copy

src, ddir = sys.argv[1], sys.argv[2]
S = {p["id"]: p for p in json.load(open(src))["pages"]}
base = json.load(open(f"{ddir}/wall-panel/design.json"))
HEAD = {k: v for k, v in base.items() if k not in ("pages", "sponsor_logos")}
HEAD["sponsor_logos"] = 0   # Nat 2026-12-09: off for the wall panel mockups, like isense
HEAD["palette"] = {"bg": "#0A0B0C", "surface": "#15181B", "line": "#1C1F22", "line_strong": "#5C636A",
                   "ink": "#F4F4F0", "mute": "#8E949A", "accent": "#3BCCFF", "night": "#D0563C"}

# sample numbers drawn in Paper -> live templates (text, colour) per page
LIVE = json.load(open(sys.argv[3])) if len(sys.argv) > 3 else {}
# taps: page -> [(text on the widget or a box index, target page)]
LINKS = json.load(open(sys.argv[4])) if len(sys.argv) > 4 else {}


def live(p):
    rules = LIVE.get(p["id"], {})
    for w in p["widgets"]:
        if w["type"] == "text" and w["text"] in rules:
            r = rules[w["text"]]
            w["text"] = r.get("text", w["text"])
            if "color" in r:
                w["color"] = r["color"]
            if "when" in r:
                w["when"] = r["when"]
        if w["type"] == "box" and w.get("bg") in rules.get("$box_bg", {}):
            w["bg"] = rules["$box_bg"][w["bg"]]
    return p


def link(p):
    for text, target in LINKS.get(p["id"], []):
        ws = p["widgets"]
        hit = next((i for i, w in enumerate(ws) if w["type"] == "text" and w["text"].startswith(text)), None)
        if hit is None:
            print(f"  {p['id']}: no text '{text}' to link", file=sys.stderr)
            continue
        t = ws[hit]
        # the smallest box under the text is the button; else the text itself
        boxes = [w for w in ws[:hit] if w["type"] == "box" and w["x"] <= t["x"] < w["x"] + w["w"] and w["y"] <= t["y"] + 4 < w["y"] + w["h"]]
        tgt = min(boxes, key=lambda b: b["w"] * b["h"]) if boxes else t
        tgt["on_click"] = f"page:{target}"
    return p


PARENT = {"s3": "s2", "s4": "s2", "s7": "s2", "s17": "s3", "s18": "s2", "s19": "s3",
          "s8": "s7", "s9": "s7", "s11": "s4", "s15": "s7"}
HOT = {   # tap areas over Paper icons (x, y, w, h, target)
    "s2": [(400, 22, 50, 50, "s7"), (392, 400, 50, 50, "s18")],
    "s5": [(0, 0, 480, 480, "s2")], "s1": [(0, 0, 480, 480, "s2")],
}


def hot(x, y, w, h, t):
    return {"type": "box", "x": x, "y": y, "w": w, "h": h, "bg": "#000000", "bg_opa": 0, "on_click": f"page:{t}"}


def extras(p, home):
    ws, add_front = p["widgets"], []
    # Paper's ring SVGs -> engine arcs: a dim track and a value arc (x, y, size, width, colour, extra keys)
    arcs = {"s1": (40, 40, 400, 6, "band", {"by": "pm25", "max": 75}),
            "s10": (110, 60, 260, 10, "$accent", {"value": 0.62}),
            "s11": (100, 84, 280, 12, "$accent", {"start": 230, "end": 130, "value": 0.66}),
            "s18": (130, 88, 220, 10, "$accent", {"value": 0.77})}
    if p["id"] in arcs:
        x, y, d, aw, c, more = arcs[p["id"]]
        add_front.append({"type": "arc", "x": x, "y": y, "w": d, "h": d, "arc_w": aw, "bg": "#1C1F22", "color": c, **more})
    seg = sorted([w for w in ws if w["type"] == "box" and w["h"] <= 8 and 60 <= w["w"] <= 100], key=lambda w: w["x"])
    if len(seg) == 5:   # the band scale: the current band's segment lights up
        for i, w in enumerate(seg):
            w["bg"], w["bg_opa"] = f"band{i+1}", 80
            w["when"] = [{"if": f"band=={i+1}", "bg_opa": 255}]
    for w in ws:   # Kanit on the board has no ‹ › – —
        if w["type"] == "text":
            w["text"] = w["text"].replace("›", ">").replace("‹", "<").replace("–", "-").replace("—", "-")
    if p["id"] in PARENT:   # the back arrow (an image from Paper at 44,38)
        ws.append(hot(26, 20, 56, 56, PARENT[p["id"]]))
    for h in HOT.get(p["id"], []):
        ws.append(hot(*h))
    p["widgets"] = add_front + ws
    return p


def design(name, title, ids, first):
    d = copy.deepcopy(HEAD)
    d["name"], d["title"] = name, title
    pages = [extras(link(live(copy.deepcopy(S[i]))), first) for i in ids]
    for p in pages:
        if p["id"] == first:
            pages.remove(p); pages.insert(0, p); break
    d["pages"] = pages
    n = sum(len(p["widgets"]) for p in pages)
    json.dump(d, open(f"{ddir}/{name}/design.json", "w"), ensure_ascii=False, indent=1)
    print(f"{name}: {len(pages)} pages, {n} widgets")


ORDER = ["s2", "s1", "s3", "s4", "s5", "s6", "s17", "s18", "s19"] + [f"s{i}" for i in range(7, 17)]
design("wall-panel", 'Wall panel 4.0" (S1-S19, from the Paper sketches)', ORDER, "s2")
