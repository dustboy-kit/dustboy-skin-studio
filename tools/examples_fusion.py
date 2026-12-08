"""Fusion: the classic screen, plus what it does when another DustBoy comes close (a kit, another NC28).

Drawn live over the MCP on 2026-12-08 (dustboy-ble, sim peer=far / close), saved here as data.
  home      a blue chip "BT 47%" while a peer is heard but still far (peer==1): how close it is
  fusion    show_on "near": comes up by itself while the peer is close (peer==2), goes home when it leaves.
            This board and the peer side by side, each on its own band colour, a breathing link between
            them, and a dot that slides with the closeness (slide by peer_pct).
"""
import copy
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
BT = "\U000F00AF"   # mdi bluetooth, in the board's icon font since isense v1.2.7


def _card(cid, x, bg, name, pm, band):
    t = lambda y, al, text, font, size: {"type": "text", "x": 0, "y": y, "align": al, "text": text, "font": font, "size": size, "color": "#172326"}
    return {"type": "box", "id": cid, "x": x, "y": 40, "w": 140, "h": 130, "bg": bg, "radius": 14, "children": [
        t(8, "top-mid", name, "kanit500.ttf", 13), t(2, "center", pm, "kanit600.ttf", 56), t(-8, "bottom-mid", band, "kanit500.ttf", 13)]}


def fusion():
    d = copy.deepcopy(json.load(open(os.path.join(HERE, "..", "designs", "classic", "design.json"), encoding="utf-8")))
    d["name"], d["title"], d["version"] = "fusion", "Fusion: two DustBoys side by side", "1.0.0"
    main = d["pages"][0]
    main["widgets"].append({"type": "box", "id": "near_chip", "x": 118, "y": 58, "w": 68, "h": 24, "bg": "#2D7FF9", "radius": 12,
                            "hidden": 1, "when": [{"if": "peer==1", "hidden": 0}],
                            "children": [{"type": "text", "align": "center", "x": 0, "y": 0, "font": "kanit500.ttf", "size": 12,
                                          "color": "#FFFFFF", "text": BT + " {peer_pct}%"}]})
    d["pages"].append({"id": "fusion", "title": "Fusion (board close)", "bg": "#0E1A1C", "show_on": "near", "widgets": [
        {"type": "text", "id": "f_title", "x": -14, "y": 10, "align": "top-right", "text": BT + " ใกล้กันแล้ว", "font": "kanit600.ttf", "size": 15, "color": "#F9F6ED"},
        _card("f_me", 12, "band", "{device}", "{pm25}", "{band_th}"),
        _card("f_peer", 168, "peer_band", "{peer}", "{peer_pm25}", "{peer_band_th}"),
        {"type": "box", "id": "f_link", "x": 0, "y": -10, "align": "center", "w": 30, "h": 30, "bg": "#F9F6ED", "radius": 15,
         "border_w": 2, "border_color": "#0E1A1C", "blink_ms": 600, "fade": 1,
         "children": [{"type": "text", "x": 0, "y": 0, "align": "center", "text": BT, "font": "mdi.ttf", "size": 18, "color": "#2D7FF9"}]},
        {"type": "box", "id": "f_track", "x": 16, "y": 186, "w": 288, "h": 8, "bg": "#315E63", "radius": 4},
        {"type": "box", "id": "f_dot", "x": 16, "y": 182, "w": 16, "h": 16, "bg": "#F9F6ED", "radius": 8,
         "slide": {"by": "peer_pct", "x": [[0, 16], [100, 288]]}},
        {"type": "text", "id": "f_pct", "x": 0, "y": -12, "align": "bottom-mid", "text": "ใกล้ {peer_pct}%  ·  {peer_rssi} dBm",
         "font": "kanit400.ttf", "size": 15, "color": "#CCD3CA"},
    ]})
    return d


# ---------------------------------------------------------------- Prime Fusion (the 2026-09-25 two-board game)
# The same cats and beats as esp32-jcw-display-labs firmware/fusion-shared/fusion_mascot.h (cream cat CC0 LuizMelo,
# orange fat cat CC0, PRIME cat generated for the project: designs/prime-fusion/PROVENANCE.md), on the NC28's 320x240:
#   main   TWO / WALK TOGETHER: the cats walk toward each other as the boards come close (slide by peer_pct)
#   fuse   show_on near, 1.2 s: FUSE! MATCH THE POSE, rings and a gold star     -> next power
#   power  0.7 s: gold flash, the PRIME cat comes in, PRIME!                     -> next one
#   one    stays while the boards are close: gold, the PRIME cat bobbing, ONE.   The peer leaving goes home.
NAVY, NIGHT, FLOOR, WHITE, BLUE, PINK, GOLD, AMBER = "#080F23", "#101F3A", "#1D304F", "#EDF6FF", "#40A6FF", "#FC6BB7", "#FFCC40", "#E29718"


