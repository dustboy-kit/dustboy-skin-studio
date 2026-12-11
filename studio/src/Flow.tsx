// Flow: the design as a stage, like n8n or Node-RED. Every page is a node (a real render from the engine); every
// way to move between pages is a wire: a tap (on_click), the wake word (show_on), going back after a timeout
// (timeout_ms), and the board's own settings page (on_click "settings").
//   pan: drag the empty stage, or scroll · zoom: Ctrl/⌘ + scroll, pinch, or the buttons · move a page: drag it
//   link: drag from a page's dot to another page (or Board settings), then pick the button that does it
//   right click: add a page or a note, tidy up, fit · on a page: open, duplicate, delete
// Positions, notes and the view are kept in this browser per design (the design file stays as it is).
import { useEffect, useMemo, useRef, useState } from "react";
import type { Widget, Design } from "./lib/model";
import { CW, CH, EV, label, tappables, pageKey, buildGraph, tidyPos, sizeOf, storeKey, loadSaved, rectOf } from "./flowGraph";
import { W } from "./lib/boards";
import type { Path, FlowLink, NodeKind, GNode, Edge, XY, Note, Saved, Menu, Wire, Ask } from "./flowGraph";
export type { FlowLink } from "./flowGraph";

export default function Flow({ design, thumbs, current, wake, wakeFrom, onWake, onOpen, onPick, onLink, onAddPage, onDuplicatePage, onDeletePage, onAddButton }: {
  design: Design; thumbs: (string | null)[]; current: number; wake?: string; wakeFrom?: string; onWake?: () => void;
  onOpen: (page: number) => void; onPick: (path: Path) => void; onLink: (l: FlowLink) => void; onAddPage: () => void;
  onDuplicatePage: (page: number) => void; onDeletePage: (page: number) => void; onAddButton: (page: number, target: string, text: string) => void;
}) {
  const { nodes, edges } = useMemo(() => buildGraph(design, wake), [design, wake]);
  const [saved, setSaved] = useState<Saved>(() => loadSaved(design));
  const [hover, setHover] = useState<number | null>(null);
  const [menu, setMenu] = useState<Menu>(null);
  const [wire, setWire] = useState<Wire>(null);
  const [ask, setAsk] = useState<Ask>(null);
  const [editNote, setEditNote] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: "pan" | "node" | "note" | "resize"; key: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const pendingAt = useRef<XY | null>(null);   // where the next new page goes (right click > Add page)
  const { view } = saved;

  useEffect(() => { setSaved(loadSaved(design)); }, [design.name]);
  useEffect(() => { const t = setTimeout(() => { try { localStorage.setItem(storeKey(design), JSON.stringify(saved)); } catch { /* full */ } }, 300); return () => clearTimeout(t); }, [saved]);
  // a page that just appeared goes where it was asked for (right click), else its tidy place
  useEffect(() => {
    const at = pendingAt.current;
    if (!at) return;
    const fresh = nodes.find((n) => n.kind === "page" && !saved.pos[n.key]);
    if (fresh) { pendingAt.current = null; setSaved((s) => ({ ...s, pos: { ...s.pos, [fresh.key]: at } })); }
  }, [nodes]);

  const posOf = (n: GNode): XY => saved.pos[n.key] ?? tidyPos(n);
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const toWorld = (cx: number, cy: number): XY => {
    const r = stage.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z };
  };
  const setView = (v: Saved["view"]) => setSaved((s) => ({ ...s, view: { x: v.x, y: v.y, z: Math.min(2.5, Math.max(0.25, v.z)) } }));
  const zoomAt = (factor: number, cx?: number, cy?: number) => {
    const r = stage.current?.getBoundingClientRect();
    if (!r) return;
    const px = (cx ?? r.left + r.width / 2) - r.left, py = (cy ?? r.top + r.height / 2) - r.top;
    const z = Math.min(2.5, Math.max(0.25, view.z * factor));
    setView({ x: px - ((px - view.x) / view.z) * z, y: py - ((py - view.y) / view.z) * z, z });
  };
  const fit = () => {
    const r = stage.current?.getBoundingClientRect();
    if (!r) return;
    const boxes = [...nodes.map((n) => ({ ...posOf(n), ...sizeOf(n) })), ...saved.notes];
    if (!boxes.length) return;
    const x1 = Math.min(...boxes.map((b) => b.x)) - 40, y1 = Math.min(...boxes.map((b) => b.y)) - 60;
    const x2 = Math.max(...boxes.map((b) => b.x + b.w)) + 40, y2 = Math.max(...boxes.map((b) => b.y + b.h)) + 60;
    const z = Math.min(1.4, Math.max(0.25, Math.min(r.width / (x2 - x1), r.height / (y2 - y1))));
    setView({ x: (r.width - (x2 - x1) * z) / 2 - x1 * z, y: (r.height - (y2 - y1) * z) / 2 - y1 * z, z });
  };
  const tidy = () => setSaved((s) => ({ ...s, pos: {} }));
  const addNote = (at: XY) => {
    const id = `n${Date.now().toString(36)}`;
    setSaved((s) => ({ ...s, notes: [...s.notes, { id, x: at.x, y: at.y, w: 220, h: 120, text: "A note: double-click to write." }] }));
    setEditNote(id);
  };
  const setNote = (id: string, patch: Partial<Note>) => setSaved((s) => ({ ...s, notes: s.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));

  // first fit once the stage has a size (only when nothing was saved for this design)
  useEffect(() => { if (!Object.keys(saved.pos).length && view.x === 0 && view.y === 0 && view.z === 1) fit(); }, []);

  // ---- pointer: pan the stage, move pages and notes, draw a wire
  const onDown = (e: React.PointerEvent, kind: "pan" | "node" | "note" | "resize", key = "") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setMenu(null);
    const o = kind === "pan" ? { x: view.x, y: view.y } : kind === "node" ? posOf(byKey.get(key)!) : kind === "note" ? saved.notes.find((n) => n.id === key)! : (() => { const n = saved.notes.find((x) => x.id === key)!; return { x: n.w, y: n.h }; })();
    drag.current = { kind, key, sx: e.clientX, sy: e.clientY, ox: o.x, oy: o.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (wire) { const p = toWorld(e.clientX, e.clientY); setWire({ ...wire, x: p.x, y: p.y }); return; }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    d.moved = true;
    if (d.kind === "pan") setView({ ...view, x: d.ox + dx, y: d.oy + dy });
    else if (d.kind === "node") setSaved((s) => ({ ...s, pos: { ...s.pos, [d.key]: { x: Math.round(d.ox + dx / view.z), y: Math.round(d.oy + dy / view.z) } } }));
    else if (d.kind === "note") setNote(d.key, { x: Math.round(d.ox + dx / view.z), y: Math.round(d.oy + dy / view.z) });
    else setNote(d.key, { w: Math.max(120, Math.round(d.ox + dx / view.z)), h: Math.max(60, Math.round(d.oy + dy / view.z)) });
  };
  const onUp = (e: React.PointerEvent) => {
    if (wire) {   // dropped a wire: on which node?
      const p = toWorld(e.clientX, e.clientY);
      const hit = nodes.find((n) => { const q = posOf(n), s = sizeOf(n); return n.kind !== "wake" && p.x >= q.x - 12 && p.x <= q.x + s.w + 12 && p.y >= q.y - 24 && p.y <= q.y + s.h + 12; });
      const src = byKey.get(wire.from);
      setWire(null);
      if (hit && src?.page !== undefined && hit.key !== wire.from) {
        const to = hit.kind === "settings" ? "settings" : `page:${design.pages[hit.page!].id}`;
        setAsk({ from: src.page, to, toLabel: hit.kind === "settings" ? "Board settings" : design.pages[hit.page!].title || design.pages[hit.page!].id });
      }
      return;
    }
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && d.kind === "node") { const n = byKey.get(d.key); if (n?.page !== undefined) onOpen(n.page); else if (n?.kind === "wake") onWake?.(); }
  };
  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);   // pinch or Ctrl/⌘ + scroll
    else setView({ ...view, x: view.x - e.deltaX, y: view.y - e.deltaY });
  };
  useEffect(() => {   // keep the page from scrolling or zooming while the wheel is over the stage
    const el = stage.current;
    if (!el) return;
    const stop = (ev: WheelEvent) => ev.preventDefault();
    el.addEventListener("wheel", stop, { passive: false });
    return () => el.removeEventListener("wheel", stop);
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("textarea,input,select")) return;
    if (e.key === "+" || e.key === "=") zoomAt(1.2);
    else if (e.key === "-") zoomAt(1 / 1.2);
    else if (e.key === "0") setView({ ...view, z: 1 });
    else if (e.key === "1") fit();
    else if (e.key.toLowerCase() === "n" && !e.shiftKey) { onAddPage(); }
    else if (e.key === "S" && e.shiftKey) addNote(toWorld((stage.current?.getBoundingClientRect().left ?? 0) + 200, (stage.current?.getBoundingClientRect().top ?? 0) + 120));
    else if (e.key.toLowerCase() === "t" && e.shiftKey && e.altKey) tidy();
    else if (e.key === "Escape") { setMenu(null); setWire(null); setAsk(null); }
  };

  // ---- wires: bezier from the source's right dot to the target's left dot
  const pair = new Map<string, number>();
  const wires = edges.map((e, i) => {
    const a = byKey.get(e.from), b = byKey.get(e.to);
    if (!a || !b) return null;
    const pa = posOf(a), pb = posOf(b), sa = sizeOf(a), sb = sizeOf(b);
    const k = `${e.from}>${e.to}`, nth = pair.get(k) ?? 0;
    pair.set(k, nth + 1);
    const off = (nth - 0.5) * 16 + 8;
    // a tap starts on a ring at the real button on the card (like the Paper flow boards), else at the card's edge
    const br = e.kind === "tap" && e.path ? rectOf(design, e.path) : null, k0 = CW / W;
    const ring = br ? { x: pa.x + (br.x + br.w / 2) * k0, y: pa.y + (br.y + br.h / 2) * k0 } : null;
    const x1 = ring ? Math.max(ring.x, pa.x + sa.w) : pa.x + sa.w, y1 = ring ? ring.y : pa.y + sa.h / 2 + off, x2 = pb.x, y2 = pb.y + sb.h / 2 + off;
    const lead = ring && ring.x < x1 ? `M${ring.x},${ring.y} L` : "M";
    const dx = Math.max(70, Math.abs(x2 - x1) / 2), back = x2 < x1 + 20;
    if (back) {   // going back left: a loop under the cards
      const low = Math.max(y1, y2) + 120 + nth * 26;
      return { e, i, ring, d: `${lead}${x1},${y1} C${x1 + 90},${low} ${x2 - 90},${low} ${x2},${y2}`, lx: (x1 + x2) / 2, ly: Math.max(y1, y2) + 92 + nth * 20 };
    }
    // a card in the way (between the two, at the height of the wire)? arc over it, the label at the top
    const blockers = nodes.filter((n) => {
      if (n.key === e.from || n.key === e.to) return false;
      const q = posOf(n), z = sizeOf(n), cx = q.x + z.w / 2;
      if (cx <= x1 || cx >= x2) return false;
      const yAt = y1 + ((y2 - y1) * (cx - x1)) / (x2 - x1);
      return yAt >= q.y - 30 && yAt <= q.y + z.h + 10;
    });
    if (blockers.length) {
      const apex = Math.min(...blockers.map((n) => posOf(n).y), y1, y2) - 46 - nth * 24;
      const top = (8 * apex - y1 - y2) / 6;   // control height that puts the curve's middle at apex
      return { e, i, ring, d: `${lead}${x1},${y1} C${x1 + 60},${top} ${x2 - 60},${top} ${x2},${y2}`, lx: (x1 + x2) / 2, ly: apex };
    }
    return { e, i, ring, d: `${lead}${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`, lx: (x1 + x2) / 2, ly: (y1 + y2) / 2 };
  }).filter(Boolean) as { e: Edge; i: number; d: string; lx: number; ly: number; ring: { x: number; y: number } | null }[];
  const color = (k: Edge["kind"]) => (k === "tap" ? "var(--color-ok)" : k === "wake" ? "var(--color-warn)" : "var(--color-faint)");
  const wireFrom = wire ? byKey.get(wire.from) : null;
  const wirePath = wire && wireFrom ? (() => { const p = posOf(wireFrom), s = sizeOf(wireFrom), x1 = p.x + s.w, y1 = p.y + s.h / 2, dx = Math.max(60, Math.abs(wire.x - x1) / 2); return `M${x1},${y1} C${x1 + dx},${y1} ${wire.x - dx},${wire.y} ${wire.x},${wire.y}`; })() : null;
  const askTaps = ask ? tappables(design, ask.from) : [];

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={stage} tabIndex={0} aria-label="page flow" className="relative min-h-0 flex-1 overflow-hidden bg-ground outline-none"
        style={{ backgroundImage: "radial-gradient(circle, rgb(255 255 255 / 0.09) 1px, transparent 1.2px)", backgroundSize: `${24 * view.z}px ${24 * view.z}px`, backgroundPosition: `${view.x}px ${view.y}px`, cursor: drag.current?.kind === "pan" ? "grabbing" : "default" }}
        onPointerDown={(e) => onDown(e, "pan")} onPointerMove={onMove} onPointerUp={onUp} onWheel={onWheel} onKeyDown={onKey}
        onContextMenu={(e) => { e.preventDefault(); const r = stage.current!.getBoundingClientRect(); setMenu({ x: e.clientX - r.left, y: e.clientY - r.top, at: toWorld(e.clientX, e.clientY) }); }}>
        <div className="absolute left-0 top-0" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`, transformOrigin: "0 0" }}>
          {saved.notes.map((n) => <div key={n.id} className="absolute rounded-md border border-[#b9a54a]/50 bg-[#3a3520]/90 p-2 text-[12.5px] leading-snug text-[#f3e7b0] shadow-[0_6px_18px_-8px_rgb(0_0_0/0.7)]"
            style={{ left: n.x, top: n.y, width: n.w, height: n.h }}
            onPointerDown={(e) => { if (editNote !== n.id) onDown(e, "note", n.id); }} onDoubleClick={(e) => { e.stopPropagation(); setEditNote(n.id); }}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); const r = stage.current!.getBoundingClientRect(); setMenu({ x: e.clientX - r.left, y: e.clientY - r.top, at: toWorld(e.clientX, e.clientY), note: n.id }); }}>
            {editNote === n.id
              ? <textarea autoFocus className="size-full resize-none bg-transparent outline-none" value={n.text} onChange={(e) => setNote(n.id, { text: e.target.value })} onBlur={() => setEditNote(null)} onPointerDown={(e) => e.stopPropagation()} />
              : <div className="size-full overflow-hidden whitespace-pre-wrap">{n.text}</div>}
            <div className="absolute bottom-0 right-0 size-3 cursor-nwse-resize" onPointerDown={(e) => onDown(e, "resize", n.id)} />
          </div>)}
          {nodes.map((n) => {
            const p = posOf(n), s = sizeOf(n);
            const ctx = (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); const r = stage.current!.getBoundingClientRect(); setMenu({ x: e.clientX - r.left, y: e.clientY - r.top, at: toWorld(e.clientX, e.clientY), node: n }); };
            if (n.kind !== "page") return <div key={n.key} onContextMenu={ctx} onPointerDown={(e) => onDown(e, "node", n.key)}
              className={`absolute flex cursor-grab flex-col items-center justify-center rounded-[10px] border bg-panel text-center ${n.kind === "wake" ? "border-warn" : "border-dashed border-line-strong"}`}
              style={{ left: p.x, top: p.y, width: s.w, height: s.h }}>
              <span className="text-[13px] font-semibold text-ink">{n.kind === "wake" ? "Wake word" : "Board settings"}</span>
              <span className="text-[11px] text-faint">{n.kind === "wake" ? (wakeFrom ? `on ${wakeFrom} · click to change` : "click to choose") : "built-in Wi-Fi page"}</span>
              {n.kind === "settings" && <span className="absolute -left-[6px] top-1/2 size-3 -translate-y-1/2 rounded-full border-2 border-line-strong bg-ground" />}
              {n.kind === "wake" && <span className="absolute -right-[6px] top-1/2 size-3 -translate-y-1/2 rounded-full border-2 border-warn bg-ground" />}
            </div>;
            const pg = design.pages[n.page!];
            return <div key={n.key} className="absolute" style={{ left: p.x, top: p.y - 24, width: s.w }} onContextMenu={ctx}>
              <div className="mb-1 truncate text-[12.5px] font-semibold text-ink">{pg.title || pg.id}<span className="font-normal text-faint">{n.page === 0 ? "  · first page" : pg.show_on === "wake" ? "  · wake word" : ""}</span></div>
              <div onPointerDown={(e) => onDown(e, "node", n.key)} title="Click to edit · drag to move"
                className={`relative cursor-grab overflow-hidden rounded-[6px] bg-well ring-offset-0 ${n.page === current ? "ring-2 ring-ok" : "ring-1 ring-line hover:ring-line-strong"}`} style={{ width: CW, height: CH }}>
                {thumbs[n.page!] ? <img src={thumbs[n.page!]!} alt="" draggable={false} className="size-full select-none [image-rendering:pixelated]" />
                  : <div className="flex size-full items-center justify-center text-[11px] text-faint">rendering…</div>}
              </div>
              <span className="absolute -left-[7px] size-3.5 rounded-full border-2 border-line-strong bg-ground" style={{ top: 24 + CH / 2 - 7 }} />
              <span title="Drag to another page to link a button to it" className="absolute -right-[8px] size-4 cursor-crosshair rounded-full border-2 border-ok bg-ground hover:scale-125"
                style={{ top: 24 + CH / 2 - 8 }}
                onPointerDown={(e) => { e.stopPropagation(); if (e.button !== 0) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); const w = toWorld(e.clientX, e.clientY); setWire({ from: n.key, x: w.x, y: w.y }); }} />
            </div>;
          })}
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1}>
            <defs>{(["tap", "wake", "timeout"] as const).map((k) => <marker key={k} id={`ah-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={color(k)} /></marker>)}</defs>
            {wires.map(({ e, i, d }) => <path key={i} d={d} fill="none" stroke={color(e.kind)} strokeWidth={hover === i ? 4.5 : 3} strokeLinecap="round"
              strokeDasharray={e.kind === "timeout" || e.kind === "back" ? "5 4" : undefined} markerEnd={`url(#ah-${e.kind === "back" ? "timeout" : e.kind})`} />)}
            {wires.map(({ e, i, ring }) => ring && <circle key={`r${i}`} cx={ring.x} cy={ring.y} r={hover === i ? 8 : 6.5} fill="#fff" stroke={color(e.kind)} strokeWidth={3} />)}
            {wirePath && <path d={wirePath} fill="none" stroke="var(--color-ok)" strokeWidth={2} strokeDasharray="6 4" />}
          </svg>
          {wires.map(({ e, i, lx, ly }) => <div key={`l${i}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
            onPointerDown={(ev) => ev.stopPropagation()} onClick={() => e.path && onPick(e.path)}
            onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); if (!e.path) return; const r = stage.current!.getBoundingClientRect(); setMenu({ x: ev.clientX - r.left, y: ev.clientY - r.top, at: toWorld(ev.clientX, ev.clientY), edge: e }); }}
            className={`absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border px-2.5 py-[2px] text-[11.5px] ${e.kind === "tap" || e.kind === "wake" ? "font-semibold text-[#0A0B0C]" : "bg-panel text-mute"} ${e.path ? "cursor-pointer" : ""}`}
            style={{ left: lx, top: ly, borderColor: color(e.kind), borderWidth: hover === i ? 2 : 1.5, background: e.kind === "tap" || e.kind === "wake" ? color(e.kind) : undefined }}>{e.label}</div>)}
        </div>

        {/* zoom controls, like n8n */}
        <div className="absolute bottom-3 left-3 flex flex-col gap-1 rounded-lg border border-line bg-panel p-1" onPointerDown={(e) => e.stopPropagation()}>
          {([["Fit view (1)", "M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4", fit],
            ["Zoom in (+)", "M10.5 6v9M6 10.5h9M15.5 15.5 20 20M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z", () => zoomAt(1.2)],
            ["Zoom out (-)", "M6 10.5h9M15.5 15.5 20 20M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z", () => zoomAt(1 / 1.2)],
            ["Tidy up (Shift Alt T)", "M4 6h7M4 12h11M4 18h16", tidy],
            ["Add page (N)", "M12 5v14M5 12h14", onAddPage],
            ["Add sticky note (Shift S)", "M5 4h14v10l-6 6H5zM13 20v-6h6", () => { const r = stage.current?.getBoundingClientRect(); if (r) addNote(toWorld(r.left + r.width / 2 - 110, r.top + 80)); }]] as const).map(([t, d, f]) =>
            <button key={t} title={t} onClick={() => f()} className="grid size-8 place-items-center rounded-md text-mute hover:bg-raise hover:text-ink">
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg></button>)}
          <span className="num border-t border-line pt-1 text-center text-[10.5px] text-faint">{Math.round(view.z * 100)}%</span>
        </div>

        {/* right-click menu */}
        {menu && <div className="absolute z-20 min-w-48 rounded-lg border border-line bg-panel py-1 text-[12.5px] shadow-[0_12px_30px_-10px_rgb(0_0_0/0.8)]"
          style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()}>
          {(() => {
            const item = (text: string, key: string, run: () => void, danger = false) => <button key={text} onClick={() => { setMenu(null); run(); }}
              className={`flex w-full items-center justify-between gap-6 px-3 py-1.5 text-left hover:bg-raise ${danger ? "text-bad" : "text-ink"}`}>{text}<span className="text-[11px] text-faint">{key}</span></button>;
            if (menu.node?.kind === "page") {
              const pi = menu.node.page!;
              return [item("Open", "click", () => onOpen(pi)), item("Duplicate page", "", () => onDuplicatePage(pi)),
                ...(pi > 0 ? [item("Delete page", "", () => onDeletePage(pi), true)] : [])];
            }
            if (menu.edge?.path) { const path = menu.edge.path; return [item("Select the button", "click", () => onPick(path)), item("Remove this link", "", () => onLink({ path, target: "" }), true)]; }
            if (menu.note) { const id = menu.note; return [item("Edit note", "double-click", () => setEditNote(id)), item("Delete note", "", () => setSaved((s) => ({ ...s, notes: s.notes.filter((x) => x.id !== id) })), true)]; }
            return [item("Add page", "N", () => { pendingAt.current = menu.at; onAddPage(); }), item("Add sticky note", "Shift S", () => addNote(menu.at)),
              item("Tidy up", "Shift Alt T", tidy), item("Fit view", "1", fit)];
          })()}
        </div>}

        {/* after a wire is dropped: which button does it? */}
        {ask && <div className="absolute left-1/2 top-4 z-30 w-[min(420px,90%)] -translate-x-1/2 rounded-lg border border-ok/60 bg-panel p-3 text-[12.5px] shadow-[0_16px_40px_-12px_rgb(0_0_0/0.8)]" onPointerDown={(e) => e.stopPropagation()}>
          <div className="mb-2 font-medium text-ink">Which button on {design.pages[ask.from].title || design.pages[ask.from].id} goes to {ask.toLabel}?</div>
          <div className="max-h-56 space-y-1 overflow-y-auto">
            {askTaps.map(([p, w]) => <button key={p.join(".")} onClick={() => { onLink({ path: p, target: ask.to }); setAsk(null); }}
              className="flex w-full items-center justify-between rounded-md border border-line px-2 py-1.5 text-left hover:border-ok/60 hover:bg-raise">
              <span className="truncate text-ink">{label(w)}</span><span className="ml-2 shrink-0 text-[11px] text-faint">{w.on_click ? `now: ${w.on_click}` : "no tap yet"}</span></button>)}
            <button onClick={() => { onAddButton(ask.from, ask.to, ask.toLabel); setAsk(null); }}
              className="flex w-full items-center gap-2 rounded-md border border-dashed border-ok/60 px-2 py-1.5 text-left text-ok hover:bg-raise">+ a new button “{ask.toLabel}” on that page</button>
          </div>
          <div className="mt-2 text-right"><button onClick={() => setAsk(null)} className="text-mute hover:text-ink">Cancel (Esc)</button></div>
        </div>}
      </div>
      <div className="border-t border-line px-3 py-1.5 text-[11.5px] text-faint">
        <span style={{ color: "var(--color-ok)" }}>━</span> tap · <span style={{ color: "var(--color-warn)" }}>━</span> wake word · <span>┅</span> back by itself.
        {" "}Drag the stage to pan, Ctrl/⌘ + scroll to zoom, drag a page to move it, drag its <span className="text-ok">●</span> to another page to link a button. Right click for more.
      </div>
    </div>
  );
}
