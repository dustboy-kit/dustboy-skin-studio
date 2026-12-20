// The compiler's checks after parsing: does the design mean what the board will do? Every rule here comes
// from sdk/engine_core.c (the keys it reads, its ranges and limits), so a clean check means no surprise on
// the board. error = the board refuses it or ignores it; warning = it works, but probably not as meant.
import { isObj } from "./model";
import { parseCond } from "./rules";

export type Problem = { path: (string | number)[]; message: string; severity: "error" | "warning" };
export type CheckContext = { fonts?: string[]; images?: string[]; palette?: Record<string, unknown> };

const TYPES = ["box", "text", "image", "rain", "arc"];
const WIDGET_KEYS = ["type", "id", "x", "y", "w", "h", "align", "text", "font", "size", "text_align", "color", "bg", "bg_opa", "radius",
  "border_w", "border_color", "border_opa", "pressed_bg", "src", "on_click", "ext_click", "hidden", "blink_ms", "fade", "slide", "flip", "typing_ms",
  "typing_repeat_ms", "chars", "speed", "density", "trail", "start", "end", "arc_w", "rounded", "value", "by", "max", "when", "children"];
const RULE_KEYS = ["if", "x", "y", "w", "h", "border_w", "bg", "bg_opa", "color", "border_color", "text", "hidden", "blink_ms", "fade", "value"];
const PAGE_KEYS = ["id", "title", "bg", "font", "show_on", "timeout_ms", "next", "widgets"];
const DESIGN_KEYS = ["abi", "name", "version", "author", "title", "engine", "screen", "palette", "bands", "sponsor_logos", "pages"];
const STRING_KEYS = new Set(["type", "id", "align", "text", "font", "text_align", "color", "bg", "border_color", "pressed_bg", "src", "on_click", "chars", "by", "if", "title", "show_on", "next", "name", "version", "author"]);
const COLOR_KEYS = new Set(["color", "bg", "border_color", "pressed_bg"]);
const RANGE: Record<string, [number, number]> = {
  x: [-2000, 2000], y: [-2000, 2000], w: [-1, 640], h: [-1, 640], size: [4, 200], radius: [0, 320], border_w: [0, 50],
  bg_opa: [0, 255], border_opa: [0, 255], ext_click: [0, 40], hidden: [0, 1], blink_ms: [0, 5000], typing_ms: [20, 1000],
  typing_repeat_ms: [0, 60000], start: [0, 360], end: [0, 360], arc_w: [1, 100], rounded: [0, 1], value: [0, 1], max: [1, 10000], speed: [2, 20], density: [0, 1], trail: [2, 16], timeout_ms: [0, 600000], abi: [1, 1],
};
const ALIGN = ["top-left", "top-mid", "top-right", "left-mid", "center", "right-mid", "bottom-left", "bottom-mid", "bottom-right"];
const PLACEHOLDERS = ["pm25", "pm10", "pm1", "temp", "temp.1", "hum", "band", "band_en", "band_th", "clock", "time", "countdown", "device", "ip", "rssi", "version", "peer", "peer_rssi", "peer_pct", "peer_pm25", "peer_band_th", "peer_band_en",
  "pin", "pin_pm25", "pin_pm10", "pin_age", "pin_band_th", "pin_band_en", "own_pm25", "own_band_th", "own_band_en",
  "co2", "eco2", "tvoc", "aqi"];
export const LIMITS = { pages: 12, widgets: 400, depth: 8, rain: 4, moving: 64, text: 32768 };

function near(word: string, options: string[]): string | null {   // a typo of a known name? (edit distance <= 2)
  let best: string | null = null, bestD = 3;
  for (const o of options) {
    const d = dist(word.toLowerCase(), o.toLowerCase());
    if (d < bestD) { bestD = d; best = o; }
  }
  return best;
}
function dist(a: string, b: string): number {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return m[a.length][b.length];
}

