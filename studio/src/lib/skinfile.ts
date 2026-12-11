import { decodePng } from "./png";
// .skin.wasm files: static safety checks, bundle packing and engine patching.
// Rules mirror the SAFETY block in sdk/nc28_skin.h. Byte layout mirrors sdk/bundle.py.

export const LIMITS = {
  maxModule: 2 * 1024 * 1024,
  maxPages: 32,
  budgetInitMs: 3000,
  budgetCallMs: 500,
  dryRunFrames: 60,
};

const I32 = 0x7f, F32 = 0x7d;
// required exports: name -> [params, results]
const REQUIRED: Record<string, [number[], number[]]> = {
  skin_abi: [[], [I32]],
  skin_info: [[], [I32]],
  skin_strbuf: [[], [I32]],
  skin_fb: [[], [I32]],
  skin_init: [[I32, I32], [I32]],
  skin_set_num: [[I32, F32], []],
  skin_set_str: [[I32], []],
  skin_event: [[I32], []],
  skin_touch: [[I32, I32, I32], []],
  skin_tick: [[I32], [I32]],
  skin_dirty_rect: [[], [I32]],
  skin_action: [[], [I32]],
};

class Reader {
  i = 0;
  constructor(public b: Uint8Array) {}
  byte() { if (this.i >= this.b.length) throw new Error("truncated module"); return this.b[this.i++]; }
  uleb() { let r = 0, s = 0, x; do { x = this.byte(); r += (x & 0x7f) * 2 ** s; s += 7; if (s > 35) throw new Error("bad LEB128"); } while (x & 0x80); return r; }
  sleb() { let r = 0, s = 0, x; do { x = this.byte(); r |= (x & 0x7f) << s; s += 7; } while (x & 0x80); if (s < 32 && x & 0x40) r |= -1 << s; return r; }
  bytes(n: number) { if (this.i + n > this.b.length) throw new Error("truncated module"); const v = this.b.subarray(this.i, this.i + n); this.i += n; return v; }
  name() { return new TextDecoder().decode(this.bytes(this.uleb())); }
}

export type Section = { id: number; head: number; start: number; end: number };

export function sections(b: Uint8Array): Section[] {
  if (b.length < 8 || b[0] !== 0 || b[1] !== 0x61 || b[2] !== 0x73 || b[3] !== 0x6d) throw new Error("not a WebAssembly file");
  if (b[4] !== 1 || b[5] || b[6] || b[7]) throw new Error("unsupported WebAssembly version");
  const r = new Reader(b); r.i = 8;
  const out: Section[] = [];
  while (r.i < b.length) {
    const head = r.i, id = r.byte(), size = r.uleb(), start = r.i;
    if (start + size > b.length) throw new Error("truncated module");
    out.push({ id, head, start, end: start + size });
    r.i = start + size;
  }
  return out;
}

export type Check = { ok: boolean; problems: string[]; memoryPages?: number; exports: string[] };

