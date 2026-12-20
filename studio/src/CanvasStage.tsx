// The editing row (Select / Touch, zoom, undo, Visual / Split / Code) and the live canvas with the selection
// and the sensor presets under it.
import { RemoteDraw } from "./RemoteDraw";
import { EV, type SimState } from "./lib/host";
import type { Design } from "./lib/model";
import FusionLink from "./FusionLink";
import DragGhost from "./DragGhost";
import { PRESETS, W, H, samePath } from "./lib/designTree";
import { I, Icon, Btn } from "./ui";
import type { Studio } from "./useStudio";
import { useEffect, useState } from "react";
import { usePan } from "./usePan";
import { AiBar, AiChat, AiPresence, type AiShow } from "./AiPresence";
import type { Agent, ChatMsg, FeedItem, Focus } from "./lib/team";

export type AiSeat = { agents: Agent[]; focus: Focus[]; feed: FeedItem[]; chat: ChatMsg[]; open: () => void; say: (t: string) => void };

export function EditRow({ s }: { s: Studio }) {
  const { mode, setMode, zoom, setZoom, undo, redo, canUndo, canRedo, layout, setLayout } = s;
  return <div className="flex items-center gap-2 border-b border-line px-3 py-2">
    <div className="inline-flex rounded-md border border-line p-0.5">
      {(["select", "pan", "touch"] as const).map((m) => <button key={m} onClick={() => setMode(m)} title={m === "select" ? "Select (V)" : m === "pan" ? "Hand: drag to pan (H). Any tool: right-drag or Space-drag pans" : "Touch: the mouse is a finger"}
        className={`inline-flex h-6 items-center gap-1.5 rounded px-2 ${mode === m ? "bg-raise text-ink" : "text-mute hover:text-ink"}`}>
        {m === "touch" ? <span aria-hidden className="text-[13px] leading-none">☝</span> : <Icon d={m === "select" ? I.cursor : I.hand} className="size-3.5" />}{m === "select" ? "Select" : m === "pan" ? "Hand" : "Touch"}</button>)}
    </div>
    <div className="inline-flex rounded-md border border-line p-0.5">
      {[1, 2, 3].map((z) => <button key={z} onClick={() => setZoom(z)} className={`num h-6 rounded px-2 ${zoom === z ? "bg-raise text-ink" : "text-mute hover:text-ink"}`}>{z}×</button>)}
      {![1, 2, 3].includes(zoom) && <span className="num px-1.5 text-[12px] text-ink" title="Cmd/Ctrl + scroll zooms">{Math.round(zoom * 100)}%</span>}
    </div>
    <div className="inline-flex gap-0.5">
      <Btn kind="quiet" title="Undo (Ctrl/⌘ Z)" onClick={undo} disabled={!canUndo}><Icon d={I.undo} /></Btn>
      <Btn kind="quiet" title="Redo (Shift Ctrl/⌘ Z)" onClick={redo} disabled={!canRedo}><Icon d={I.redo} /></Btn>
    </div>
    <div className="inline-flex rounded-md border border-line p-0.5" role="group" aria-label="view">
      {(["visual", "split", "code"] as const).map((l) => <button key={l} onClick={() => setLayout(l)} aria-pressed={layout === l}
        title={l === "visual" ? "The canvas only" : l === "split" ? "The canvas and the code side by side (both stay in sync)" : "The code only"}
        className={`inline-flex h-6 items-center gap-1.5 rounded px-2 ${layout === l ? "bg-raise text-ok" : "text-mute hover:text-ink"}`}>
        {l === "code" && <Icon d={I.code} className="size-3.5" />}{l === "visual" ? "Visual" : l === "split" ? "Split" : "Code"}</button>)}
    </div>
    <span className="truncate text-[12px] text-faint">{mode === "select" ? "Click a widget to edit it, drag to move, arrows nudge (Shift = 8 px). Right-drag or Space-drag pans." : mode === "pan" ? "Drag to pan the view, double-click empty space to centre it. Nothing on the design changes." : "Mouse is a finger: tap buttons as on the board."}</span>
  </div>;
}

/** the near page as a flip-book: its length and frame count, for the dance sound */
function danceOf(d: Design): { ms: number; n: number } | undefined {
  const p = d.pages.find((x) => x.show_on === "near");
  if (!p || typeof p.timeout_ms !== "number") return undefined;
  const n = Math.max(0, ...p.widgets.map((w) => (w.flip as { n?: number } | undefined)?.n ?? 0));
  return n >= 4 ? { ms: p.timeout_ms, n } : undefined;
}

