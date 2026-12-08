// What a paired AI agent can do in the Kit view (the same link and tool names as the NC28 view: view, screenshot,
// get, set, start_from, goto, sim), plus yaml and check. Every change goes through the Kit view's own state, so
// the person watches it happen. The Kit has no .skin.wasm: its screen ends as packages/oled.yaml and a flash.
import { KIT_TEMPLATES } from "./templates";
import { blankFrame, makeWidget, type KitDesign, type KitWidget } from "./model";
import { applyOp, decode, encode, type Op } from "./sprite";
import type { KitState } from "./run";

export type KitPort = {
  design: () => KitDesign; setDesign: (d: KitDesign, base?: string) => void;
  page: () => number; setPage: (i: number) => void;
  state: () => KitState; setState: (s: Partial<KitState>) => void;
  shot: () => string | null; yaml: () => string; problems: () => string[]; error: () => string;
};
type Args = Record<string, unknown>;
const settle = () => new Promise((r) => setTimeout(r, 120));   // React renders, the canvas paints
const AIR: Record<string, Partial<KitState>> = {
  good: { pm1: 6, pm25: 12, pm10: 18, phase: "running", wifi: true }, fair: { pm1: 21, pm25: 38, pm10: 55, phase: "running", wifi: true },
  bad: { pm1: 60, pm25: 112, pm10: 157, phase: "running", wifi: true }, nowifi: { wifi: false, wifiDownS: 42, phase: "running" },
  splash: { phase: "splash" }, warmup: { phase: "warmup" }, error: { phase: "error" },
};

function pageOf(p: KitPort, v: unknown): number {
  const d = p.design();
  if (v === undefined || v === null) return p.page();
  const i = typeof v === "number" ? v : d.pages.findIndex((x) => x.id === v);
  if (!Number.isInteger(i) || i < 0 || i >= d.pages.length) throw new Error(`no page ${JSON.stringify(v)} (pages: ${d.pages.map((x, k) => `${k}:${x.id}`).join(", ")})`);
  return i;
}
const outline = (p: KitPort) => ({
  board: "kit (DustBoy Kit, ESP32-C3, 128x32 one-colour OLED)", name: p.design().name, page: p.page(),
  pages: p.design().pages.map((x, i) => ({ i, id: x.id, title: x.title, seconds: x.seconds, widgets: x.widgets.map((w, k) => ({ k, ...w })) })),
  sensors: p.state(), problems: p.problems(), error: p.error() || null, templates: KIT_TEMPLATES.map((t) => t.id),
});