/** Static checks before a skin is ever instantiated. */
export function checkSkin(b: Uint8Array): Check {
  const problems: string[] = [];
  const exportsSeen: string[] = [];
  let memoryPages: number | undefined;
  if (b.length === 0) return { ok: false, problems: ["empty file"], exports: [] };
  if (b.length > LIMITS.maxModule) problems.push(`file is ${(b.length / 1048576).toFixed(2)} MB; the limit is 2 MB`);
  try {
    const secs = sections(b);
    if (!WebAssembly.validate(b as BufferSource)) problems.push("not a valid WebAssembly module");
    const types: [number[], number[]][] = [];
    const funcTypes: number[] = [];
    let importedFuncs = 0;
    const exportsMap = new Map<string, { kind: number; index: number }>();
    let memories = 0;
    for (const s of secs) {
      const r = new Reader(b.subarray(s.start, s.end));
      if (s.id === 1) {
        const n = r.uleb();
        for (let k = 0; k < n; k++) {
          if (r.byte() !== 0x60) throw new Error("bad type section");
          const p = Array.from(r.bytes(r.uleb())), q = Array.from(r.bytes(r.uleb()));
          types.push([p, q]);
        }
      } else if (s.id === 2) {
        const n = r.uleb();
        const names: string[] = [];
        for (let k = 0; k < n; k++) {
          const mod = r.name(), nm = r.name(), kind = r.byte();
          names.push(`${mod}.${nm}`);
          if (kind === 0) { r.uleb(); importedFuncs++; }
          else if (kind === 1) { r.byte(); const f = r.uleb(); r.uleb(); if (f & 1) r.uleb(); }
          else if (kind === 2) { const f = r.uleb(); r.uleb(); if (f & 1) r.uleb(); memories++; }
          else if (kind === 3) { r.byte(); r.byte(); }
        }
        if (n) problems.push(`imports ${n} thing(s) (${names.slice(0, 3).join(", ")}); a skin must import nothing`);
      } else if (s.id === 3) {
        const n = r.uleb();
        for (let k = 0; k < n; k++) funcTypes.push(r.uleb());
      } else if (s.id === 4) {
        const n = r.uleb();
        for (let k = 0; k < n; k++) {
          r.byte(); const f = r.uleb(); r.uleb();
          if (!(f & 1)) problems.push("table has no declared max");
          else { const max = r.uleb(); if (max > 16384) problems.push(`table max ${max} entries; the limit is 16384`); }
        }
      } else if (s.id === 8) {
        problems.push("has a start function (it would run before any time limit applies)");
      } else if (s.id === 5) {
        const n = r.uleb();
        memories += n;
        for (let k = 0; k < n; k++) {
          const f = r.uleb(), min = r.uleb();
          if (!(f & 1)) problems.push("memory has no maximum size; declare a max of 32 pages (2 MB) or less");
          else { const max = r.uleb(); memoryPages = max; if (max > LIMITS.maxPages) problems.push(`memory max is ${max} pages (${max / 16} MB); the limit is ${LIMITS.maxPages} pages (2 MB)`); }
          if (min > LIMITS.maxPages) problems.push(`memory starts at ${min} pages; the limit is ${LIMITS.maxPages}`);
        }
      } else if (s.id === 7) {
        const n = r.uleb();
        for (let k = 0; k < n; k++) { const nm = r.name(), kind = r.byte(), index = r.uleb(); exportsMap.set(nm, { kind, index }); exportsSeen.push(nm); }
      }
    }
    if (memories !== 1) problems.push(`has ${memories} memories; a skin has exactly one`);
    const mem = exportsMap.get("memory");
    if (!mem || mem.kind !== 2) problems.push('does not export its memory as "memory"');
    for (const [name, [p, q]] of Object.entries(REQUIRED)) {
      const e = exportsMap.get(name);
      if (!e || e.kind !== 0) { problems.push(`missing export ${name}`); continue; }
      const t = e.index < importedFuncs ? undefined : types[funcTypes[e.index - importedFuncs]];
      if (!t || t[0].join() !== p.join() || t[1].join() !== q.join()) problems.push(`export ${name} has the wrong signature`);
    }
  } catch (e) {
    problems.push((e as Error).message);
  }
  return { ok: problems.length === 0, problems, memoryPages, exports: exportsSeen };
}

// ---------------------------------------------------------------- bundle (same bytes as sdk/bundle.py)
export type Asset = { name: string; kind: 1 | 2 | 3; w: number; h: number; data: Uint8Array };
export const KIND = { IMAGE: 1, FONT: 2, BLOB: 3 } as const;

const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** Fonts the board will draw (size + CRC-32, same list as sdk/native_runtime.c). The board has no
 * wasm sandbox around its font rasteriser, so any other font is refused there; the Studio still
 * previews it. */
