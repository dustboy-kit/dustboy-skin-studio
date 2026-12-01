// The page's side of the AI link: a pairing code, the offer on the relay, and the agent's calls run by
// lib/aiActions on the Studio's own state (so every change shows on the canvas as it happens). When the agent
// drops, the page offers again under the same code until the person presses Stop.
import { useEffect, useRef, useState } from "react";
import { makeCode, offer, RELAY, type Peer } from "./lib/peer.js";
import { ACTIONS, aiLabel, aiTargets, type Port } from "./lib/aiActions";
import type { Path } from "./lib/designTree";
import { isObj } from "./lib/model";
import { KIND } from "./lib/skinfile";
import type { Studio } from "./useStudio";

/** what the person sees of the agent on the canvas: where it works now, and its last few actions */
export type Focus = { seq: number; paths: Path[]; label: string; state: "working" | "done" | "error" };
export type FeedItem = { seq: number; label: string; state: "working" | "done" | "error"; ms?: number };
export type Link = { code: string | null; status: string; agent: string | null; acts: string[]; relay: string; focus: Focus | null; feed: FeedItem[]; start: () => void; stop: () => void };

/** the paths an action's result names (widget_add, widget_update, do) */
const pathsIn = (r: unknown): Path[] => {
  if (!isObj(r)) return [];
  const isPath = (p: unknown): p is Path => Array.isArray(p) && p.length >= 2 && p.every((x) => Number.isInteger(x));
  if (isPath(r.path)) return [r.path];
  return Array.isArray(r.touched) ? r.touched.filter(isPath) : [];
};

/** ?relay=wss://… or ?relay=http(s)://… (remembered; ?relay=default forgets it) picks another relay: a copy of the
 * relay worker, or the relic5 hub (/signal/<room>, relic5 pairing.py) */
function relayUrl(): string {
  const q = new URLSearchParams(location.search).get("relay");
  if (q && /^(wss|https?):\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(q)) localStorage.setItem("nc28.relay", q);   // wss:// worker, or http(s):// e.g. relic5
  if (q === "default") localStorage.removeItem("nc28.relay");
  return localStorage.getItem("nc28.relay") || RELAY;
}
/** what an action did, in one line for the log (long values cut) */
function summary(name: string, a: Record<string, unknown>): string {
  const s = JSON.stringify(a, (_k, v) => (typeof v === "string" && v.length > 40 ? `${v.slice(0, 40)}…` : v));
  return `${name} ${s === "{}" ? "" : s.length > 110 ? `${s.slice(0, 110)}…` : s}`.trim();
}

/** the Studio as the actions see it: getters read the latest render, so a value read after a change is fresh */
export function useStudioPort(s: Studio): Port {
  const cur = useRef(s);
  cur.current = s;
  const port = useRef<Port | null>(null);
  port.current ??= {
    design: () => cur.current.design, setDesign: (u) => cur.current.setDesign(u),
    page: () => cur.current.page, setPage: (i) => cur.current.setPage(i),
    sim: () => cur.current.sim, setSim: (u) => cur.current.setSim(u),
    shot: () => cur.current.canvas.current?.toDataURL("image/png") ?? null,
    engine: () => cur.current.status, geom: () => cur.current.geom,
    device: () => cur.current.device, setDevice: (v) => cur.current.setDevice(v),
    check: () => cur.current.check(), upload: () => cur.current.upload(), build: () => cur.current.build(),
    startFrom: (name) => cur.current.startFrom(name, false), gallery: () => cur.current.gallery,
    undo: () => cur.current.undo(), redo: () => cur.current.redo(),
    fonts: () => cur.current.assets.filter((a) => a.kind === KIND.FONT).map((a) => a.name),
    images: () => cur.current.assets.filter((a) => a.kind === KIND.IMAGE).map((a) => a.name),
  };
  return port.current;
}

export function usePeerLink(port: Port, log: (s: string) => void): Link {
  const [code, setCode] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [agent, setAgent] = useState<string | null>(null);
  const [acts, setActs] = useState<string[]>([]);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const seq = useRef(0);
  const logRef = useRef(log); logRef.current = log;
  const run = useRef<{ ctl: AbortController; peer: Peer | null } | null>(null);
  const relay = relayUrl();

  const serve = async (c: string, ctl: AbortController) => {
    while (!ctl.signal.aborted) {
      try {
        const peer = await offer(c, { relay, onStatus: setStatus, signal: ctl.signal });
        if (ctl.signal.aborted) { peer.close(); return; }
        if (run.current) run.current.peer = peer;
        peer.handle("hello", () => ({ app: "nc28-skin-studio", design: port.design()?.name ?? null, actions: Object.keys(ACTIONS) }));
        peer.handle("action", async (args) => {
          const name = String(args.action ?? ""), fn = ACTIONS[name];
          if (!fn) throw new Error(`no action "${name}" (there are ${Object.keys(ACTIONS).join(", ")})`);
          const a = isObj(args.args) ? args.args : {};
          const line = summary(name, a);
          setActs((l) => [`${new Date().toLocaleTimeString()}  ${line}`, ...l].slice(0, 30));
          logRef.current(`AI: ${line}`);
          const k = ++seq.current, t0 = performance.now(), label = aiLabel(name, a);
          setFocus({ seq: k, paths: aiTargets(name, a, port), label, state: "working" });
          setFeed((f) => [{ seq: k, label, state: "working" as const }, ...f].slice(0, 5));
          const end = (state: "done" | "error", paths?: Path[]) => {
            const ms = Math.round(performance.now() - t0);
            setFocus((cur) => (cur && cur.seq === k ? { ...cur, state, paths: paths?.length ? paths : cur.paths } : cur));
            setFeed((f) => f.map((x) => (x.seq === k ? { ...x, state, ms } : x)));
          };
          try { const r = await fn(a, port); end(isObj(r) && r.ok === false ? "error" : "done", pathsIn(r)); return r; }   // a script with a bad line shows ✕
          catch (e) { end("error"); throw e; }
        });
        setAgent("the agent");
        peer.call("hello", {}).then((i) => { if (isObj(i) && typeof i.name === "string") setAgent(i.name); }).catch(() => {});
        logRef.current("AI agent paired");
        await new Promise<void>((resolve) => peer.addEventListener("close", () => resolve()));
        setAgent(null);
        if (!ctl.signal.aborted) { setStatus("the agent left; it can pair again with the same code"); logRef.current("AI agent left"); }
      } catch (e) {
        if (ctl.signal.aborted) return;
        setStatus((e as Error).message);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  };
  const stop = () => { const r = run.current; run.current = null; r?.ctl.abort(); r?.peer?.close(); setCode(null); setAgent(null); setStatus(""); setFocus(null); };
  const start = () => {
    stop();
    const c = makeCode(), ctl = new AbortController();
    run.current = { ctl, peer: null };
    setCode(c); setActs([]); setFeed([]); setStatus("opening the pairing relay");
    serve(c, ctl);
  };
  useEffect(() => () => { const r = run.current; r?.ctl.abort(); r?.peer?.close(); }, []);
  return { code, status, agent, acts, relay, focus, feed, start, stop };
}