def _t(text, y, size, color, font="kanit600.ttf", align="top-mid", x=0, **kw):
    return {"type": "text", "x": x, "y": y, "align": align, "text": text, "font": font, "size": size, "color": color, **kw}


def _stars(color_every=3):
    pts = [(25, 34), (72, 62), (118, 26), (205, 41), (277, 66), (299, 24), (151, 69), (185, 21)]
    return [{"type": "box", "x": x, "y": y, "w": 2, "h": 2, "bg": BLUE if i % color_every == 0 else WHITE,
             } for i, (x, y) in enumerate(pts)]


def _floor():
    return [{"type": "box", "x": 0, "y": 168, "w": 320, "h": 72, "bg": NIGHT},
            {"type": "box", "x": 0, "y": 168, "w": 320, "h": 2, "bg": FLOOR}]


def _walk(name, x0, x1, y, w, n=8):   # a flip-book of n frames that slides with the closeness
    return [{"type": "image", "id": f"{name}{i}", "src": f"{name}{i}.png", "x": x0, "y": y,
             "flip": {"ms": 100, "n": n, "i": i}, "slide": {"by": "peer_pct", "x": [[0, x0], [100, x1]]}} for i in range(n)]


def _energy(y=147, x=112, w=106):
    """Power flowing between the boards, like a solar dashboard's flow line (marching dashes): blue dashes run
    right from the cream cat, pink dashes run left from the orange one. Each side is 3 clear boxes holding every
    3rd dash; one box shows a slot (flip n 3), so the dashes step along. Shown once the boards are 20 % close."""
    out = [{"type": "box", "x": x, "y": y + 2, "w": w, "h": 1, "bg": FLOOR, "hidden": 1,
            "when": [{"if": "peer_pct>=20", "hidden": 0}]}]
    for side, c, x0, step in (("b", BLUE, 0, 9), ("p", PINK, w - 8, -9)):
        for i in range(3):
            dashes = [{"type": "box", "x": x0 + step * k, "y": 0, "w": 6, "h": 4, "radius": 2, "bg": c}
                      for k in range(i, 6, 3)]
            out.append({"type": "box", "x": x, "y": y, "w": w, "h": 4, "bg_opa": 0, "border_w": 0, "hidden": 1,
                        "when": [{"if": "peer_pct>=20", "hidden": 0}], "flip": {"ms": 120, "n": 3, "i": i},
                        "children": dashes})
    return out


def _ring(d, color, fade_ms, cy=104):
    return {"type": "box", "x": 160 - d // 2, "y": cy - d // 2, "w": d, "h": d, "radius": d // 2, "bg_opa": 0, "bg": NAVY,
            "border_w": 3, "border_color": color, "blink_ms": fade_ms, "fade": 1}