export const BOARD_FONTS: { size: number; crc: number; name: string }[] = [
  { size: 54408, crc: 0x4c177284, name: "Kanit 400" },
  { size: 55044, crc: 0x67825db8, name: "Kanit 500" },
  { size: 56236, crc: 0xfc261680, name: "Kanit 600" },
  { size: 2208, crc: 0xa9ab96d0, name: "MDI icons" },
  { size: 2568, crc: 0xaf0f7fc0, name: "MDI icons + bluetooth" },   // sdk/native_runtime.c 2026-12-03 (F00AF, F00B3)
  { size: 2624, crc: 0xee03158c, name: "MDI icons + bluetooth + home" },   // sdk/native_runtime.c 2026-12-11 (F02DC)
];
/** Names of fonts in a bundle that the board will refuse. */
export function boardFontProblems(bundle: Uint8Array): string[] {
  const dv = new DataView(bundle.buffer, bundle.byteOffset, bundle.byteLength);
  const count = dv.getUint32(16, true), bad: string[] = [];
  for (let i = 0; i < count; i++) {
    const r = 24 + i * 68;
    if (dv.getUint32(r + 48, true) !== KIND.FONT) continue;
    const off = dv.getUint32(r + 60, true), size = dv.getUint32(r + 64, true);
    const crc = crc32(bundle.subarray(off, off + size));
    if (!BOARD_FONTS.some((f) => f.size === size && f.crc === crc)) {
      const nb = bundle.subarray(r, r + 48); const z = nb.indexOf(0);
      bad.push(new TextDecoder().decode(nb.subarray(0, z < 0 ? 48 : z)));
    }
  }
  return bad;
}

export function packBundle(designJson: string, assets: Asset[]): Uint8Array {
  const entries: Asset[] = [{ name: "design.json", kind: 3, w: 0, h: 0, data: new TextEncoder().encode(designJson) }, ...[...assets].sort((a, b) => (a.name < b.name ? -1 : 1))];
  if (entries.length > 64) throw new Error("more than 64 assets");
  const tableEnd = 24 + 68 * entries.length;
  let off = tableEnd;
  const offs: number[] = [];
  for (const e of entries) { off = (off + 3) & ~3; offs.push(off); off += e.data.length; }
  const out = new Uint8Array(off);
  const dv = new DataView(out.buffer);
  out.set(new TextEncoder().encode("NC28BNDL"), 0);
  dv.setUint32(8, 1, true); dv.setUint32(12, off, true); dv.setUint32(16, entries.length, true);
  entries.forEach((e, i) => {
    const nb = new TextEncoder().encode(e.name);
    if (nb.length > 47) throw new Error(`asset name too long (max 47 bytes): ${e.name}`);
    const r = 24 + 68 * i;
    out.set(nb, r);
    dv.setUint32(r + 48, e.kind, true); dv.setUint32(r + 52, e.w, true); dv.setUint32(r + 56, e.h, true);
    dv.setUint32(r + 60, offs[i], true); dv.setUint32(r + 64, e.data.length, true);
    out.set(e.data, offs[i]);
  });
  dv.setUint32(20, crc32(out.subarray(24)), true);
  return out;
}

// ---------------------------------------------------------------- engine patching
function encU(v: number) { const o: number[] = []; do { let x = v & 0x7f; v = Math.floor(v / 128); if (v) x |= 0x80; o.push(x); } while (v); return o; }
function encS(v: number) { const o: number[] = []; for (;;) { const x = v & 0x7f; v >>= 7; const done = (v === 0 && !(x & 0x40)) || (v === -1 && x & 0x40); o.push(done ? x : x | 0x80); if (done) return o; } }

