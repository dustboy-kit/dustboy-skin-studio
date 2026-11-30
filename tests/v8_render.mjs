// v8_render.mjs — render a skin with Node's V8 WebAssembly, making the same calls in the same
// order as host/nc28_skin_host.cpp + nc28-render (start, preset, 40 ticks). Used to prove the
// same .wasm gives the same pixels in V8 (browser engine) and in WAMR (device engine).
//   node tests/v8_render.mjs <skin.wasm> <state> <out.rgb>     (raw RGB888, 320x240)
import { readFileSync, writeFileSync } from "node:fs";

const [, , skinPath, stateId, outPath] = process.argv;
const P = {
  "01-home-excellent": [9, 13, 29.4, 71, 1, 42, 23, 18, 0], "02-home-good": [21, 29, 30.2, 68, 1, 42, 23, 18, 0],
  "03-home-moderate": [33, 46, 31.0, 65, 1, 42, 23, 18, 0], "04-home-unhealthy": [58, 81, 32.1, 62, 1, 42, 23, 19, 0],
  "05-home-very-unhealthy": [112, 157, 33.0, 59, 1, 42, 23, 19, 0], "06-home-wifi-countdown": [33, 46, 31.0, 65, 0, 42, 23, 19, 0],
  "07a-home-ap-blink": [33, 46, 31.0, 65, 2, 42, 23, 19, 0], "14-wake-word-hi": [33, 46, 31.0, 65, 1, 42, 23, 19, 1],
}[stateId];
if (!P) throw new Error("unknown state " + stateId);
const { instance } = await WebAssembly.instantiate(readFileSync(skinPath), {});
const e = instance.exports;
const W = 320, H = 240;
const f32 = (v) => Math.fround(v);   // the host passes f32: same rounding
if (e._initialize) e._initialize();
e.skin_abi(); e.skin_info();
const strbuf = e.skin_strbuf(), fbOff = e.skin_fb();
const setStr = (k, s) => { const b = new TextEncoder().encode(s); const m = new Uint8Array(e.memory.buffer); m.set(b, strbuf); m[strbuf + b.length] = 0; e.skin_set_str(k); };
const frame = (dt) => { e.skin_tick(dt); e.skin_dirty_rect(); for (let i = 0; i < 16 && e.skin_action(); i++); };
e.skin_init(W, H);
for (let k = 1; k < 16; k++) e.skin_set_num(k, k === 8 ? -1 : NaN);   // host start: its (empty) state
for (let k = 0; k < 4; k++) setStr(k, "");
frame(0);
const [pm25, pm10, temp, hum, wifi, cd, hh, mm, wake] = P;   // apply_preset order
e.skin_set_num(1, f32(pm25)); e.skin_set_num(2, f32(pm10)); e.skin_set_num(3, f32(temp)); e.skin_set_num(4, f32(hum));
e.skin_set_num(5, wifi); e.skin_set_num(6, cd); e.skin_set_num(7, -55);
setStr(0, "NC-901"); setStr(1, "v26.11.28-web");
e.skin_set_num(8, hh); e.skin_set_num(9, mm);
e.skin_event(wake ? 2 : 1);
for (let i = 0; i < 40; i++) frame(30);
const fb = new Uint16Array(e.memory.buffer, fbOff, W * H), rgb = Buffer.alloc(W * H * 3);
for (let i = 0; i < W * H; i++) {
  const v = fb[i], r = v >> 11, g = (v >> 5) & 63, b = v & 31;
  rgb[i * 3] = (r << 3) | (r >> 2); rgb[i * 3 + 1] = (g << 2) | (g >> 4); rgb[i * 3 + 2] = (b << 3) | (b >> 2);
}
writeFileSync(outPath, rgb);
