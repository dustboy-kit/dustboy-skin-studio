// The agents in the room as collaborators on the canvas, the way a design tool shows other people: one cursor per
// agent in its own colour, gliding to the widget it changes (dashed outline while it works, solid when done), the
// action beside it, and what it just said in a bubble. A light bar floats over the canvas area: who is here, the
// last actions, the room's chat (the person types into it too), and how much of the agents to show.
import { useEffect, useRef, useState } from "react";
import type { Agent, ChatMsg, FeedItem, Focus, State } from "./lib/team";
import { samePath, type Path } from "./lib/designTree";

type Rect = { path: Path; x1: number; y1: number; x2: number; y2: number };
const INK = "#1B1530", BAD = "#F87171";
const Spinner = () => <span className="inline-block size-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" aria-hidden />;
const mark = (s: State, color: string) => (s === "working" ? <Spinner /> : <span aria-hidden style={{ color: s === "done" ? color : BAD }}>{s === "done" ? "✓" : "✕"}</span>);

function AgentCursor({ f, said, rects, zoom, slot }: { f: Focus; said?: ChatMsg; rects: Rect[]; zoom: number; slot: number }) {
  const rest = { x: 290 - slot * 26, y: 214 };
  const [lit, setLit] = useState(false), [spot, setSpot] = useState(rest), [bubble, setBubble] = useState<string | null>(null);
  const rectsNow = useRef(rects);
  rectsNow.current = rects;
  useEffect(() => {
    const r = f.paths.map((p) => rectsNow.current.find((x) => samePath(x.path, p))).find(Boolean);
    setSpot(r ? { x: Math.min(r.x2, 304), y: Math.min(r.y2, 228) } : rest);
    setLit(true);
    if (f.state === "working") return;
    const t = setTimeout(() => setLit(false), 2200);
    return () => clearTimeout(t);
  }, [f.seq, f.state]);
  useEffect(() => {
    if (!said) return;
    setBubble(said.text);
    const t = setTimeout(() => setBubble(null), 6000);
    return () => clearTimeout(t);
  }, [said?.seq]);
  const edge = f.state === "error" ? BAD : f.color;
  const boxes = lit ? f.paths.map((p) => rects.find((x) => samePath(x.path, p))).filter((r): r is Rect => !!r) : [];
  return <>
    {boxes.map((r, i) => <div key={i} className={`pointer-events-none absolute rounded-[3px] ${f.state === "working" ? "animate-pulse motion-reduce:animate-none" : ""}`}
      style={{ outline: `2px ${f.state === "working" ? "dashed" : "solid"} ${edge}`, boxShadow: `0 0 0 4px ${edge}33`,
        left: r.x1 * zoom - 2, top: r.y1 * zoom - 2, width: (r.x2 - r.x1 + 1) * zoom + 4, height: (r.y2 - r.y1 + 1) * zoom + 4 }} />)}
    <div className="pointer-events-none absolute left-0 top-0 z-10 transition-transform duration-500 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none"
      style={{ transform: `translate(${spot.x * zoom}px, ${spot.y * zoom}px)` }}>
      <svg width="18" height="18" viewBox="0 0 18 18" className="drop-shadow-[0_1px_2px_rgb(0_0_0/0.6)]" aria-hidden>
        <path d="M2 2l5.5 13 2.2-5.3L15 7.5z" fill={f.color} stroke={INK} strokeWidth="1.2" strokeLinejoin="round" /></svg>
      <div className="ml-3.5 -mt-1 flex flex-col items-start gap-1">
        <span className="whitespace-nowrap rounded-[4px] px-1.5 text-[11px] font-medium leading-[18px]" style={{ background: f.color, color: INK }}>{f.agent}</span>
        {lit && <span className="flex max-w-60 items-center gap-1.5 whitespace-nowrap rounded-[4px] bg-panel/95 px-1.5 text-[11px] leading-[18px] text-ink"
          style={{ boxShadow: `inset 0 0 0 1px ${edge}99` }}>{mark(f.state, f.color)}<span className="truncate">{f.label}</span></span>}
        {bubble && <span className="max-w-64 rounded-[10px] rounded-tl-[3px] px-2 py-1 text-[12px] leading-snug" style={{ background: f.color, color: INK }}>{bubble}</span>}
      </div>
    </div>
  </>;
}

