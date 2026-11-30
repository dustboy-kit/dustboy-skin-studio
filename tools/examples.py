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

# Note: "band" as a colour follows the air only on bg and color (and in "when"); a border
# coloured "band" keeps the colour it had at start.

HERE = os.path.dirname(os.path.abspath(__file__))
DESIGNS = os.path.join(HERE, "..", "designs")

# the board's icon font is a subset: only these glyphs exist
COG, THERMO, DROP, WIFI, HAND = "\U000F0493", "\U000F050F", "\U000F058E", "\U000F05A9", "\U000F0A6B"
F4, F5, F6 = "kanit400.ttf", "kanit500.ttf", "kanit600.ttf"
DARK = "#172326"

BANDS = {
    "colors": ["#3BCCFF", "#92D050", "#FFFF00", "#FFA200", "#FF3A37"],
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


# ------------------------------------------------------------------ the examples
def traffic_light():
    off = {"r": "#3A1D1D", "y": "#3A3519", "g": "#173A22"}
    lamp = lambda y, k, on, cond: box(12, y, 54, 54, off[k], radius=27, id=f"lamp_{k}", border_color="#0B0D10", border_w=3,
                                      when=[{"if": cond, "bg": on}, {"if": "nodata", "bg": off[k]}])
    return design("traffic-light", "Traffic light: can we play outside?", {"bg": "#14171B", "pole": "#262B31", "soft": "#9AA4AE"}, [
        {"id": "main", "title": "Main", "bg": "$bg", "widgets": [
            box(24, 50, 78, 182, "$pole", [
                lamp(6, "r", "#FF3A37", "band>=4"),
                lamp(64, "y", "#FFD400", "band==3"),
                lamp(122, "g", "#3BD16F", "band<=2"),
            ], id="housing", radius=20),
            text(132, 22, "ออกไปเล่นได้ไหม?", 18, F5, "$soft"),
            text(132, 54, "ได้เลย!", 40, F6, "#3BD16F", when=[
                {"if": "band==3", "text": "เล่นสั้นๆ", "color": "#FFD400"},
                {"if": "band>=4", "text": "อยู่ในห้อง", "color": "#FF3A37"},
                {"if": "nodata", "text": "รอสักครู่", "color": "$soft"}]),
            text(132, 112, "อากาศ{band_th}", 17, F5, "band", when=[{"if": "nodata", "text": ""}]),
            box(132, 150, 136, 58, "$pole", [
                text(14, 6, "PM2.5", 13, F5, "$soft"),
                text(14, 22, "{pm25}", 26, F6, "band"),
                text(-14, 30, "µg/m³", 13, F4, "$soft", "top-right"),
            ], id="reading", radius=12),
            cog("$soft", "$pole", "#3A4148", "bottom-right", -8, -14),
        ]},
        hi_page("$bg"),
    ])


def face():
    cream, ink = "#FFF4D6", "#1C1C1C"
    eye = lambda x: box(x, 46, 22, 30, ink, radius=11, when=[{"if": "band>=4", "h": 10, "y": 58}])
    return design("face", "DustBoy face: happy air, sad air", {"cream": cream, "ink": ink}, [
        {"id": "main", "title": "Main", "bg": "#3BCCFF", "widgets": [
            box(0, 0, 320, 240, "band", id="sky", when=[{"if": "nodata", "bg": "#C9D3D6"}]),
            scaled(box(85, 8, 150, 150, cream, [
                eye(38), eye(90),
                box(18, 82, 22, 12, "#FF9AA8", radius=6, id="cheek_l", hidden=1, when=[{"if": "band<=2", "hidden": 0}]),
                box(110, 82, 22, 12, "#FF9AA8", radius=6, id="cheek_r", hidden=1, when=[{"if": "band<=2", "hidden": 0}]),
                # a smile: a dark disc with its top half covered
                box(40, 70, 70, 70, ink, radius=35, id="smile", hidden=1, when=[{"if": "band<=2", "hidden": 0}, {"if": "nodata", "hidden": 1}]),
                box(36, 66, 78, 38, cream, id="smile_cover", hidden=1, when=[{"if": "band<=2", "hidden": 0}, {"if": "nodata", "hidden": 1}]),
                # so-so: a flat mouth
                box(48, 104, 54, 9, ink, radius=4, id="flat", hidden=1, when=[{"if": "band==3", "hidden": 0}, {"if": "nodata", "hidden": 0}]),
                # sad: a dark disc with its bottom half covered
                box(53, 86, 44, 44, ink, radius=22, id="frown", hidden=1, when=[{"if": "band>=4", "hidden": 0}]),
                box(49, 108, 52, 24, cream, id="frown_cover", hidden=1, when=[{"if": "band>=4", "hidden": 0}]),
                # very bad: a mask
                box(23, 86, 104, 50, "#E9F1F5", radius=14, id="mask", border_color="#8FA3AF", border_w=2, hidden=1,
                    when=[{"if": "band>=5", "hidden": 0}], children=[
                        box(10, 14, 84, 3, "#B7C6CE"), box(10, 26, 84, 3, "#B7C6CE")]),
                box(-6, 94, 18, 3, "#8FA3AF", id="strap_l", hidden=1, when=[{"if": "band>=5", "hidden": 0}]),
                box(138, 94, 18, 3, "#8FA3AF", id="strap_r", hidden=1, when=[{"if": "band>=5", "hidden": 0}]),
            ], id="face", radius=75, border_color=ink, border_w=5), 0.9) | {"x": 92, "y": 46, "border_w": 5},
            text(0, 182, "อากาศ{band_th}", 24, F6, ink, "top-mid", when=[{"if": "nodata", "text": "กำลังดมอากาศ..."}]),
            text(0, 214, "PM2.5  {pm25}  µg/m³", 14, F5, ink, "top-mid", when=[{"if": "nodata", "text": ""}]),
            cog(ink, "#FFFFFF", "#DDDDDD", "top-right", -8, 8) | {"bg_opa": 90},
        ]},
        hi_page("#3BCCFF", ink, cream),
    ])


def desk_clock():
    return design("desk-clock", "Desk clock: big time, dims at night", {"bg": "#0E0F12", "fg": "#F2F2F2", "dim": "#D29A5C", "soft": "#7D858C", "pill": "#1B1E23"}, [
        {"id": "main", "title": "Main", "bg": "$bg", "widgets": [
            text(132, 16, "{device}", 13, F5, "$soft"),
            text(0, 36, "{clock}", 104, F6, "$fg", "top-mid", when=[
                {"if": "hour>=20", "color": "$dim"}, {"if": "hour<6", "color": "$dim"}, {"if": "wifi==2", "color": "#FFA200"}]),
            box(0, -14, 292, 52, "$pill", [
                box(14, 0, 14, 14, "band", radius=7, align="left-mid", id="dot"),
                text(38, 0, "PM2.5  {pm25}", 18, F6, "$fg", "left-mid"),
                text(-14, 0, "{temp}°  {hum}%", 16, F5, "$soft", "right-mid"),
            ], id="strip", align="bottom-mid", radius=26),
            cog("$soft", "$pill", "#2A2F36"),
        ]},
    ])


def tiles():
    pal = {"bg": "#101418", "tile": "#1C232A", "press": "#2A333C", "fg": "#EEF2F4", "soft": "#8796A0"}
    def tile(x, y, label, value, unit, page, ic=None, bg="$tile", fg="$fg", soft="$soft"):
        kids = [text(12, 8, label, 13, F5, soft), text(12, 26, value, 36, F6, fg), text(-12, -10, unit, 12, F4, soft, "bottom-right")]
        if ic:
            kids.append(icon(-12, 8, ic, 18, soft, "top-right"))
        return box(x, y, 148, 90, bg, kids, id=f"tile_{page}", radius=14, pressed_bg="$press", on_click=f"page:{page}", ext_click=2)

    def detail(pid, title, big, unit, rows):
        ws = [text(132, 14, title, 18, F6, "$fg"),
              text(16, 48, big, 64, F6, "$fg"),
              text(-16, 84, unit, 15, F4, "$soft", "top-right")]
        for i, (t, c) in enumerate(rows):
            ws.append(text(16, 140 + i * 18, t, 13, F4, c))
        ws.append(back("$fg", "$tile", "$press"))
        return {"id": pid, "title": title, "bg": "$bg", "timeout_ms": 15000, "widgets": ws}

    band_rows = [("0-15  ดีมาก", "band1"), ("15-25  ดี", "band2"), ("25-37  ปานกลาง", "band3"), ("37-75  เริ่มมีผลกระทบ", "band4")]
    return design("tiles", "Dashboard tiles: tap a tile for more", pal, [
        {"id": "main", "title": "Main", "bg": "$bg", "widgets": [
            text(132, 12, "{clock}", 18, F6, "$fg"),
            text(196, 15, "{device}", 13, F5, "$soft"),
            cog("$soft", "$tile", "$press", "top-right", -8, 2) | {"w": 30, "h": 26},
            tile(8, 48, "PM2.5", "{pm25}", "µg/m³", "pm25", bg="band", fg=DARK, soft=DARK),
            tile(164, 48, "PM10", "{pm10}", "µg/m³", "pm10"),
            tile(8, 144, "อุณหภูมิ", "{temp.1}", "°C", "temp", THERMO),
            tile(164, 144, "ความชื้น", "{hum}", "%", "hum", DROP),
        ]},
        {"id": "pm25", "title": "PM2.5", "bg": "$bg", "timeout_ms": 15000, "widgets": [
            text(132, 14, "PM2.5", 18, F6, "$fg"),
            text(16, 52, "{pm25}", 64, F6, "band"),
            text(16, 132, "{band_th}  ({band_en})", 15, F5, "band", when=[{"if": "nodata", "text": ""}]),
            *[text(-16, 52 + i * 20, t, 13, F5, c, "top-right") for i, (t, c) in enumerate(band_rows + [("75+  มีผลกระทบ", "band5")])],
            back("$fg", "$tile", "$press"),
        ]},
        detail("pm10", "PM10", "{pm10}", "µg/m³", [("ฝุ่นหยาบ ขนาดไม่เกิน 10 ไมครอน", "$soft"), ("เกณฑ์ไทย: เฉลี่ย 24 ชม. ไม่เกิน 120", "$soft")]),
        detail("temp", "อุณหภูมิ", "{temp.1}°", "องศาเซลเซียส", [("ในห้องที่สบาย: 24-28 °C", "$soft")]),
        detail("hum", "ความชื้น", "{hum}%", "ความชื้นสัมพัทธ์", [("ที่สบาย: 40-60 %", "$soft")]),
    ])


def meter():
    pal = {"bg": "#F4F1EA", "ink": "#1E2528", "soft": "#6B767B", "line": "#D8D3C8"}
    segs, labels = [], ["0", "15", "25", "37", "75"]
    for i in range(5):
        segs.append(box(14 + i * 59, 146, 55, 26, f"band{i + 1}", radius=4, id=f"seg{i + 1}", bg_opa=110))
        segs.append(text(14 + i * 59, 178, labels[i], 13, F5, "$soft"))
    # the segment of the current band is drawn again at full strength, a little taller
    for i in range(5):
        segs.append(box(14 + i * 59, 140, 55, 38, f"band{i + 1}", radius=6, id=f"lit{i + 1}", hidden=1,
                        border_color="$ink", border_w=3, when=[{"if": f"band=={i + 1}", "hidden": 0}]))
    pointer = box(14 + 20, 116, 16, 16, "$ink", radius=8, id="pointer", hidden=1,
                  when=[{"if": f"band=={i + 1}", "hidden": 0, "x": 14 + i * 59 + 20} for i in range(5)])
    return design("meter", "Scale meter: where are we on the scale?", pal, [
        {"id": "main", "title": "Main", "bg": "$bg", "widgets": [
            text(132, 14, "PM2.5 ตอนนี้", 15, F5, "$soft"),
            text(16, 42, "{pm25}", 60, F6, "$ink"),
            text(-16, 50, "{band_th}", 22, F6, "$ink", "top-right"),
            text(-16, 84, "{band_en}", 14, F5, "$soft", "top-right"),
            *segs, pointer,
            text(16, -12, "µg/m³  ·  {clock}", 13, F4, "$soft", "bottom-left"),
            cog("$soft", "#E7E2D7", "$line", "bottom-right", -8, -6) | {"w": 30, "h": 30},
        ]},
        hi_page("$bg"),
    ])


def weather():
    pal = {"bg": "#0F2236", "card": "#17314C", "fg": "#F1F6FA", "soft": "#8FB0C8", "hot": "#FF7A45", "cool": "#53C7FF"}
    # the thermometer column fills with the temperature: 20..40 °C
    fill = [{"if": f"temp>={t}", "h": 12 + (t - 20) * 4, "y": 112 - (12 + (t - 20) * 4)} for t in range(20, 42, 2)]
    return design("weather", "Weather station: temperature and comfort", pal, [
        {"id": "main", "title": "Main", "bg": "$bg", "widgets": [
            box(14, 48, 44, 140, "$card", [
                box(14, 8, 16, 104, "#0B1A29", radius=8, id="tube"),
                box(14, 100, 16, 12, "$cool", radius=8, id="mercury", when=fill + [{"if": "temp>=32", "bg": "$hot"}]),
                box(8, 104, 28, 28, "$cool", radius=14, id="bulb", when=[{"if": "temp>=32", "bg": "$hot"}]),
            ], id="thermo", radius=22),
            text(132, 14, "อุณหภูมิ", 15, F5, "$soft"),
            text(72, 40, "{temp.1}°", 68, F6, "$fg"),
            icon(76, 130, DROP, 18, "$soft"),
            text(100, 128, "ความชื้น {hum}%", 18, F5, "$fg"),
            text(76, 156, "กำลังสบาย", 18, F6, "#7CE3A1", when=[
                {"if": "hum<40", "text": "อากาศแห้ง ดื่มน้ำนะ", "color": "#FFD27A"},
                {"if": "hum>70", "text": "อากาศชื้น", "color": "$cool"},
                {"if": "temp>=35", "text": "ร้อนมาก! หลบแดด", "color": "$hot"},
                {"if": "nodata", "text": "กำลังอ่านค่า...", "color": "$soft"}]),
            box(14, -10, 292, 40, "$card", [
                text(14, 0, "PM2.5 {pm25} µg/m³", 15, F5, "$fg", "left-mid"),
                text(-14, 0, "{band_th}", 15, F6, "band", "right-mid"),
            ], id="air", align="bottom-left", radius=20),
            cog("$soft", "$card", "#21446A", "top-right", -10, 10),
        ]},
    ])


def classroom():
    pal = {"bg": "#FBF8F1", "ink": "#1D2B2F", "soft": "#66757A", "row": "#EFEAE0", "ok": "#2FA75B", "mid": "#E39A00", "no": "#D8352F"}
    def row(y, label, states):
        # states: (text, colour) for bands 1-2, band 3, bands 4-5
        (t0, c0), (t1, c1), (t2, c2) = states
        return box(10, y, 300, 38, "$row", [
            text(14, 0, label, 16, F5, "$ink", "left-mid"),
            box(-8, 0, 96, 26, c0, [text(0, 0, t0, 14, F6, "#FFFFFF", "center", when=[{"if": "band==3", "text": t1}, {"if": "band>=4", "text": t2}, {"if": "nodata", "text": "-"}])],
                align="right-mid", radius=13, when=[{"if": "band==3", "bg": c1}, {"if": "band>=4", "bg": c2}, {"if": "nodata", "bg": "$soft"}]),
        ], radius=10)
    return design("classroom", "Classroom board: what can we do today?", pal, [
        {"id": "main", "title": "Main", "bg": "$bg", "widgets": [
            box(0, 0, 320, 78, "band", [
                text(132, 8, "อากาศวันนี้", 14, F5, DARK),
                text(132, 30, "{band_th}", 24, F6, DARK, when=[{"if": "nodata", "text": "กำลังวัด..."}]),
                text(-12, 2, "{pm25}", 26, F6, DARK, "top-right"),
                text(-12, 10, "PM2.5", 11, F5, DARK, "top-right") | {"y": 38},
            ], id="banner", when=[{"if": "nodata", "bg": "#D9D4C8"}]),
            row(88, "เล่นกลางแจ้ง", [("ได้", "$ok"), ("ลดเวลา", "$mid"), ("งด", "$no")]),
            row(132, "เปิดหน้าต่าง", [("เปิดได้", "$ok"), ("เปิดได้", "$ok"), ("ปิดไว้", "$no")]),
            row(176, "ใส่หน้ากาก", [("ไม่ต้อง", "$ok"), ("ถ้าแพ้ฝุ่น", "$mid"), ("ควรใส่", "$no")]),
            text(14, -4, "{clock}", 13, F5, "$soft", "bottom-left"),
            text(-14, -4, "{device}", 13, F5, "$soft", "bottom-right"),
        ]},
        hi_page("$bg"),
    ])


def menu():
    pal = {"bg": "#16131F", "btn": "#2A2440", "press": "#3D3560", "fg": "#F3F0FA", "soft": "#9C94B8", "acc": "#B99CFF"}
    def button(y, label, sub, target, ic=None):
        kids = [text(16, 6, label, 18, F6, "$fg"), text(16, 30, sub, 13, F4, "$soft"), text(-16, 0, ">", 22, F6, "$acc", "right-mid")]
        return box(12, y, 296, 54, "$btn", kids, id=f"go_{target}", radius=12, pressed_bg="$press", on_click=target, ext_click=2)
    return design("menu", "Menu app: buttons that open pages", pal, [
        {"id": "main", "title": "Menu", "bg": "$bg", "widgets": [
            text(132, 10, "DustBoy", 22, F6, "$acc"),
            text(-16, 16, "{clock}", 16, F5, "$soft", "top-right"),
            button(50, "อากาศ", "PM2.5 {pm25} · {band_th}", "page:air"),
            button(112, "สภาพอากาศ", "{temp}°C · ความชื้น {hum}%", "page:weather"),
            button(174, "เครื่องนี้", "{device} · Wi-Fi", "page:about"),
        ]},
        {"id": "air", "title": "Air", "bg": "$bg", "timeout_ms": 20000, "widgets": [
            text(132, 12, "อากาศ", 20, F6, "$acc"),
            box(16, 46, 288, 128, "band", [
                text(16, 10, "PM2.5", 15, F5, DARK),
                text(16, 28, "{pm25}", 60, F6, DARK),
                text(-16, 16, "{band_th}", 20, F6, DARK, "top-right"),
                text(-16, -12, "PM10 {pm10} µg/m³", 14, F5, DARK, "bottom-right"),
            ], radius=14),
            back("$fg", "$btn", "$press"),
        ]},
        {"id": "weather", "title": "Weather", "bg": "$bg", "timeout_ms": 20000, "widgets": [
            text(132, 12, "สภาพอากาศ", 20, F6, "$acc"),
            box(16, 46, 140, 128, "$btn", [icon(14, 12, THERMO, 22, "$soft"), text(14, 46, "{temp.1}°", 40, F6, "$fg"), text(14, -10, "อุณหภูมิ", 13, F4, "$soft", "bottom-left")], radius=14),
            box(164, 46, 140, 128, "$btn", [icon(14, 12, DROP, 22, "$soft"), text(14, 46, "{hum}%", 40, F6, "$fg"), text(14, -10, "ความชื้น", 13, F4, "$soft", "bottom-left")], radius=14),
            back("$fg", "$btn", "$press"),
        ]},
        {"id": "about", "title": "About", "bg": "$bg", "timeout_ms": 20000, "widgets": [
            text(132, 12, "เครื่องนี้", 20, F6, "$acc"),
            *[x for i, (k, v) in enumerate([("ชื่อ", "{device}"), ("IP", "{ip}"), ("เวอร์ชัน", "{version}"), ("สัญญาณ", "{rssi} dBm")]) for x in
              (text(16, 50 + i * 28, k, 15, F4, "$soft"), text(120, 50 + i * 28, v, 15, F5, "$fg"))],
            back("$fg", "$btn", "$press"),
            box(-8, -8, 150, 34, "$btn", [icon(14, 0, WIFI, 16, "$acc", "left-mid"), text(38, 0, "ตั้งค่า Wi-Fi", 15, F5, "$fg", "left-mid")],
                id="settings", align="bottom-right", radius=17, pressed_bg="$press", on_click="settings", ext_click=6),
        ]},
    ])


def poster():
    return design("poster", "Poster: one huge number", {"ink": "#111111"}, [
        {"id": "main", "title": "Main", "bg": "#3BCCFF", "widgets": [
            box(0, 0, 320, 240, "band", id="bg", when=[{"if": "nodata", "bg": "#CCCCCC"}]),
            text(0, 22, "{pm25}", 128, F6, "$ink", "top-mid"),
            text(0, -40, "{band_en}", 24, F6, "$ink", "bottom-mid"),
            text(0, -14, "PM2.5  µg/m³  ·  {clock}", 14, F5, "$ink", "bottom-mid"),
            cog("$ink", "#FFFFFF", "#DDDDDD", "top-right", -8, 8) | {"bg_opa": 80},
        ]},
    ])


def terminal():
    g, dim = "#3DFF7A", "#1E8A43"
    lines = [("dustboy@{device}:~$ air --now", g), ("pm2.5 ....... {pm25} ug/m3", g), ("pm10 ........ {pm10} ug/m3", g),
             ("temp ........ {temp.1} C", g), ("humidity .... {hum} %", g), ("clock ....... {clock}", dim)]
    ws = [box(0, 0, 320, 240, "#020A05", id="glass")]
    ws += [text(132, 14, "DUSTBOY OS  v2", 15, F5, dim)]
    ws += [text(12, 48 + i * 21, t, 15, F5, c) for i, (t, c) in enumerate(lines)]
    ws += [text(12, 176, "status ......", 15, F5, g), text(128, 173, "{band_en}", 17, F6, "band", when=[{"if": "nodata", "text": "reading...", "color": dim}]),
           text(12, 204, "dustboy@{device}:~$", 15, F5, g),
           box(176, 208, 10, 16, g, id="cursor")]
    # scan lines: a faint dark line every 4 px
    ws += [box(0, y, 320, 1, "#000000", bg_opa=70) for y in range(2, 240, 4)]
    ws.append(box(-6, -6, 74, 26, "#020A05", [text(0, 0, "[setup]", 14, F5, dim, "center")], id="settings",
                  align="bottom-right", border_color=dim, border_w=1, pressed_bg="#0B2414", on_click="settings", ext_click=8))
    return design("terminal", "Green terminal: a phosphor screen", {}, [{"id": "main", "title": "Main", "bg": "#020A05", "widgets": ws}])


def matrix():
    """Moving: digital rain (type "rain"), typed text ("typing_ms") and a blinking cursor ("blink_ms")."""
    g, dim, glow = "#00FF41", "#0B7A2C", "#B8FFC9"
    rain_chars = "0123456789กขคฆงจฉชซญฎฐณดตถทธนบปผพฟภมยรลวศษสหอฮ"
    rain = dict(type="rain", chars=rain_chars, font=F5, size=13, color=g, speed=12, density=0.7, trail=9)
    red = [{"if": "band>=4", "color": "#FF3A37"}]   # the rain turns red when the air is bad
    main = [
        box(232, 0, 88, 240, None, id="rain", **rain, when=red),
        box(231, 0, 1, 240, dim, id="edge"),
        text(132, 16, "AIR MATRIX", 14, F6, dim),
        text(12, 52, "> wake up, {device}...", 14, F5, g, typing_ms=55, typing_repeat_ms=6000),
        text(12, 76, "> the dust has you.", 14, F5, dim, typing_ms=55, typing_repeat_ms=6000),
        text(12, 108, "{pm25}", 54, F6, glow, when=[{"if": "nodata", "text": "--"}]),
        text(12, 176, "PM2.5 ug/m3  ·  {clock}", 13, F5, dim),
        text(12, 196, "{band_en}", 17, F6, "band", when=[{"if": "band>=4", "blink_ms": 500}, {"if": "nodata", "text": "reading..."}]),
        box(140, 219, 7, 13, g, id="cursor", blink_ms=530),
        text(12, 216, "follow the white rabbit", 11, F4, dim, id="rabbit"),
        box(-100, -8, 34, 34, "#001A08", [icon(0, 0, COG, 18, g, "center")], id="settings", align="bottom-right",
            radius=17, border_color=dim, border_w=1, pressed_bg="#003A12", on_click="settings", ext_click=8),
    ]
    hi = {"id": "hi", "title": "Hi (wake word)", "bg": "#000000", "show_on": "wake", "timeout_ms": 5000, "widgets": [
        box(0, 0, 320, 240, None, id="rain_all", **rain, when=red),
        box(0, 22, 220, 120, "#000000", [
            text(0, 18, "สวัสดี!", 30, F6, glow, "top-mid", typing_ms=90, typing_repeat_ms=900),
            text(0, 70, "PM2.5  {pm25}  µg/m³", 15, F5, "band", "top-mid", typing_ms=40,
                 when=[{"if": "nodata", "text": "กำลังอ่านค่า..."}]),
        ], id="hi_card", align="center", radius=10, border_color=g, border_w=1, bg_opa=225),
    ]}
    return design("matrix", "Matrix: digital rain that turns red in bad air", {}, [
        {"id": "main", "title": "Main", "bg": "#000000", "widgets": main}, hi])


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
    "matrix": (matrix, "Moving: digital rain, typed text, a blinking cursor. The rain turns red in bad air.", ["animated", "retro"]),
}
EXISTING = {
    "classic": ("Classic", "The NC28's own screen: colour hero card, temperature, humidity.", ["original"]),
    "night": ("Night", "The classic layout in dark colours.", ["original", "dark"]),
    "vfd": ("VFD", "Black glass and glowing digits, with a five-band meter.", ["retro"]),
    "retro-blue": ("Retro Blue", "An 8-bit home computer boot screen.", ["retro"]),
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
