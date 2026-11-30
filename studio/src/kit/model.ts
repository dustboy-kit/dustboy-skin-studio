// DustBoy Kit (ESP32-C3 + SSD1306 128x32): the design model and the ESPHome code generator.
//
// A Kit design becomes ONE C++ display lambda. The Studio previews that same lambda text
// (run.ts translates it to JS and draws it with the Kit's own engine and baked fonts), so the
// preview and the firmware draw from the same characters.
//
// Every expression here is written so C++ and the JS translation agree: no integer division
// (x / n becomes (x - x % n) / n), no float suffixes, no arrays, no strings built at runtime.
import FONTS_YAML from "./vendor/fonts.yaml?raw";
import BASE_YAML from "./vendor/oled-base.yaml?raw";

export const KIT_W = 128;
export const KIT_H = 32;

export type Align = "TOP_LEFT" | "TOP_CENTER" | "TOP_RIGHT" | "CENTER_LEFT" | "CENTER" | "CENTER_RIGHT";
export type When = "always" | "good" | "fair" | "bad" | "wifi" | "nowifi";
export type Src = "pm1" | "pm25" | "pm10";
export type TextFont = "header" | "label";

type Base = { id: string; when: When };
export type KitWidget = Base & (
  | { type: "text"; x: number; y: number; font: TextFont; align: Align; text: string }
  | { type: "value"; x: number; y: number; font: "value" | TextFont; align: Align; src: Src }
  | { type: "big"; x: number; y: number; h: number; src: Src }          // x = right edge of the number
  | { type: "bigclock"; x: number; y: number; h: number; blink: boolean } // HH:MM in segments, x = left edge
  | { type: "bar"; x: number; y: number; w: number; h: number; src: Src; max: number }
  | { type: "rect"; x: number; y: number; w: number; h: number; fill: boolean }
  | { type: "line"; x: number; y: number; x2: number; y2: number }
  | { type: "circle"; x: number; y: number; r: number; fill: boolean }
  | { type: "clock"; x: number; y: number; font: TextFont; align: Align }
  | { type: "wifi"; x: number; y: number }
  | { type: "mqtt"; x: number; y: number }
  | { type: "status" }                                                   // the firmware's own top bar
);
export type KitType = KitWidget["type"];
export type KitPage = { id: string; title: string; seconds: number; widgets: KitWidget[] };
export type KitDesign = { kind: "dustboy-kit-oled"; version: 1; name: string; pages: KitPage[] };

export const SRC_LABEL: Record<Src, string> = { pm1: "PM1", pm25: "PM2.5", pm10: "PM10" };
const SRC_CPP: Record<Src, string> = { pm1: "id(pms_pm1).state", pm25: "id(pms_pm25).state", pm10: "id(pms_pm10).state" };
export const WHEN_LABEL: Record<When, string> = {
  always: "always", good: "PM2.5 good", fair: "PM2.5 fair", bad: "PM2.5 bad", wifi: "Wi-Fi on", nowifi: "Wi-Fi off",
};
const WHEN_CPP: Record<When, string> = {
  always: "", good: "band == 0", fair: "band == 1", bad: "band == 2",
  wifi: "id(wifi_component).is_connected()", nowifi: "!id(wifi_component).is_connected()",
};

let n = 0;
export const newId = () => `w${Date.now().toString(36)}${(n++).toString(36)}`;

export function makeWidget(type: KitType): KitWidget {
  const b = { id: newId(), when: "always" as When };
  switch (type) {
    case "text": return { ...b, type, x: 4, y: 14, font: "header", align: "TOP_LEFT", text: "Hello!" };
    case "value": return { ...b, type, x: 64, y: 14, font: "value", align: "TOP_CENTER", src: "pm25" };
    case "big": return { ...b, type, x: 60, y: 13, h: 17, src: "pm25" };
    case "bigclock": return { ...b, type, x: 4, y: 4, h: 24, blink: true };
    case "bar": return { ...b, type, x: 4, y: 26, w: 120, h: 5, src: "pm25", max: 100 };
    case "rect": return { ...b, type, x: 10, y: 14, w: 30, h: 12, fill: false };
    case "line": return { ...b, type, x: 0, y: 12, x2: 127, y2: 12 };
    case "circle": return { ...b, type, x: 100, y: 21, r: 6, fill: false };
    case "clock": return { ...b, type, x: 124, y: 14, font: "header", align: "TOP_RIGHT" };
    case "wifi": return { ...b, type, x: 74, y: 0 };
    case "mqtt": return { ...b, type, x: 68, y: 5 };
    case "status": return { ...b, type };
  }
}