export function CanvasStage({ s, design, ai }: { s: Studio; design: Design; ai?: AiSeat }) {
  const { layout, zoom, canvas, onDown, onMove, onUp, mode, rects, sel, page, sim, setSim, host, setPage } = s;
  const twin = design.pages.some((p) => p.show_on === "near") || !!sim.peer?.on;   // fusion: show the second board
  const pg = design.pages[page];
  const selRect = rects.find((r) => samePath(r.path, sel));
  const [aiShow, setAiShowRaw] = useState<AiShow>(() => { const v = localStorage.getItem("nc28.aiShow"); return v === "cursor" || v === "off" ? v : "all"; });
  const setAiShow = (v: AiShow) => { setAiShowRaw(v); localStorage.setItem("nc28.aiShow", v); };
  const { pan, setPan, handlers, cursor, root } = usePan(mode === "pan", zoom, s.setZoom);
  useEffect(() => {   // V select, H hand (not while typing)
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
      if (e.key === "v" || e.key === "V") s.setMode("select"); else if (e.key === "h" || e.key === "H") s.setMode("pan");
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, []);
  return <div ref={root} {...handlers} style={{ cursor }} className={`relative min-h-0 min-w-0 flex-1 flex-col items-center justify-center overflow-hidden p-6 ${layout === "code" ? "hidden" : "flex"}`}>
    {(pan.x || pan.y) ? <button data-no-pan onClick={() => setPan({ x: 0, y: 0 })} className="absolute bottom-3 right-3 z-20 rounded-full border border-line bg-panel/90 px-2.5 py-1 text-[11px] text-mute hover:text-ink">centre the view</button> : null}
    {ai && <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center"><AiBar agents={ai.agents} feed={ai.feed} show={aiShow} setShow={setAiShow} onOpen={ai.open} /></div>}
    <div className="flex flex-col items-center" style={{ transform: `translate(${pan.x}px, ${pan.y}px)` }}>
    <div className="relative rounded-[10px] bg-well p-3 shadow-[0_10px_30px_-12px_rgb(0_0_0/0.7)]">
      <div className="relative" style={{ width: W * zoom, height: H * zoom }}>
        <canvas ref={canvas} data-ai-stage width={W} height={H} className="block size-full [image-rendering:pixelated]"
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} style={{ cursor: mode === "touch" ? "pointer" : "default" }} />
        {mode === "select" && selRect && <div className="pointer-events-none absolute rounded-[2px] outline outline-2 outline-white shadow-[0_0_0_4px_#0d1517]"
          style={{ left: selRect.x1 * zoom - 1, top: selRect.y1 * zoom - 1, width: (selRect.x2 - selRect.x1 + 1) * zoom + 2, height: (selRect.y2 - selRect.y1 + 1) * zoom + 2 }}>
          <span className="num absolute -top-6 left-0 rounded bg-well px-1.5 text-[11px] leading-5 text-ink ring-1 ring-white/70">{selRect.x1},{selRect.y1} · {selRect.x2 - selRect.x1 + 1}×{selRect.y2 - selRect.y1 + 1}</span>
        </div>}
        {ai && aiShow !== "off" && <AiPresence focus={ai.focus} chat={ai.chat} rects={rects} zoom={zoom} />}
        <DragGhost />
        <RemoteDraw w={W} h={H} />
      </div>
      {twin && <FusionLink engine={s.engine} bundle={s.bundle} sim={sim} setSim={setSim} zoom={Math.min(zoom, 1)} dance={danceOf(design)} />}
      {ai && <div className="absolute left-full top-1/2 z-30 ml-5 -translate-y-1/2"><AiChat agents={ai.agents} chat={ai.chat} feed={ai.feed} onSay={ai.say} /></div>}
      <div className="num mt-2 flex justify-between text-[11px] text-faint"><span>{W} × {H} · RGB565</span><span>{pg.id}</span></div>
    </div>
    <div className="mt-4 flex max-w-full flex-wrap justify-center gap-1" role="group" aria-label="sensor state">
      {PRESETS.map((p, i) => {
        const on = !sim.nodata && Object.entries(p.s).every(([k, v]) => sim[k as keyof SimState] === v);
        const sw = i < 5 ? ["#00BFF3", "#00A651", "#FDC04E", "#F26522", "#CD0000"][i] : null;
        return <button key={p.label} onClick={() => setSim({ ...sim, ...(i < 5 ? { wifi: 1 } : {}), ...p.s, nodata: false })}
          className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 ${on ? "border-ink/80 bg-raise text-ink" : "border-line text-mute hover:border-line-strong hover:text-ink"}`}>
          {sw && <span className="size-2.5 rounded-full" style={{ background: sw }} />}{p.label}</button>;
      })}
      <button onClick={() => setSim({ ...sim, nodata: !sim.nodata })} className={`h-7 rounded-full border px-2.5 ${sim.nodata ? "border-ink/80 bg-raise text-ink" : "border-line text-mute hover:text-ink"}`}>No data</button>
      <button onClick={() => setSim({ ...sim, gasWait: !sim.gasWait })} title="CO2 / TVOC / AQI not read yet (sensor warming up): {co2} {tvoc} ... show WAIT" className={`h-7 rounded-full border px-2.5 ${sim.gasWait ? "border-ink/80 bg-raise text-ink" : "border-line text-mute hover:text-ink"}`}>Gas wait</button>
      <button onClick={() => { host.current.event(EV.WAKE); const w = design.pages.findIndex((p) => p.show_on === "wake"); if (w >= 0) setPage(w); }} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-mute hover:text-ink"><Icon d={I.wave} className="size-3.5" />Wake word</button>
    </div>
    </div>
  </div>;
}
