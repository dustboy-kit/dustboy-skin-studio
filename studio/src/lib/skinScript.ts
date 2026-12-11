// Skin script: the edit language that goes with the snapshot (snapshot.ts). One edit per line; all lines become
// one change (one undo step, one redraw), so an agent makes ten edits in one call instead of ten round trips.
//
//   @15 size=22 y=1                     change a widget: @ref from the snapshot, an id, or a path like 0.13
//   clock color=#FFE000 font=kanit600   `key=` with nothing after it removes the key; "quoted" text, [json] values
//   +text x=214 y=40 size=15 font=kanit600 color=#00FE67 text="AI"   add (in=@16 inside a box, at=N its place)
//   -@20                                delete
//   @9 front · @9 back · @9 at=3        drawing order (front = drawn last, on top)
//   sim pm25=80 wifi=0 · sim preset=Moderate · sim peer=close peer_pm25=60 (fusion) · sim pin=1|2|0 pin_name=Kit-07 pin_pm25=31 pin_age=45 (pinned kit) · page 1 · pageset bg=#101010 · design version=1.0.2 palette.ink=#172326
//   undo · redo (a script of their own)   # comment
import type { Design, Widget } from "./model";
import type { SimState } from "./host";
import { hasPeerArgs, peerFromArgs } from "./fusion";
import { pinFromArgs } from "./pinSim";
import { clone, getW, PRESETS, type Path } from "./designTree";
import { pageRefs } from "./snapshot";

export type ScriptLine = { n: number; ok: boolean; note: string };
export type ScriptResult = { lines: ScriptLine[]; design: Design; changed: boolean; sim: Partial<SimState>; page: number | null; history: ("undo" | "redo")[]; touched: Path[]; peer?: Record<string, unknown> };
type Tok = { key: string | null; val: string; quoted: boolean };

function tokens(line: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const value = (): { val: string; quoted: boolean } => {
    if (line[i] === '"') {
      let j = i + 1;
      while (j < line.length && line[j] !== '"') j += line[j] === "\\" ? 2 : 1;
      const raw = line.slice(i, j + 1); i = j + 1;
      return { val: JSON.parse(raw) as string, quoted: true };
    }
    if (line[i] === "[" || line[i] === "{") {   // a JSON value: brackets balanced, strings respected
      let depth = 0, j = i, str = false;
      for (; j < line.length; j++) {
        const c = line[j];
        if (str) { if (c === "\\") j++; else if (c === '"') str = false; continue; }
        if (c === '"') str = true; else if (c === "[" || c === "{") depth++;
        else if ((c === "]" || c === "}") && --depth === 0) { j++; break; }
      }
      const raw = line.slice(i, j); i = j;
      return { val: raw, quoted: false };
    }
    let j = i;
    while (j < line.length && !/\s/.test(line[j])) j++;
    const raw = line.slice(i, j); i = j;
    return { val: raw, quoted: false };
  };
  while (i < line.length) {
    while (i < line.length && /\s/.test(line[i])) i++;
    if (i >= line.length) break;
    const m = /^([A-Za-z_][\w.]*)=/.exec(line.slice(i));
    if (m) { i += m[0].length; out.push({ key: m[1], ...(i < line.length && !/\s/.test(line[i]) ? value() : { val: "", quoted: false }) }); }
    else out.push({ key: null, ...value() });
  }
  return out;
}
function parseValue(t: Tok): unknown {
  if (t.quoted) return t.val;
  const v = t.val;
  if (v === "" || v === "null") return null;   // removes the key
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v === "true" || v === "false") return v === "true";
  if (v[0] === "[" || v[0] === "{") return JSON.parse(v);
  return v;
}
const fontFix = (o: Record<string, unknown>) => {
  if (typeof o.font === "string" && /^[a-z]+\d*$/.test(o.font)) o.font = `${o.font}.ttf`;   // kanit600 -> kanit600.ttf
  return o;
};
const merge = (o: Record<string, unknown>, patch: Record<string, unknown>) => {
  for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined) delete o[k]; else o[k] = v; }
};
function holder(d: Design, w: Widget): Widget[] | null {
  const find = (ws: Widget[]): Widget[] | null => { for (const x of ws) { if (x === w) return ws; const r = x.children ? find(x.children) : null; if (r) return r; } return null; };
  for (const p of d.pages) { const r = find(p.widgets); if (r) return r; }
  return null;
}
function pathOf(d: Design, w: Widget): Path | null {
  const find = (ws: Widget[], base: Path): Path | null => { for (let i = 0; i < ws.length; i++) { if (ws[i] === w) return [...base, i]; const r = ws[i].children ? find(ws[i].children!, [...base, i]) : null; if (r) return r; } return null; };
  for (let pi = 0; pi < d.pages.length; pi++) { const r = find(d.pages[pi].widgets, [pi]); if (r) return r; }
  return null;
}

