// kit-tools: the DustBoy Kit (128x32 one-colour OLED) side of the Studio for an AI agent, with no page and no
// pairing. It runs the Studio's own Kit code (studio/src/kit: templates, the ESPHome code generator, the preview
// engine baked from a real ESPHome build) in Node, so the picture and the oled.yaml are the ones the Studio makes.
// Used by nc28-peer.mjs (kit_* tools, imported only when one is called). Needs a Node with TypeScript type
// stripping on by default and module.registerHooks: 22.18+ or 23.6+. Checked by feature, with a clear message.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import * as zlib from 'node:zlib';
import * as nodeModule from 'node:module';

const KIT = new URL('../studio/src/kit/', import.meta.url);
let kit = null;

// The Kit code is written for Vite: extensionless imports and `?raw` text imports. Teach Node both, for files
// under studio/src/kit only.
function hooks() {
  nodeModule.registerHooks({
    resolve(spec, ctx, next) {
      if (!ctx.parentURL?.startsWith(KIT.href)) return next(spec, ctx);
      if (spec.endsWith('?raw')) return { url: new URL(spec, ctx.parentURL).href, shortCircuit: true };
      if (spec.startsWith('.') && !/\.[cm]?[jt]s$/.test(spec)) return next(`${spec}.ts`, ctx);
      return next(spec, ctx);
    },
    load(url, ctx, next) {
      if (!url.endsWith('?raw')) return next(url, ctx);
      const text = readFileSync(new URL(url.slice(0, -4)), 'utf8');
      return { format: 'module', source: `export default ${JSON.stringify(text)};`, shortCircuit: true };
    },
  });
}

async function load() {
  if (kit) return kit;
  if (typeof nodeModule.registerHooks !== 'function' || !process.features?.typescript || typeof zlib.crc32 !== 'function')
    throw new Error(`the kit tools need Node 22.18+ or 23.6+ (TypeScript type stripping, module.registerHooks); this is Node ${process.version}. The NC28 tools still work.`);
  hooks();
  const [model, templates, codegen, run, wasm] = await Promise.all(['model.ts', 'templates.ts', 'codegen.ts', 'run.ts', 'kitWasm.ts'].map((f) => import(new URL(f, KIT).href)));
  kit = { ...model, ...templates, ...codegen, ...run, ...wasm };
  return kit;
}

// A design from the arguments: a design object, or a template id.
function designOf(k, a) {
  if (a.design && typeof a.design === 'object') {
    if (a.design.kind !== 'dustboy-kit-oled' || !Array.isArray(a.design.pages)) throw new Error('design: a Kit design {kind: "dustboy-kit-oled", version: 1, name, pages: [...]} (kit_design gives one to start from)');
    return a.design;
  }
  const id = String(a.template ?? 'starter');
  const t = k.KIT_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`template: one of ${k.KIT_TEMPLATES.map((x) => x.id).join(', ')}`);
  return t.make();
}

// 1-bit pixels to a PNG, k times bigger, in the OLED's own light-blue on black.
function png(px, w, h, k) {
  const W = w * k, H = h * k, row = 1 + W * 3, raw = Buffer.alloc(row * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const on = px[Math.floor(y / k) * w + Math.floor(x / k)], o = y * row + 1 + x * 3;
    raw[o] = on ? 190 : 8; raw[o + 1] = on ? 232 : 12; raw[o + 2] = on ? 255 : 18;
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const AIR = { good: 12, fair: 38, bad: 112 };

export async function kitTool(name, a) {
  const k = await load();
  if (name === 'kit_templates') return { templates: k.KIT_TEMPLATES.map(({ id, label, desc, tags }) => ({ id, label, desc, tags })) };
  const d = designOf(k, a);
  if (name === 'kit_design') return { design: d };
  if (name === 'kit_yaml') {
    const yaml = k.kitPackageYaml(d), problems = k.glyphProblems(d, k.GLYPHS);
    if (a.out) {
      const out = String(a.out);
      if (basename(out) !== 'oled.yaml' && !existsSync(out)) throw new Error('out: a file named oled.yaml (e.g. <kit checkout>/packages/oled.yaml), or a .yaml file that already exists');
      if (!/\.ya?ml$/.test(out)) throw new Error('out: a .yaml file');
      writeFileSync(out, yaml);
      return { wrote: out, bytes: yaml.length, problems, next: 'esphome run dbk.yaml (USB), or esphome upload dbk.yaml --device <kit IP> (Wi-Fi OTA)' };
    }
    return { yaml, problems };
  }
  if (name === 'kit_wasm') {
    const w = Buffer.from(k.kitWasm(d)), problems = k.glyphProblems(d, k.GLYPHS);
    if (!a.out) return { bytes: w.length, base64: w.toString('base64'), problems };
    const out = String(a.out);
    if (!/\.kit\.wasm$/.test(out)) throw new Error('out: a file ending in .kit.wasm');
    writeFileSync(out, w);
    return { wrote: out, bytes: w.length, problems, next: 'send it with no flashing: Studio "Send to Kit" (Bluetooth), curl -X POST -H "Content-Type: application/octet-stream" --data-binary @file http://<kit>/kit, or a BLE script (service d8b70020-5b1e-4c3a-9f2e-00d0b0000001)' };
  }
  if (name === 'kit_preview') {
    const pm25 = Number.isFinite(a.pm25) ? a.pm25 : AIR[a.air] ?? AIR.good;
    const st = {
      pm1: a.pm1 ?? Math.round(pm25 * 0.7), pm25, pm10: a.pm10 ?? Math.round(pm25 * 1.3), wifi: a.wifi ?? true, mqtt: true,
      hh: 12, mm: 33, device: String(a.device ?? 'DBK-81'), phase: 'running', wifiDownS: 30,
    };
    const { starts, total } = k.pageStarts(d, st), page = Math.max(0, Math.min(starts.length - 1, Number(a.page ?? 0)));
    const fn = k.compile(k.kitLambda(d), st.device);
    const px = Number.isFinite(a.time_ms) ? k.renderKit(fn, st, 0, total, Math.max(0, a.time_ms)) : k.renderKit(fn, st, starts[page] ?? 0, total);
    const scale = Math.max(1, Math.min(8, Number(a.scale ?? 4)));
    return { info: { name: d.name, page, pages: d.pages.map((p) => `${p.title} (${k.pageMs(p) / 1000} s${p.when && p.when !== 'always' ? `, when ${p.when}` : ''})`), cycle_s: total, pm25, problems: k.glyphProblems(d, k.GLYPHS) }, png: png(px, k.KIT_W, k.KIT_H, scale) };
  }
  throw new Error(`unknown kit tool ${name}`);
}
