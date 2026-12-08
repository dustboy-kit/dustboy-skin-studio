// Preview a Kit display lambda: substitute the ESPHome ${...} values, translate the C++ subset to
// JS (the same rules as the Kit's own Canvas Simulator) and draw it with the Kit's engine and the
// fonts baked from a real ESPHome build. The text drawn here is the text flashed to the board.
import "./vendor/oled-canvas-engine.js";
import { KIT_H, KIT_W } from "./model";

type Glyph = { cp: number };
type Font = { glyphs: Record<string, Glyph> };
type Buf = { px: Uint8Array; clear(): void };
type OledApi = {
  FONTS: Record<string, Font>; Buf: new (w: number, h: number) => Buf; TA: Record<string, number>;
  prepFont(id: string): unknown; selfTest(F: unknown): { pass: number; total: number };
  measure(font: unknown, s: string): { width: number }; getTextBounds(x: number, y: number, s: string, font: unknown, align: number): { x1: number; y1: number; width: number; height: number };
};
export const OLED = (globalThis as unknown as { OLED: OledApi }).OLED;
export const FONTS = {
  font_header: OLED.prepFont("font_header"), font_label: OLED.prepFont("font_label"),
  font_value: OLED.prepFont("font_value"), font_icons: OLED.prepFont("font_icons"),
};
export const ENGINE_SELFTEST = OLED.selfTest(FONTS);
export const GLYPHS: Record<string, Set<string>> = Object.fromEntries(
  Object.entries(OLED.FONTS).map(([k, f]) => [k, new Set(Object.keys(f.glyphs))]));

export type KitState = {
  pm1: number; pm25: number; pm10: number; wifi: boolean; mqtt: boolean;
  hh: number; mm: number; device: string;
  phase: "running" | "splash" | "warmup" | "error";
  wifiDownS: number;                 // seconds since Wi-Fi dropped (status bar countdown)
};
export const SUBST = {
  splash_seconds: 3, warmup_seconds: 30, stale_seconds: 10, good_limit: 25, fair_limit: 50,
  wifi_ap_timeout_seconds: 90, wifi_ap_active_timeout_minutes: 15,
};

export function translate(cpp: string, device: string): string {
  let code = cpp.replace(/\$\{([a-z_]+)\}/g, (_m, k: string) =>
    k === "device_id" ? device.replace(/[^\w .-]/g, "") : String((SUBST as Record<string, number>)[k] ?? 0));
  if (/\b(window|document|globalThis|fetch|eval|Function|import)\b/.test(code)) throw new Error("unsupported code");
  code = code
    .replace(/TextAlign::([A-Z_]+)/g, "TA.$1")
    .replace(/id\(font_(header|label|value|icons)\)/g, "F.font_$1")
    .replace(/id\(pms_(pm1|pm25|pm10)\)\.state/g, "S.$1")
    .replace(/id\(pms_(pm1|pm25|pm10)\)\.has_state\(\)/g, "Number.isFinite(S.$1)")
    .replace(/id\(wifi_component\)\.is_connected\(\)/g, "S.wifi")
    .replace(/id\(mqtt_connected\)/g, "S.mqtt")
    .replace(/id\(wifi_disconnected_since_ms\)/g, "S.wifi_down_since")
    .replace(/id\(last_pms_update_ms\)/g, "S.last_pms")
    .replace(/id\(network_time\)\.now\(\)/g, "S.now")
    .replace(/millis\(\)/g, "t")
    .replace(/std::(min|max|abs|round|floor|ceil)\s*\(/g, "Math.$1(")
    .replace(/\((?:u?int(?:8|16|32|64)_t|int|float|double|bool)\)\s*/g, "")
    .replace(/\b(\d+)(?:UL|U|L)\b/g, "$1")
    .replace(/\bconst\s+(?:unsigned\s+)?(?:u?int(?:8|16|32|64)_t|int|float|double|bool|auto)\s+([A-Za-z_$][\w$]*)/g, "const $1")
    .replace(/\b(?:unsigned\s+)?(?:u?int(?:8|16|32|64)_t|int|float|double|bool|auto)\s+([A-Za-z_$][\w$]*)/g, "let $1");
  const unknown = code.match(/\bid\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/);
  if (unknown) throw new Error("unsupported id(): " + unknown[1]);
  return code;
}

export type Compiled = (buf: Buf, S: unknown, t: number) => void;
export function compile(cpp: string, device: string): Compiled {
  const js = translate(cpp, device);
  const fn = new Function("it", "F", "TA", "S", "t", '"use strict";\n' + js) as (it: Buf, F: unknown, TA: unknown, S: unknown, t: number) => void;
  return (buf, S, t) => fn(buf, FONTS, OLED.TA, S, t);
}

/** Draw one frame. `pageStartS` picks the page: the cycle second the page starts at (may be fractional);
 *  `offMs` is how far into the page (the Timeline plays with it). */
export function renderKit(run: Compiled, s: KitState, pageStartS: number, cycleS: number, offMs = 50): Uint8Array {
  const buf = new OLED.Buf(KIT_W, KIT_H);
  buf.clear();
  // A boot time far past warm-up, aligned to the cycle so the wanted page is on screen.
  const cyc = Math.max(100, Math.round(cycleS * 1000));
  let t = Math.ceil(600000 / cyc) * cyc + Math.round(pageStartS * 1000) + offMs;
  if (s.phase === "splash") t = 1500;
  if (s.phase === "warmup") t = 12000;
  const S = {
    pm1: s.pm1, pm25: s.pm25, pm10: s.pm10, wifi: s.wifi, mqtt: s.mqtt,
    wifi_down_since: s.wifi ? 0 : Math.max(1, t - s.wifiDownS * 1000),
    last_pms: s.phase === "error" ? 0 : t - 500,
    now: { is_valid: () => s.wifi, hour: s.hh, minute: s.mm, second: 0, day_of_month: 30, month: 11, year: 2026 },
  };
  run(buf, S, t);
  return buf.px;
}
