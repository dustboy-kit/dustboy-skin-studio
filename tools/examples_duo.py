"""Prime Fusion Duo: the fusion dance, played over two screens side by side (Nat, 2026-12-08: "fusion should
same but 2 screen").

Every frame is one picture centred on the seam between the boards (stage x 0..639, left board 0..319). Both
boards hold the same pictures; the left board (peer 3) draws each at stage x, the right board (peer 2) at
stage x - 320, so each screen shows its own half: the cream cat on the left board, the orange cat on the right.
The fused cat is one wide picture that stands across both screens. Frames are Codex image_gen art, see
designs/prime-fusion-duo/PROVENANCE.md.
"""
from examples_fusion import BLUE, NAVY, PINK, _at, _t

DUO_MS = 120
SEAM = 320


def _mid(src, w, y, i, n):
    """a picture of width w centred on the seam, shown in flip slot i of n"""
    return _at(src, SEAM - w // 2, y, flip={"ms": DUO_MS, "n": n, "i": i})


def _duo_slots():
    """(picture, width, y) per 120 ms slot: crouch, run in, arms up, paws touch, the ring, the fused cat
    pulsing across both screens, the ring again, and the two cats back apart"""
    cat = lambda k: (f"duo{k}.png", 224, 52)
    big = lambda k: (f"giant{k}.png", 256, 56)
    return ([cat(1)] * 4 + [cat(2)] * 4 + [cat(3)] * 4 + [cat(4)] * 5 + [cat(5)] * 3
            + [big(1), big(1), big(1), big(2), big(2), big(2)] * 2
            + [cat(5)] * 2 + [cat(2)] * 2 + [cat(1)] * 2)


def prime_fusion_duo():
    """Two boards, one dance: bring them close and the cream cat (left board) and the orange cat (right board)
    crouch, run at each other, raise their paws, touch at the seam, burst, and stand up as one golden cat that
    is as wide as both screens. Then it splits back into the two cats, one on each screen."""
    slots = _duo_slots()
    n = len(slots)
    frames = [_mid(src, w, y, i, n) for i, (src, w, y) in enumerate(slots)]
    # FU- / SION! in the 2nd of three 1.44 s windows: from the paws touching (slot 12) to the fused cat
    words = [
        _t("FU-", 196, 26, BLUE, align="top-left", x=-140, when=[{"if": "peer==3", "x": 220}],
           flip={"ms": DUO_MS * 12, "n": 3, "i": 1}),
        _t("SION!", 196, 26, PINK, align="top-left", x=8, when=[{"if": "peer==3", "x": 328}],
           flip={"ms": DUO_MS * 12, "n": 3, "i": 1})]
    dance = {"id": "dance", "title": f"fusion dance over both screens ({n * DUO_MS / 1000:.1f} s)", "bg": NAVY,
             "show_on": "near", "timeout_ms": n * DUO_MS, "next": "main", "widgets": frames + words}
    main = {"id": "main", "title": "home: each board its own cat when paired, both when alone", "bg": NAVY, "widgets": [
        {"type": "image", "src": "duo1.png", "x": 48, "y": 52,                     # alone: the whole picture
         "when": [{"if": "peer==3", "x": SEAM - 112}, {"if": "peer==2", "x": -112}]},
        _t("{pm25}", 12, 22, "band", align="top-right", x=-12),
        _t("TWO  {peer_pct}%", -8, 18, BLUE, align="bottom-mid",
           when=[{"if": "peer==0", "text": "ถือบอร์ดเข้ามาใกล้กัน"}, {"if": "peer>=2", "text": "FUSION READY"}]),
    ]}
    return {"abi": 1, "name": "prime-fusion-duo", "version": "1.0.0", "author": "dustboy-ble",
            "title": "Prime Fusion Duo: the fusion dance over two screens", "screen": {"w": 320, "h": 240},
            "sponsor_logos": 0, "palette": {}, "pages": [main, dance]}
