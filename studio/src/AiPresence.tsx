// The paired agent as a collaborator on the canvas, the way a design tool shows another person: its cursor
// glides to the widget it is changing, a dashed outline while it works and a solid one when it is done, the
// action beside the cursor; a light bar floating over the canvas area with its last actions and a toggle.
import { useEffect, useRef, useState } from "react";
import type { FeedItem, Focus } from "./usePeerLink";
import { samePath, type Path } from "./lib/designTree";

type Rect = { path: Path; x1: number; y1: number; x2: number; y2: number };
const AI = "#A78BFA", INK = "#1B1530", BAD = "#F87171";
const Spinner = () => <span className="inline-block size-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" aria-hidden />;
const mark = (s: FeedItem["state"]) => (s === "working" ? <Spinner /> : <span aria-hidden style={{ color: s === "done" ? AI : BAD }}>{s === "done" ? "✓" : "✕"}</span>);

export function AiPresence({ agent, focus, rects, zoom }: { agent: string | null; focus: Focus | null; rects: Rect[]; zoom: number }) {
  const [lit, setLit] = useState(false);
  const [spot, setSpot] = useState({ x: 290, y: 214 });   // where the cursor rests, in canvas pixels
  const rectsNow = useRef(rects);
  rectsNow.current = rects;
  useEffect(() => {
    if (!focus) return;
    const r = focus.paths.map((p) => rectsNow.current.find((x) => samePath(x.path, p))).find(Boolean);
    setSpot(r ? { x: Math.min(r.x2, 304), y: Math.min(r.y2, 228) } : { x: 290, y: 214 });
    setLit(true);
    if (focus.state === "working") return;
    const t = setTimeout(() => setLit(false), 2200);
    return () => clearTimeout(t);
  }, [focus?.seq, focus?.state]);
  if (!agent) return null;
  const boxes = lit && focus ? focus.paths.map((p) => rects.find((x) => samePath(x.path, p))).filter((r): r is Rect => !!r) : [];
  const edge = focus?.state === "error" ? BAD : AI;
  return <>
    {boxes.map((r, i) => <div key={i} className={`pointer-events-none absolute rounded-[3px] ${focus?.state === "working" ? "animate-pulse motion-reduce:animate-none" : ""}`}
      style={{ outline: `2px ${focus?.state === "working" ? "dashed" : "solid"} ${edge}`, boxShadow: `0 0 0 4px ${edge}33`,
        left: r.x1 * zoom - 2, top: r.y1 * zoom - 2, width: (r.x2 - r.x1 + 1) * zoom + 4, height: (r.y2 - r.y1 + 1) * zoom + 4 }} />)}
    <div className="pointer-events-none absolute left-0 top-0 z-10 transition-transform duration-500 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none"
      style={{ transform: `translate(${spot.x * zoom}px, ${spot.y * zoom}px)` }} aria-live="polite">
      <svg width="18" height="18" viewBox="0 0 18 18" className="drop-shadow-[0_1px_2px_rgb(0_0_0/0.6)]" aria-hidden>
        <path d="M2 2l5.5 13 2.2-5.3L15 7.5z" fill={AI} stroke={INK} strokeWidth="1.2" strokeLinejoin="round" /></svg>
      <div className="ml-3.5 -mt-1 flex flex-col items-start gap-1">
        <span className="whitespace-nowrap rounded-[4px] px-1.5 text-[11px] font-medium leading-[18px]" style={{ background: AI, color: INK }}>AI · {agent}</span>
        {lit && focus && <span className="flex max-w-60 items-center gap-1.5 whitespace-nowrap rounded-[4px] bg-panel/95 px-1.5 text-[11px] leading-[18px] text-ink shadow-[0_4px_12px_-4px_rgb(0_0_0/0.6)]"
          style={{ boxShadow: `inset 0 0 0 1px ${edge}99` }}>{mark(focus.state)}<span className="truncate">{focus.label}</span></span>}
      </div>
    </div>
  </>;
}

export type AiShow = "all" | "cursor" | "off";
const SHOW: [AiShow, string][] = [["all", "Cursor + feed"], ["cursor", "Cursor"], ["off", "Off"]];

/** a light bar floating over the top of the canvas area: the agent, its last actions, and how much of it to show */
export function AiBar({ agent, feed, show, setShow, onOpen }: { agent: string | null; feed: FeedItem[]; show: AiShow; setShow: (s: AiShow) => void; onOpen: () => void }) {
  if (!agent && !feed.length) return null;
  return <div className="pointer-events-auto flex max-w-[min(760px,92%)] items-center gap-2 rounded-full border border-line bg-panel/85 py-1 pl-1 pr-1 text-[12px] shadow-[0_10px_28px_-14px_rgb(0_0_0/0.8)] backdrop-blur" aria-label="the AI agent">
    <button onClick={onOpen} title="The AI link: its code, what it did, Stop" className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-ink hover:bg-raise"
      style={{ boxShadow: `inset 0 0 0 1px ${agent ? AI : "var(--color-line)"}` }}>
      <span className="size-2 rounded-full" style={{ background: agent ? AI : "var(--color-faint)" }} />{agent ? `AI · ${agent}` : "AI left"}</button>
    {show === "all" && <ol className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden text-mute">
      {feed.slice(0, 3).map((f, i) => <li key={f.seq} className={`flex min-w-0 items-center gap-1.5 ${i === 0 ? "text-ink" : "opacity-55"}`}>
        {mark(f.state)}<span className="truncate">{f.label}</span>{f.ms !== undefined && <span className="num shrink-0 text-faint">{f.ms} ms</span>}</li>)}
    </ol>}
    <div className="ml-auto inline-flex shrink-0 rounded-full border border-line p-0.5" role="radiogroup" aria-label="show the AI agent">
      {SHOW.map(([id, label]) => <button key={id} role="radio" aria-checked={show === id} onClick={() => setShow(id)}
        className={`h-6 rounded-full px-2.5 ${show === id ? "bg-raise text-ink ring-1 ring-line-strong" : "text-mute hover:text-ink"}`}>{label}</button>)}
    </div>
  </div>;
}
