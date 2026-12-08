// The Kit's pages in a row, as the Kit plays them: each card is a real frame of the generated code,
// its length, and its "show when". Play runs the cycle in real time on the big screen above.
import { useEffect, useRef } from "react";
import { KIT_H, KIT_W, WHEN_LABEL, pageMs, type KitDesign, type When } from "./model";
import { pageStarts } from "./codegen";
import { renderKit, type Compiled, type KitState } from "./run";

/** Pretend values that make a page's "when" hold (to draw or edit a page left out right now). */
export function stateFor(when: When | undefined, s: KitState): KitState {
  const band = s.pm25 <= 25 ? "good" : s.pm25 <= 50 ? "fair" : "bad";
  if (when === "good" && band !== "good") return { ...s, pm1: 6, pm25: 12, pm10: 18, phase: "running" };
  if (when === "fair" && band !== "fair") return { ...s, pm1: 21, pm25: 38, pm10: 55, phase: "running" };
  if (when === "bad" && band !== "bad") return { ...s, pm1: 60, pm25: 112, pm10: 157, phase: "running" };
  if (when === "wifi" && !s.wifi) return { ...s, wifi: true };
  if (when === "nowifi" && s.wifi) return { ...s, wifi: false };
  return s;
}

export function paint(c: HTMLCanvasElement | null, px: Uint8Array) {
  if (!c) return;
  const ctx = c.getContext("2d")!, img = ctx.createImageData(KIT_W, KIT_H);
  for (let i = 0; i < px.length; i++) {
    const on = px[i] ? 1 : 0;
    img.data[i * 4] = on ? 190 : 8; img.data[i * 4 + 1] = on ? 232 : 12; img.data[i * 4 + 2] = on ? 255 : 18; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function Thumb({ run, st, design, i }: { run: Compiled | null; st: KitState; design: KitDesign; i: number }) {
  const c = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!run) return;
    const s = stateFor(design.pages[i].when, { ...st, phase: "running" }), { starts, total } = pageStarts(design, s);
    try { paint(c.current, renderKit(run, s, starts[i] ?? 0, total)); } catch { /* the header shows the error */ }
  }, [run, st, design, i]);
  return <canvas ref={c} width={KIT_W} height={KIT_H} className="block w-full" style={{ imageRendering: "pixelated" }} />;
}

export default function Timeline({ design, st, run, pi, onPick, playMs, setPlayMs }: {
  design: KitDesign; st: KitState; run: Compiled | null; pi: number; onPick: (i: number) => void;
  playMs: number | null; setPlayMs: (ms: number | null) => void;
}) {
  const { starts, total, on } = pageStarts(design, st);
  const totalMs = Math.round(total * 1000);
  const playing = playMs != null;
  useEffect(() => {
    if (!playing) return;
    const t0 = performance.now();
    let raf = 0;
    const tick = () => { setPlayMs((performance.now() - t0) % totalMs); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, totalMs]);   // eslint-disable-line react-hooks/exhaustive-deps
  // which page is on screen at playMs
  let cur = -1;
  if (playing) design.pages.forEach((_, i) => { if (on[i] && playMs! >= starts[i] * 1000) cur = i; });
  const live = on.filter(Boolean).length;
  return (
    <div className="border-t border-line bg-panel px-3 py-2">
      <div className="mb-1.5 flex items-center gap-3 text-[12px]">
        <button onClick={() => setPlayMs(playing ? null : 0)} className="rounded-md border border-line bg-raise px-2.5 py-0.5 hover:border-line-strong">{playing ? "❚❚ Pause" : "▶ Play"}</button>
        <span className="num text-mute">{playing ? `page ${cur + 1}/${design.pages.length} · ${(playMs! / 1000).toFixed(1)} s of ${total.toFixed(1)} s` : `${live} of ${design.pages.length} pages take turns now · cycle ${total.toFixed(1)} s`}</span>
        <span className="text-faint">The Kit plays the pages left to right and starts again. A page with a "show when" plays only while it holds.</span>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {design.pages.map((p, i) => {
          const ms = pageMs(p), prog = playing && i === cur ? (playMs! - starts[i] * 1000) / ms : 0;
          return (
            <button key={p.id} onClick={() => onPick(i)} title={on[i] ? "" : `left out now: shows only when ${WHEN_LABEL[p.when ?? "always"]}`}
              className={`relative shrink-0 rounded-md border p-1 text-left ${i === pi ? "border-ok" : "border-line"} ${on[i] ? "" : "opacity-40"} ${i === cur ? "ring-1 ring-ok" : ""}`}
              style={{ width: Math.max(88, Math.min(260, 70 + ms / 40)) }}>
              <Thumb run={run} st={st} design={design} i={i} />
              <div className="mt-1 flex justify-between gap-1 text-[11px]"><span className="truncate">{i + 1}. {p.title}</span><span className="num text-faint">{(ms / 1000).toFixed(1)}s</span></div>
              {(p.when ?? "always") !== "always" && <div className="truncate text-[10px] text-faint">{WHEN_LABEL[p.when!]}</div>}
              {i === cur && <div className="absolute bottom-0 left-0 h-0.5 bg-ok" style={{ width: `${Math.min(100, prog * 100)}%` }} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
