// The page's side of the AI link, as a room: one pairing code, and up to MAX_AGENTS agents join with it (the page
// offers again each time one connects). Every agent's calls run on the Studio's own state (lib/aiActions), with
// its own colour on the canvas. The page is also the room's chat: agents talk with say / read / who, and the
// person types into the same chat. When an agent drops, its seat is free for the next one.
import { useEffect, useRef, useState } from "react";
import { makeCode, offer, RELAY, type Peer } from "./lib/peer.js";
import { ACTIONS, aiLabel, aiTargets, type Port } from "./lib/aiActions";
import { isObj } from "./lib/model";
import { colorFor, MAX_AGENTS, pathsIn, uniqueName, YOU, type Agent, type ChatMsg, type FeedItem, type Focus, type State } from "./lib/team";
export type { Agent, ChatMsg, FeedItem, Focus } from "./lib/team";
export { useStudioPort } from "./useStudioPort";

export type Link = {
  code: string | null; status: string; relay: string; acts: string[];
  agents: Agent[]; agent: string | null;            // agent: the first one (the top bar's "AI paired")
  focus: Focus[]; feed: FeedItem[]; chat: ChatMsg[];
  say: (text: string) => void; start: (keep?: string) => void; stop: () => void;
};
type Seat = Agent & { peer: Peer };

/** ?relay=wss://… (remembered; ?relay=default forgets it) picks another relay: your own copy of tools/signal */
function relayUrl(): string {
  const q = new URLSearchParams(location.search).get("relay");
  if (q && /^wss:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(q)) localStorage.setItem("nc28.relay", q);
  if (q === "default") localStorage.removeItem("nc28.relay");
  return localStorage.getItem("nc28.relay") || RELAY;
}
/** what an action did, in one line for the log (long values cut) */
function summary(name: string, a: Record<string, unknown>): string {
  const s = JSON.stringify(a, (_k, v) => (typeof v === "string" && v.length > 40 ? `${v.slice(0, 40)}…` : v));
  return `${name} ${s === "{}" ? "" : s.length > 110 ? `${s.slice(0, 110)}…` : s}`.trim();
}

// The pairing code lives in sessionStorage for this tab, so moving between the Gallery, the NC28 and the Kit
// views (each a page load) keeps the agents: the page offers the same code again and they rejoin.
const PAIR = "nc28.pair.code";
type AnyAction = (a: Record<string, unknown>, p: never) => Promise<unknown>;
export const VIEW = (): { view: "gallery" | "nc28" | "kit"; url: string } => {
  const q = new URLSearchParams(location.search);
  return { view: q.get("view") === "gallery" ? "gallery" : (q.get("board") ?? localStorage.getItem("dustboy.board")) === "kit" ? "kit" : "nc28", url: location.pathname + location.search };
};
/** go to another view of the Studio (a page load; the link comes back with the same code) */
function navigate(a: Record<string, unknown>) {
  const to = String(a.to ?? ""), u = new URL(location.href);
  for (const k of ["view", "board", "start"]) u.searchParams.delete(k);
  if (to === "gallery") u.searchParams.set("view", "gallery");
  else if (to === "nc28" || to === "kit") { u.searchParams.set("board", to); localStorage.setItem("dustboy.board", to); if (typeof a.start === "string" && a.start) u.searchParams.set("start", a.start); }
  else throw new Error('to: "gallery", "nc28" or "kit" (start: a ready-made design to open there)');
  setTimeout(() => { location.href = u.toString(); }, 250);   // answer first, then leave
  return { going: u.pathname + u.search, note: "the page reloads; the link comes back with the same code" };
}

