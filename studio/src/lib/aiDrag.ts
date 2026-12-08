// drag: an agent drags something the way a person does, so the person watching sees the hand move. A cursor
// glides to the thing, grabs it, carries it along an eased path (with a little hand wobble) and lets go; the
// Studio updates on every step, so the screen (and the twin board) follow the drag live.
//   widget: { target, to: [x, y] } or { target, by: [dx, dy] }       moves a widget on the canvas
//   board:  { board: "b" | "a", to: "touch" | "same table" | [x, y] }  moves a board in the Fusion room
//           { board: "b", dist: 0.3 }                                   puts B that many metres from A
// The continuous drag lands as one undo step (the Studio merges edits less than 400 ms apart).
import type { Port } from "./aiActions";
import { getW, type Path } from "./designTree";
import { movePeer, PEER_DEFAULT, peerSummary, PROFILES, ROOM_DEFAULT, ROOM_H, ROOM_W, type Room } from "./fusion";
import { boxes } from "./snapshot";

export type DragPt = { x: number; y: number; grab: boolean; label: string } | null;
export const DRAG_EVENT = "nc28-ai-drag";
const emit = (pt: DragPt) => window.dispatchEvent(new CustomEvent<DragPt>(DRAG_EVENT, { detail: pt }));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const num2 = (v: unknown): [number, number] | null =>
  Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? [v[0], v[1]] : null;

/** screen point of a spot on the canvas (design pixels) or in the Fusion room (metres); null when not on screen */
function screen(kind: "canvas" | "room", x: number, y: number): { x: number; y: number } | null {
  const el = document.querySelector(kind === "canvas" ? "[data-ai-stage]" : "[data-fusion-room]");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return kind === "canvas" ? { x: r.left + (x / 320) * r.width, y: r.top + (y / 240) * r.height }
    : { x: r.left + (x / ROOM_W) * r.width, y: r.top + (y / ROOM_H) * r.height };
}

/** glide the cursor in, grab, run `step(t)` along the path, let go */
async function carry(ms: number, from: () => { x: number; y: number } | null, at: (t: number) => { x: number; y: number } | null,
  step: (t: number) => void, label: string) {
  const f = from();
  if (f) { emit({ ...f, grab: false, label }); await wait(380); emit({ ...f, grab: true, label }); await wait(160); }
  const n = Math.max(8, Math.round(ms / 40)), wob = Math.random() * Math.PI * 2;
  for (let i = 1; i <= n; i++) {
    const t = ease(i / n);
    step(t);
    const pt = at(t);
    if (pt) emit({ x: pt.x + Math.sin(wob + i * 0.7) * 1.5 * (1 - t), y: pt.y + Math.cos(wob + i * 0.5) * 1.5 * (1 - t), grab: true, label });
    await wait(40);
  }
  const e = at(1);
  if (e) { emit({ ...e, grab: false, label }); await wait(500); }
  emit(null);
}

async function dragBoard(a: Record<string, unknown>, p: Port, ms: number) {
  const which = a.board === "a" || a.board === "A" ? "a" : "b";
  const p0 = p.sim().peer ?? PEER_DEFAULT, r0: Room = p0.room ?? ROOM_DEFAULT;
  let r1: Room;
  const prof = typeof a.to === "string" ? PROFILES.find((x) => x.id === a.to || x.label === a.to) : undefined;
  const xy = num2(a.to);
  if (prof) r1 = prof.room;
  else if (xy) r1 = which === "a" ? { ...r0, ax: xy[0], ay: xy[1] } : { ...r0, bx: xy[0], by: xy[1] };
  else if (typeof a.dist === "number" && a.dist >= 0) {
    const dx = r0.bx - r0.ax, dy = r0.by - r0.ay, d = Math.hypot(dx, dy) || 1;
    r1 = which === "a" ? { ...r0, ax: r0.bx - (dx / d) * a.dist, ay: r0.by - (dy / d) * a.dist } : { ...r0, bx: r0.ax + (dx / d) * a.dist, by: r0.ay + (dy / d) * a.dist };
  } else throw new Error(`to: a profile (${PROFILES.map((x) => x.id).join(", ")}), or [x, y] in metres (room ${ROOM_W} x ${ROOM_H}); or dist: metres from the other board`);
  const lerp = (t: number): Room => ({ ax: r0.ax + (r1.ax - r0.ax) * t, ay: r0.ay + (r1.ay - r0.ay) * t, bx: r0.bx + (r1.bx - r0.bx) * t, by: r0.by + (r1.by - r0.by) * t });
  // a profile moves both boards: the hand carries B (A follows); otherwise the one asked for
  const pos = (r: Room) => (which === "a" ? screen("room", r.ax, r.ay) : screen("room", r.bx, r.by));
  await carry(ms, () => pos(r0), (t) => pos(lerp(t)),
    (t) => p.setSim((s) => ({ ...s, peer: movePeer(s.peer ?? PEER_DEFAULT, { on: true, room: lerp(t) }) })), `drag board ${which.toUpperCase()}`);
  await wait(250);
  return { board: which, room: lerp(1), fusion: peerSummary(p.sim().peer), page_shown: p.geom()?.[1] ?? null,
    seen: !!document.querySelector("[data-fusion-room]") };
}

async function dragWidget(a: Record<string, unknown>, p: Port, ms: number, path: Path) {
  const d = p.design()!;
  if (p.page() !== path[0]) { p.setPage(path[0]); await wait(450); }
  const w = getW(d, path)!, x0 = typeof w.x === "number" ? w.x : 0, y0 = typeof w.y === "number" ? w.y : 0;
  const to = num2(a.to), by = num2(a.by);
  if (!to && !by) throw new Error("to: [x, y] (the widget's new x, y) or by: [dx, dy]");
  const dx = to ? to[0] - x0 : by![0], dy = to ? to[1] - y0 : by![1];
  const b = boxes(d, p.geom()).get(path.join("."));
  const gx = b ? (b.x1 + b.x2) / 2 : 160, gy = b ? (b.y1 + b.y2) / 2 : 120;   // grab it by its middle
  await carry(ms, () => screen("canvas", gx, gy), (t) => screen("canvas", gx + dx * t, gy + dy * t),
    (t) => p.setDesign((cur) => {
      const n = structuredClone(cur!), nw = getW(n, path)!;
      nw.x = Math.round(x0 + dx * t); nw.y = Math.round(y0 + dy * t); return n;
    }), `drag ${w.id ?? w.type}`);
  await wait(300);
  return { path, x: Math.round(x0 + dx), y: Math.round(y0 + dy) };
}

export async function drag(a: Record<string, unknown>, p: Port, find: (target: unknown) => Path) {
  const ms = Math.max(200, Math.min(6000, typeof a.ms === "number" ? a.ms : 1200));
  if (a.board !== undefined) return dragBoard(a, p, ms);
  if (!p.design()) throw new Error("no design is open yet");
  return dragWidget(a, p, ms, find(a.target));
}