export const KIT_TEMPLATES: { id: string; label: string; desc: string; tags: string[]; make: () => KitDesign }[] = [
  { id: "starter", label: "Big PM2.5 + all three", desc: "The status bar, a big PM2.5, then PM1 / PM2.5 / PM10 side by side.", tags: ["original"], make: () => starterKit() },
  { id: "plain", label: "Original Kit screen", desc: "The screen the Kit ships with: three readings.", tags: ["original"], make: () => plainKit() },
  { id: "vfd", label: "VFD clock", desc: "Segment-digit clock with a blinking colon, then a big PM2.5.", tags: ["clock", "retro"], make: () => vfdKit() },
  { id: "face", label: "Smiley face", desc: "A face that smiles, goes flat or frowns with the air.", tags: ["kids", "fun"], make: () => faceKit() },
  { id: "traffic", label: "Traffic light", desc: "Three lamps: green, yellow or red for the PM2.5 now.", tags: ["kids"], make: () => trafficKit() },
  { id: "meter", label: "Bar meter", desc: "PM2.5 as a bar from 0 to 100, with marks at 25 and 50.", tags: ["chart"], make: () => meterKit() },
  { id: "poster", label: "Poster number", desc: "One huge PM2.5 number and nothing else to read.", tags: ["minimal"], make: () => posterKit() },
  { id: "rotate", label: "Three big pages", desc: "PM1, PM2.5 and PM10 each get the whole screen, in turn.", tags: ["pages"], make: () => rotateKit() },
  { id: "clock", label: "Desk clock", desc: "Only the time, as big as the screen allows.", tags: ["clock"], make: () => clockKit() },
];

const kw = (t: KitType, p: Partial<KitWidget> = {}) => ({ ...makeWidget(t), ...p }) as KitWidget;
const band3 = (x: number, y: number, align: Align = "TOP_LEFT", font: TextFont = "header"): KitWidget[] => [
  kw("text", { x, y, font, align, text: "GOOD", when: "good" }),
  kw("text", { x, y, font, align, text: "FAIR", when: "fair" }),
  kw("text", { x, y, font, align, text: "BAD!", when: "bad" }),
];

function faceKit(): KitDesign {
  const l = (x: number, y: number, x2: number, y2: number, when: When) => kw("line", { x, y, x2, y2, when });
  return {
    kind: "dustboy-kit-oled", version: 1, name: "smiley-face",
    pages: [{ id: "f", title: "Face", seconds: 6, widgets: [
      kw("circle", { x: 16, y: 16, r: 15 }),
      kw("circle", { x: 11, y: 11, r: 2, fill: true }),
      kw("circle", { x: 21, y: 11, r: 2, fill: true }),
      l(9, 18, 12, 22, "good"), l(12, 22, 20, 22, "good"), l(20, 22, 23, 18, "good"),
      l(10, 21, 22, 21, "fair"),
      l(9, 24, 12, 20, "bad"), l(12, 20, 20, 20, "bad"), l(20, 20, 23, 24, "bad"),
      kw("text", { x: 38, y: 1, font: "label", text: "THE AIR IS" }),
      ...band3(38, 11),
      kw("text", { x: 38, y: 23, font: "label", text: "PM2.5 {pm25}" }),
      kw("wifi", { x: 118, y: 22, when: "nowifi" }),
    ] }],
  };
}

function trafficKit(): KitDesign {
  const lamp = (x: number, when: When) => [kw("circle", { x, y: 16, r: 9 }), kw("circle", { x, y: 16, r: 6, fill: true, when })];
  return {
    kind: "dustboy-kit-oled", version: 1, name: "traffic-light",
    pages: [{ id: "t", title: "Lamps", seconds: 6, widgets: [
      kw("rect", { x: 0, y: 3, w: 62, h: 26 }),
      ...lamp(11, "bad"), ...lamp(31, "fair"), ...lamp(51, "good"),
      kw("text", { x: 68, y: 1, font: "label", text: "PLAY OUT?" }),
      kw("text", { x: 68, y: 11, font: "header", text: "YES!", when: "good" }),
      kw("text", { x: 68, y: 11, font: "header", text: "SHORT", when: "fair" }),
      kw("text", { x: 68, y: 11, font: "header", text: "STAY IN", when: "bad" }),
      kw("text", { x: 68, y: 23, font: "label", text: "PM2.5 {pm25}" }),
    ] }],
  };
}