export function AiPresence({ focus, chat, rects, zoom }: { focus: Focus[]; chat: ChatMsg[]; rects: Rect[]; zoom: number }) {
  const lastSaid = (name: string) => [...chat].reverse().find((m) => m.from === name && Date.now() - m.at < 6000);
  return <>{focus.map((f, i) => <AgentCursor key={f.agent} f={f} said={lastSaid(f.agent)} rects={rects} zoom={zoom} slot={i} />)}</>;
}

export type AiShow = "all" | "cursor" | "off";
const SHOW: [AiShow, string][] = [["all", "Cursor + feed"], ["cursor", "Cursor"], ["off", "Off"]];

/** a light card floating over the canvas area: who is here, the last actions, the chat, and the toggle */
export function AiBar({ agents, feed, show, setShow, onOpen }: {
  agents: Agent[]; feed: FeedItem[]; show: AiShow; setShow: (s: AiShow) => void; onOpen: () => void;
}) {
  if (!agents.length && !feed.length) return null;
  return <div className="pointer-events-auto flex w-[min(820px,94%)] flex-col gap-1.5 rounded-full border border-line bg-panel/85 p-1.5 text-[12px] shadow-[0_10px_28px_-14px_rgb(0_0_0/0.8)] backdrop-blur" aria-label="the AI agents">
    <div className="flex min-w-0 items-center gap-2">
      <button onClick={onOpen} title="The room: its code, who is here, Stop" className="flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 hover:bg-raise">
        {agents.length ? agents.map((a) => <span key={a.id} className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-ink" style={{ boxShadow: `inset 0 0 0 1px ${a.color}` }}>
          <span className="size-2 rounded-full" style={{ background: a.color }} />{a.name}</span>) : <span className="px-2 text-mute">no agent here</span>}
      </button>
      {show === "all" && <ol className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden text-mute">
        {feed.slice(0, 2).map((f, i) => <li key={f.seq} className={`flex min-w-0 items-center gap-1.5 ${i === 0 ? "text-ink" : "opacity-55"}`}>
          {mark(f.state, f.color)}<span className="shrink-0" style={{ color: f.color }}>{f.agent}</span><span className="truncate">{f.label}</span>
          {f.ms !== undefined && <span className="num shrink-0 text-faint">{f.ms} ms</span>}</li>)}
      </ol>}
      <div className="ml-auto inline-flex shrink-0 rounded-full border border-line p-0.5" role="radiogroup" aria-label="show the AI agents">
        {SHOW.map(([id, label]) => <button key={id} role="radio" aria-checked={show === id} onClick={() => setShow(id)}
          className={`h-6 rounded-full px-2.5 ${show === id ? "bg-raise text-ink ring-1 ring-line-strong" : "text-mute hover:text-ink"}`}>{label}</button>)}
      </div>
    </div>
  </div>;
}

/** the room's chat and its audit log (every action an agent asked for, with how long it took and how it ended),
 *  floating beside the screen like a messenger window; it folds to a small tab */
