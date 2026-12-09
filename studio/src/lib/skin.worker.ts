// Runs ONE skin instance off the main thread. Anything the skin does wrong (trap, bad pointer)
// is caught here and reported; an infinite loop is stopped by the main thread terminating us.
// Every pointer the skin hands back is bounds-checked before it is read.
/// <reference lib="webworker" />

let W = 320, H = 240;   // the board's screen, from the load message
import type { ToWorker, FromWorker } from "./messages";

/** the exports of a skin module that this worker calls (the engine's C ABI, sdk/nc28_skin.h) */
type Ex = {
  memory: WebAssembly.Memory;
  skin_abi(): number; skin_info(): number; skin_init(w: number, h: number): number;
  skin_strbuf(): number; skin_set_str(k: number): void; skin_set_num(k: number, v: number): void;
  skin_event(ev: number): void; skin_touch(x: number, y: number, pressed: number): void; skin_tick(dt: number): void;
  skin_dirty_rect(): number; skin_fb(): number; skin_action(): number;
  skin_asset_name(i: number): number; skin_asset_size(i: number): number;
  skin_show_page?(i: number): void; skin_geom?(): number; skin_asset_count?(): number;
  skin_bundle_ptr?(): number; skin_bundle_cap?(): number; _initialize?(): void;
};
let ex: Ex | null = null;

function post(m: FromWorker, transfer: Transferable[] = []) { (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(m, transfer); }
function mem() { return new Uint8Array(ex!.memory.buffer); }
function inBounds(ptr: number, len: number) { return Number.isInteger(ptr) && ptr > 0 && len >= 0 && ptr + len <= ex!.memory.buffer.byteLength; }
function cstr(ptr: number, max: number) {
  if (!inBounds(ptr, 1)) throw new Error(`skin returned a string pointer outside its memory (${ptr})`);
  const m = mem(), end = Math.min(m.length, ptr + max);
  let e = ptr; while (e < end && m[e]) e++;
  if (e === end) throw new Error(`skin string is not terminated within ${max} bytes`);
  return new TextDecoder().decode(m.subarray(ptr, e));
}
function setStr(k: number, s: string) {
  const p = ex!.skin_strbuf();
  if (!inBounds(p, 64)) throw new Error("skin_strbuf points outside memory");
  const b = new TextEncoder().encode(s).slice(0, 63), m = mem();
  m.set(b, p); m[p + b.length] = 0;
  ex!.skin_set_str(k);
}
function frame(full = false) {
  const rp = ex!.skin_dirty_rect();
  if (!inBounds(rp, 16)) throw new Error("skin_dirty_rect points outside memory");
  const r = new Int32Array(ex!.memory.buffer.slice(rp, rp + 16));
  let [x1, y1, x2, y2] = full ? [0, 0, W - 1, H - 1] : Array.from(r);
  if (x2 < x1 || y2 < y1) return null;
  x1 = Math.max(0, x1); y1 = Math.max(0, y1); x2 = Math.min(W - 1, x2); y2 = Math.min(H - 1, y2);
  if (x2 < x1 || y2 < y1) return null;
  const fp = ex!.skin_fb();
  if (!inBounds(fp, W * H * 2) || fp % 2) throw new Error("skin_fb points outside memory");
  const fb = new Uint16Array(ex!.memory.buffer, fp, W * H);
  const w = x2 - x1 + 1, h = y2 - y1 + 1, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = fb[(y1 + y) * W + x1 + x], o = (y * w + x) * 4;
    const R = v >> 11, G = (v >> 5) & 63, B = v & 31;
    out[o] = (R << 3) | (R >> 2); out[o + 1] = (G << 2) | (G >> 4); out[o + 2] = (B << 3) | (B >> 2); out[o + 3] = 255;
  }
  return { x: x1, y: y1, w, h, rgba: out.buffer };
}
function actions() { const a: number[] = []; let v, n = 0; while (n++ < 32 && (v = ex!.skin_action())) if (v === 1 || v === 2) a.push(v); return a; }
function geom() {
  if (typeof ex!.skin_geom !== "function") return null;
  const p = ex!.skin_geom!();
  if (!inBounds(p, 8)) return null;
  const n = new Int32Array(ex!.memory.buffer.slice(p, p + 8))[0];
  if (n < 0 || n > 400 || !inBounds(p, 8 + n * 24)) return null;
  return Array.from(new Int32Array(ex!.memory.buffer.slice(p, p + 8 + n * 24)));
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  const phase = m.t;
  try {
    if (m.t === "load") {
      ex = null;
      W = m.w; H = m.h;
      const inst = await WebAssembly.instantiate(m.module as WebAssembly.Module, {});
      const x = inst.exports as unknown as Ex;
      if (m.bundle) {   // studio preview: engine + bundle written straight into memory
        const p = x.skin_bundle_ptr?.(), cap = x.skin_bundle_cap?.();
        if (typeof p !== "number" || typeof cap !== "number" || m.bundle.length > cap || p + m.bundle.length > x.memory.buffer.byteLength) throw new Error("design does not fit in the engine");
        new Uint8Array(x.memory.buffer).set(m.bundle, p);
      }
      x._initialize?.();
      ex = x;
      if (ex.skin_abi() !== 1) throw new Error(`skin ABI is ${ex.skin_abi()}, this host speaks 1`);
      const info = JSON.parse(cstr(ex.skin_info(), 1024)) as Record<string, unknown>;
      const t0 = performance.now();
      { const rc = ex.skin_init(W, H); if (rc === -2) throw new Error("the design has an error, so the skin refused to start (check the last edit)"); if (rc !== 0) throw new Error(`skin_init refused ${W}x${H} (${rc})`); }
      const initMs = performance.now() - t0;
      const assets: { name: string; size: number }[] = [];
      const n = typeof ex.skin_asset_count === "function" ? Math.min(64, ex.skin_asset_count!()) : 0;
      for (let i = 0; i < n; i++) assets.push({ name: cstr(ex.skin_asset_name(i), 64), size: ex.skin_asset_size(i) });
      post({ t: "ready", id: m.id, info, initMs, assets });
    } else if (!ex) {
      return;
    } else if (m.t === "num") ex.skin_set_num(m.k, m.v);
    else if (m.t === "str") setStr(m.k, m.s);
    else if (m.t === "event") ex.skin_event(m.ev);
    else if (m.t === "page") ex.skin_show_page?.(m.i);
    else if (m.t === "touch") ex.skin_touch(Math.max(0, Math.min(W - 1, m.x | 0)), Math.max(0, Math.min(H - 1, m.y | 0)), m.p ? 1 : 0);
    else if (m.t === "tick") {
      const t0 = performance.now();
      ex.skin_tick(Math.max(0, Math.min(1000, m.dt | 0)));
      const f = frame(m.full);
      const ms = performance.now() - t0;
      post({ t: "frame", id: m.id, f, ms, actions: actions(), geom: m.geom ? geom() : null }, f ? [f.rgba] : []);
    }
  } catch (err) {
    ex = null;
    const msg = err instanceof WebAssembly.RuntimeError ? `trap: ${(err as Error).message}` : (err as Error).message;
    post({ t: "fail", id: "id" in m ? m.id : undefined, phase, reason: msg });
  }
};
