// "when" rules: the condition grammar of the engine (sdk/engine_core.c cond_true) as data, so the
// inspector can offer dropdowns instead of a JSON box. A rule is { if: "band>=4", color: "#CD0000", ... }.

import { peerValues, type PeerSim } from "./fusion";

export type Subject = "band" | "pm25" | "pm10" | "pm1" | "temp" | "hum" | "hour" | "wifi" | "ble" | "peer" | "peer_pct" | "peer_rssi" | "peer_pm25" | "nodata";
export type Op = "==" | "!=" | "<" | "<=" | ">" | ">=";
export type Cond = { subj: Subject; op: Op; val: number };

export const SUBJECTS: { id: Subject; label: string }[] = [
  { id: "band", label: "PM2.5 band" },
  { id: "pm25", label: "PM2.5" },
  { id: "pm10", label: "PM10" },
  { id: "pm1", label: "PM1" },
  { id: "temp", label: "Temp °C" },
  { id: "hum", label: "Humidity %" },
  { id: "hour", label: "Hour" },
  { id: "wifi", label: "Wi-Fi" },
  { id: "ble", label: "BLE broadcast" },
  { id: "peer", label: "Board nearby (fusion)" },
  { id: "peer_pct", label: "Nearby closeness %" },
  { id: "peer_rssi", label: "Nearby signal dBm" },
  { id: "peer_pm25", label: "Nearby PM2.5" },
  { id: "nodata", label: "No reading" },
];
export const OPS: { id: Op; label: string }[] = [
  { id: "==", label: "=" }, { id: "!=", label: "≠" }, { id: "<", label: "<" },
  { id: "<=", label: "≤" }, { id: ">", label: ">" }, { id: ">=", label: "≥" },
];
export const WIFI_VALUES = [{ v: 1, label: "connected" }, { v: 0, label: "down" }, { v: 2, label: "hotspot" }];
export const PEER_VALUES = [{ v: 3, label: "close, this is the left board" }, { v: 2, label: "close (fused)" }, { v: 1, label: "far" }, { v: 0, label: "none heard" }];
export const BLE_VALUES = [{ v: 0, label: "off" }, { v: 1, label: "on" }, { v: 2, label: "frame sent" }];

/** what a rule can change (the keys the engine reads inside "when") */
export type PropKind = "number" | "color" | "text" | "flag";
export const PROPS: { id: string; label: string; kind: PropKind }[] = [
  { id: "color", label: "text colour", kind: "color" },
  { id: "bg", label: "fill", kind: "color" },
  { id: "border_color", label: "border colour", kind: "color" },
  { id: "text", label: "text", kind: "text" },
  { id: "hidden", label: "hide", kind: "flag" },
  { id: "blink_ms", label: "blink ms", kind: "number" },
  { id: "x", label: "x", kind: "number" },
  { id: "y", label: "y", kind: "number" },
  { id: "w", label: "w", kind: "number" },
  { id: "h", label: "h", kind: "number" },
  { id: "border_w", label: "border width", kind: "number" },
];

const SUBJ_RE = /^(band|wifi|ble|peer_pct|peer_rssi|peer_pm25|peer|pm25|pm10|pm1|temp|hour|hum)(==|!=|<=|>=|<|>)(-?\d+(?:\.\d+)?)$/;

/** parse a condition the way the engine does; null = not something the dropdowns can show */
export function parseCond(s: unknown): Cond | null {
  if (typeof s !== "string") return null;
  if (s === "nodata") return { subj: "nodata", op: "==", val: 1 };
  const m = SUBJ_RE.exec(s);
  return m ? { subj: m[1] as Subject, op: m[2] as Op, val: +m[3] } : null;
}

export function formatCond(c: Cond): string {
  return c.subj === "nodata" ? "nodata" : `${c.subj}${c.op}${c.val}`;
}

/** a sensible starting value when the subject changes */
export function defaultCond(subj: Subject): Cond {
  switch (subj) {
    case "band": return { subj, op: ">=", val: 4 };
    case "pm25": return { subj, op: ">=", val: 75 };
    case "pm10": return { subj, op: ">=", val: 120 };
    case "pm1": return { subj, op: ">=", val: 25 };
    case "temp": return { subj, op: ">=", val: 35 };
    case "hum": return { subj, op: ">=", val: 80 };
    case "hour": return { subj, op: ">=", val: 20 };
    case "wifi": return { subj, op: "==", val: 0 };
    case "ble": return { subj, op: ">=", val: 1 };
    case "peer": return { subj, op: "==", val: 2 };
    case "peer_pct": return { subj, op: ">=", val: 50 };
    case "peer_rssi": return { subj, op: ">=", val: -60 };
    case "peer_pm25": return { subj, op: ">=", val: 75 };
    default: return { subj: "nodata", op: "==", val: 1 };
  }
}

export type SimLike = { pm25: number; pm10: number; temp: number; hum: number; wifi: number; ble?: number; peer?: PeerSim; clock?: string; nodata?: boolean };

/** is the condition true in the simulator right now (same rules as the engine) */
export function holdsNow(c: Cond, sim: SimLike, limits: number[] = [15, 25, 37.5, 75]): boolean {
  const pm = sim.nodata ? NaN : sim.pm25;
  if (c.subj === "nodata") return Number.isNaN(pm);
  let lhs: number;
  switch (c.subj) {
    case "band": { if (Number.isNaN(pm)) { lhs = 0; break; } const i = limits.findIndex((l) => pm <= l); lhs = (i < 0 ? 4 : i) + 1; break; }
    case "pm25": lhs = pm; break;
    case "pm10": lhs = sim.nodata ? NaN : sim.pm10; break;
    case "pm1": lhs = Number.isNaN(pm) ? NaN : Math.round(pm * 0.7); break;
    case "temp": lhs = sim.nodata ? NaN : sim.temp; break;
    case "hum": lhs = sim.nodata ? NaN : sim.hum; break;
    case "hour": { const h = /^(\d{1,2}):/.exec(sim.clock ?? ""); lhs = h ? +h[1] : new Date().getHours(); break; }
    case "ble": lhs = sim.ble ?? 1; break;
    case "peer": lhs = peerValues(sim.peer).state; break;
    case "peer_pct": lhs = peerValues(sim.peer).pct; break;
    case "peer_rssi": lhs = peerValues(sim.peer).rssi; break;
    case "peer_pm25": lhs = peerValues(sim.peer).pm25; break;
    default: lhs = sim.wifi;
  }
  if (Number.isNaN(lhs)) return c.op === "!=";
  switch (c.op) {
    case "==": return lhs === c.val; case "!=": return lhs !== c.val; case "<": return lhs < c.val;
    case "<=": return lhs <= c.val; case ">": return lhs > c.val; default: return lhs >= c.val;
  }
}
