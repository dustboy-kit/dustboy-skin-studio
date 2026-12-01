"""Examples with more pages or motion: weather, classroom, menu, poster, terminal, matrix (tools/examples.py)."""
from examples_kit import *  # noqa: F401,F403  the widgets and constants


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


def matrix(full=False):
    """Moving: digital rain (type "rain"), typed text ("typing_ms") and a blinking cursor ("blink_ms").
    The rain falls in a strip on the right, behind a thin edge line (the default, Nat 2026-12-01);
    full=True rains over the whole screen and flows around the text."""
    g, dim, glow = "#00FF41", "#0B7A2C", "#B8FFC9"
    rain_chars = "0123456789กขคฆงจฉชซญฎฐณดตถทธนบปผพฟภมยรลวศษสหอฮ"
    rain = dict(type="rain", chars=rain_chars, font=F5, size=13, color=g, speed=12, density=0.7, trail=9)
    red = [{"if": "band>=4", "color": "#FF3A37"}]   # the rain turns red when the air is bad
    if full:
        falling = [box(0, 0, 320, 240, None, id="rain", **{**rain, "density": 0.55}, when=red)]   # all over: it flows around the text
    else:
        falling = [box(232, 0, 88, 240, None, id="rain", **rain, when=red), box(231, 0, 1, 240, dim, id="edge")]
    main = falling + [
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
    name, title = ("matrix-full", "Matrix full: digital rain over the whole screen") if full \
        else ("matrix", "Matrix: digital rain that turns red in bad air")
    return design(name, title, {}, [{"id": "main", "title": "Main", "bg": "#000000", "widgets": main}, hi])


def matrix_full():
    return matrix(full=True)