/** value of an exported `i32.const N; end` function (skin_bundle_ptr / skin_bundle_cap) */
export function constExport(b: Uint8Array, name: string): number {
  const secs = sections(b);
  let fi = -1, imported = 0;
  for (const s of secs) {
    const r = new Reader(b.subarray(s.start, s.end));
    if (s.id === 2) { const n = r.uleb(); for (let k = 0; k < n; k++) { r.name(); r.name(); const kind = r.byte(); if (kind === 0) { r.uleb(); imported++; } else if (kind === 1) { r.byte(); const f = r.uleb(); r.uleb(); if (f & 1) r.uleb(); } else if (kind === 2) { const f = r.uleb(); r.uleb(); if (f & 1) r.uleb(); } else { r.byte(); r.byte(); } } }
    if (s.id === 7) { const n = r.uleb(); for (let k = 0; k < n; k++) { const nm = r.name(), kind = r.byte(), idx = r.uleb(); if (kind === 0 && nm === name) fi = idx; } }
  }
  if (fi < 0) throw new Error(`engine has no export ${name}`);
  const code = secs.find((s) => s.id === 10);
  if (!code) throw new Error("engine has no code");
  const r = new Reader(b.subarray(code.start, code.end));
  const n = r.uleb();
  for (let k = 0; k < n; k++) {
    const size = r.uleb(), start = r.i;
    if (k === fi - imported) {
      if (r.uleb() !== 0 || r.byte() !== 0x41) throw new Error(`${name} is not a constant`);
      const v = r.sleb();
      if (r.byte() !== 0x0b) throw new Error(`${name} is not a constant`);
      return v;
    }
    r.i = start + size;
  }
  throw new Error(`${name} body not found`);
}

/** engine + bundle -> a self-contained .skin.wasm (bundle as an active data segment). */
export function patchEngine(engine: Uint8Array, bundle: Uint8Array): Uint8Array {
  const addr = constExport(engine, "skin_bundle_ptr"), cap = constExport(engine, "skin_bundle_cap");
  if (bundle.length > cap) throw new Error(`design is ${(bundle.length / 1024).toFixed(0)} KB; the engine holds ${(cap / 1024).toFixed(0)} KB`);
  const seg = [0, 0x41, ...encS(addr), 0x0b, ...encU(bundle.length)];
  const secs = sections(engine);
  const parts: Uint8Array[] = [engine.subarray(0, 8)];
  const hasData = secs.some((s) => s.id === 11);
  const push = (id: number, body: Uint8Array[]) => {
    const len = body.reduce((a, x) => a + x.length, 0);
    parts.push(new Uint8Array([id, ...encU(len)]), ...body);
  };
  for (const s of secs) {
    const r = new Reader(engine.subarray(s.start, s.end));
    if (s.id === 11) {
      const n = r.uleb();
      push(11, [new Uint8Array(encU(n + 1)), engine.subarray(s.start + r.i, s.end), new Uint8Array(seg), bundle]);
    } else if (s.id === 12) {
      push(12, [new Uint8Array(encU(r.uleb() + 1))]);
    } else {
      parts.push(engine.subarray(s.head, s.end));
    }
    if (s.id === 10 && !hasData) push(11, [new Uint8Array(encU(1)), new Uint8Array(seg), bundle]);
  }
  const total = parts.reduce((a, x) => a + x.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------------------------------------------------------------- images
/** PNG/JPG file -> RGB565A8 (same as sdk/pack.py) */
export async function imageToAsset(name: string, file: Blob): Promise<Asset> {
  let img = await decodePng(new Uint8Array(await file.arrayBuffer()));
  if (!img) {   // JPG, GIF, 16-bit PNG...: canvas decode
    const bmp = await createImageBitmap(file, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext("2d")!;
    g.drawImage(bmp, 0, 0);
    img = { w: bmp.width, h: bmp.height, rgba: new Uint8Array(g.getImageData(0, 0, bmp.width, bmp.height).data.buffer) };
  }
  const { w, h, rgba: px } = img;
  if (w > 1024 || h > 1024) throw new Error(`${name} is ${w}x${h}; max 1024x1024`);
  const n = w * h, out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = ((px[i * 4] >> 3) << 11) | ((px[i * 4 + 1] >> 2) << 5) | (px[i * 4 + 2] >> 3);
    out[i * 2] = v & 0xff; out[i * 2 + 1] = v >> 8; out[n * 2 + i] = px[i * 4 + 3];
  }
  return { name, kind: 1, w, h, data: out };
}