export const KIT_ACTIONS: Record<string, (a: Args, p: KitPort) => Promise<unknown>> = {
  async view(_a, p) { await settle(); return { ...outline(p), png: p.shot() }; },
  async screenshot(a, p) { if (a.page !== undefined) p.setPage(pageOf(p, a.page)); await settle(); return { page: p.page(), png: p.shot() }; },
  async snapshot(a, p) { if (a.page !== undefined) p.setPage(pageOf(p, a.page)); await settle(); return { ...outline(p), ...(a.picture ? { png: p.shot() } : {}) }; },
  async get(_a, p) { return { design: p.design() }; },
  async set(a, p) {
    const d = a.design as KitDesign;
    if (!d || d.kind !== "dustboy-kit-oled" || !Array.isArray(d.pages) || !d.pages.length) throw new Error('design: a Kit design {kind: "dustboy-kit-oled", version: 1, name, pages: [{id, title, seconds, widgets}]}');
    p.setDesign(d); p.setPage(Math.min(p.page(), d.pages.length - 1)); await settle();
    return { ok: !p.error(), problems: p.problems(), error: p.error() || null, png: p.shot() };
  },
  async start_from(a, p) {
    const t = KIT_TEMPLATES.find((x) => x.id === a.name || x.label === a.name);
    if (!t) throw new Error(`name: one of ${KIT_TEMPLATES.map((x) => x.id).join(", ")}`);
    p.setDesign(t.make(), t.label); p.setPage(0); await settle();
    return { ...outline(p), png: p.shot() };
  },
  async goto(a, p) { p.setPage(pageOf(p, a.page ?? 0)); await settle(); return { page: p.page(), png: p.shot() }; },
  async sim(a, p) {
    const s: Partial<KitState> = { ...(AIR[String(a.preset ?? a.air ?? "").toLowerCase().replace(/[^a-z]/g, "")] ?? {}) };
    for (const k of ["pm1", "pm25", "pm10", "hh", "mm"] as const) if (typeof a[k] === "number") s[k] = a[k] as number;
    if (typeof a.wifi === "boolean" || typeof a.wifi === "number") s.wifi = !!a.wifi;
    if (typeof a.device === "string") s.device = a.device;
    p.setState(s); await settle();
    return { sensors: p.state(), png: p.shot() };
  },
  async yaml(_a, p) { return { yaml: p.yaml(), problems: p.problems(), next: "save over packages/oled.yaml in dustboy-kit/esp32c3-pm25-monitor, then esphome run dbk.yaml" }; },
  // Draw into a sprite op by op, so the person watches it appear: ops [["ellipse",cx,cy,rx,ry,fill],["line",x0,y0,x1,y1],
  // ["poly",x0,y0,x1,y1,...],["rect",x,y,w,h,fill],["circle",cx,cy,r,fill],["px",x,y,on],["clear"],["copy",frame],["shift",dx,dy]]
  // (a trailing false erases). widget: id or index of a sprite on the page (made if none: x,y,w,h); frame: index or "new".
  async sprite(a, p) {
    const d = structuredClone(p.design()), pi = pageOf(p, a.page);
    const pg = d.pages[pi];
    let wi = typeof a.widget === "number" ? a.widget : pg.widgets.findIndex((w) => w.type === "sprite" && (a.widget === undefined || w.id === a.widget));
    if (wi < 0 || !pg.widgets[wi]) {
      const nw = makeWidget("sprite") as Extract<KitWidget, { type: "sprite" }>;
      Object.assign(nw, { x: Number(a.x ?? 0), y: Number(a.y ?? 0), w: Number(a.w ?? 32), h: Number(a.h ?? 32) });
      if (typeof a.widget === "string") nw.id = a.widget;
      nw.frames = [blankFrame(nw.w, nw.h)];
      pg.widgets.push(nw); wi = pg.widgets.length - 1;
    }
    const sp = pg.widgets[wi] as Extract<KitWidget, { type: "sprite" }>;
    if (sp.type !== "sprite") throw new Error(`widget ${wi} is a ${sp.type}, not a sprite`);
    if (typeof a.frame_ms === "number") sp.frame_ms = a.frame_ms;
    let fi = a.frame === "new" ? sp.frames.length : Number(a.frame ?? 0);
    if (fi >= sp.frames.length) { sp.frames.push(blankFrame(sp.w, sp.h)); fi = sp.frames.length - 1; }
    p.setPage(pi);
    const step = Math.max(0, Math.min(1000, Number(a.step_ms ?? 80)));
    for (const op of (a.ops as Op[]) ?? []) {
      const f = applyOp(decode(sp.frames[fi], sp.w, sp.h), sp.w, sp.h, op, sp.frames);
      sp.frames[fi] = encode(f);
      p.setDesign(structuredClone(d));
      if (step) await new Promise((r) => setTimeout(r, step));
    }
    await settle();
    return { widget: sp.id, index: wi, frame: fi, frames: sp.frames.length, size: [sp.w, sp.h], png: p.shot() };
  },
  async check(_a, p) { const problems = p.problems(), error = p.error(); return { ok: !error && !problems.length, lines: [error ? `code error: ${error}` : "the lambda compiles and draws", ...problems] }; },
};