def prime_fusion():
    main = {"id": "main", "title": "TWO (walk together)", "bg": NAVY, "widgets": [
        *_stars(), *_floor(),
        _t("PRIME FUSION", 12, 15, WHITE, align="top-left", x=130),
        {"type": "box", "id": "pm", "x": -8, "y": 8, "w": 64, "h": 24, "align": "top-right", "bg": "band", "radius": 12,
         "children": [_t("{pm25}", 0, 15, "#172326", align="center")]},
        {"type": "box", "id": "trail_c", "x": -10, "y": 160, "w": 30, "h": 2, "bg": BLUE, "slide": {"by": "peer_pct", "x": [[0, -10], [100, 74]]}},
        {"type": "box", "id": "trail_o", "x": 300, "y": 162, "w": 30, "h": 2, "bg": PINK, "slide": {"by": "peer_pct", "x": [[0, 300], [100, 214]]}},
        *_energy(),
        *_walk("cream", 6, 96, 120, 72), *_walk("orange", 258, 168, 96, 54),
        _t("TWO", 174, 30, WHITE, when=[{"if": "peer==0", "text": "ONE + ?"}]),
        _t("WALK TOGETHER  {peer_pct}%", -10, 13, BLUE, font="kanit500.ttf", align="bottom-mid",
           when=[{"if": "peer==0", "text": "ยังไม่เจอเพื่อน · ถือบอร์ดเข้ามาใกล้กัน"}]),
    ]}
    fuse = {"id": "fuse", "title": "FUSE! (match the pose)", "bg": NAVY, "show_on": "near", "timeout_ms": 1200, "next": "power", "widgets": [
        *_stars(), *_floor(),
        _t("PRIME FUSION", 12, 15, WHITE, align="top-left", x=130),
        _ring(84, BLUE, 300), _ring(110, PINK, 380),
        {"type": "box", "x": 104, "y": 103, "w": 112, "h": 3, "bg": GOLD},
        {"type": "box", "x": 158, "y": 50, "w": 3, "h": 110, "bg": GOLD},
        {"type": "box", "x": 152, "y": 98, "w": 15, "h": 15, "radius": 4, "bg": WHITE, "blink_ms": 180},
        {"type": "image", "src": "cream7.png", "x": 96, "y": 120}, {"type": "image", "src": "orange7.png", "x": 170, "y": 96},
        _t("FUSE!", 174, 30, WHITE),
        _t("MATCH THE POSE", -10, 13, GOLD, font="kanit500.ttf", align="bottom-mid"),
    ]}
    power = {"id": "power", "title": "PRIME! (power up)", "bg": GOLD, "timeout_ms": 700, "next": "one", "widgets": [
        {"type": "box", "x": 0, "y": 0, "w": 320, "h": 240, "bg": NAVY, "blink_ms": 150},
        {"type": "image", "src": "prime.png", "x": 0, "y": -16, "align": "center"},
        _t("PRIME!", -8, 34, NAVY, align="bottom-mid"),
    ]}
    sparks = [(34, 44, NAVY), (270, 52, AMBER), (28, 150, AMBER), (288, 160, NAVY)]
    one = {"id": "one", "title": "ONE (fused)", "bg": GOLD, "widgets": [
        _t("PRIME FUSION", 12, 15, NAVY, align="top-left", x=130),
        {"type": "box", "x": 0, "y": -22, "w": 132, "h": 132, "align": "center", "radius": 66, "bg_opa": 0, "bg": GOLD, "border_w": 3, "border_color": AMBER},
        {"type": "box", "x": 0, "y": -22, "w": 146, "h": 146, "align": "center", "radius": 73, "bg_opa": 0, "bg": GOLD, "border_w": 2, "border_color": AMBER},
        {"type": "image", "src": "prime.png", "x": 0, "y": -24, "align": "center", "flip": {"ms": 160, "n": 2, "i": 0}},
        {"type": "image", "src": "prime.png", "x": 0, "y": -21, "align": "center", "flip": {"ms": 160, "n": 2, "i": 1}},
        *[{"type": "box", "x": x, "y": y, "w": 7, "h": 7, "radius": 2, "bg": c, "blink_ms": 280 + 70 * i} for i, (x, y, c) in enumerate(sparks)],
        _t("ONE", 150, 40, NAVY),
        _t("CREAM + ORANGE = PRIME", -6, 13, NAVY, font="kanit500.ttf", align="bottom-mid"),
    ]}
    return {"abi": 1, "name": "prime-fusion", "version": "1.0.0", "author": "dustboy-ble", "title": "Prime Fusion: two boards, two cats, one",
            "screen": {"w": 320, "h": 240}, "sponsor_logos": 0, "palette": {}, "pages": [main, fuse, power, one]}


def prime_fusion_neon():
    """Prime Fusion drawn as a solar power-flow dashboard (scenes by Codex image_gen): two neon rings joined by a
    marching dashed line, then the rings overlap (FUSE!), then one gold ring (ONE)."""
    pm = {"type": "box", "id": "pm", "x": -8, "y": 8, "w": 64, "h": 24, "align": "top-right", "bg": "band", "radius": 12,
          "children": [_t("{pm25}", 0, 15, "#172326", align="center")]}
    main = {"id": "main", "title": "TWO (power flow)", "bg": NAVY, "widgets": [
        {"type": "image", "src": "neon-two.png", "x": 0, "y": 42},
        {"type": "box", "x": 112, "y": 112, "w": 38, "h": 10, "bg": NAVY},
        {"type": "box", "x": 170, "y": 112, "w": 38, "h": 10, "bg": NAVY},
        *_energy(115, 112, 96),
        _t("PRIME FUSION", 12, 15, WHITE, align="top-left", x=130), pm,
        _t("TWO", 172, 28, WHITE, when=[{"if": "peer==0", "text": "ONE + ?"}]),
        _t("POWER FLOW  {peer_pct}%", -8, 13, BLUE, font="kanit500.ttf", align="bottom-mid",
           when=[{"if": "peer==0", "text": "ยังไม่เจอเพื่อน · ถือบอร์ดเข้ามาใกล้กัน"}]),
    ]}
    fuse = {"id": "fuse", "title": "FUSE! (rings overlap)", "bg": NAVY, "show_on": "near", "timeout_ms": 1400, "next": "one", "widgets": [
        {"type": "image", "src": "neon-fuse.png", "x": 0, "y": 22},
        _t("FUSE!", -4, 28, GOLD, align="bottom-mid", blink_ms=200),
    ]}
    one = {"id": "one", "title": "ONE (fused)", "bg": NAVY, "widgets": [
        {"type": "image", "src": "neon-one.png", "x": 52, "y": 18},
        _t("ONE", -22, 26, GOLD, align="bottom-mid"),
        _t("CREAM + ORANGE = PRIME", -4, 13, WHITE, font="kanit500.ttf", align="bottom-mid"),
    ]}
    return {"abi": 1, "name": "prime-fusion-neon", "version": "1.0.0", "author": "dustboy-ble",
            "title": "Prime Fusion Neon: two rings, one power line, one",
            "screen": {"w": 320, "h": 240}, "sponsor_logos": 0, "palette": {}, "pages": [main, fuse, one]}


