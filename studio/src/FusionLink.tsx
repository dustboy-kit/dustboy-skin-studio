// Board B beside board A on the canvas, and the link between them. Grab board B with the mouse and push it
// into board A: the gap on screen IS the distance in the room (the Fusion panel, the MCP drag and this all move
// the same peer). Between the boards a power line runs, brighter, thicker and faster as they come close, with
// sparks and lightning near the end; when they fuse a gold burst goes off where they touch.
import { useEffect, useRef, useState } from "react";
import type { SimState } from "./lib/host";
import { closeness, MAX_DIST, movePeer, PEER_DEFAULT, rssiAt } from "./lib/fusion";
import TwinBoard from "./TwinBoard";
import { audioState, danceSound, fuseSound, humLevel, partSound, setSoundOn, soundOn, wake, zap } from "./lib/fusionSound";
import type { Engine } from "./usePreview";

const K = 80, OFF = 12;                                    // gap px = K * sqrt(metres) - OFF: near is roomy, far stays on screen
const gapOf = (m: number) => Math.max(0, K * Math.sqrt(m) - OFF);
const distOf = (gap: number) => Math.min(MAX_DIST, Math.max(0.03, ((gap + OFF) / K) ** 2));
const MAX_GAP = gapOf(MAX_DIST);
const CSS = `@keyframes fl-run{to{stroke-dashoffset:-40}}@keyframes fl-back{to{stroke-dashoffset:40}}
@keyframes fl-burst{0%{transform:scale(.2);opacity:1}70%{opacity:.85}100%{transform:scale(3.2);opacity:0}}
@keyframes fl-word{0%{transform:translate(-50%,-50%) scale(.4);opacity:0}25%{transform:translate(-50%,-50%) scale(1.25);opacity:1}100%{transform:translate(-50%,-50%) scale(1);opacity:1}}
@keyframes fl-pulse{0%,100%{box-shadow:0 0 0 2px #FFD54A,0 0 28px 6px #FFB30099}50%{box-shadow:0 0 0 3px #FFE58A,0 0 48px 14px #FFB300cc}}`;

function Bolt({ w, h, seed }: { w: number; h: number; seed: number }) {   // a jagged line, new every few ticks
  let r = seed;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  const n = Math.max(3, Math.round(w / 18)), pts = Array.from({ length: n + 1 }, (_, i) => `${(i / n) * w},${h / 2 + (i === 0 || i === n ? 0 : (rnd() - 0.5) * h * 0.7)}`);
  return <polyline points={pts.join(" ")} fill="none" stroke="#FFF6C8" strokeWidth={1.6} strokeLinejoin="round" style={{ filter: "drop-shadow(0 0 4px #FFD54A)" }} />;
}

