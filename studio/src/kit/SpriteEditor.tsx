// Draw a sprite pixel by pixel, frame by frame. Click or drag to paint (the first pixel decides on/off).
import { useEffect, useRef, useState } from "react";
import type { KitWidget } from "./model";
import { blankFrame } from "./model";
import { decode, encode, fromImage, getPx, resize, setPx } from "./sprite";

type Sprite = Extract<KitWidget, { type: "sprite" }>;
const btn = "rounded-md border border-line bg-raise px-2 py-0.5 text-[12px] hover:border-line-strong disabled:opacity-40";

export default function SpriteEditor({ w, set }: { w: Sprite; set: (p: Partial<Sprite>) => void }) {
  const [f, setF] = useState(0);
  const fi = Math.min(f, w.frames.length - 1);
  const c = useRef<HTMLCanvasElement>(null);
  const pen = useRef<boolean | null>(null);
  const k = Math.max(2, Math.min(10, Math.floor(268 / w.w)));   // a 32-wide sprite paints at 8 px a pixel
  const frame = decode(w.frames[fi], w.w, w.h);
  const prev = fi > 0 ? decode(w.frames[fi - 1], w.w, w.h) : null;

  useEffect(() => {
    const x = c.current?.getContext("2d"); if (!x) return;
    x.fillStyle = "#080c12"; x.fillRect(0, 0, w.w * k, w.h * k);
    for (let y = 0; y < w.h; y++) for (let xx = 0; xx < w.w; xx++) {
      if (getPx(frame, w.w, xx, y)) { x.fillStyle = "#bee8ff"; x.fillRect(xx * k, y * k, k - 1, k - 1); }
      else if (prev && getPx(prev, w.w, xx, y)) { x.fillStyle = "#1e3a4a"; x.fillRect(xx * k, y * k, k - 1, k - 1); }   // onion skin
      else { x.fillStyle = "#121a24"; x.fillRect(xx * k, y * k, k - 1, k - 1); }
    }
  });

  const put = (b: Uint8Array) => { const fr = [...w.frames]; fr[fi] = encode(b); set({ frames: fr }); };
  const at = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: Math.floor((e.clientX - r.left) / k), y: Math.floor((e.clientY - r.top) / k) };
  };
  const paint = (e: React.PointerEvent, start: boolean) => {
    const p = at(e);
    if (p.x < 0 || p.y < 0 || p.x >= w.w || p.y >= w.h) return;
    if (start) pen.current = !getPx(frame, w.w, p.x, p.y);
    if (pen.current == null || getPx(frame, w.w, p.x, p.y) === +pen.current) return;
    const b = decode(w.frames[fi], w.w, w.h); setPx(b, w.w, p.x, p.y, pen.current); put(b);
  };
  const size = (nw: number, nh: number) => {
    nw = Math.max(1, Math.min(128, nw)); nh = Math.max(1, Math.min(32, nh));
    set({ w: nw, h: nh, frames: w.frames.map((x) => resize(x, w.w, w.h, nw, nh)) });
  };
  const num = "h-7 w-14 rounded-md border border-line bg-well px-1 text-ink num";
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[12px]">
        <label>w <input className={num} type="number" value={w.w} onChange={(e) => size(+e.target.value, w.h)} /></label>
        <label>h <input className={num} type="number" value={w.h} onChange={(e) => size(w.w, +e.target.value)} /></label>
        <label>ms/frame <input className={num} type="number" step={50} value={w.frame_ms} onChange={(e) => set({ frame_ms: Math.max(50, Math.min(60000, Math.round(+e.target.value / 50) * 50)) })} /></label>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {w.frames.map((_, i) => <button key={i} className={`${btn} ${i === fi ? "!border-ok" : ""}`} onClick={() => setF(i)}>{i + 1}</button>)}
        <button className={btn} disabled={w.frames.length >= 16} title="add a copy of this frame" onClick={() => { const fr = [...w.frames]; fr.splice(fi + 1, 0, w.frames[fi]); set({ frames: fr }); setF(fi + 1); }}>+ frame</button>
        <button className={btn} disabled={w.frames.length <= 1} onClick={() => { set({ frames: w.frames.filter((_, i) => i !== fi) }); setF(Math.max(0, fi - 1)); }}>delete</button>
      </div>
      <canvas ref={c} width={w.w * k} height={w.h * k} className="cursor-crosshair touch-none rounded"
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); paint(e, true); }}
        onPointerMove={(e) => { if (pen.current != null) paint(e, false); }} onPointerUp={() => { pen.current = null; }} />
      <div className="flex flex-wrap gap-1">
        <button className={btn} onClick={() => put(decode(blankFrame(w.w, w.h), w.w, w.h))}>clear</button>
        <button className={btn} onClick={() => { const b = decode(w.frames[fi], w.w, w.h); for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) setPx(b, w.w, x, y, !getPx(b, w.w, x, y)); put(b); }}>invert</button>
        <button className={btn} onClick={() => { const b = decode(w.frames[fi], w.w, w.h), o = decode(blankFrame(w.w, w.h), w.w, w.h); for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) if (getPx(b, w.w, x, y)) setPx(o, w.w, w.w - 1 - x, y, true); put(o); }}>mirror</button>
        <label className={`${btn} cursor-pointer`}>image…<input type="file" accept="image/*" className="hidden" onChange={async (e) => { const fl = e.target.files?.[0]; e.target.value = ""; if (fl) { const fr = [...w.frames]; fr[fi] = await fromImage(fl, w.w, w.h); set({ frames: fr }); } }} /></label>
      </div>
      <p className="text-[11px] text-faint">Frame {fi + 1} of {w.frames.length}, {w.frame_ms} ms each. The dim pixels are the frame before (onion skin). Press Play under the screen to watch it move.</p>
    </div>
  );
}
