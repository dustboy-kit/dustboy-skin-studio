// The Flow stage's graph: pages, the wake word and Board settings as nodes, taps / the wake word / timeouts as
// wires, the tidy layout, and the positions saved per design (Flow.tsx draws it).
import type { Widget, Design } from "./lib/model";
import { W, H } from "./lib/boards";

export type Path = number[];
export type FlowLink = { path: Path; target: string };   // target: "page:<id>" | "home" | "settings" | ""

export type NodeKind = "page" | "wake" | "settings";
export type GNode = { key: string; kind: NodeKind; page?: number; col: number; row: number };
export type Edge = { from: string; to: string; label: string; kind: "tap" | "wake" | "timeout" | "back"; path?: Path };
export type XY = { x: number; y: number };
export type Note = { id: string; x: number; y: number; w: number; h: number; text: string };
export type Saved = { pos: Record<string, XY>; notes: Note[]; view: { x: number; y: number; z: number } };
export type Menu = { x: number; y: number; at: XY; node?: GNode; edge?: Edge; note?: string } | null;
export type Wire = { from: string; x: number; y: number } | null;
export type Ask = { from: number; to: string; toLabel: string } | null;

export const CW = 192, CH = 144, GX = 110, GY = 70, PAD = 60;   // a page card is the 320x240 screen at 0.6
export const EV = { w: 140, h: 64 };

export function label(w: Widget): string {
  if (w.id) return w.id;
  const t = (ws?: Widget[]): string | null => {
    for (const c of ws ?? []) { if (c.type === "text" && c.text && !/^[\u{F0000}-\u{FFFFF}]/u.test(c.text)) return c.text; const r = t(c.children); if (r) return r; }
    return null;
  };
  return t(w.children) ?? w.type ?? "box";
}

/** every tappable widget in a page, depth-first: [path, widget] */
export function tappables(d: Design, pi: number): [Path, Widget][] {
  const out: [Path, Widget][] = [];
  const walk = (ws: Widget[] | undefined, base: Path) => (ws ?? []).forEach((w, i) => {
    const p = [...base, i];
    if ((w.type ?? "box") === "box") out.push([p, w]);
    walk(w.children, p);
  });
  walk(d.pages[pi].widgets, [pi]);
  return out;
}

/** where a widget sits on its screen (board pixels): its x/y with align, summed over its parent boxes */
export function rectOf(d: Design, path: Path): { x: number; y: number; w: number; h: number } | null {
  let ws: Widget[] | undefined = d.pages[path[0]]?.widgets, px = 0, py = 0, pw = W, ph = H;
  let r: { x: number; y: number; w: number; h: number } | null = null;
  for (const i of path.slice(1)) {
    const w: Widget | undefined = ws?.[i];
    if (!w) return null;
    const ww = w.w ?? 0, hh = w.h ?? 0, a = w.align ?? "top-left";
    const col = a.startsWith("left") || a.endsWith("left") ? 0 : a.startsWith("right") || a.endsWith("right") ? 1 : 0.5;
    const row = a.startsWith("top") ? 0 : a.startsWith("bottom") ? 1 : 0.5;
    const ax = (pw - ww) * col, ay = (ph - hh) * row;
    r = { x: px + ax + (w.x ?? 0), y: py + ay + (w.y ?? 0), w: ww, h: hh };
    px = r.x; py = r.y; pw = ww; ph = hh; ws = w.children;
  }
  return r;
}

export const pageKey = (d: Design, i: number) => `page:${d.pages[i].id}`;

/** wake: what the wake word wire says (the board's own wake word when the Studio can ask it) */
export function buildGraph(d: Design, wake = "Dust Boy") {
  const edges: Edge[] = [];
  const idx = new Map(d.pages.map((p, i) => [p.id, i]));
  const pk = (i: number) => pageKey(d, i);
  let hasSettings = false;
  d.pages.forEach((p, pi) => {
    for (const [path, w] of tappables(d, pi)) {
      const a = w.on_click;
      if (!a) continue;
      if (a === "settings") { hasSettings = true; edges.push({ from: pk(pi), to: "settings", label: `tap ${label(w)}`, kind: "tap", path }); }
      else if (a === "home") edges.push({ from: pk(pi), to: pk(0), label: `tap ${label(w)}`, kind: "tap", path });
      else if (a.startsWith("page:") && idx.has(a.slice(5))) edges.push({ from: pk(pi), to: pk(idx.get(a.slice(5))!), label: `tap ${label(w)}`, kind: "tap", path });
    }
    if (pi > 0 && p.show_on === "wake") edges.push({ from: "wake", to: pk(pi), label: `“${wake}”`, kind: "wake" });
    if (pi > 0 && (p.timeout_ms ?? 0) > 0) edges.push({ from: pk(pi), to: pk(0), label: `after ${+((p.timeout_ms ?? 0) / 1000).toFixed(1)} s`, kind: "timeout" });
    else if (pi > 0) edges.push({ from: pk(pi), to: pk(0), label: "45 s idle", kind: "timeout" });
  });
  if (hasSettings) edges.push({ from: "settings", to: pk(0), label: "back", kind: "back" });
  const hasWake = edges.some((e) => e.kind === "wake");
  // tidy layout: distance from the first page over taps; the wake word on the far left, settings on the right
  const depth = new Map<string, number>([[pk(0), 0]]);
  for (let round = 0; round < d.pages.length; round++)
    for (const e of edges) if (e.kind === "tap" && e.to !== "settings" && depth.has(e.from) && !depth.has(e.to)) depth.set(e.to, depth.get(e.from)! + 1);
  const off = hasWake ? 1 : 0;
  const nodes: GNode[] = [];
  const rows = new Map<number, number>();
  const place = (key: string, kind: NodeKind, col: number, page?: number) => { const r = rows.get(col) ?? 0; rows.set(col, r + 1); nodes.push({ key, kind, page, col, row: r }); };
  if (hasWake) place("wake", "wake", 0);
  d.pages.forEach((_, i) => place(pk(i), "page", off + (depth.get(pk(i)) ?? 1), i));
  place("settings", "settings", Math.max(...nodes.map((n) => n.col)) + 1);   // always there: a target for links
  return { nodes, edges };
}

export const tidyPos = (n: GNode): XY => ({ x: PAD + n.col * (CW + GX), y: PAD + 30 + n.row * (CH + GY + 30) + (n.kind === "page" ? 0 : (CH - EV.h) / 2) });
export const sizeOf = (n: GNode) => (n.kind === "page" ? { w: CW, h: CH } : EV);
export const storeKey = (d: Design) => `nc28.flow.${d.name ?? "design"}`;
export function loadSaved(d: Design): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(storeKey(d)) ?? "null") as Saved | null;
    if (s && typeof s === "object" && s.pos && Array.isArray(s.notes) && s.view) return s;
  } catch { /* fresh */ }
  return { pos: {}, notes: [], view: { x: 0, y: 0, z: 1 } };
}
