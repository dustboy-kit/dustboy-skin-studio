"""The building blocks of the NC28 example designs (tools/examples.py): widgets, the cog, the back button,
the "hi" page and the design wrapper. Only what the board draws natively."""

# Note: "band" as a colour follows the air only on bg and color (and in "when"); a border
# coloured "band" keeps the colour it had at start.

# the board's icon font is a subset: only these glyphs exist
COG, THERMO, DROP, WIFI, HAND = "\U000F0493", "\U000F050F", "\U000F058E", "\U000F05A9", "\U000F0A6B"
F4, F5, F6 = "kanit400.ttf", "kanit500.ttf", "kanit600.ttf"
DARK = "#172326"

BANDS = {
    "colors": ["#00BFF3", "#00A651", "#FDC04E", "#F26522", "#CD0000"],
    "names_th": ["ดีมาก", "ดี", "ปานกลาง", "เริ่มมีผลกระทบ", "มีผลกระทบ"],
    "names_en": ["Excellent", "Good", "Moderate", "Unhealthy", "Very Unhealthy"],
    "limits": [15, 25, 37.5, 75],
}


# The engine draws the sponsors' logos itself, top left, over every page (sdk/engine_core.c,
# sponsor_badge): a white plate at x 6..121, y 6..41. Designs keep that corner free.
LOGO_ZONE = (124, 44)


def scaled(w, k):
    """A widget tree scaled by k (positions, sizes, radii; "when" overrides too)."""
    w = dict(w)
    for key in ("x", "y", "w", "h", "radius"):
        if key in w:
            w[key] = round(w[key] * k)
    if "when" in w:
        w["when"] = [{kk: (round(v * k) if kk in ("x", "y", "w", "h") else v) for kk, v in c.items()} for c in w["when"]]
    if "children" in w:
        w["children"] = [scaled(c, k) for c in w["children"]]
    return w


def text(x, y, t, size=15, font=F5, color=DARK, align=None, **kw):
    w = {"type": "text", "x": x, "y": y, "font": font, "size": size, "text": t, "color": color}
    if align:
        w["align"] = align
    w.update(kw)
    return w


def box(x, y, w, h, bg=None, children=None, **kw):
    b = {"type": "box", "x": x, "y": y, "w": w, "h": h}
    if bg:
        b["bg"] = bg
    b.update(kw)
    if children:
        b["children"] = children
    return b


def icon(x, y, glyph, size=18, color=DARK, align=None, **kw):
    return text(x, y, glyph, size, "mdi.ttf", color, align, **kw)


def cog(color, bg, press, align="top-right", x=-8, y=8):
    """The way to the board's own Wi-Fi page: every example keeps one."""
    return box(x, y, 34, 34, bg, [icon(0, 0, COG, 18, color, "center")], id="settings", align=align,
               radius=17, pressed_bg=press, on_click="settings", ext_click=8)


def back(color, bg, press, label="กลับ"):
    return box(8, -8, 96, 34, bg, [text(0, 0, "< " + label, 15, F5, color, "center")], id="back",
               align="bottom-left", radius=17, pressed_bg=press, on_click="home", ext_click=6)


def hi_page(bg, fg=DARK, card="band"):
    return {"id": "hi", "title": "Hi (wake word)", "bg": bg, "show_on": "wake", "timeout_ms": 4000, "widgets": [
        box(0, 18, 280, 164, card, [
            icon(0, 22, HAND, 24, fg, "top-mid"),
            text(0, 58, "สวัสดี!", 26, F6, fg, "top-mid"),
            text(0, 104, "PM2.5  {pm25}  µg/m³", 17, F5, fg, "top-mid", when=[{"if": "nodata", "text": "กำลังอ่านค่า..."}]),
        ], id="hi_card", align="center", radius=18),
    ]}


def design(name, title, palette, pages):
    return {"abi": 1, "name": name, "version": "1.0.0", "author": "DustBoy", "title": title,
            "screen": {"w": 320, "h": 240}, "palette": palette, "bands": BANDS, "pages": pages}
