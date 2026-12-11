// What an AI agent paired over the peer link (tools/nc28-peer.mjs) can do in the Studio: look (an outline of
// the design and a picture of the live preview), edit (widgets, pages, the whole design), set the simulated
// sensors, run the board's own checks, and work the board on this network (upload, wake, wake word).
// Every change goes through the Studio's own state, so the person sees it on the canvas as it happens.
import { isObj, type Design, type Page, type Widget } from "./model";
import type { SimState } from "./host";
import { hasPeerArgs, peerFromArgs, peerSummary } from "./fusion";
import { pinFromArgs } from "./pinSim";
import { clone, freeId, getW, listAt, PRESETS, type Path } from "./designTree";
import { validate } from "./validate";
import { Peer } from "./peer.js";
import { snapshot } from "./snapshot";
import { runScript } from "./skinScript";
import { drag } from "./aiDrag";
import { BUILTIN, boardWake, myModels, sendModel, sendSensitivity, siteModels, type MyModel, type WakeModel } from "./wakewords";

export type Result = { ok: boolean; lines: string[] };
export type Port = {
  design: () => Design | null; setDesign: (u: (d: Design | null) => Design | null) => void;
  page: () => number; setPage: (i: number) => void;
  sim: () => SimState; setSim: (u: (s: SimState) => SimState) => void;
  shot: () => string | null; engine: () => { ok: boolean; text: string }; geom: () => number[] | null;
  device: () => string; setDevice: (s: string) => void;
  check: () => Promise<Result>; upload: () => Promise<Result>; build: () => Promise<Result & { file: Uint8Array | null }>;
  startFrom: (name: string) => Promise<void>; gallery: () => { name: string; title: string }[];
  undo: () => void; redo: () => void; fonts: () => string[]; images: () => string[];
};
type Args = Record<string, unknown>;
type Action = (a: Args, p: Port) => Promise<unknown>;

const settle = (ms = 450) => new Promise((r) => setTimeout(r, ms));   // the preview reloads (90 ms debounce) and paints
const need = (d: Design | null): Design => { if (!d) throw new Error("no design is open yet"); return d; };
const props = (v: unknown, what: string): Record<string, unknown> => { if (!isObj(v)) throw new Error(`${what}: an object`); return v; };
const merge = (o: Record<string, unknown>, patch: Record<string, unknown>) => {
  for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined) delete o[k]; else o[k] = v; }
};

