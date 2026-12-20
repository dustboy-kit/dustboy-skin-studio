// The skin snapshot: one line per widget of the page on screen, like an ARIA snapshot, for an agent that wants to
// see the screen in a few hundred tokens instead of a picture. Boxes come from the engine's own layout (the same
// numbers the canvas uses for selection), texts with their templates filled in, colours resolved, "when" rules
// marked * while they hold, so the lines match the picture. @refs (1-based, the page's widgets in drawing order)
// are what skin script (skinScript.ts) edits.
//
//   page 0/2 main "Main" bg #000000 · sim pm25=33 pm10=46 temp=31 hum=65 wifi=1 clock=23:18 band=3
//   - @9 text#pm25 "33" kanit600/64 #FFAA00 [140,49 75x90] when(nodata)
//   - @3 image#face_b1 isense_face5.png hidden when(band==1)
import type { Design, Widget } from "./model";
import type { SimState } from "./host";
import { peerValues } from "./fusion";
import { PIN_DEFAULT } from "./pinSim";
import { simPm1, simGas, type Gas } from "./sim";
import { flatten, getW, type Path } from "./designTree";
import { holdsNow, parseCond } from "./rules";
import { resolveColor } from "../ui";

const TH = ["ดีมาก", "ดี", "ปานกลาง", "เริ่มมีผลกระทบ", "มีผลกระทบ"];
const EN = ["Excellent", "Good", "Moderate", "Unhealthy", "Very Unhealthy"];

export function bandOf(d: Design, s: SimState): number {   // 0..4, -1 = no reading
  if (s.nodata || Number.isNaN(s.pm25)) return -1;
  const lim = d.bands?.limits ?? [15, 25, 37.5, 75];
  const b = lim.findIndex((l) => s.pm25 <= l);
  return b < 0 ? 4 : b;
}
const holds = (cond: string | undefined, d: Design, s: SimState): boolean => {
  if (!cond) return false;
  if (cond === "nodata") return s.nodata;
  const c = parseCond(cond);
  return !!c && holdsNow(c, s, d.bands?.limits ?? [15, 25, 37.5, 75]);
};
/** the widget's keys as drawn now: its own, then each "when" rule that holds, in order */
export function effective(w: Widget, d: Design, s: SimState): Widget {
  const out: Widget = { ...w };
  for (const r of w.when ?? []) if (holds(r.if, d, s)) for (const [k, v] of Object.entries(r)) if (k !== "if") out[k] = v;
  return out;
}
/** a text template the way the engine fills it ({pm25} {clock} {band_th} ...) */
export function fillText(t: string, d: Design, s: SimState): string {
  const b = bandOf(d, s), nd = s.nodata, pin = s.pin ?? PIN_DEFAULT, pinned = pin.state >= 1;
  const num = (v: number, dec = false) => (nd || Number.isNaN(v) ? "-" : dec ? (Math.round(v * 10) / 10).toFixed(1) : String(Math.round(v)));
  return t.replace(/\{([a-z0-9_.]{1,16})\}/g, (m, k: string) => {
    switch (k) {
      case "pm25": return num(s.pm25);
      case "pm10": return num(s.pm10);
      case "pm1": return num(simPm1(s.pm25));
      case "temp": return num(s.temp);
      case "temp.1": return num(s.temp, true);
      case "hum": return num(s.hum);
      case "rssi": return "-55";
      case "band": return String(b + 1);
      case "band_th": return b < 0 ? "" : (d.bands?.names_th ?? TH)[b] ?? "";
      case "band_en": return b < 0 ? "" : (d.bands?.names_en ?? EN)[b] ?? "";
      case "clock": return s.wifi === 2 ? "AP" : s.wifi === 0 ? `${s.countdown}s` : s.clock;
      case "device": return s.device;
      case "version": return "fw";
      case "ip": return "192.168.1.57";
      case "peer": return peerValues(s.peer).name;
      case "peer_rssi": { const v = peerValues(s.peer).rssi; return Number.isNaN(v) ? "-" : String(v); }
      case "peer_pct": { const v = peerValues(s.peer).pct; return Number.isNaN(v) ? "-" : String(v); }
      case "peer_pm25": { const v = peerValues(s.peer).pm25; return Number.isNaN(v) ? "-" : String(Math.round(v)); }
      case "pin": return pinned ? pin.name : "";
      case "pin_pm25": return pinned && !Number.isNaN(pin.pm25) ? String(Math.round(pin.pm25)) : "-";
      case "pin_pm10": return pinned && !Number.isNaN(pin.pm10) ? String(Math.round(pin.pm10)) : "-";
      case "pin_age": return pinned ? `${Math.floor(pin.age / 60)}:${String(Math.floor(pin.age % 60)).padStart(2, "0")}` : "-";
      case "own_pm25": return num(s.pm25);
      case "co2": case "eco2": case "tvoc": case "aqi": {   // "WAIT" until the first reading, as the engine
        const v = simGas(nd ? NaN : s.pm25, s.gasWait)[k as keyof Gas]; return Number.isNaN(v) ? "WAIT" : String(v);
      }
      case "pin_band_th": case "pin_band_en": case "own_band_th": case "own_band_en": {
        const v = k.startsWith("pin") ? (pinned ? pin.pm25 : NaN) : nd ? NaN : s.pm25; if (Number.isNaN(v)) return "";
        const lim = d.bands?.limits ?? [15, 25, 37.5, 75], i = lim.findIndex((l) => v <= l), pb = i < 0 ? 4 : i;
        return k.endsWith("_th") ? (d.bands?.names_th ?? TH)[pb] ?? "" : (d.bands?.names_en ?? EN)[pb] ?? "";
      }
      case "peer_band_th": case "peer_band_en": {
        const v = peerValues(s.peer).pm25; if (Number.isNaN(v)) return "";
        const lim = d.bands?.limits ?? [15, 25, 37.5, 75], i = lim.findIndex((l) => v <= l), pb = i < 0 ? 4 : i;
        return k === "peer_band_th" ? (d.bands?.names_th ?? TH)[pb] ?? "" : (d.bands?.names_en ?? EN)[pb] ?? "";
      }
      default: return m;
    }
  });
}

