// The Studio as a room several AI agents (and the person) work in together: who is here, the colour each one
// shows on the canvas, what each is doing, and the chat they talk in. usePeerLink keeps it; AiPresence draws it.
import type { Path } from "./designTree";

export type State = "working" | "done" | "error";
/** an agent in the room */
export type Agent = { id: number; name: string; color: string };
/** where an agent works now (its cursor and outlines on the canvas) */
export type Focus = { seq: number; agent: string; color: string; paths: Path[]; label: string; state: State };
/** one action in the feed */
export type FeedItem = { seq: number; agent: string; color: string; label: string; state: State; ms?: number; at: number; tool: string };
/** one line of the room's chat; from "you" is the person at the Studio, "room" says who came and went */
export type ChatMsg = { seq: number; from: string; color: string; text: string; at: number };

export const MAX_AGENTS = 4;
export const YOU = { name: "you", color: "#E5E7EB" };
const COLORS = ["#A78BFA", "#2DD4BF", "#FBBF24", "#F472B6", "#60A5FA", "#A3E635"];
export const colorFor = (id: number) => COLORS[(id - 1) % COLORS.length];

/** a name nobody in the room has yet: "m5", then "m5 2" */
export function uniqueName(want: string, taken: string[]): string {
  const base = want.trim().slice(0, 24) || "agent";
  if (!taken.includes(base)) return base;
  for (let k = 2; ; k++) if (!taken.includes(`${base} ${k}`)) return `${base} ${k}`;
}

/** the paths an action's result names (widget_add, widget_update, do) */
export function pathsIn(r: unknown): Path[] {
  if (!r || typeof r !== "object") return [];
  const o = r as Record<string, unknown>;
  const isPath = (p: unknown): p is Path => Array.isArray(p) && p.length >= 2 && p.every((x) => Number.isInteger(x));
  if (isPath(o.path)) return [o.path];
  return Array.isArray(o.touched) ? o.touched.filter(isPath) : [];
}