function meterKit(): KitDesign {
  return {
    kind: "dustboy-kit-oled", version: 1, name: "bar-meter",
    pages: [{ id: "m", title: "Meter", seconds: 6, widgets: [
      kw("text", { x: 2, y: 0, font: "label", text: "PM2.5" }),
      kw("value", { x: 126, y: 0, font: "header", align: "TOP_RIGHT", src: "pm25" }),
      ...band3(40, 0, "TOP_LEFT", "label"),
      kw("rect", { x: 1, y: 12, w: 126, h: 10 }),
      kw("bar", { x: 3, y: 14, w: 122, h: 6, src: "pm25", max: 100 }),
      kw("line", { x: 33, y: 22, x2: 33, y2: 24 }),
      kw("line", { x: 64, y: 22, x2: 64, y2: 24 }),
      kw("text", { x: 2, y: 24, font: "label", text: "0" }),
      kw("text", { x: 33, y: 24, font: "label", align: "TOP_CENTER", text: "25" }),
      kw("text", { x: 64, y: 24, font: "label", align: "TOP_CENTER", text: "50" }),
      kw("text", { x: 126, y: 24, font: "label", align: "TOP_RIGHT", text: "100" }),
    ] }],
  };
}

function posterKit(): KitDesign {
  return {
    kind: "dustboy-kit-oled", version: 1, name: "poster",
    pages: [{ id: "p", title: "Number", seconds: 6, widgets: [
      kw("big", { x: 88, y: 2, h: 28, src: "pm25" }),
      kw("text", { x: 94, y: 2, font: "label", text: "PM2.5" }),
      ...band3(94, 14),
    ] }],
  };
}

function rotateKit(): KitDesign {
  const page = (id: string, label: string, src: Src): KitPage => ({ id, title: label, seconds: 3, widgets: [
    kw("text", { x: 2, y: 2, font: "header", text: label }),
    kw("text", { x: 2, y: 20, font: "label", text: "ug/m3" }),
    kw("big", { x: 124, y: 3, h: 26, src }),
  ] });
  return { kind: "dustboy-kit-oled", version: 1, name: "three-pages", pages: [page("a", "PM1", "pm1"), page("b", "PM2.5", "pm25"), page("c", "PM10", "pm10")] };
}

function clockKit(): KitDesign {
  return {
    kind: "dustboy-kit-oled", version: 1, name: "desk-clock",
    pages: [{ id: "c", title: "Clock", seconds: 10, widgets: [
      kw("bigclock", { x: 14, y: 1, h: 30, blink: true }),
      kw("wifi", { x: 118, y: 22, when: "nowifi" }),
    ] }],
  };
}

function vfdKit(): KitDesign {
  const w = (t: KitType, p: Partial<KitWidget> = {}) => ({ ...makeWidget(t), ...p }) as KitWidget;
  return {
    kind: "dustboy-kit-oled", version: 1, name: "vfd-clock",
    pages: [
      { id: "c", title: "Clock", seconds: 8, widgets: [
        w("bigclock", { x: 2, y: 4, h: 24, blink: true }),
        w("line", { x: 82, y: 2, x2: 82, y2: 29 }),
        w("text", { x: 103, y: 1, font: "label", align: "TOP_CENTER", text: "PM2.5" }),
        w("value", { x: 103, y: 10, font: "value", align: "TOP_CENTER", src: "pm25" }),
        w("text", { x: 103, y: 23, font: "label", align: "TOP_CENTER", text: "GOOD", when: "good" }),
        w("text", { x: 103, y: 23, font: "label", align: "TOP_CENTER", text: "FAIR", when: "fair" }),
        w("text", { x: 103, y: 23, font: "label", align: "TOP_CENTER", text: "BAD!", when: "bad" }),
        w("wifi", { x: 118, y: 22, when: "nowifi" }),
      ] },
      { id: "p", title: "Big PM2.5", seconds: 4, widgets: [
        w("text", { x: 2, y: 1, font: "label", text: "PM2.5" }),
        w("text", { x: 2, y: 10, font: "label", text: "ug/m3" }),
        w("big", { x: 96, y: 3, h: 26, src: "pm25" }),
        w("text", { x: 113, y: 12, font: "label", align: "TOP_CENTER", text: "GOOD", when: "good" }),
        w("text", { x: 113, y: 12, font: "label", align: "TOP_CENTER", text: "FAIR", when: "fair" }),
        w("text", { x: 113, y: 12, font: "label", align: "TOP_CENTER", text: "BAD!", when: "bad" }),
      ] },
    ],
  };
}