export function AiChat({ agents, chat, feed, onSay }: { agents: Agent[]; chat: ChatMsg[]; feed: FeedItem[]; onSay: (t: string) => void }) {
  const [open, setOpen] = useState(true), [text, setText] = useState(""), [seen, setSeen] = useState(0), [tab, setTab] = useState<"all" | "chat" | "actions">("all");
  const list = useRef<HTMLOListElement>(null);
  type Row = { k: string; at: number; m?: ChatMsg; f?: FeedItem };
  const rows: Row[] = [...(tab !== "actions" ? chat.map((m) => ({ k: `c${m.seq}`, at: m.at, m })) : []),
    ...(tab !== "chat" ? feed.map((f) => ({ k: `a${f.seq}`, at: f.at, f })) : [])].sort((x, y) => x.at - y.at).slice(-120);
  const last = rows.at(-1)?.k ?? "", unread = open ? 0 : chat.filter((m) => m.seq > seen && m.from !== "you").length;
  useEffect(() => { if (open) { setSeen(chat.at(-1)?.seq ?? 0); list.current?.scrollTo({ top: list.current.scrollHeight }); } }, [last, open, tab]);
  const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return <div className="flex w-[420px] flex-col overflow-hidden rounded-2xl border border-line bg-panel/95 text-[12.5px] shadow-[0_18px_40px_-14px_rgb(0_0_0/0.85)] backdrop-blur" aria-label="the room's chat and audit log">
    <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-raise" aria-expanded={open}>
      <span className="flex -space-x-1">{agents.map((a) => <span key={a.id} className="size-3 rounded-full ring-2 ring-panel" style={{ background: a.color }} />)}</span>
      <span className="flex-1 font-medium text-ink">Room{agents.length ? ` · ${agents.length} AI` : ""}</span>
      {unread > 0 && <span className="num rounded-full bg-ok px-1.5 text-[11px] text-ground">{unread}</span>}
      <span className="text-mute" aria-hidden>{open ? "▾" : "▴"}</span>
    </button>
    {open && <>
      <div className="flex gap-1 border-t border-line px-2 py-1.5" role="tablist">
        {(["all", "chat", "actions"] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
          className={`h-6 rounded-full px-2.5 text-[12px] ${tab === t ? "bg-raise text-ink ring-1 ring-line-strong" : "text-mute hover:text-ink"}`}>
          {t === "all" ? "All" : t === "chat" ? "Chat" : `Actions${feed.length ? ` ${feed.length}` : ""}`}</button>)}
      </div>
      <ol ref={list} className="flex h-[440px] flex-col gap-1.5 overflow-y-auto border-t border-line px-3 py-2" aria-live="polite">
        {rows.length ? rows.map(({ k, m, f }) => f
          ? <li key={k} className="flex items-center gap-1.5 font-mono text-[11px] text-mute" title={`${f.tool} · ${f.label}`}>
              <span className="num shrink-0 text-faint">{time(f.at)}</span>{mark(f.state, f.color)}
              <span className="shrink-0" style={{ color: f.color }}>{f.agent}</span>
              <span className="shrink-0 text-ink">{f.tool}</span><span className="truncate">{f.label}</span>
              {f.ms !== undefined && <span className="num ml-auto shrink-0 text-faint">{f.ms} ms</span>}</li>
          : m!.from === "room" ? <li key={k} className="text-center text-[11px] text-faint">{m!.text}</li>
          : <li key={k} className={`flex flex-col ${m!.from === "you" ? "items-end" : "items-start"}`}>
              {m!.from !== "you" && <span className="mb-0.5 text-[11px] font-medium" style={{ color: m!.color }}>{m!.from}</span>}
              <span className="max-w-[85%] rounded-2xl px-2.5 py-1.5 leading-snug" style={m!.from === "you" ? { background: "var(--color-raise)", color: "var(--color-ink)" } : { background: m!.color, color: INK }}>{m!.text}</span>
            </li>) : <li className="py-6 text-center text-faint">Agents and you talk here; every action they take is logged.</li>}
      </ol>
      <form className="border-t border-line p-2" onSubmit={(e) => { e.preventDefault(); onSay(text); setText(""); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message the agents…" aria-label="message the agents"
          className="h-8 w-full rounded-full border border-line bg-well px-3 text-ink placeholder:text-faint focus:border-ok focus:outline-none" />
      </form>
    </>}
  </div>;
}