export function validate(value: unknown, scope: "page" | "design", ctx: CheckContext = {}, pageIds: string[] = []): Problem[] {
  const out: Problem[] = [];
  const err = (path: Problem["path"], message: string) => out.push({ path, message, severity: "error" });
  const warn = (path: Problem["path"], message: string) => out.push({ path, message, severity: "warning" });
  // a page alone has no palette: the Studio passes the design's (ctx.palette); without one, $names are not judged
  let palette: Record<string, unknown> | null = ctx.palette ?? (scope === "page" ? null : {});
  let ids = pageIds;
  const counts = { widgets: 0, rain: 0, moving: 0 };

  const unknownKey = (path: Problem["path"], k: string, known: string[], what: string) => {
    const s = near(k, known);
    warn([...path, k], `${what} has no "${k}" (the board ignores it)${s ? `: did you mean "${s}"?` : ""}`);
  };
  const scalar = (path: Problem["path"], k: string, v: unknown) => {
    if (STRING_KEYS.has(k) && typeof v !== "string") { err([...path, k], `${k} must be text, not ${JSON.stringify(v)}`); return; }
    if (k in RANGE) {
      if (typeof v !== "number" || !Number.isFinite(v)) { err([...path, k], `${k} must be a number, not ${JSON.stringify(v)}`); return; }
      const [lo, hi] = RANGE[k];
      if (k === "typing_repeat_ms" && v > 0 && v < 300) warn([...path, k], "typing_repeat_ms below 300 is shown as 300");
      else if (k === "blink_ms" && v > 0 && v < 150) warn([...path, k], "blink faster than 150 ms is shown at 150");
      else if (v < lo || v > hi) warn([...path, k], `${k} ${v} is outside ${lo}…${hi}: the board uses ${v < lo ? lo : hi}`);
    }
    if (COLOR_KEYS.has(k) && typeof v === "string") color([...path, k], v);
  };
  const color = (path: Problem["path"], v: string) => {
    if (/^#[0-9a-fA-F]{6}$/.test(v) || v === "band" || v === "peer_band" || v === "pin_band" || v === "own_band" || /^band[1-5]$/.test(v)) return;
    if (v.startsWith("$")) { if (palette && !(v.slice(1) in palette)) err(path, `no colour "${v.slice(1)}" in the palette`); return; }
    err(path, `"${v}" is not a colour: use #RRGGBB, band, band1…band5, peer_band, pin_band, own_band or $name`);
  };
  const placeholders = (path: Problem["path"], text: string) => {
    for (const m of text.matchAll(/\{([^{}]{1,16})\}/g)) if (!PLACEHOLDERS.includes(m[1])) {
      const s = near(m[1], PLACEHOLDERS);
      warn(path, `{${m[1]}} is not a value the board knows (it shows nothing)${s ? `: did you mean {${s}}?` : ""}`);
    }
  };

  const widget = (w: unknown, path: Problem["path"], depth: number) => {
    if (!isObj(w)) { err(path, "a widget must be a map (type: …)"); return; }
    if (++counts.widgets === LIMITS.widgets + 1) err(path, `more than ${LIMITS.widgets} widgets: the board refuses the design`);
    if (depth > LIMITS.depth) err(path, `widgets nested more than ${LIMITS.depth} deep: the board refuses the design`);
    const type = typeof w.type === "string" ? w.type : "box";
    if (!TYPES.includes(type)) { const s = near(type, TYPES); warn([...path, "type"], `unknown type "${type}" (drawn as a box)${s ? `: did you mean "${s}"?` : ""}`); }
    if (type === "rain" && ++counts.rain === LIMITS.rain + 1) err(path, `more than ${LIMITS.rain} rains: the board refuses the design`);
    if (typeof w.blink_ms === "number" && w.blink_ms > 0) counts.moving++;
    if (typeof w.typing_ms === "number" && w.typing_ms > 0) counts.moving++;
    if (w.flip !== undefined) counts.moving++;
    for (const [k, v] of Object.entries(w)) {
      if (!WIDGET_KEYS.includes(k)) { unknownKey(path, k, WIDGET_KEYS, "a widget"); continue; }
      if (k === "when" || k === "children") continue;
      scalar(path, k, v);
    }
    if (typeof w.align === "string" && !ALIGN.includes(w.align)) { const s = near(w.align, ALIGN); err([...path, "align"], `align "${w.align}" is not one of ${ALIGN.join(", ")}${s ? `: did you mean "${s}"?` : ""}`); }
    if (typeof w.text_align === "string" && !["left", "center", "right"].includes(w.text_align)) err([...path, "text_align"], "text_align is left, center or right");
    if (typeof w.text === "string") placeholders([...path, "text"], w.text);
    if (typeof w.font === "string" && ctx.fonts && !ctx.fonts.includes(w.font)) err([...path, "font"], `font "${w.font}" is not in the design's assets${ctx.fonts.length ? ` (${ctx.fonts.join(", ")})` : ""}`);
    if (type === "image") {
      if (typeof w.src !== "string" || !w.src) err(path, "an image needs src: the file name of an image in the assets");
      else if (ctx.images && !ctx.images.includes(w.src)) err([...path, "src"], `image "${w.src}" is not in the design's assets: the board refuses the design`);
    }
    if (typeof w.on_click === "string") {
      const a = w.on_click;
      if (a.startsWith("page:")) { if (ids.length && !ids.includes(a.slice(5))) err([...path, "on_click"], `no page "${a.slice(5)}" to go to (pages: ${ids.join(", ")})`); }
      else if (a !== "settings" && a !== "home") err([...path, "on_click"], `on_click is settings, home or page:<id>, not "${a}"`);
    }
    if ("when" in w) {
      if (!Array.isArray(w.when)) err([...path, "when"], "when must be a list of rules");
      else w.when.forEach((r, i) => {
        const rp = [...path, "when", i];
        if (!isObj(r)) { err(rp, "a rule must be a map (if: …)"); return; }
        if (typeof r.if !== "string") err(rp, "a rule needs if: (band>=4, pm25>=75, wifi==0, nodata…)");
        else if (!parseCond(r.if)) err([...rp, "if"], `the board does not know the condition "${r.if}": this rule never applies (band, pm25, pm10, pm1, temp, hum, hour, wifi, ble, peer, peer_pct, peer_rssi, peer_pm25, pin, pin_age, pin_pm25, own_pm25, co2, eco2, tvoc, aqi with == != < <= > >=, or nodata / pin_nodata / co2_wait / eco2_wait / tvoc_wait / aqi_wait)`);
        if (typeof r.blink_ms === "number" && r.blink_ms > 0 && !(typeof w.blink_ms === "number" && w.blink_ms > 0)) counts.moving++;
        for (const [k, v] of Object.entries(r)) {
          if (!RULE_KEYS.includes(k)) { unknownKey(rp, k, RULE_KEYS, "a rule"); continue; }
          scalar(rp, k, v);
          if (k === "text" && typeof v === "string") placeholders([...rp, k], v);
        }
      });
    }
    if ("children" in w) {
      if (!Array.isArray(w.children)) err([...path, "children"], "children must be a list of widgets");
      else w.children.forEach((c, i) => widget(c, [...path, "children", i], depth + 1));
    }
  };

  const page = (p: unknown, path: Problem["path"]) => {
    if (!isObj(p)) { err(path, "a page must be a map (id:, widgets:)"); return; }
    for (const [k, v] of Object.entries(p)) {
      if (!PAGE_KEYS.includes(k)) { unknownKey(path, k, PAGE_KEYS, "a page"); continue; }
      if (k !== "widgets") scalar(path, k, v);
    }
    if (typeof p.id !== "string" || !p.id) err(path, "a page needs an id");
    if (typeof p.show_on === "string" && p.show_on !== "wake" && p.show_on !== "near") err([...path, "show_on"], 'show_on is "wake" or "near" (or leave it out)');
    if (typeof p.bg === "string") color([...path, "bg"], p.bg);
    if (!Array.isArray(p.widgets)) err(path, "a page needs widgets: (a list)");
    else p.widgets.forEach((w, i) => widget(w, [...path, "widgets", i], 1));
  };

  if (scope === "page") page(value, []);
  else if (!isObj(value)) err([], "the design must be a map (pages: …)");
  else {
    palette = isObj(value.palette) ? value.palette : {};
    const pages = Array.isArray(value.pages) ? value.pages : [];
    ids = pages.map((p) => (isObj(p) && typeof p.id === "string" ? p.id : ""));
    for (const [k, v] of Object.entries(value)) {
      if (!DESIGN_KEYS.includes(k)) unknownKey([], k, DESIGN_KEYS, "the design");
      else if (["abi", "name", "version", "author", "title"].includes(k)) scalar([], k, v);
    }
    if (!pages.length) err([], "the design needs pages: (a list with at least one page)");
    if (pages.length > LIMITS.pages) err(["pages"], `${pages.length} pages: the board shows at most ${LIMITS.pages}`);
    const seen = new Set<string>();
    ids.forEach((id, i) => { if (id && seen.has(id)) err(["pages", i, "id"], `two pages are called "${id}"`); seen.add(id); });
    pages.forEach((p, i) => page(p, ["pages", i]));
    if (isObj(value.palette)) for (const [k, v] of Object.entries(value.palette)) if (typeof v !== "string" || !/^#[0-9a-fA-F]{6}$/.test(v)) err(["palette", k], `palette colour ${k} must be #RRGGBB`);
    const size = JSON.stringify(value).length;
    if (size > LIMITS.text) err([], `the design is ${Math.round(size / 1024)} KB of text: the board's limit is ${Math.round(LIMITS.text / 1024)} KB`);
    else if (size > LIMITS.text * 0.9) warn([], `the design is ${Math.round(size / 1024)} KB of text, close to the board's ${Math.round(LIMITS.text / 1024)} KB limit`);
  }
  if (counts.moving > LIMITS.moving) err([], `${counts.moving} moving widgets (blink or typing): the board allows ${LIMITS.moving}`);
  return out;
}
