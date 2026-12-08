// Sprite frames: 1-bit pixels, rows of ceil(w/8) bytes, bit 7 = leftmost pixel, stored as base64.
// The same layout the Kit screen engine (kit_engine) reads, so a .kit.wasm carries frames as they are.
export const rowBytes = (w: number) => Math.ceil(w / 8);

export function decode(b64: string, w: number, h: number): Uint8Array {
  const out = new Uint8Array(rowBytes(w) * h);
  try {
    const s = atob(b64 || "");
    for (let i = 0; i < Math.min(s.length, out.length); i++) out[i] = s.charCodeAt(i);
  } catch { /* a bad frame draws empty */ }
  return out;
}
export function encode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
export const getPx = (f: Uint8Array, w: number, x: number, y: number) => (f[y * rowBytes(w) + (x >> 3)] >> (7 - (x & 7))) & 1;
export function setPx(f: Uint8Array, w: number, x: number, y: number, on: boolean) {
  const i = y * rowBytes(w) + (x >> 3), m = 0x80 >> (x & 7);
  f[i] = on ? f[i] | m : f[i] & ~m;
}
/** Resize keeps the top-left pixels. */
export function resize(b64: string, w0: number, h0: number, w: number, h: number): string {
  const a = decode(b64, w0, h0), b = new Uint8Array(rowBytes(w) * h);
  for (let y = 0; y < Math.min(h, h0); y++) for (let x = 0; x < Math.min(w, w0); x++) if (getPx(a, w0, x, y)) setPx(b, w, x, y, true);
  return encode(b);
}
/** Horizontal runs of lit pixels [x, y, len]: the codegen draws each with one filled_rectangle. */
export function runs(b64: string, w: number, h: number): [number, number, number][] {
  const f = decode(b64, w, h), out: [number, number, number][] = [];
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (!getPx(f, w, x, y)) { x++; continue; }
      const s = x;
      while (x < w && getPx(f, w, x, y)) x++;
      out.push([s, y, x - s]);
    }
  }
  return out;
}
/** A 1-bit frame from any image (threshold on luminance), fitted into w x h. */
export async function fromImage(file: Blob, w: number, h: number, threshold = 128): Promise<string> {
  const bmp = await createImageBitmap(file);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const x = c.getContext("2d")!;
  const k = Math.min(w / bmp.width, h / bmp.height), dw = bmp.width * k, dh = bmp.height * k;
  x.fillStyle = "#000"; x.fillRect(0, 0, w, h);
  x.drawImage(bmp, (w - dw) / 2, (h - dh) / 2, dw, dh);
  const d = x.getImageData(0, 0, w, h).data, f = new Uint8Array(rowBytes(w) * h);
  for (let i = 0; i < w * h; i++) if (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11 >= threshold) setPx(f, w, i % w, (i / w) | 0, true);
  return encode(f);
}

// ---- drawing ops for agents (Kit view action "sprite"): each op paints into one frame
export type Op = (string | number | boolean)[];
export function applyOp(f: Uint8Array, w: number, h: number, op: Op, frames?: string[]): Uint8Array {
  const [k, ...a] = op, n = a.map((v) => (typeof v === "number" ? Math.round(v) : v));
  const put = (x: number, y: number, on: boolean) => { if (x >= 0 && y >= 0 && x < w && y < h) setPx(f, w, x, y, on); };
  const on = (i: number) => n[i] === undefined ? true : !!n[i];
  const line = (x0: number, y0: number, x1: number, y1: number, v: boolean) => {
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let e = dx + dy;
    for (;;) { put(x0, y0, v); if (x0 === x1 && y0 === y1) break; const e2 = 2 * e; if (e2 >= dy) { e += dy; x0 += sx; } if (e2 <= dx) { e += dx; y0 += sy; } }
  };
  const ellipse = (cx: number, cy: number, rx: number, ry: number, fill: boolean, v: boolean) => {
    for (let y = -ry; y <= ry; y++) for (let x = -rx; x <= rx; x++) {
      const d = (x * x) / ((rx + 0.5) ** 2) + (y * y) / ((ry + 0.5) ** 2);
      const dIn = (x * x) / (Math.max(0.5, rx - 0.5) ** 2) + (y * y) / (Math.max(0.5, ry - 0.5) ** 2);
      if (d <= 1 && (fill || dIn > 1)) put(cx + x, cy + y, v);
    }
  };
  const N = n as number[];
  switch (k) {
    case "clear": f.fill(0); break;
    case "px": put(N[0], N[1], on(2)); break;
    case "line": line(N[0], N[1], N[2], N[3], on(4)); break;
    case "poly": for (let i = 0; i + 3 < N.length; i += 2) line(N[i], N[i + 1], N[i + 2], N[i + 3], true); break;
    case "rect": for (let y = N[1]; y < N[1] + N[3]; y++) for (let x = N[0]; x < N[0] + N[2]; x++) if (n[4] || y === N[1] || y === N[1] + N[3] - 1 || x === N[0] || x === N[0] + N[2] - 1) put(x, y, on(5)); break;
    case "circle": ellipse(N[0], N[1], N[2], N[2], !!n[3], on(4)); break;
    case "ellipse": ellipse(N[0], N[1], N[2], N[3], !!n[4], on(5)); break;
    case "copy": if (frames && frames[N[0]]) f.set(decode(frames[N[0]], w, h)); break;
    case "shift": { const s = f.slice(); f.fill(0); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (getPx(s, w, x, y)) put(x + N[0], y + N[1], true); break; }
    default: throw new Error(`op ${String(k)}: one of clear, px, line, poly, rect, circle, ellipse, copy, shift`);
  }
  return f;
}