function plainKit(): KitDesign {
  const d = starterKit();
  return { ...d, name: "kit-original", pages: [{ ...d.pages[1], title: "Readings", seconds: 5 }] };
}

export function starterKit(): KitDesign {
  const w = (t: KitType, p: Partial<KitWidget> = {}) => ({ ...makeWidget(t), ...p }) as KitWidget;
  return {
    kind: "dustboy-kit-oled", version: 1, name: "my-kit-screen",
    pages: [
      {
        id: "p1", title: "Big PM2.5", seconds: 6, widgets: [
          w("status"),
          w("text", { x: 2, y: 13, font: "label", text: "PM2.5" }),
          w("big", { x: 74, y: 13, h: 17, src: "pm25" }),
          w("text", { x: 78, y: 15, font: "label", text: "ug/m3" }),
          w("text", { x: 78, y: 23, font: "label", text: "GOOD", when: "good" }),
          w("text", { x: 78, y: 23, font: "label", text: "FAIR", when: "fair" }),
          w("text", { x: 78, y: 23, font: "label", text: "BAD!", when: "bad" }),
        ],
      },
      {
        id: "p2", title: "All three", seconds: 4, widgets: [
          w("status"),
          w("line", { x: 42, y: 11, x2: 42, y2: 31 }),
          w("line", { x: 85, y: 11, x2: 85, y2: 31 }),
          w("text", { x: 21, y: 11, font: "label", align: "TOP_CENTER", text: "PM1" }),
          w("text", { x: 64, y: 11, font: "label", align: "TOP_CENTER", text: "PM2.5" }),
          w("text", { x: 106, y: 11, font: "label", align: "TOP_CENTER", text: "PM10" }),
          w("value", { x: 21, y: 19, src: "pm1" }),
          w("value", { x: 64, y: 19, src: "pm25" }),
          w("value", { x: 106, y: 19, src: "pm10" }),
        ],
      },
    ],
  };
}

// ---- glyph coverage: a character outside a font is a hollow box on the OLED, with no error
export type GlyphSets = Record<string, Set<string>>;
export function glyphProblems(d: KitDesign, sets: GlyphSets): string[] {
  const out: string[] = [];
  d.pages.forEach((p) => p.widgets.forEach((w) => {
    if (w.type !== "text") return;
    const set = sets["font_" + w.font];
    const bad = [...new Set([...plainText(w.text)].filter((c) => !set?.has(c)))];
    if (bad.length) out.push(`"${p.title}": "${w.text}" has ${bad.map((c) => `"${c}"`).join(" ")}, not in the ${w.font} font (shows as a box)`);
  }));
  return out;
}

// Tokens a text can hold. {device} is the ESPHome substitution; PM values print as whole numbers.
const TOKENS: Record<string, string> = { "{pm1}": SRC_CPP.pm1, "{pm25}": SRC_CPP.pm25, "{pm10}": SRC_CPP.pm10 };
const plainText = (s: string) => s.replace(/\{pm1\}|\{pm25\}|\{pm10\}|\{device\}/g, "");

const int = (v: number, lo = -999, hi = 999) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
const cstr = (s: string) => JSON.stringify(s.replace(/\$/g, ""));   // "$" would start an ESPHome substitution
const fontId = (f: string) => `id(font_${f})`;

function textCpp(w: Extract<KitWidget, { type: "text" }>): string {
  const args: string[] = [];
  let fmt = "";
  const parts = w.text.replace(/\$/g, "").split(/(\{pm1\}|\{pm25\}|\{pm10\}|\{device\})/);
  for (const p of parts) {
    if (p in TOKENS) { fmt += "%.0f"; args.push(TOKENS[p]); }
    else if (p === "{device}") fmt += "${device_id}";
    else fmt += args.length || parts.some((q) => q in TOKENS) ? p.replace(/%/g, "%%") : p;
  }
  if (!fmt) return "";
  const head = `${int(w.x)}, ${int(w.y)}, ${fontId(w.font)}, TextAlign::${w.align}`;
  return args.length
    ? `it.printf(${head}, ${JSON.stringify(fmt)}, ${args.join(", ")});`
    : `it.print(${head}, ${JSON.stringify(fmt)});`;
}