/** port + actions: the view's own state and what an agent may do there (NC28 by default) */
export function usePeerLink(port: Port, log: (s: string) => void, actions: Record<string, AnyAction> = ACTIONS as unknown as Record<string, AnyAction>, appName = "nc28-skin-studio"): Link {
  const [code, setCode] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [agents, setAgents] = useState<Agent[]>([]);
  const [acts, setActs] = useState<string[]>([]);
  const [focus, setFocus] = useState<Record<string, Focus>>({});
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const logRef = useRef(log); logRef.current = log;
  const run = useRef<{ ctl: AbortController } | null>(null);
  const seats = useRef(new Map<number, Seat>());
  const chatLog = useRef<ChatMsg[]>([]);
  const focusNow = useRef<Record<string, Focus>>({});
  const n = useRef({ seat: 0, act: 0, msg: 0 });
  const freed = useRef<(() => void) | null>(null);
  // An agent whose link drops (a page reload, a network blip) joins again within a second or two under the same
  // name. That is one agent reconnecting, not a leave and a join: hold "left" back a few seconds and say nothing
  // if the same name comes back. (Without this the room filled with "left / joined / left / joined".)
  const away = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const relay = relayUrl();

  const publish = () => setAgents([...seats.current.values()].map(({ id, name, color }) => ({ id, name, color })));
  const post = (from: string, color: string, text: string, skip?: number): ChatMsg => {
    const m: ChatMsg = { seq: ++n.current.msg, from, color, text: text.slice(0, 600), at: Date.now() };
    chatLog.current = [...chatLog.current, m].slice(-200);
    setChat(chatLog.current.slice(-50));
    for (const s of seats.current.values()) if (s.id !== skip) s.peer.note("chat", m);   // the others hear it at once
    return m;
  };
  const here = () => [...seats.current.values()].map((s) => {
    const f = focusNow.current[s.name];
    return { name: s.name, color: s.color, doing: f && f.state === "working" ? f.label : null };
  });
  const setAgentFocus = (name: string, f: Focus | null) => {
    const next = { ...focusNow.current };
    if (f) next[name] = f; else delete next[name];
    focusNow.current = next; setFocus(next);
  };

  /** the room's own actions (say, read, who), then the Studio's */
  const act = async (seat: Seat, args: Record<string, unknown>) => {
    const name = String(args.action ?? ""), a = isObj(args.args) ? args.args : {};
    if (name === "say") { const m = post(seat.name, seat.color, String(a.text ?? ""), seat.id); logRef.current(`${seat.name}: ${m.text}`); return { seq: m.seq }; }
    if (name === "read") { const since = typeof a.since === "number" ? a.since : 0; return { you: seat.name, here: here(), msgs: chatLog.current.filter((m) => m.seq > since).slice(-40) }; }
    if (name === "who") return { you: seat.name, here: here() };
    if (name === "where") return { ...VIEW(), app: appName, actions: ["say", "read", "who", "where", "navigate", ...Object.keys(actions)] };
    if (name === "navigate") {
      const label = `going to ${String(a.to ?? "?")}${a.start ? ` (${String(a.start)})` : ""}`, k = ++n.current.act;
      logRef.current(`AI ${seat.name}: navigate ${JSON.stringify(a)}`);
      setFeed((f) => [{ seq: k, agent: seat.name, color: seat.color, label, state: "done" as State, at: Date.now(), tool: name }, ...f].slice(0, 300));   // the audit log
      return navigate(a);
    }
    const fn = actions[name];
    if (!fn) throw new Error(`no action "${name}" in the ${VIEW().view} view (there are say, read, who, where, navigate, ${Object.keys(actions).join(", ")}); navigate to another view for the rest`);
    const line = summary(name, a);
    setActs((l) => [`${new Date().toLocaleTimeString()}  ${seat.name}: ${line}`, ...l].slice(0, 40));
    logRef.current(`AI ${seat.name}: ${line}`);
    const k = ++n.current.act, t0 = performance.now(), label = aiLabel(name, a);
    let targets: ReturnType<typeof aiTargets> = [];
    try { if (actions === (ACTIONS as unknown)) targets = aiTargets(name, a, port); } catch { /* not an NC28 design */ }
    setAgentFocus(seat.name, { seq: k, agent: seat.name, color: seat.color, paths: targets, label, state: "working" });
    setFeed((f) => [{ seq: k, agent: seat.name, color: seat.color, label, state: "working" as State, at: Date.now(), tool: name }, ...f].slice(0, 300));   // the audit log
    const end = (state: State, paths: ReturnType<typeof pathsIn>) => {
      const cur = focusNow.current[seat.name];
      if (cur && cur.seq === k) setAgentFocus(seat.name, { ...cur, state, paths: paths.length ? paths : cur.paths });
      setFeed((f) => f.map((x) => (x.seq === k ? { ...x, state, ms: Math.round(performance.now() - t0) } : x)));
    };
    try { const r = await fn(a, port as never); end(isObj(r) && r.ok === false ? "error" : "done", pathsIn(r)); return r; }
    catch (e) { end("error", []); throw e; }
  };

  const seat = (peer: Peer) => {
    const id = ++n.current.seat, s: Seat = { id, name: `agent ${id}`, color: colorFor(id), peer };
    seats.current.set(id, s); publish();
    peer.handle("hello", () => { let design: string | null = null; try { design = (port?.design?.() as { name?: string } | null)?.name ?? null; } catch { /* none */ } return { app: appName, ...VIEW(), design, you: s.name, here: here() }; });
    peer.handle("action", (args) => act(s, args));
    peer.call("hello", {}).then((i) => {
      const taken = [...seats.current.values()].filter((x) => x.id !== id).map((x) => x.name);
      const base = isObj(i) && typeof i.name === "string" ? i.name : s.name;
      const back = away.current.get(base);
      if (back) { clearTimeout(back); away.current.delete(base); }
      s.name = uniqueName(base, taken.filter((x) => !(back && x === base)));
      (s as Seat & { base?: string }).base = base;
      publish(); if (!back) post("room", YOU.color, `${s.name} joined`, id);
      logRef.current(`AI ${s.name} ${back ? "reconnected" : "joined"}`);
    }).catch(() => {});
    peer.addEventListener("close", () => {
      seats.current.delete(id); publish(); setAgentFocus(s.name, null);
      const base = (s as Seat & { base?: string }).base ?? s.name;
      clearTimeout(away.current.get(base));
      away.current.set(base, setTimeout(() => { away.current.delete(base); if (run.current) post("room", YOU.color, `${s.name} left`); }, 5000));
      logRef.current(`AI ${s.name} link closed`);
      freed.current?.(); freed.current = null;
    });
  };

  const serve = async (c: string, ctl: AbortController) => {
    while (!ctl.signal.aborted) {
      if (seats.current.size >= MAX_AGENTS) {   // the room is full: wait for a seat
        setStatus(`${seats.current.size} agents here (the most this room takes)`);
        await new Promise<void>((r) => { freed.current = r; ctl.signal.addEventListener("abort", () => r()); });
        continue;
      }
      try {
        const k = seats.current.size;
        setStatus(k ? `${k} agent${k > 1 ? "s" : ""} here; more can join with the same code` : "opening the pairing relay");
        const peer = await offer(c, { relay, onStatus: (st) => { if (!seats.current.size) setStatus(st); }, signal: ctl.signal });
        if (ctl.signal.aborted) { peer.close(); return; }
        seat(peer);
      } catch (e) {
        if (ctl.signal.aborted) return;
        setStatus((e as Error).message);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  };
  const stop = () => {
    run.current?.ctl.abort(); run.current = null;
    for (const s of [...seats.current.values()]) s.peer.close();
    sessionStorage.removeItem(PAIR);
    seats.current.clear(); publish(); setCode(null); setStatus(""); focusNow.current = {}; setFocus({});
  };
  const start = (keep?: string) => {
    stop();
    const c = keep ?? makeCode(), ctl = new AbortController();
    sessionStorage.setItem(PAIR, c);
    run.current = { ctl };
    chatLog.current = []; setChat([]); setCode(c); setActs([]); setFeed([]);
    serve(c, ctl);
  };
  const say = (text: string) => { if (text.trim()) post(YOU.name, YOU.color, text.trim()); };
  useEffect(() => {
    const c = sessionStorage.getItem(PAIR);   // came here from another view while paired: open the room again
    if (c && !run.current) start(c);
    return () => { run.current?.ctl.abort(); run.current = null; for (const s of seats.current.values()) s.peer.close(); seats.current.clear(); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return { code, status, relay, acts, agents, agent: agents[0]?.name ?? null, focus: Object.values(focus), feed, chat, say, start, stop };
}