export function runScript(src: string, d0: Design, page0: number): ScriptResult {
  const n = clone(d0);
  const refs = pageRefs(n, page0).map((p) => getW(n, p)!);   // @k means the widget itself, even after other lines move things
  const res: ScriptResult = { lines: [], design: n, changed: false, sim: {}, page: null, history: [], touched: [] };
  const touched = new Set<Widget>();
  const target = (tok: string): Widget => {
    let w: Widget | null = null;
    if (/^@\d+$/.test(tok)) w = refs[Number(tok.slice(1)) - 1] ?? null;
    else if (/^\d+(\.\d+)+$/.test(tok)) w = getW(n, tok.split(".").map(Number));
    else {
      const walk = (ws: Widget[]): Widget | null => { for (const x of ws) { if (x.id === tok) return x; const r = x.children ? walk(x.children) : null; if (r) return r; } return null; };
      w = walk(n.pages[page0].widgets) ?? n.pages.map((p) => walk(p.widgets)).find(Boolean) ?? null;
    }
    if (!w || !holder(n, w)) throw new Error(`no widget ${tok}`);
    return w;
  };
  const lines = src.split(/\r?\n/);
  const edits = lines.filter((l) => l.trim() && !l.trim().startsWith("#"));
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const note = (ok: boolean, msg: string) => { res.lines.push({ n: idx + 1, ok, note: msg }); };
    try {
      const toks = tokens(line), head = toks[0];
      if (!head || head.key) throw new Error("a line starts with @ref / id / path, +type, -target, sim, page, pageset, design, undo or redo");
      const kv = (): Record<string, unknown> => Object.fromEntries(toks.slice(1).filter((t) => t.key).map((t) => [t.key as string, parseValue(t)]));
      const flags = toks.slice(1).filter((t) => !t.key).map((t) => t.val);
      const cmd = head.val;
      if (cmd === "undo" || cmd === "redo") { if (edits.length > 1) throw new Error("undo and redo go in a script of their own"); res.history.push(cmd); return note(true, cmd); }
      if (cmd === "sim") {
        const a = kv(), patch: Partial<SimState> = {};
        if (typeof a.preset === "string") {   // a two-word preset needs no quotes: sim preset=Very unhealthy
          const name = [a.preset, ...flags].join(" ").toLowerCase(), p = PRESETS.find((x) => x.label.toLowerCase() === name);
          if (!p) throw new Error(`preset: ${PRESETS.map((x) => x.label).join(", ")}`);
          Object.assign(patch, p.s);
        }
        for (const k of ["pm25", "pm10", "temp", "hum", "countdown"] as const) if (typeof a[k] === "number") patch[k] = a[k] as number;
        if (a.wifi === 0 || a.wifi === 1 || a.wifi === 2) patch.wifi = a.wifi;
        if (a.nodata !== undefined) patch.nodata = a.nodata === true || a.nodata === 1;
        if (typeof a.clock === "string") patch.clock = a.clock;
        if (typeof a.device === "string") patch.device = a.device;
        if (["pin", "pin_name", "pin_pm25", "pin_pm10", "pin_age"].some((k) => a[k] !== undefined)) patch.pin = pinFromArgs(a);
        if (hasPeerArgs(a)) { peerFromArgs(undefined, a); res.peer = { ...(res.peer ?? {}), ...a }; }   // throws on a bad value
        Object.assign(res.sim, patch); return note(true, `sim ${[...Object.keys(patch), ...(hasPeerArgs(a) ? ["peer"] : [])].join(",")}`);
      }
      if (cmd === "page") {
        const v = flags[0] ?? "", i = /^\d+$/.test(v) ? Number(v) : n.pages.findIndex((p) => p.id === v);
        if (i < 0 || i >= n.pages.length) throw new Error(`no page ${v}`);
        res.page = i; return note(true, `page ${i}`);
      }
      if (cmd === "pageset") { merge(n.pages[res.page ?? page0] as Record<string, unknown>, kv()); res.changed = true; return note(true, "page keys"); }
      if (cmd === "design") {
        for (const [k, v] of Object.entries(kv())) {
          if (k === "pages") throw new Error("pages change with page/pageset and widget lines");
          if (k.startsWith("palette.")) { const pal = (n.palette ??= {}); if (v === null) delete pal[k.slice(8)]; else pal[k.slice(8)] = String(v); }
          else merge(n as Record<string, unknown>, { [k]: v });
        }
        res.changed = true; return note(true, "design keys");
      }
      if (cmd.startsWith("+")) {
        const type = cmd.slice(1);
        if (!["box", "text", "image", "rain"].includes(type)) throw new Error("+box, +text, +image or +rain");
        const props = fontFix(kv()), inside = props.in, at = props.at;
        delete props.in; delete props.at;
        const list = inside !== undefined && inside !== null ? (target(String(inside)).children ??= []) : n.pages[res.page ?? page0].widgets;
        const w = { type, ...props } as Widget;
        list.splice(typeof at === "number" ? Math.max(0, Math.min(list.length, at)) : list.length, 0, w);
        touched.add(w); res.changed = true;
        return note(true, `added ${type}${w.id ? `#${w.id}` : ""}`);
      }
      if (cmd.startsWith("-")) {
        const w = target(cmd.slice(1)), l = holder(n, w)!;
        l.splice(l.indexOf(w), 1); touched.delete(w); res.changed = true;
        return note(true, `deleted ${cmd.slice(1)}`);
      }
      const w = target(cmd), props = fontFix(kv());
      if (flags.includes("front") || flags.includes("back") || typeof props.at === "number") {
        const l = holder(n, w)!;
        l.splice(l.indexOf(w), 1);
        l.splice(flags.includes("front") ? l.length : flags.includes("back") ? 0 : Math.max(0, Math.min(l.length, props.at as number)), 0, w);
        delete props.at;
      }
      merge(w as Record<string, unknown>, props); touched.add(w); res.changed = true;
      note(true, `${cmd}${Object.keys(props).length ? ` ${Object.keys(props).join(",")}` : ""}${flags.length ? ` ${flags.join(" ")}` : ""}`);
    } catch (e) { note(false, (e as Error).message); }
  });
  res.touched = [...touched].map((w) => pathOf(n, w)).filter((p): p is Path => !!p);
  return res;
}