// Seven-segment digits drawn with filled rectangles: any height, same pixels in C++ and JS.
export function segGeom(h0: number) {
  const h = int(h0, 7, 32), dw = Math.max(4, Math.round(h * 0.55)), th = Math.max(1, Math.round(h / 8));
  return { h, dw, th, m: Math.floor((h - th) / 2), gap: Math.max(1, Math.round(h / 8)) };
}
const SEG_MASK = "d == 0 ? 0x3F : d == 1 ? 0x06 : d == 2 ? 0x5B : d == 3 ? 0x4F : d == 4 ? 0x66 : d == 5 ? 0x6D : d == 6 ? 0x7D : d == 7 ? 0x07 : d == 8 ? 0x7F : d == 9 ? 0x6F : 0x40";
function segLines(x: string, y: number, g: ReturnType<typeof segGeom>, pad: string): string[] {
  const { h, dw, th, m } = g;
  const seg = (bit: number, xx: string, yy: number, ww: number, hh: number) => `${pad}if (m & ${bit}) it.filled_rectangle(${xx}, ${yy}, ${ww}, ${hh});`;
  const xr = (o: number) => (o ? `${x} + ${o}` : x);
  return [
    seg(1, xr(0), y, dw, th), seg(2, xr(dw - th), y, th, m + th), seg(4, xr(dw - th), y + m, th, h - m),
    seg(8, xr(0), y + h - th, dw, th), seg(16, xr(0), y + m, th, h - m), seg(32, xr(0), y, th, m + th), seg(64, xr(0), y + m, dw, th),
  ];
}
function bigClockCpp(w: Extract<KitWidget, { type: "bigclock" }>): string[] {
  const g = segGeom(w.h), x = int(w.x), y = int(w.y), colon = Math.max(2, g.th) + 2 * g.gap;
  const dot = Math.max(1, g.th);
  return [
    "{",
    "  const auto now = id(network_time).now();",
    "  const bool ok = now.is_valid();",
    "  for (int k = 0; k < 4; k++) {",
    "    const int v = ok ? (k < 2 ? now.hour : now.minute) : -1;",
    "    const int d = v < 0 ? -1 : (k == 0 || k == 2) ? (v - v % 10) / 10 : v % 10;",
    `    const int m = ${SEG_MASK};`,
    `    const int xd = ${x} + k * ${g.dw + g.gap} + (k >= 2 ? ${colon} : 0);`,
    ...segLines("xd", y, g, "    "),
    "  }",
    w.blink ? "  if (!ok || millis() % 1000 < 500) {" : "  {",
    `    it.filled_rectangle(${x + 2 * (g.dw + g.gap) + g.gap - 1}, ${y + Math.round(g.h * 0.3)}, ${dot}, ${dot});`,
    `    it.filled_rectangle(${x + 2 * (g.dw + g.gap) + g.gap - 1}, ${y + Math.round(g.h * 0.7) - dot + 1}, ${dot}, ${dot});`,
    "  }",
    "}",
  ];
}
function bigCpp(w: Extract<KitWidget, { type: "big" }>): string[] {
  const g = segGeom(w.h);
  return [
    "{",
    `  int v = (int) std::round(${SRC_CPP[w.src]});`,
    "  v = std::max(0, std::min(999, v));",
    `  int xd = ${int(w.x) - g.dw};`,
    "  for (int k = 0; k < 3; k++) {",
    "    if (k > 0 && v == 0) break;",
    "    const int d = v % 10;",
    "    v = (v - d) / 10;",
    `    const int m = ${SEG_MASK};`,
    ...segLines("xd", int(w.y), g, "    "),
    `    xd -= ${g.dw + g.gap};`,
    "  }",
    "}",
  ];
}

