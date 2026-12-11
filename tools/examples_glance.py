"""Examples you read at a glance: traffic light, face, desk clock, tiles, meter (tools/examples.py)."""
from examples_kit import *  # noqa: F401,F403  the widgets and constants


# ------------------------------------------------------------------ the examples
def traffic_light():
    off = {"r": "#3A1D1D", "y": "#3A3519", "g": "#173A22"}
    lamp = lambda y, k, on, cond: box(12, y, 54, 54, off[k], radius=27, id=f"lamp_{k}", border_color="#0B0D10", border_w=3,
                                      when=[{"if": cond, "bg": on}, {"if": "nodata", "bg": off[k]}])
    return design("traffic-light", "Traffic light: can we play outside?", {"bg": "#14171B", "pole": "#262B31", "soft": "#9AA4AE"}, [
        {"id": "main", "title": "Main", "bg": "$bg", "widgets": [
            box(24, 50, 78, 182, "$pole", [
                lamp(6, "r", "#CD0000", "band>=4"),
                lamp(64, "y", "#FFD400", "band==3"),
                lamp(122, "g", "#3BD16F", "band<=2"),
            ], id="housing", radius=20),
            text(132, 22, "ออกไปเล่นได้ไหม?", 18, F5, "$soft"),
            text(132, 54, "ได้เลย!", 40, F6, "#3BD16F", when=[
                {"if": "band==3", "text": "เล่นสั้นๆ", "color": "#FFD400"},
                {"if": "band>=4", "text": "อยู่ในห้อง", "color": "#CD0000"},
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
