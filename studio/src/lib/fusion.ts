// Fusion: another DustBoy (a kit, another NC28) heard over Bluetooth, and how close it is.
// The board does the same sums (nc28_kits peer state): the signal of the peer, smoothed, against two
// readings saved on the board. "SAVE CLOSE" with the boards touching, "SAVE FAR" across the room.
//   closeness (peer_pct) = 0 at the FAR reading .. 100 at the CLOSE reading
//   close (peer 2) from 65 %, back to far (peer 1) under 35 %: the gap between stops a flicker
// The same rule as the 2026-09-25 fusion lab (esp32-jcw-display-labs, FUSION.md), where it was proven on two boards.

export type PeerSim = {
  on: boolean;        // a peer is heard at all
  left?: boolean;     // this board is the left one of the pair (the twin board B): close reads 3, not 2
  dist: number;       // metres, the simulator's only input; the board has no such number
  close: number;      // dBm saved with SAVE CLOSE
  far: number;        // dBm saved with SAVE FAR
  name: string;
  pm25: number;
  state: 0 | 1 | 2;   // 0 none, 1 far, 2 close: kept, because the hysteresis needs the last state
  room?: Room;        // where the two boards stand (metres); dist follows from it
};
/** a room ROOM_W x ROOM_H metres seen from above: board A (this one) and board B (the peer) */
export type Room = { ax: number; ay: number; bx: number; by: number };
export const ROOM_W = 6, ROOM_H = 4;
export const ROOM_DEFAULT: Room = { ax: 1.5, ay: 2, bx: 3.5, by: 2 };
export const PROFILES: { id: string; label: string; room: Room }[] = [
  { id: "apart", label: "across the room", room: { ax: 0.6, ay: 2, bx: 5.4, by: 2 } },
  { id: "table", label: "same table", room: { ax: 2.4, ay: 2, bx: 3.6, by: 2 } },
  { id: "close", label: "side by side", room: { ax: 2.85, ay: 2, bx: 3.15, by: 2 } },
  { id: "touch", label: "touching", room: { ax: 2.97, ay: 2, bx: 3.03, by: 2 } },
];
const clampRoom = (r: Room): Room => ({ ax: Math.min(ROOM_W, Math.max(0, r.ax)), ay: Math.min(ROOM_H, Math.max(0, r.ay)), bx: Math.min(ROOM_W, Math.max(0, r.bx)), by: Math.min(ROOM_H, Math.max(0, r.by)) });
const roomDist = (r: Room) => Math.hypot(r.bx - r.ax, r.by - r.ay);
/** keep the room and dist agreeing: a new room sets dist; a new dist moves B along the line from A */
function settle(p: PeerSim, patch: Partial<PeerSim>): PeerSim {
  const n = { ...p, ...patch };
  if (patch.room) { n.room = clampRoom(patch.room); n.dist = roomDist(n.room); return n; }
  const r = n.room ?? ROOM_DEFAULT, d0 = roomDist(r);
  const ux = d0 > 0.001 ? (r.bx - r.ax) / d0 : 1, uy = d0 > 0.001 ? (r.by - r.ay) / d0 : 0;
  let room: Room = { ...r, bx: r.ax + ux * n.dist, by: r.ay + uy * n.dist };
  if (room.bx < 0 || room.bx > ROOM_W || room.by < 0 || room.by > ROOM_H)   // does not fit: stand them in the middle
    room = { ax: ROOM_W / 2 - Math.min(n.dist, ROOM_W) / 2, ay: ROOM_H / 2, bx: ROOM_W / 2 + Math.min(n.dist, ROOM_W) / 2, by: ROOM_H / 2 };
  n.room = clampRoom(room);
  return n;
}

export const PEER_DEFAULT: PeerSim = { on: false, dist: 2, close: -45, far: -75, name: "DBK-173E5C", pm25: 18, state: 0 };
export const ENTER_PCT = 65, LEAVE_PCT = 35, MIN_GAP_DB = 8;
export const MAX_DIST = 7.3;   // the room's diagonal

/** A log-distance radio model: -59 dBm at 1 m (iBeacon's usual calibration), path loss exponent 2.2. */
export const rssiAt = (m: number) => Math.round(-59 - 22 * Math.log10(Math.max(0.03, m)));
export const distFor = (rssi: number) => Math.min(MAX_DIST, Math.max(0.03, 10 ** ((-59 - rssi) / 22)));