// The firmware's own top bar (clock or Wi-Fi countdown, MQTT dot, Wi-Fi icon, device id),
// the same logic as packages/oled.yaml with its integer divisions written out.
const STATUS_CPP = `if (id(wifi_component).is_connected()) {
  const auto now = id(network_time).now();
  if (now.is_valid()) {
    it.strftime(0, -1, id(font_header), TextAlign::TOP_LEFT, "%H:%M", now);
  } else {
    it.print(0, -1, id(font_header), TextAlign::TOP_LEFT, "--:--");
  }
} else {
  const uint32_t disconnected_since = id(wifi_disconnected_since_ms);
  const uint32_t disconnected_ms = disconnected_since == 0 ? millis() : (uint32_t) (millis() - disconnected_since);
  const uint32_t timeout_seconds = \${wifi_ap_timeout_seconds};
  const uint32_t ap_active_seconds = \${wifi_ap_active_timeout_minutes} * 60UL;
  const uint32_t elapsed_seconds = (disconnected_ms - disconnected_ms % 1000UL) / 1000UL;
  if (elapsed_seconds < timeout_seconds) {
    it.printf(0, -1, id(font_header), TextAlign::TOP_LEFT, "(%lus)", timeout_seconds - elapsed_seconds);
  } else if (elapsed_seconds < timeout_seconds + ap_active_seconds) {
    const uint32_t remaining_seconds = ap_active_seconds - (elapsed_seconds - timeout_seconds);
    if (remaining_seconds >= 60) {
      const uint32_t r = remaining_seconds + 59;
      it.printf(0, -1, id(font_header), TextAlign::TOP_LEFT, "(AP %lum)", (r - r % 60) / 60);
    } else {
      it.printf(0, -1, id(font_header), TextAlign::TOP_LEFT, "(AP %lus)", remaining_seconds);
    }
  } else {
    it.print(0, -1, id(font_header), TextAlign::TOP_LEFT, "(AP 0s)");
  }
}
if (id(mqtt_connected)) {
  it.filled_circle(68, 5, 3);
} else {
  it.circle(68, 5, 3);
}
it.print(74, 0, id(font_icons), id(wifi_component).is_connected() ? "\u{F05A9}" : "\u{F05AA}");
it.print(124, -1, id(font_header), TextAlign::TOP_RIGHT, "\${device_id}");
it.horizontal_line(0, 11, 128);`;

function widgetCpp(w: KitWidget): string[] {
  switch (w.type) {
    case "text": { const s = textCpp(w); return s ? [s] : []; }
    case "value":
      return [`it.printf(${int(w.x)}, ${int(w.y)}, ${fontId(w.font)}, TextAlign::${w.align}, "%.0f", ${SRC_CPP[w.src]});`];
    case "big": return bigCpp(w);
    case "bigclock": return bigClockCpp(w);
    case "bar": {
      const x = int(w.x), y = int(w.y), bw = int(w.w, 5, 128), bh = int(w.h, 3, 32), max = int(w.max, 1, 999);
      return [
        "{",
        `  float bv = ${SRC_CPP[w.src]};`,
        "  if (bv < 0) bv = 0;",
        `  if (bv > ${max}) bv = ${max};`,
        `  it.rectangle(${x}, ${y}, ${bw}, ${bh});`,
        `  it.filled_rectangle(${x + 1}, ${y + 1}, (int) std::floor(bv * ${bw - 2} / ${max}), ${bh - 2});`,
        "}",
      ];
    }
    case "rect":
      return [`it.${w.fill ? "filled_rectangle" : "rectangle"}(${int(w.x)}, ${int(w.y)}, ${int(w.w, 1, 128)}, ${int(w.h, 1, 32)});`];
    case "line": return [`it.line(${int(w.x)}, ${int(w.y)}, ${int(w.x2)}, ${int(w.y2)});`];
    case "circle": return [`it.${w.fill ? "filled_circle" : "circle"}(${int(w.x)}, ${int(w.y)}, ${int(w.r, 1, 32)});`];
    case "clock":
      return [
        "{",
        "  const auto now = id(network_time).now();",
        `  if (now.is_valid()) it.strftime(${int(w.x)}, ${int(w.y)}, ${fontId(w.font)}, TextAlign::${w.align}, "%H:%M", now);`,
        `  else it.print(${int(w.x)}, ${int(w.y)}, ${fontId(w.font)}, TextAlign::${w.align}, "--:--");`,
        "}",
      ];
    case "wifi":
      return [`it.print(${int(w.x)}, ${int(w.y)}, id(font_icons), id(wifi_component).is_connected() ? "\u{F05A9}" : "\u{F05AA}");`];
    case "mqtt":
      return [`if (id(mqtt_connected)) it.filled_circle(${int(w.x)}, ${int(w.y)}, 3); else it.circle(${int(w.x)}, ${int(w.y)}, 3);`];
    case "status": return STATUS_CPP.split("\n");
  }
}