export default function FusionLink({ engine, bundle, sim, setSim, zoom, dance }: {
  engine: React.RefObject<Engine | null>; bundle: Uint8Array | Error | null; sim: SimState;
  dance?: { ms: number; n: number };   // the design's near page is a flip-book this long: the sound follows its frames
  setSim: (u: (s: SimState) => SimState) => void; zoom: number;
}) {
  const p = sim.peer ?? PEER_DEFAULT;
  const [held, setHeld] = useState<{ x: number; gap: number } | null>(null);
  const [tick, setTick] = useState(0);
  const [burst, setBurst] = useState(0);
  const last = useRef(p.state);
  const [sound, setSound] = useState(soundOn);
  const anim = useRef(0);   // the auto transition running (requestAnimationFrame id)
  const gap = Math.round(gapOf(p.dist));
  const pct = p.on ? closeness(rssiAt(p.dist), p) : 0, fused = p.on && p.state === 2;
  useEffect(() => {
    if (fused && last.current !== 2) { setBurst(Date.now()); if (dance && dance.ms >= 1500) danceSound(dance.ms, dance.n); else fuseSound(); }
    if (!fused && last.current === 2 && p.on) partSound();
    last.current = p.state;
  }, [p.state, fused]);
  useEffect(() => { humLevel(p.on && sound ? Math.max(1, pct) : 0); }, [pct, p.on, sound]);
  useEffect(() => () => humLevel(0), []);
  // browsers start audio only after a click or key in the page: any gesture on the page wakes it
  const [heard, setHeard] = useState(audioState() === "running");
  useEffect(() => {
    const on = () => { wake(); setTimeout(() => setHeard(audioState() === "running"), 50); };
    window.addEventListener("pointerdown", on, true); window.addEventListener("keydown", on, true);
    return () => { window.removeEventListener("pointerdown", on, true); window.removeEventListener("keydown", on, true); };
  }, []);
  useEffect(() => { if (pct >= 45 && tick % 3 === 0) zap(pct / 100); }, [tick]);
  useEffect(() => { if (!p.on || pct < 45) return; const t = setInterval(() => setTick((k) => k + 1), 110); return () => clearInterval(t); }, [p.on, pct >= 45]);

  const move = (g: number) => setSim((s) => ({ ...s, peer: movePeer(s.peer ?? PEER_DEFAULT, { on: true, dist: distOf(Math.max(0, Math.min(MAX_GAP, g))) }) }));
  /** glide B to a gap: Fuse winds up (a short pull back) then rushes in; Separate pops apart past the mark and settles */
  const glide = (to: number, kind: "fuse" | "part") => {
    cancelAnimationFrame(anim.current); wake();
    const g0 = gap, t0 = performance.now(), dur = kind === "fuse" ? 1500 : 900;
    const path = (t: number) => kind === "fuse"
      ? (t < 0.25 ? g0 + 26 * Math.sin((t / 0.25) * Math.PI / 2) : g0 + 26 - (g0 + 26 - to) * ((t - 0.25) / 0.75) ** 2.2)   // wind up, then accelerate in
      : to + (g0 - to) * Math.exp(-6 * t) * Math.cos(9 * t);                                                              // spring out and settle
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / dur);
      move(t >= 1 ? to : path(t));
      if (t < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  };
  const btn = "pointer-events-auto rounded-full border px-3 py-1 text-[12px] font-medium backdrop-blur";
  const H = 160, speed = Math.max(0.25, 1.6 - pct / 70), width = 2 + pct / 14;
  return <>
    <style>{CSS}</style>
    {/* board B: grab it anywhere */}
    <div className={`absolute right-full top-1/2 z-10 -translate-y-1/2 touch-none select-none rounded-[12px] ${held ? "cursor-grabbing" : "cursor-grab"}`}
      style={{ marginRight: gap, transition: held ? "none" : "margin-right 160ms ease-out", animation: fused ? "fl-pulse 1.2s ease-in-out infinite" : undefined }}
      title="Grab board B and push it into board A"
      onPointerDown={(e) => { cancelAnimationFrame(anim.current); wake(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setHeld({ x: e.clientX, gap }); if (!p.on) move(gap); }}
      onPointerMove={(e) => { if (held) move(held.gap - (e.clientX - held.x)); }}
      onPointerUp={() => { if (held && gap < 14) move(0); setHeld(null); }}>
      <TwinBoard engine={engine} bundle={bundle} sim={sim} zoom={zoom} />
      <div data-no-pan className="absolute inset-x-0 -top-10 flex items-center justify-center gap-1.5" onPointerDown={(e) => e.stopPropagation()}>
        <button className={`${btn} ${fused ? "border-[#FFD54A] text-[#FFD54A]" : "border-[#FFD54A]/70 bg-[#FFD54A]/10 text-[#FFE58A] hover:bg-[#FFD54A]/20"}`} onClick={() => glide(0, "fuse")} title="Board B rushes into board A">⚡ Fuse</button>
        <button className={`${btn} border-line bg-panel/80 text-mute hover:text-ink`} onClick={() => glide(gapOf(4.8), "part")} title="Board B springs back across the room">↔ Separate</button>
        <button className={`${btn} ${sound && !heard ? "animate-pulse border-[#FFD54A] text-[#FFE58A]" : "border-line bg-panel/80"} ${sound ? "text-ink" : "text-faint"}`} onClick={() => {   // a click while it is silent turns the sound ON (it used to toggle it off, the first thing people tried)
          if (sound && !heard) { wake(); setTimeout(() => setHeard(audioState() === "running"), 50); return; }
          const v = !sound; setSoundOn(v); setSound(v); if (v) { wake(); setTimeout(() => setHeard(audioState() === "running"), 50); }
        }} title="Fusion sounds">{!sound ? "🔇" : heard ? "🔊" : "🔊 click anywhere for sound"}</button>
      </div>
      {!p.on && <div className="pointer-events-none absolute inset-x-0 -bottom-6 text-center text-[12px] text-mute">✋ grab board B and push it into board A</div>}
    </div>
    {/* the power line in the gap */}
    {p.on && gap > 1 && <svg className="pointer-events-none absolute right-full top-1/2 z-0 -translate-y-1/2 overflow-visible" width={gap} height={H} viewBox={`0 0 ${gap} ${H}`}>
      <defs><linearGradient id="fl-g" x1="0" x2="1"><stop offset="0" stopColor="#38BDF8" /><stop offset="1" stopColor="#F472B6" /></linearGradient></defs>
      <line x1={0} y1={H / 2} x2={gap} y2={H / 2} stroke="url(#fl-g)" strokeWidth={width * 3} strokeLinecap="round" opacity={0.15 + pct / 300} style={{ filter: "blur(6px)" }} />
      <line x1={0} y1={H / 2} x2={gap} y2={H / 2} stroke="url(#fl-g)" strokeWidth={width / 2} opacity={0.35 + pct / 200} />
      <line x1={0} y1={H / 2 - 3} x2={gap} y2={H / 2 - 3} stroke="#38BDF8" strokeWidth={width} strokeLinecap="round" strokeDasharray="10 30"
        style={{ animation: `fl-run ${speed}s linear infinite`, filter: "drop-shadow(0 0 4px #38BDF8)" }} />
      <line x1={0} y1={H / 2 + 3} x2={gap} y2={H / 2 + 3} stroke="#F472B6" strokeWidth={width} strokeLinecap="round" strokeDasharray="10 30"
        style={{ animation: `fl-back ${speed}s linear infinite`, filter: "drop-shadow(0 0 4px #F472B6)" }} />
      {[0, 1, 2, 3].map((i) => <circle key={i} r={2 + pct / 40} fill={i % 2 ? "#F9A8D4" : "#BAE6FD"} style={{ filter: "drop-shadow(0 0 5px #fff)" }}>
        <animateMotion dur={`${speed * 2.2}s`} begin={`${(i * speed * 2.2) / 4}s`} repeatCount="indefinite" path={i % 2 ? `M${gap},${H / 2} L0,${H / 2}` : `M0,${H / 2} L${gap},${H / 2}`} />
      </circle>)}
      {pct >= 45 && <Bolt w={gap} h={Math.min(60, 20 + pct / 2)} seed={tick * 7 + 3} />}
      {pct >= 70 && <g transform={`translate(0 ${H / 2 - Math.min(60, 20 + pct / 2) / 2})`}><Bolt w={gap} h={Math.min(60, 20 + pct / 2)} seed={tick * 13 + 11} /></g>}
      <text x={gap / 2} y={H / 2 - 16} textAnchor="middle" fontSize={11} fill="#cbd5e1" className="num">{pct}%</text>
    </svg>}
    {/* board A glows with B while they are one */}
    {fused && <div className="pointer-events-none absolute inset-0 z-0 rounded-[10px]" style={{ animation: "fl-pulse 1.2s ease-in-out infinite" }} />}
    {/* the burst where they touch */}
    {fused && <div key={burst} className="pointer-events-none absolute right-full top-1/2 z-20" style={{ marginRight: gap / 2 }}>
      <div className="absolute size-40 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: 0, top: 0, background: "radial-gradient(circle,#FFF6C8 0%,#FFD54A 35%,#FF8A00 60%,transparent 72%)", animation: "fl-burst 900ms ease-out forwards" }} />
      <div className="absolute size-40 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-[#FFD54A]" style={{ left: 0, top: 0, animation: "fl-burst 1100ms 120ms ease-out forwards", opacity: 0 }} />
      <div className="absolute whitespace-nowrap text-[28px] font-black tracking-wider text-[#FFD54A]" style={{ left: 0, top: -110, animation: "fl-word 700ms ease-out forwards", textShadow: "0 0 12px #FF8A00, 0 2px 0 #7c2d12" }}>FUSION!</div>
    </div>}
  </>;
}