type Box = { x1: number; y1: number; x2: number; y2: number; hidden: boolean };
/** the engine's boxes for the page on screen, by path (geom: [n, page, then pg x1 y1 x2 y2 hidden per widget]) */
export function boxes(d: Design, geom: number[] | null): Map<string, Box> {
  const out = new Map<string, Box>();
  if (!geom) return out;
  const paths = flatten(d), n = geom[0];
  for (let i = 0; i < n && i < paths.length; i++) {
    const [pg, x1, y1, x2, y2, hidden] = geom.slice(2 + i * 6, 8 + i * 6);
    if (pg === geom[1]) out.set(paths[i].join("."), { x1, y1, x2, y2, hidden: !!hidden });
  }
  return out;
}
/** the page's widgets in drawing order: @1 is refs[0] */
export const pageRefs = (d: Design, page: number): Path[] => flatten(d).filter((p) => p[0] === page);

export function snapshot(d: Design, page: number, s: SimState, geom: number[] | null): { text: string; refs: Path[] } {
  const pg = d.pages[page], refs = pageRefs(d, page), bx = boxes(d, geom), b = bandOf(d, s);
  const col = (v: unknown) => (typeof v !== "string" ? undefined : v === "band" && b < 0 ? "#9AA5AE" : resolveColor(v, d, s.pm25) ?? v);   // engine: no reading = neutral grey
  const lines = [
    `page ${page}/${d.pages.length} ${pg.id}${pg.title ? ` "${pg.title}"` : ""} bg ${col(pg.bg) ?? "-"}${pg.show_on ? ` show_on=${pg.show_on} ${pg.timeout_ms ?? ""}ms` : ""} · sim ${s.nodata ? "nodata" : `pm25=${s.pm25} pm10=${s.pm10} temp=${s.temp} hum=${s.hum}`} wifi=${s.wifi} clock=${s.clock} band=${b + 1}`,
    `pages: ${d.pages.map((p, i) => `${i} ${p.id}${p.show_on ? ` (${p.show_on})` : ""}`).join(" · ")} · design ${d.name ?? "?"} v${d.version ?? "?"} · 320x240`,
  ];
  refs.forEach((path, i) => {
    const w = getW(d, path)!, e = effective(w, d, s), box = bx.get(path.join("."));
    const hidden = box ? box.hidden : !!e.hidden;
    const parts = [`${"  ".repeat(path.length - 2)}- @${i + 1} ${w.type ?? "?"}${w.id ? `#${w.id}` : ""}`];
    if (w.type === "text") parts.push(JSON.stringify(fillText(String(e.text ?? ""), d, s)), `${String(e.font ?? "").replace(/\.ttf$/, "")}/${e.size ?? "?"}`, col(e.color) ?? "");
    if (w.type === "image") parts.push(String(e.src ?? ""));
    if (w.type === "box" || w.type === "rain") { const c = col(e.bg) ?? col(e.color); if (c) parts.push(`${w.type === "box" ? "bg=" : ""}${c}${typeof e.bg_opa === "number" && e.bg_opa < 255 ? `/${e.bg_opa}` : ""}`); }
    if (typeof e.radius === "number" && e.radius) parts.push(`r=${e.radius}`);
    if (typeof e.border_w === "number" && e.border_w) parts.push(`border=${e.border_w}${col(e.border_color) ?? ""}`);
    parts.push(hidden ? "hidden" : box ? `[${box.x1},${box.y1} ${box.x2 - box.x1 + 1}x${box.y2 - box.y1 + 1}]` : `[${e.x ?? 0},${e.y ?? 0}${e.align ? ` ${e.align}` : ""}]`);
    if (w.on_click) parts.push(`tap=${w.on_click}`);
    if (e.blink_ms) parts.push(`blink=${e.blink_ms}`);
    if (w.when?.length) parts.push(`when(${w.when.map((r) => `${r.if ?? "?"}${holds(r.if, d, s) ? "*" : ""}`).join(" ")})`);
    lines.push(parts.filter(Boolean).join(" "));
  });
  return { text: lines.join("\n"), refs };
}