const ind = (lines: string[], s: string) => lines.map((l) => (l ? s + l : l));

/** The display lambda body (C++). The firmware's boot splash, sensor warm-up and sensor-error
 *  screens come first and are not part of the design: logic stays in the firmware. */
export function kitLambda(d: KitDesign): string {
  const L: string[] = [];
  L.push(
    `// ${d.name || "design"}: made in DustBoy Skin Studio`,
    "const uint32_t splash_duration_ms = ${splash_seconds} * 1000UL;",
    "if (millis() < splash_duration_ms) {",
    '  it.print(64, 5, id(font_header), TextAlign::TOP_CENTER, "Dustboy Kit For Kids");',
    "  it.rectangle(14, 24, 100, 6);",
    "  it.filled_rectangle(16, 26, (int) std::floor(millis() * 96.0 / splash_duration_ms), 2);",
    "  return;",
    "}",
    "const bool warming = millis() < (${warmup_seconds} * 1000UL);",
    "const bool stale = id(last_pms_update_ms) == 0 ||",
    "                   (uint32_t) (millis() - id(last_pms_update_ms)) > (${stale_seconds} * 1000UL);",
    "if (warming || stale || !id(pms_pm25).has_state()) {",
    ...ind(STATUS_CPP.split("\n"), "  "),
    '  it.print(64, 18, id(font_header), TextAlign::CENTER, warming ? "CHECKING SENSOR..." : "SENSOR ERROR");',
    "  return;",
    "}",
    "const float pm25_now = id(pms_pm25).state;",
    "const int band = pm25_now <= ${good_limit} ? 0 : (pm25_now <= ${fair_limit} ? 1 : 2);",
  );
  const pages = d.pages.length ? d.pages : [{ id: "p", title: "", seconds: 5, widgets: [] }];
  const secs = pages.map((p) => int(p.seconds, 1, 600));
  const total = secs.reduce((a, b) => a + b, 0);
  if (pages.length > 1) {
    L.push(`const uint32_t up_s = (millis() - millis() % 1000UL) / 1000UL;`, `const uint32_t cycle = up_s % ${total}UL;`, "int page = 0;");
    let acc = 0;
    for (let i = 1; i < pages.length; i++) { acc += secs[i - 1]; L.push(`if (cycle >= ${acc}) page = ${i};`); }
  } else L.push("const int page = 0;");
  pages.forEach((p, i) => {
    L.push(`if (page == ${i}) {  // ${p.title.replace(/[\r\n]/g, " ")}`);
    for (const w of p.widgets) {
      const body = widgetCpp(w);
      if (!body.length) continue;
      const cond = WHEN_CPP[w.when] || "";
      if (cond) L.push(`  if (${cond}) {`, ...ind(body, "    "), "  }");
      else L.push(...ind(body, "  "));
    }
    L.push("}");
  });
  return L.join("\n");
}

/** Start second of each page inside the cycle (the preview uses it to show one page). */
export function pageStarts(d: KitDesign): { starts: number[]; total: number } {
  const secs = d.pages.map((p) => int(p.seconds, 1, 600));
  const starts: number[] = [];
  let acc = 0;
  for (const s of secs) { starts.push(acc); acc += s; }
  return { starts, total: Math.max(1, acc) };
}

/** A drop-in replacement for packages/oled.yaml in dustboy-kit/esp32c3-pm25-monitor. */
export function kitPackageYaml(d: KitDesign): string {
  const lambda = kitLambda(d).split("\n").map((l) => (l ? "      " + l : "")).join("\n");
  return [
    `# DustBoy Kit OLED screen "${(d.name || "design").replace(/[\r\n]/g, " ")}", made in DustBoy Skin Studio.`,
    "# Use: save this file over packages/oled.yaml in dustboy-kit/esp32c3-pm25-monitor,",
    "# then run:  esphome run dbk.yaml   (or your workshop.yaml)",
    "",
    BASE_YAML.trimEnd(),
    "",
    FONTS_YAML.replace(/^#.*\n/, "").trimEnd(),
    "",
    "display:",
    "  - platform: ssd1306_i2c",
    "    id: oled",
    "    i2c_id: oled_bus",
    "    model: SSD1306 128x32",
    "    address: 0x3C",
    "    update_interval: 1s",
    "    lambda: |-",
    lambda,
    "",
  ].join("\n");
}
