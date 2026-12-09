// Fusion in the simulator: another DustBoy nearby. Drag it toward this board (or press close / far, or type
// a signal), then SAVE CLOSE / SAVE FAR the way a person calibrates the real boards. The engine gets
// peer (0 none, 1 far, 2 close), peer_rssi, peer_pct, peer_pm25 and the peer's name; a page with
// show_on "near" comes up while the peer is close.
import { useRef } from "react";
import type { SimState } from "./lib/host";
import { closeness, distFor, ENTER_PCT, LEAVE_PCT, movePeer, PROFILES, ROOM_DEFAULT, ROOM_H, ROOM_W, PEER_DEFAULT, PEER_LABEL, peerValues, rssiAt, type PeerSim } from "./lib/fusion";
import { field } from "./ui";

const btn = "rounded-md border border-line bg-raise px-2 py-0.5 text-[12px] hover:border-line-strong disabled:opacity-40";

export default function FusionPanel({ sim, setSim }: { sim: SimState; setSim: (s: SimState) => void }) {
  const p = sim.peer ?? PEER_DEFAULT;
  const v = peerValues(p);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<"a" | "b" | null>(null);
  const room = p.room ?? ROOM_DEFAULT;
  const rEnter = distFor(p.far + ((p.close - p.far) * ENTER_PCT) / 100);   // metres from A where B fuses
  const put = (patch: Partial<PeerSim>) => setSim({ ...sim, peer: movePeer(p, patch) });
  const at = (e: React.PointerEvent) => {
    const r = track.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * ROOM_W, y = ((e.clientY - r.top) / r.height) * ROOM_H;
    put({ on: true, room: drag.current === "a" ? { ...room, ax: x, ay: y } : { ...room, bx: x, by: y } });
  };
  const rssi = rssiAt(p.dist), pct = closeness(rssi, p);
  const col = !p.on ? "text-faint" : p.state === 2 ? "text-ok" : "text-ink";
  return (
    <div className="space-y-2 rounded-md border border-line p-2">
      <div className="flex items-center justify-between text-[12px]">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={p.on} onChange={(e) => put({ on: e.target.checked })} /> board B in the room</label>
        <span className={`num ${col}`}>{PEER_LABEL[v.state]}{p.on ? ` · ${rssi} dBm · ${pct}%` : ""}</span>
      </div>
      {/* the room from above: drag board A (this one) or board B (the peer) */}
      <div ref={track} data-fusion-room className="relative w-full touch-none select-none rounded bg-well" style={{ aspectRatio: `${ROOM_W} / ${ROOM_H}` }}
        onPointerDown={(e) => {
          const r = track.current!.getBoundingClientRect(), mx = ((e.clientX - r.left) / r.width) * ROOM_W, my = ((e.clientY - r.top) / r.height) * ROOM_H;
          drag.current = Math.hypot(mx - room.ax, my - room.ay) < Math.hypot(mx - room.bx, my - room.by) ? "a" : "b";
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); at(e);
        }}
        onPointerMove={(e) => { if (drag.current) at(e); }} onPointerUp={() => { drag.current = null; }}>
        {/* the fusion zone around A: inside it B is close (65 %) */}
        <div className="pointer-events-none absolute rounded-full border border-ok/50 bg-ok/10"
          style={{ left: `${((room.ax - rEnter) / ROOM_W) * 100}%`, top: `${((room.ay - rEnter) / ROOM_H) * 100}%`, width: `${((2 * rEnter) / ROOM_W) * 100}%`, height: `${((2 * rEnter) / ROOM_H) * 100}%` }} />
        <svg className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${ROOM_W} ${ROOM_H}`} preserveAspectRatio="none">
          <line x1={room.ax} y1={room.ay} x2={room.bx} y2={room.by} stroke={p.state === 2 ? "#57d38c" : "#5b6b72"} strokeWidth={0.03} strokeDasharray={p.state === 2 ? undefined : "0.1 0.08"} />
        </svg>
        {([["a", room.ax, room.ay, sim.device || "A", "bg-ink text-black"], ["b", room.bx, room.by, p.name.slice(-6) || "B", p.on ? (p.state === 2 ? "bg-ok text-black" : "bg-[#2D7FF9] text-white") : "bg-line text-faint"]] as const).map(([k, x, y, label, cls]) =>
          <div key={k} className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded px-1 text-[10px] leading-4 ${cls}`} style={{ left: `${(x / ROOM_W) * 100}%`, top: `${(y / ROOM_H) * 100}%` }}>{k.toUpperCase()} {label}</div>)}
        <div className="pointer-events-none absolute bottom-0.5 right-1 text-[9px] text-faint">{p.dist.toFixed(2)} m · room {ROOM_W}×{ROOM_H} m</div>
      </div>
      <div className="flex flex-wrap gap-1">
        {PROFILES.map((pr) => <button key={pr.id} className={btn} onClick={() => put({ on: true, room: pr.room })}>{pr.label}</button>)}
      </div>
      <div className="flex flex-wrap gap-1">
        <button className={btn} onClick={() => put({ on: true, dist: distFor(p.close) })}>close</button>
        <button className={btn} onClick={() => put({ on: true, dist: distFor(p.far) })}>far</button>
        <button className={btn} disabled={!p.on} title="this signal is what 'touching' reads" onClick={() => put({ close: rssi })}>SAVE CLOSE</button>
        <button className={btn} disabled={!p.on} title="this signal is what 'across the room' reads" onClick={() => put({ far: rssi })}>SAVE FAR</button>
      </div>
      <div className="grid grid-cols-3 gap-1 text-[11px]">
        <label>signal<input className={`${field} num`} type="number" value={rssi} onChange={(e) => put({ on: true, dist: distFor(+e.target.value) })} /></label>
        <label>close<input className={`${field} num`} type="number" value={p.close} onChange={(e) => put({ close: +e.target.value })} /></label>
        <label>far<input className={`${field} num`} type="number" value={p.far} onChange={(e) => put({ far: +e.target.value })} /></label>
        <label className="col-span-2">name<input className={field} value={p.name} onChange={(e) => put({ name: e.target.value })} /></label>
        <label>PM2.5<input className={`${field} num`} type="number" value={p.pm25} onChange={(e) => put({ pm25: +e.target.value })} /></label>
      </div>
      <p className="text-[11px] text-faint">A page with show on "board close" comes up from {ENTER_PCT}% and goes home under {LEAVE_PCT}%. Use {"{peer}"} {"{peer_pm25}"} {"{peer_pct}"} {"{peer_rssi}"}, colour peer_band, or slide by peer_pct.</p>
    </div>
  );
}