export function closeness(rssi: number, p: Pick<PeerSim, "close" | "far">): number {
  const gap = p.close - p.far;
  if (gap < MIN_GAP_DB) return rssi >= p.close ? 100 : 0;   // not calibrated: close only at the CLOSE reading
  return Math.round(Math.min(100, Math.max(0, ((rssi - p.far) / gap) * 100)));
}

/** the next state from the last one: needs ENTER_PCT to fuse, drops under LEAVE_PCT */
export function nextState(prev: 0 | 1 | 2, pct: number, on: boolean): 0 | 1 | 2 {
  if (!on) return 0;
  if (prev === 2) return pct >= LEAVE_PCT ? 2 : 1;
  return pct >= ENTER_PCT ? 2 : 1;
}

/** apply a change to the peer and keep its state honest */
export function movePeer(p: PeerSim, patch: Partial<PeerSim>): PeerSim {
  const n = patch.room || patch.dist !== undefined ? settle(p, patch) : { ...p, ...patch };
  n.dist = Math.min(MAX_DIST, Math.max(0.03, n.dist));
  n.state = nextState(p.state, closeness(rssiAt(n.dist), n), n.on);
  return n;
}

export function peerValues(p: PeerSim | undefined) {
  if (!p || !p.on) return { state: 0, rssi: NaN, pct: NaN, pm25: NaN, name: "" };
  const rssi = rssiAt(p.dist);
  return { state: p.state === 2 && p.left ? 3 : p.state, rssi, pct: closeness(rssi, p), pm25: p.pm25, name: p.name };
}

export const PEER_LABEL = ["none heard", "far", "close · fused", "close · fused (left board)"] as const;

/** Agents: sim peer=close|far|none|on|off|0|1|2, peer_dist (m), peer_rssi (dBm), peer_close / peer_far (the two saved
 *  readings), profile=apart|table|close|touch (where the two boards stand), save=close|far (SAVE CLOSE / SAVE FAR at the current signal), peer_name, peer_pm25. */
export const PEER_ARGS = ["profile", "peer", "peer_dist", "peer_rssi", "peer_close", "peer_far", "peer_name", "peer_pm25", "save"];
export function hasPeerArgs(a: Record<string, unknown>): boolean { return PEER_ARGS.some((k) => a[k] !== undefined); }
export function peerFromArgs(cur: PeerSim | undefined, a: Record<string, unknown>): PeerSim {
  let p = cur ?? PEER_DEFAULT;
  const patch: Partial<PeerSim> = {};
  if (typeof a.peer_close === "number") patch.close = a.peer_close;
  if (typeof a.peer_far === "number") patch.far = a.peer_far;
  if (typeof a.peer_name === "string") patch.name = a.peer_name;
  if (typeof a.peer_pm25 === "number") patch.pm25 = a.peer_pm25;
  p = movePeer(p, patch);
  const v = a.peer;
  if (v === false || v === 0 || v === "none" || v === "off") p = movePeer(p, { on: false });
  else if (v === true || v === "on") p = movePeer(p, { on: true });
  else if (v === "close" || v === 2) p = movePeer(p, { on: true, dist: distFor(p.close) });
  else if (v === "far" || v === 1) p = movePeer(p, { on: true, dist: distFor(p.far) });
  else if (v !== undefined) throw new Error("peer: close, far, none (or on / off / 0 / 1 / 2)");
  if (a.profile !== undefined) {
    const pr = PROFILES.find((x) => x.id === a.profile);
    if (!pr) throw new Error(`profile: ${PROFILES.map((x) => x.id).join(", ")}`);
    p = movePeer(p, { on: true, room: pr.room });
  }
  if (typeof a.peer_dist === "number") p = movePeer(p, { on: true, dist: a.peer_dist });
  if (typeof a.peer_rssi === "number") p = movePeer(p, { on: true, dist: distFor(a.peer_rssi) });
  if (a.save === "close") p = movePeer(p, { close: rssiAt(p.dist) });
  else if (a.save === "far") p = movePeer(p, { far: rssiAt(p.dist) });
  else if (a.save !== undefined) throw new Error("save: close or far");
  return p;
}
export function peerSummary(p: PeerSim | undefined) {
  const v = peerValues(p);
  return { peer: PEER_LABEL[v.state], state: v.state, rssi: v.rssi, pct: v.pct, name: v.name, pm25: v.pm25, close: p?.close ?? PEER_DEFAULT.close, far: p?.far ?? PEER_DEFAULT.far };
}