/** a page by index or id */
function pageIndex(d: Design, v: unknown, fallback: number): number {
  if (v === undefined || v === null) return fallback;
  const i = typeof v === "number" ? v : d.pages.findIndex((p) => p.id === v);
  if (!Number.isInteger(i) || i < 0 || i >= d.pages.length) throw new Error(`no page ${JSON.stringify(v)} (pages: ${d.pages.map((p, k) => `${k}:${p.id}`).join(", ")})`);
  return i;
}
/** a widget by path ([page, i, child...]) or by id (on `page` if given, else anywhere) */
function findPath(d: Design, target: unknown, page?: number): Path {
  if (Array.isArray(target) && target.length >= 2 && target.every((x) => Number.isInteger(x))) {
    if (!getW(d, target as Path)) throw new Error(`no widget at path ${JSON.stringify(target)}`);
    return target as Path;
  }
  if (typeof target !== "string" || !target) throw new Error("target: a widget id, or its path like [0, 3] or [0, 3, 1]");
  let found: Path | null = null;
  const walk = (ws: Widget[] | undefined, base: Path) => ws?.forEach((w, i) => { if (!found && w.id === target) found = [...base, i]; walk(w.children, [...base, i]); });
  d.pages.forEach((p, pi) => { if (page === undefined || page === pi) walk(p.widgets, [pi]); });
  if (!found) throw new Error(`no widget with id "${target}"${page !== undefined ? ` on page ${page}` : ""}`);
  return found;
}
/** the design without the noise: per page its widgets with their paths and the keys that matter */
function outline(d: Design) {
  const KEYS = ["type", "id", "x", "y", "w", "h", "align", "text", "src", "font", "size", "color", "bg", "radius", "hidden", "on_click"];
  const walk = (ws: Widget[] | undefined, base: Path): unknown[] => (ws ?? []).map((w, i) => {
    const o: Record<string, unknown> = { path: [...base, i] };
    for (const k of KEYS) if (w[k] !== undefined) o[k] = w[k];
    if (w.when?.length) o.when = w.when.map((r) => r.if);
    if (w.children?.length) o.children = walk(w.children, [...base, i]);
    return o;
  });
  return d.pages.map((p, i) => ({ index: i, id: p.id, title: p.title, bg: p.bg, show_on: p.show_on, widgets: walk(p.widgets, [i]) }));
}
const ctx = (d: Design, p: Port) => ({ fonts: p.fonts(), images: p.images(), palette: d.palette ?? {} });
const boardBase = (p: Port) => {
  const a = p.device().trim();
  if (!a) throw new Error("no board address: call board_address first (the board's IP on this network)");
  return (/^https?:\/\//.test(a) ? a : `http://${a}`).replace(/\/$/, "");
};
async function boardJson(p: Port, path: string, method = "GET"): Promise<unknown> {
  try { return await (await fetch(boardBase(p) + path, { method, signal: AbortSignal.timeout(8000) })).json(); }
  catch (e) { throw new Error(`the board did not answer ${path}: ${(e as Error).message} (same network? a page served over https cannot reach it)`); }
}

/** the widgets an action is about to touch (for the person: the AI's cursor goes there first) */
export function aiTargets(name: string, a: Args, p: Port): Path[] {
  const d = p.design();
  if (!d) return [];
  if (name === "do" && typeof a.script === "string") { try { return runScript(a.script, d, p.page()).touched; } catch { return []; } }   // a dry run
  if (!["widget_update", "widget_delete", "widget_move", "drag"].includes(name) || (name === "drag" && a.board !== undefined)) return [];
  try { return [findPath(d, a.target)]; } catch { return []; }
}
/** the action in a few words, for the person watching (the cursor's label and the feed) */
export function aiLabel(name: string, a: Args): string {
  const str = (v: unknown) => (typeof v === "string" ? v : Array.isArray(v) ? v.join(".") : JSON.stringify(v));
  const keys = (v: unknown) => (isObj(v) ? Object.keys(v).join(", ") : "");
  switch (name) {
    case "do": { const ls = String(a.script ?? "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")); return `${ls[0] ?? "edit"}${ls.length > 1 ? `  · +${ls.length - 1} more` : ""}`; }
    case "widget_update": return `${str(a.target)}: ${keys(a.props)}`;
    case "widget_add": return `add ${isObj(a.widget) ? `${a.widget.type ?? "widget"}${a.widget.id ? ` #${a.widget.id}` : ""}` : "widget"}`;
    case "widget_delete": return `delete ${str(a.target)}`;
    case "widget_move": return `move ${str(a.target)} to ${a.index}`;
    case "drag": return a.board !== undefined ? `drag board ${str(a.board)} to ${str(a.to ?? `${a.dist} m`)}` : `drag ${str(a.target)}`;
    case "sim": return `sensors ${Object.entries(a).map(([k, v]) => `${k}=${v}`).join(" ")}`;
    case "snapshot": return "reading the screen";
    case "view": return "looking at the design";
    case "screenshot": return "taking a picture";
    case "check": case "build": return "running the board's checks";
    case "board_upload": return "flashing the board";
    case "board_status": return "asking the board";
    case "start_from": return `start from ${str(a.name)}`;
    case "goto": return `page ${str(a.page)}`;
    case "set": return "new design";
    default: return name.replace(/_/g, " ");
  }
}

