// Previews of the ready-made designs, drawn by the real engine in a sandboxed worker (the Gallery and the
// Studio's "Start from…" picker use the same code).
//
// The picker's previews come from one queue per page: each design is drawn once, in the background, and
// whoever shows them is told as each one is ready (onThumbs). A design that cannot be drawn says why. A
// failure is tried once more on its own a few seconds later (the site may have been mid-rebuild: seen
// 2026-12-01, 13 of 15 design.json answered 404 for one second), and a failed download is never cached.
import { SkinHost, type SimState, type Frame } from "./host";
import { packBundle, imageToAsset, KIND, type Asset } from "./skinfile";
import type { Design, Widget } from "./model";
import { W, H, engineFile } from "./boards";

const ROOT = new URL("../../", location.href);   // skin/ folder (dist/, designs/)

/** a file of the site, or an error that names the file and the reason */
async function get(path: string): Promise<Response> {
  const r = await fetch(new URL(path, ROOT));
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r;
}

const assetCache = new Map<string, Promise<Asset | null>>();
function asset(folder: string, n: string): Promise<Asset | null> {
  const key = /\.(ttf|otf)$/i.test(n) ? n : `${folder}/${n}`;   // the fonts are the same files in every design
  let p = assetCache.get(key);
  if (!p) {
    p = (async () => {
      const r = await fetch(new URL(`designs/${folder}/assets/${n}`, ROOT));
      if (!r.ok) return null;   // a design that names a file it does not have: packed without it
      const blob = await r.blob();
      return /\.(png|jpe?g|gif|bmp)$/i.test(n) ? imageToAsset(n, blob) : ({ name: n, kind: KIND.FONT, w: 0, h: 0, data: new Uint8Array(await blob.arrayBuffer()) } as Asset);
    })();
    // only a file that arrived is kept: a missing or failed one is asked for again next time
    p.then((a) => { if (!a) assetCache.delete(key); }, () => assetCache.delete(key));
    assetCache.set(key, p);
  }
  return p;
}
export async function bundleOf(name: string): Promise<Uint8Array> {
  const d = (await (await get(`designs/${name}/design.json`)).json()) as Design;
  const need = new Set<string>();
  const walk = (ws?: Widget[]) => ws?.forEach((w) => { if (w.font) need.add(w.font); if (w.src) need.add(w.src); walk(w.children); });
  d.pages.forEach((p) => { if (p.font) need.add(p.font); walk(p.widgets); });
  const as = (await Promise.all([...need].map((n) => asset(name, n)))).filter(Boolean) as Asset[];
  return packBundle(JSON.stringify(d), as);
}
export const frameURL = (f: Frame) => {
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(f.rgba), f.w, f.h), f.x, f.y);
  return c.toDataURL();
};

let engine: Promise<WebAssembly.Module> | null = null;
/** the engine wasm, compiled once per page (a failed download is tried again on the next call) */
export function engineModule(): Promise<WebAssembly.Module> {
  if (!engine) {
    const p = (async () => WebAssembly.compile(await (await get(engineFile())).arrayBuffer()))();
    p.catch(() => { if (engine === p) engine = null; });
    engine = p;
  }
  return engine;
}

/** a message a person can act on, from whatever the worker or the network threw */
export function whyOf(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  // a worker whose script does not load fires an error with no message: the page is older than the site
  return /^worker error: (undefined)?$/.test(m) ? "the engine did not start: reload the page (the Studio was updated)" : m;
}

// ------------------------------------------------------------------ the picker's queue
export type Thumb = { state: "drawing" } | { state: "ok"; url: string } | { state: "failed"; why: string };

const thumbs = new Map<string, Thumb>();   // name -> first page
const tries = new Map<string, number>();
const listeners = new Set<() => void>();
const queue: string[] = [];
let sim: SimState | null = null;
let running = false;
let current: string | null = null;   // the design being drawn now
let version = 0;

const DESIGN_MS = 10_000;   // one design, download to frame; a stuck one is given up so the rest still draw
const AGAIN_MS = 3_000;     // a failure is tried once more on its own after this
const LATE_MS = 250;        // a timer this late means the tab slept: not the design's fault (as in host.ts)

const emit = () => { version++; listeners.forEach((f) => f()); };
/** for useSyncExternalStore: subscribe, and a number that changes whenever a preview does */
export function onThumbs(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }
export const thumbsVersion = () => version;
export const mainThumb = (name: string): Thumb | undefined => thumbs.get(name);

/** draw the first page of these designs, in this order, each once per page. again: retry the failed ones. */
export function drawMainPages(names: string[], s: SimState, again = false): void {
  sim = s;
  for (const n of names) {
    const t = thumbs.get(n);
    if (t?.state === "ok" || (t?.state === "failed" && !again) || queue.includes(n) || n === current) continue;
    if (t?.state === "failed") tries.delete(n);
    thumbs.set(n, { state: "drawing" });
    queue.push(n);
  }
  emit();
  void pump();
}

async function pump(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const n = queue.shift()!;
      current = n;
      try {
        thumbs.set(n, { state: "ok", url: await drawMain(n, sim!) });
        tries.delete(n);
      } catch (e) {
        const k = (tries.get(n) ?? 0) + 1;
        tries.set(n, k);
        if (k < 2) window.setTimeout(() => {   // still "drawing": one more try, on its own
          if (thumbs.get(n)?.state === "drawing" && !queue.includes(n) && n !== current) { queue.push(n); void pump(); }
        }, AGAIN_MS);
        else thumbs.set(n, { state: "failed", why: whyOf(e) });
      }
      current = null;
      emit();
    }
  } finally { running = false; current = null; }
}

/** one design's first page as a PNG data URL, in its own worker, within DESIGN_MS of awake time */
async function drawMain(name: string, s: SimState): Promise<string> {
  const host = new SkinHost();
  let over = false;   // given up: a download that arrives later must not start a worker nobody stops
  const work = (async () => {
    const mod = await engineModule();
    const bundle = await bundleOf(name);
    if (over) throw new Error("given up");
    await host.load(mod, null, bundle);
    host.setSim(s);
    host.page(0);
    await host.tick(50, false, false);              // dt > refresh period, or LVGL does not redraw the new page
    const r = await host.tick(50, true, false);
    if (!r.f) throw new Error("the engine drew nothing");
    return frameURL(r.f);
  })();
  try {
    return await new Promise<string>((resolve, reject) => {
      let t = 0;
      const arm = () => {
        const due = performance.now() + DESIGN_MS;
        t = window.setTimeout(() => performance.now() - due > LATE_MS ? arm() : reject(new Error(`took longer than ${DESIGN_MS / 1000} s`)), DESIGN_MS);
      };
      arm();
      work.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e); });
    });
  } finally { over = true; host.kill(); }
}