DANCE_MS, DANCE_N = 340, 10   # ten frames, 3.4 s: run in, three mirrored dance poses, paws meet, flash, PRIME


def prime_fusion_dance():
    """An original cat fusion dance (frames drawn with Codex image_gen): the boards come close, the two cats run in,
    dance three mirrored poses, touch paws, flash, and the golden PRIME cat jumps out. A flip-book of ten 144x144
    frames that starts at frame 1 whenever the page comes up."""
    pm = {"type": "box", "id": "pm", "x": -8, "y": 8, "w": 64, "h": 24, "align": "top-right", "bg": "band", "radius": 12,
          "children": [_t("{pm25}", 0, 15, "#172326", align="center")]}
    img = lambda n, **kw: {"type": "image", "src": f"dance{n:02d}.png", "x": 0, "y": -14, "align": "center", **kw}
    main = {"id": "main", "title": "TWO (waiting)", "bg": NAVY, "widgets": [
        img(3), _t("PRIME FUSION", 12, 15, WHITE, align="top-left", x=130), pm,
        *_energy(206, 112, 96),
        _t("TWO  {peer_pct}%", -6, 20, BLUE, align="bottom-mid", when=[{"if": "peer==0", "text": "ONE + ?"}]),
    ]}
    dance = {"id": "dance", "title": "FUSION DANCE (3.4 s)", "bg": NAVY, "show_on": "near", "timeout_ms": DANCE_MS * DANCE_N, "next": "one",
             "widgets": [img(k + 1, flip={"ms": DANCE_MS, "n": DANCE_N, "i": k}) for k in range(DANCE_N)] + [
                 _t("FU-", -6, 22, BLUE, align="bottom-left", x=40, flip={"ms": DANCE_MS * 3, "n": 4, "i": 0}),
                 _t("SION", -6, 22, PINK, align="bottom-mid", flip={"ms": DANCE_MS * 3, "n": 4, "i": 1}),
                 _t("ONE!", -6, 22, GOLD, align="bottom-right", x=-40, flip={"ms": DANCE_MS * 3, "n": 4, "i": 2})]}
    one = {"id": "one", "title": "ONE (fused)", "bg": NAVY, "widgets": [
        img(11), _t("ONE", -6, 24, GOLD, align="bottom-mid"),
        *[{"type": "box", "x": x, "y": y, "w": 6, "h": 6, "radius": 3, "bg": GOLD, "blink_ms": 300 + 90 * i}
          for i, (x, y) in enumerate([(40, 60), (276, 70), (52, 170), (266, 160)])],
    ]}
    return {"abi": 1, "name": "prime-fusion-dance", "version": "1.0.0", "author": "dustboy-ble",
            "title": "Prime Fusion Dance: run in, dance, touch paws, ONE",
            "screen": {"w": 320, "h": 240}, "sponsor_logos": 0, "palette": {}, "pages": [main, dance, one]}


# ---- one scene across two screens: board A on the right reads peer 2, the left board reads peer 3 ----------------
CROSS_MS = 110


def _at(src, X, y, **kw):
    """an image at stage x X (0..639 over both screens): the right board draws it at X - 320, the left one at X"""
    return {"type": "image", "src": src, "x": X - 320, "y": y, "when": [{"if": "peer==3", "x": X}], **kw}