export const ACTIONS: Record<string, Action> = {
  /** the page as text, one line per widget with @refs (lib/snapshot.ts): fast, and it matches the picture */
  async snapshot(a, p) {
    if (a.page !== undefined) { p.setPage(pageIndex(need(p.design()), a.page, p.page())); await settle(); }
    const s = snapshot(need(p.design()), p.page(), p.sim(), p.geom());
    return { snapshot: s.text, ...(a.picture === true ? { png: p.shot() } : {}) };
  },
  /** many edits in one go (lib/skinScript.ts): one undo step, one redraw, the new snapshot back */
  async do(a, p) {
    const src = String(a.script ?? "");
    if (!src.trim()) throw new Error("script: one edit per line, e.g. `@15 size=22` or `+text x=10 y=10 text=\"hi\"`");
    const r = runScript(src, need(p.design()), p.page());
    if (r.history.length) r.history.forEach((h) => (h === "undo" ? p.undo() : p.redo()));
    else if (r.changed) p.setDesign(() => r.design);
    if (Object.keys(r.sim).length) p.setSim((s) => ({ ...s, ...r.sim }));
    if (r.peer) { const pa = r.peer; p.setSim((s) => ({ ...s, peer: peerFromArgs(s.peer, pa) })); }
    if (r.page !== null) p.setPage(r.page);
    await settle();
    const s = snapshot(need(p.design()), p.page(), p.sim(), p.geom());
    return { ok: r.lines.every((l) => l.ok), lines: r.lines.map((l) => `${l.ok ? "ok " : "ERR"} line ${l.n}: ${l.note}`), touched: r.touched,
      snapshot: s.text, ...(a.picture === true ? { png: p.shot() } : {}) };
  },
  async view(_a, p) {
    const d = need(p.design());
    return { name: d.name, title: d.title, version: d.version, page: p.page(), pages: outline(d), palette: d.palette, bands: d.bands,
      sim: p.sim(), engine: p.engine(), board: p.device() || null, fonts: p.fonts(), images: p.images(),
      gallery: p.gallery().map((g) => g.name), presets: PRESETS.map((x) => x.label), png: p.shot() };
  },
  async screenshot(a, p) { if (a.page !== undefined) p.setPage(pageIndex(need(p.design()), a.page, p.page())); await settle(); return { page: p.page(), png: p.shot() }; },
  async get(a, p) { const d = need(p.design()); return a.page === undefined ? { design: d } : { page: d.pages[pageIndex(d, a.page, 0)] }; },
  async set(a, p) {
    const v = typeof a.design === "string" ? JSON.parse(a.design) : a.design;
    const d = props(v, "design") as Design;
    if (!Array.isArray(d.pages) || !d.pages.length) throw new Error("design: needs a pages list with at least one page");
    const probs = validate(d, "design", ctx(d, p), d.pages.map((x) => x.id));
    const errs = probs.filter((x) => x.severity === "error");
    if (errs.length && a.force !== true) throw new Error(`not applied, ${errs.length} errors (force: true applies anyway):\n${errs.slice(0, 8).map((x) => `${x.path.join(".")}: ${x.message}`).join("\n")}`);
    p.setDesign(() => d); p.setPage(0); await settle();
    return { applied: true, problems: probs.slice(0, 20).map((x) => `${x.severity} ${x.path.join(".")}: ${x.message}`) };
  },
  async update_design(a, p) {
    const patch = props(a.props, "props");
    if ("pages" in patch) throw new Error("props: pages go through page_* or set");
    p.setDesign((d) => { const n = clone(need(d)); merge(n as Record<string, unknown>, patch); return n; }); await settle();
    return { changed: Object.keys(patch) };
  },
  async widget_add(a, p) {
    const d = need(p.design()), w = props(a.widget, "widget") as Widget;
    if (typeof w.type !== "string") throw new Error("widget.type: box, text, image or rain");
    const parent = a.parent !== undefined ? findPath(d, a.parent) : null;
    const pi = parent ? parent[0] : pageIndex(d, a.page, p.page());
    let path: Path = [];
    p.setDesign((cur) => {
      const n = clone(need(cur));
      const list = parent ? ((getW(n, parent)!.children ??= [])) : n.pages[pi].widgets;
      const at = typeof a.index === "number" ? Math.max(0, Math.min(list.length, a.index)) : list.length;
      list.splice(at, 0, clone(w)); path = [...(parent ?? [pi]), at];
      return n;
    });
    if (p.page() !== pi) p.setPage(pi);
    await settle(); return { path };
  },
  async widget_update(a, p) {
    const d = need(p.design()), path = findPath(d, a.target, a.page === undefined ? undefined : pageIndex(d, a.page, 0)), patch = props(a.props, "props");
    p.setDesign((cur) => { const n = clone(need(cur)); merge(getW(n, path)!, patch); return n; });
    if (p.page() !== path[0]) p.setPage(path[0]);
    await settle(); return { path, widget: getW(need(p.design()), path) };
  },
  async widget_delete(a, p) {
    const path = findPath(need(p.design()), a.target);
    p.setDesign((cur) => { const n = clone(need(cur)); listAt(n, path).splice(path[path.length - 1], 1); return n; });
    await settle(); return { deleted: path };
  },
  async widget_move(a, p) {
    const path = findPath(need(p.design()), a.target);
    if (typeof a.index !== "number") throw new Error("index: the new position in its list (0 = drawn first, at the back)");
    let to = 0;
    p.setDesign((cur) => {
      const n = clone(need(cur)), l = listAt(n, path), [w] = l.splice(path[path.length - 1], 1);
      to = Math.max(0, Math.min(l.length, a.index as number)); l.splice(to, 0, w); return n;
    });
    await settle(); return { path: [...path.slice(0, -1), to] };
  },
  async page_add(a, p) {
    const src = isObj(a.page) ? (a.page as Partial<Page>) : {};
    let at = 0;
    p.setDesign((cur) => {
      const n = clone(need(cur));
      const pg: Page = { id: typeof src.id === "string" && !n.pages.some((x) => x.id === src.id) ? src.id : freeId(n, "page"), title: src.title ?? `Page ${n.pages.length + 1}`, bg: src.bg ?? "#19282C", ...src, widgets: Array.isArray(src.widgets) ? src.widgets : [] } as Page;
      at = typeof a.index === "number" ? Math.max(1, Math.min(n.pages.length, a.index)) : n.pages.length;
      n.pages.splice(at, 0, pg); return n;
    });
    p.setPage(at); await settle(); return { page: at, id: need(p.design()).pages[at].id };
  },
  async page_update(a, p) {
    const i = pageIndex(need(p.design()), a.page, p.page()), patch = props(a.props, "props");
    p.setDesign((cur) => { const n = clone(need(cur)); merge(n.pages[i] as Record<string, unknown>, patch); return n; });
    p.setPage(i); await settle(); return { page: i };
  },
  async page_delete(a, p) {
    const i = pageIndex(need(p.design()), a.page, p.page());
    if (i === 0) throw new Error("page 0 is the home page; it stays");
    p.setDesign((cur) => { const n = clone(need(cur)); n.pages.splice(i, 1); return n; });
    p.setPage(0); await settle(); return { deleted: i };
  },
  /** drag like a person: the cursor grabs a widget (target + to/by) or a board in the Fusion room (board + to/dist) */
  async drag(a, p) { return drag(a, p, (t) => findPath(need(p.design()), t)); },
  async goto(a, p) { const i = pageIndex(need(p.design()), a.page, 0); p.setPage(i); await settle(); return { page: i, png: p.shot() }; },
  async sim(a, p) {
    const preset = typeof a.preset === "string" ? PRESETS.find((x) => x.label.toLowerCase() === (a.preset as string).toLowerCase()) : undefined;
    if (a.preset !== undefined && !preset) throw new Error(`preset: ${PRESETS.map((x) => x.label).join(", ")}`);
    const patch: Partial<SimState> = { ...(preset?.s ?? {}) };
    for (const k of ["pm25", "pm10", "temp", "hum", "countdown"] as const) if (typeof a[k] === "number") patch[k] = a[k] as number;
    if (a.wifi === 0 || a.wifi === 1 || a.wifi === 2) patch.wifi = a.wifi;
    if (typeof a.nodata === "boolean") patch.nodata = a.nodata;
    if (typeof a.clock === "string") patch.clock = a.clock;
    if (typeof a.device === "string") patch.device = a.device;
    const peer = hasPeerArgs(a) ? peerFromArgs(p.sim().peer, a) : undefined;
    if (peer) patch.peer = peer;
    if (["pin", "pin_name", "pin_pm25", "pin_pm10", "pin_age"].some((k) => a[k] !== undefined)) patch.pin = pinFromArgs(a, p.sim().pin);
    p.setSim((s) => ({ ...s, ...patch })); await settle(250);
    const now = { ...p.sim(), ...patch };
    return { sim: { ...now, peer: undefined }, fusion: peerSummary(now.peer), page_shown: p.geom()?.[1] ?? null };
  },
  async check(_a, p) { return p.check(); },
  /** the checked .skin.wasm itself, for an agent whose machine sends it to the board (a page on https cannot) */
  async build(_a, p) { const r = await p.build(); return { ok: r.ok, lines: r.lines, board: p.device() || null, wasm: r.file ? Peer.bytes(r.file) : null }; },
  async board_get(_a, p) { return { board: p.device() || null }; },
  async start_from(a, p) {
    const name = String(a.name ?? "");
    if (!p.gallery().some((g) => g.name === name)) throw new Error(`name: one of ${p.gallery().map((g) => g.name).join(", ")}`);
    await p.startFrom(name); await settle(); return { started_from: name };
  },
  async undo(_a, p) { p.undo(); await settle(); return { done: "undo" }; },
  async redo(_a, p) { p.redo(); await settle(); return { done: "redo" }; },
  async board_address(a, p) { const s = String(a.address ?? "").trim(); p.setDevice(s); localStorage.setItem("nc28.device", s); return { board: s }; },
  async board_upload(_a, p) { boardBase(p); return p.upload(); },
  async board_status(_a, p) { return { skin: await boardJson(p, "/skin"), wakeword: await boardWake(p.device()) }; },
  async board_wake(_a, p) { return boardJson(p, "/skin/sim/wake", "POST"); },
  async board_home(_a, p) { return boardJson(p, "/skin/sim/home", "POST"); },
  async wakeword_list() {
    const all: WakeModel[] = [BUILTIN, ...(await siteModels().catch(() => [])), ...(await myModels().catch(() => [] as MyModel[]))];
    return { models: all.map((m) => ({ name: m.name, word: m.word, source: m.source })) };
  },
  async wakeword_send(a, p) {
    const mine = await myModels().catch(() => [] as MyModel[]);
    const m = [BUILTIN, ...(await siteModels().catch(() => [])), ...mine].find((x) => x.name === a.name);
    if (!m) throw new Error("name: one from wakeword_list");
    const why = await sendModel(boardBase(p).replace(/^http:\/\//, ""), m, mine, () => {});
    if (why) throw new Error(why);
    return { listening_for: m.word };
  },
  async wakeword_sensitivity(a, p) {
    const why = await sendSensitivity(boardBase(p).replace(/^http:\/\//, ""), String(a.level ?? ""));
    if (why) throw new Error(why);
    return { sensitivity: a.level };
  },
};
