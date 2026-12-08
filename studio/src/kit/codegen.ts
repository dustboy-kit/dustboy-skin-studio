// DustBoy Kit: glyph checks and the ESPHome code generator (one C++ display lambda; run.ts previews the same text).
import FONTS_YAML from "./vendor/fonts.yaml?raw";
import BASE_YAML from "./vendor/oled-base.yaml?raw";
import { KIT_H, KIT_W, SRC_CPP, WHEN_CPP, pageMs, type Align, type KitDesign, type KitPage, type KitWidget } from "./model";
import { runs } from "./sprite";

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
    case "sprite": return spriteCpp(w);
  }
}

// A sprite: one block per frame, each lit run of pixels one filled_rectangle (no arrays: the preview runs this too).
function spriteCpp(w: Extract<KitWidget, { type: "sprite" }>): string[] {
  const sw = int(w.w, 1, 128), sh = int(w.h, 1, 32), x = int(w.x), y = int(w.y), n = Math.max(1, Math.min(16, w.frames.length));
  const ms = int(w.frame_ms, 50, 60000);
  const L = ["{"];
  if (n > 1) L.push(`  const uint32_t fr = ((millis() - millis() % ${ms}UL) / ${ms}UL) % ${n}UL;`);
  w.frames.slice(0, n).forEach((f, k) => {
    const r = runs(f, sw, sh);
    if (!r.length) return;
    L.push(n > 1 ? `  if (fr == ${k}) {` : "  {");
    for (const [rx, ry, len] of r) L.push(`    it.filled_rectangle(${x + rx}, ${y + ry}, ${len}, 1);`);
    L.push("  }");
  });
  L.push("}");
  return L;
}
/** True when the design moves faster than once a second: the display then redraws every 100 ms. */
export function needsFast(d: KitDesign): boolean {
  return d.pages.some((p) => pageMs(p) % 1000 !== 0 || p.widgets.some((w) => w.type === "sprite" && w.frames.length > 1));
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
  const pages: KitPage[] = d.pages.length ? d.pages : [{ id: "p", title: "", seconds: 5, widgets: [] }];
  // Pages take turns for their ms; a page whose "when" does not hold is left out of the turn.
  L.push("const uint32_t t_ms = millis();");
  pages.forEach((p, i) => L.push(`const bool ok${i} = ${WHEN_CPP[p.when ?? "always"] || "true"};`));
  L.push(`const uint32_t total = ${pages.map((p, i) => `(ok${i} ? ${pageMs(p)}UL : 0UL)`).join(" + ")};`, "int page = -1;", "if (total > 0) {",
    "  const uint32_t cyc = t_ms % total;", "  uint32_t acc = 0;");
  pages.forEach((p, i) => L.push(`  if (ok${i}) { if (cyc >= acc) page = ${i}; acc += ${pageMs(p)}UL; }`));
  L.push("}");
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

/** Where each page starts in the cycle (seconds, may be fractional) for a state; a page left out by
 *  its "when" starts at 0. The preview uses it to show one page. */
export function pageStarts(d: KitDesign, s?: { pm25?: number; wifi?: boolean }): { starts: number[]; total: number; on: boolean[] } {
  const pm = s?.pm25 ?? 12, wifi = s?.wifi ?? true, band = pm <= 25 ? 0 : pm <= 50 ? 1 : 2;
  const ok = (p: KitPage) => { const w = p.when ?? "always"; return w === "always" || (w === "good" && band === 0) || (w === "fair" && band === 1) || (w === "bad" && band === 2) || (w === "wifi" && wifi) || (w === "nowifi" && !wifi); };
  const starts: number[] = [], on: boolean[] = [];
  let acc = 0;
  for (const p of d.pages) { const o = ok(p); on.push(o); starts.push(o ? acc / 1000 : 0); if (o) acc += pageMs(p); }
  return { starts, total: Math.max(0.1, acc / 1000), on };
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
    `    update_interval: ${needsFast(d) ? "100ms" : "1s"}`,
    "    lambda: |-",
    lambda,
    "",
  ].join("\n");
}
