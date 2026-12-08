// DustBoy Kit (ESP32-C3 + SSD1306 128x32): the design model and the ESPHome code generator.
//
// A Kit design becomes ONE C++ display lambda. The Studio previews that same lambda text
// (run.ts translates it to JS and draws it with the Kit's own engine and baked fonts), so the
// preview and the firmware draw from the same characters.
//
// Every expression here is written so C++ and the JS translation agree: no integer division
// (x / n becomes (x - x % n) / n), no float suffixes, no arrays, no strings built at runtime.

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
  | { type: "sprite"; x: number; y: number; w: number; h: number; frame_ms: number; frames: string[] } // 1-bit frames, see sprite.ts
);
export type KitType = KitWidget["type"];
/** A page is on screen for `ms` (100 ms steps; `seconds` is kept for kits with the v1 engine).
 *  `when` leaves a page out of the cycle unless it holds: one set of pages for good air, another for bad. */
export type KitPage = { id: string; title: string; seconds: number; ms?: number; when?: When; widgets: KitWidget[] };
export const pageMs = (p: KitPage) => Math.max(100, Math.min(600000, Math.round((p.ms ?? p.seconds * 1000) / 100) * 100));
export type KitDesign = { kind: "dustboy-kit-oled"; version: 1; name: string; pages: KitPage[] };

export const SRC_LABEL: Record<Src, string> = { pm1: "PM1", pm25: "PM2.5", pm10: "PM10" };
export const SRC_CPP: Record<Src, string> = { pm1: "id(pms_pm1).state", pm25: "id(pms_pm25).state", pm10: "id(pms_pm10).state" };
export const WHEN_LABEL: Record<When, string> = {
  always: "always", good: "PM2.5 good", fair: "PM2.5 fair", bad: "PM2.5 bad", wifi: "Wi-Fi on", nowifi: "Wi-Fi off",
};
export const WHEN_CPP: Record<When, string> = {
  always: "", good: "band == 0", fair: "band == 1", bad: "band == 2",
  wifi: "id(wifi_component).is_connected()", nowifi: "!id(wifi_component).is_connected()",
};

/** One sprite frame: rows of ceil(w/8) bytes, bit 7 = leftmost pixel, base64. */
export const blankFrame = (w: number, h: number) => btoa(String.fromCharCode(...new Uint8Array(Math.ceil(w / 8) * h)));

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
    case "sprite": return { ...b, type, x: 0, y: 0, w: 32, h: 32, frame_ms: 300, frames: [blankFrame(32, 32)] };
  }
}