def _cross_slots():
    """the fusion, slot by slot (110 ms each): each cat on its own screen, both run left (cream leaves its screen,
    orange crosses into it), both run back right and crash at the seam, a flash that spans both screens, the
    PRIME cat walks over onto the right screen, then splits back into two cats, one on each screen"""
    lerp = lambda a, b, k, n: round(a + (b - a) * k / max(1, n - 1))
    S = []
    S += [[("x-cream-idle.png", 124, 104), ("x-orange-idle.png", 446, 104)]] * 3                            # 0-2 each home
    S += [[("x-cream-run-l.png", lerp(120, -80, k, 8), 118), ("x-orange-run.png", lerp(440, 124, k, 8), 118)] for k in range(8)]   # 3-10 run left
    S += [[("x-orange-idle.png", 124, 104)]] * 2                                                            # 11-12 orange alone on the left screen
    S += [[("x-cream-run.png", lerp(-80, 236, k, 8), 118), ("x-orange-run-r.png", lerp(124, 300, k, 8), 118)] for k in range(8)]   # 13-20 run back, crash at the seam
    S += [[("x-flash.png", 260, 60)]] * 3                                                                   # 21-23 the flash over the seam
    S += [[("x-prime.png", lerp(260, 386, k, 4), 56)] for k in range(4)]                                    # 24-27 PRIME walks onto the right screen
    S += [[("x-flash.png", 386, 60)]]                                                                       # 28 split
    S += [[("x-cream-run-l.png", 330, 118), ("x-orange-idle.png", 446, 104)]]                               # 29 cream heads home
    return S


def prime_fusion_cross():
    """Two boards, one scene: the cream cat lives on the left board, the orange cat on the right. Bring them close and
    they run, cross the seam between the screens, crash in the middle, flash, walk out as the PRIME cat, and split
    back into two. Each board knows its side from peer (3 = left)."""
    slots = _cross_slots()
    n = len(slots)
    # every image is its own flip frame (a box of children flipped by opacity left ghosts on the left board)
    frames = [_at(src, X, y, flip={"ms": CROSS_MS, "n": n, "i": i}) for i, slot in enumerate(slots) for src, X, y in slot]
    words = [   # FU- on the left screen, SION! on the right, from slot 21 (2.31 s) for 0.77 s: one widget each
        _t("FU-", 196, 26, BLUE, align="top-left", x=-140, when=[{"if": "peer==3", "x": 180}], flip={"ms": CROSS_MS * 7, "n": 5, "i": 3}),
        _t("SION!", 196, 26, PINK, align="top-left", x=4, when=[{"if": "peer==3", "x": 324}], flip={"ms": CROSS_MS * 7, "n": 5, "i": 3})]
    cross = {"id": "cross", "title": f"FUSION across both screens ({n * CROSS_MS / 1000:.1f} s)", "bg": NAVY, "show_on": "near",
             "timeout_ms": n * CROSS_MS, "next": "main", "widgets": frames + words}
    mine = lambda img_l, img_r: [   # home: each board shows its own cat once they are paired, both cats while alone
        {"type": "image", "src": img_l, "x": 124, "y": 104, "hidden": 1, "when": [{"if": "peer==3", "hidden": 0}]},
        {"type": "image", "src": img_r, "x": 126, "y": 104, "hidden": 1, "when": [{"if": "peer==2", "hidden": 0}]},
        {"type": "image", "src": img_l, "x": 70, "y": 104, "when": [{"if": "peer>=2", "hidden": 1}]},
        {"type": "image", "src": img_r, "x": 180, "y": 104, "when": [{"if": "peer>=2", "hidden": 1}]}]
    main = {"id": "main", "title": "home (one cat a board when paired)", "bg": NAVY, "widgets": [
        *mine("x-cream-idle.png", "x-orange-idle.png"),
        {"type": "box", "x": 0, "y": 182, "w": 320, "h": 2, "bg": FLOOR},
        _t("{pm25}", 12, 22, "band", align="top-right", x=-12),
        _t("TWO  {peer_pct}%", -8, 18, BLUE, align="bottom-mid",
           when=[{"if": "peer==0", "text": "ถือบอร์ดเข้ามาใกล้กัน"}, {"if": "peer>=2", "text": "FUSION READY"}]),
    ]}
    return {"abi": 1, "name": "prime-fusion-cross", "version": "1.0.0", "author": "dustboy-ble",
            "title": "Prime Fusion Cross: one scene over two screens", "screen": {"w": 320, "h": 240}, "sponsor_logos": 0,
            "palette": {}, "pages": [main, cross]}
