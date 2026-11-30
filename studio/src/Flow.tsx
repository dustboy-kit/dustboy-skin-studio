// Flow: the design as a storyboard. Every page is a card (a real render from the engine); every
// way to move between pages is an arrow: a tap (on_click), the wake word (show_on), going back
// after a timeout (timeout_ms), and the board's own settings page (on_click "settings").
import { useMemo, useState } from "react";

type Widget = Record<string, any> & { type?: string; children?: Widget[] };
type Page = Record<string, any> & { id: string; widgets: Widget[] };
type Design = Record<string, any> & { pages: Page[] };
type Path = number[];

export type FlowLink = { path: Path; target: string };   // target: "page:<id>" | "home" | "settings" | ""

type Node = { key: string; kind: "page" | "wake" | "settings"; page?: number; col: number; row: number };
type Edge = { from: string; to: string; label: string; kind: "tap" | "wake" | "timeout" | "back"; path?: Path };

const CW = 192, CH = 144, GX = 96, GY = 64, PAD = 32, TOP = 84;   // TOP: room for arrows that jump over cards   // card = 320x240 at 0.6

function label(w: Widget): string {
  if (w.id) return w.id;
  const t = (ws?: Widget[]): string | null => {
    for (const c of ws ?? []) { if (c.type === "text" && c.text && !/^[\u{F0000}-\u{FFFFF}]/u.test(c.text)) return c.text; const r = t(c.children); if (r) return r; }
    return null;
  };
  return t(w.children) ?? w.type ?? "box";
}

/** every tappable widget in a page, depth-first: [path, widget] */
function tappables(d: Design, pi: number): [Path, Widget][] {
  const out: [Path, Widget][] = [];
  const walk = (ws: Widget[] | undefined, base: Path) => (ws ?? []).forEach((w, i) => {
    const p = [...base, i];
    if ((w.type ?? "box") === "box") out.push([p, w]);
    walk(w.children, p);
  });
  walk(d.pages[pi].widgets, [pi]);
  return out;
}

export function buildGraph(d: Design) {
  const edges: Edge[] = [];
  const idx = new Map(d.pages.map((p, i) => [p.id, i]));
  const pk = (i: number) => `p${i}`;
  let hasSettings = false;
  d.pages.forEach((p, pi) => {
    for (const [path, w] of tappables(d, pi)) {
      const a = w.on_click as string | undefined;
      if (!a) continue;
      if (a === "settings") { hasSettings = true; edges.push({ from: pk(pi), to: "settings", label: `tap ${label(w)}`, kind: "tap", path }); }
      else if (a === "home") edges.push({ from: pk(pi), to: pk(0), label: `tap ${label(w)}`, kind: "tap", path });
      else if (a.startsWith("page:") && idx.has(a.slice(5))) edges.push({ from: pk(pi), to: pk(idx.get(a.slice(5))!), label: `tap ${label(w)}`, kind: "tap", path });
    }
    if (pi > 0 && p.show_on === "wake") edges.push({ from: "wake", to: pk(pi), label: "“Dust Boy”", kind: "wake" });
    if (pi > 0 && p.timeout_ms > 0) edges.push({ from: pk(pi), to: pk(0), label: `after ${+(p.timeout_ms / 1000).toFixed(1)} s`, kind: "timeout" });
    else if (pi > 0) edges.push({ from: pk(pi), to: pk(0), label: "45 s idle", kind: "timeout" });
  });
  if (hasSettings) edges.push({ from: "settings", to: pk(0), label: "back", kind: "back" });
  const hasWake = edges.some((e) => e.kind === "wake");

  // columns: distance from the first page over forward edges; wake on the far left, settings on the right
  const depth = new Map<string, number>([[pk(0), 0]]);
  for (let round = 0; round < d.pages.length; round++)
    for (const e of edges) if (e.kind === "tap" && e.to !== "settings" && depth.has(e.from) && !depth.has(e.to)) depth.set(e.to, depth.get(e.from)! + 1);
  const off = hasWake ? 1 : 0;
  const nodes: Node[] = [];
  const rows = new Map<number, number>();
  const place = (key: string, kind: Node["kind"], col: number, page?: number) => { const r = rows.get(col) ?? 0; rows.set(col, r + 1); nodes.push({ key, kind, page, col, row: r }); };
  if (hasWake) place("wake", "wake", 0);
  d.pages.forEach((_, i) => place(pk(i), "page", off + (depth.get(pk(i)) ?? 1), i));
  if (hasSettings) place("settings", "settings", Math.max(...nodes.map((n) => n.col)) + 1);
  return { nodes, edges };
}

export default function Flow({ design, thumbs, current, onOpen, onPick, onLink, onAddPage }: {
  design: Design; thumbs: (string | null)[]; current: number;
  onOpen: (page: number) => void; onPick: (path: Path) => void; onLink: (l: FlowLink) => void; onAddPage: () => void;
}) {
  const { nodes, edges } = useMemo(() => buildGraph(design), [design]);
  const [hover, setHover] = useState<number | null>(null);
  const [from, setFrom] = useState(0);
  const [widget, setWidget] = useState("");
  const [to, setTo] = useState("");

  const pos = (n: Node) => ({ x: PAD + n.col * (CW + GX), y: TOP + 22 + n.row * (CH + GY + 22) });
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const size = (n: Node) => (n.kind === "page" ? { w: CW, h: CH } : { w: 132, h: 64 });
  const width = PAD * 2 + (Math.max(0, ...nodes.map((n) => n.col)) + 1) * (CW + GX) - GX;
  const height = TOP + PAD + 22 + (Math.max(0, ...nodes.map((n) => n.row)) + 1) * (CH + GY + 22) + 40;

  // arrows: forward = right edge to left edge; backward/same column = loop under the cards
  const pair = new Map<string, number>();
  const arrows = edges.map((e, i) => {
    const a = byKey.get(e.from), b = byKey.get(e.to);
    if (!a || !b) return null;
    const pa = pos(a), pb = pos(b), sa = size(a), sb = size(b);
    const k = `${e.from}>${e.to}`, nth = pair.get(k) ?? 0; pair.set(k, nth + 1);
    const lift = nth * 18;
    let d: string, lx: number, ly: number;
    if (b.col > a.col + 1) {   // jumps over a column: arc above the cards
      const x1 = pa.x + sa.w / 2, y1 = pa.y - (a.kind === "page" ? 24 : 0), x2 = pb.x + sb.w / 2 - 12 + lift, y2 = pb.y - (b.kind === "page" ? 24 : 0);
      const top = TOP - 52 + lift;
      d = `M${x1},${y1} C${x1},${top} ${x2},${top} ${x2},${y2 - 2}`; lx = (x1 + x2) / 2; ly = top + 16;
    } else if (b.col > a.col) {
      const x1 = pa.x + sa.w, y1 = pa.y + sa.h / 2 - 10 + lift, x2 = pb.x, y2 = pb.y + sb.h / 2 - 10 + lift;
      const mx = (x1 + x2) / 2;
      d = `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2 - 2},${y2}`; lx = mx; ly = (y1 + y2) / 2 - 6;
    } else {
      const x1 = pa.x + sa.w / 2 + 14, y1 = pa.y + sa.h, x2 = pb.x + sb.w / 2 - 14, y2 = pb.y + sb.h;
      const low = Math.max(y1, y2) + 34 + lift;
      d = `M${x1},${y1} C${x1},${low} ${x2},${low} ${x2},${y2 + 2}`; lx = (x1 + x2) / 2; ly = low - 4;
    }
    return { e, i, d, lx, ly };
  }).filter(Boolean) as { e: Edge; i: number; d: string; lx: number; ly: number }[];

  const color = (k: Edge["kind"]) => (k === "tap" ? "var(--color-ok)" : k === "wake" ? "var(--color-warn)" : "var(--color-faint)");
  const field = "h-7 rounded-md border border-line bg-well px-2 text-[12.5px] text-ink outline-none focus:border-ok";
  const fromTaps = design.pages[from] ? tappables(design, from) : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-[12.5px]">
        <span className="text-mute">Link</span>
        <select className={field} value={from} onChange={(e) => { setFrom(+e.target.value); setWidget(""); }} aria-label="from page">
          {design.pages.map((p, i) => <option key={i} value={i}>{p.title || p.id}</option>)}
        </select>
        <span className="text-faint">tap</span>
        <select className={`${field} max-w-48`} value={widget} onChange={(e) => setWidget(e.target.value)} aria-label="widget">
          <option value="">choose a box…</option>
          {fromTaps.map(([p, w]) => <option key={p.join(".")} value={p.join(".")}>{label(w)}{w.on_click ? `  (now: ${w.on_click})` : ""}</option>)}
        </select>
        <span className="text-faint">goes to</span>
        <select className={field} value={to} onChange={(e) => setTo(e.target.value)} aria-label="target">
          <option value="">nothing (remove link)</option>
          {design.pages.map((p) => <option key={p.id} value={`page:${p.id}`}>{p.title || p.id}</option>)}
          <option value="home">first page</option>
          <option value="settings">board settings (built-in)</option>
        </select>
        <button disabled={!widget} onClick={() => onLink({ path: widget.split(".").map(Number), target: to })}
          className="h-7 rounded-md border border-line bg-raise px-2.5 hover:border-line-strong disabled:opacity-40">Set link</button>
        <button onClick={onAddPage} className="ml-auto h-7 rounded-md border border-line px-2.5 text-mute hover:text-ink">+ Page</button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-ground">
        <svg width={width} height={height} className="block" role="img" aria-label="page flow">
          <defs>
            {(["tap", "wake", "timeout"] as const).map((k) => <marker key={k} id={`ah-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill={color(k)} /></marker>)}
          </defs>
          {arrows.map(({ e, i, d }) => <path key={i} d={d} fill="none" stroke={color(e.kind)} strokeWidth={hover === i ? 2.5 : 1.5}
            strokeDasharray={e.kind === "timeout" || e.kind === "back" ? "5 4" : undefined} markerEnd={`url(#ah-${e.kind === "back" ? "timeout" : e.kind})`} />)}
          {nodes.map((n) => {
            const p = pos(n), s = size(n);
            if (n.kind !== "page") return <g key={n.key}>
              <rect x={p.x} y={p.y + (CH - s.h) / 2 - (CH - s.h) / 2} width={s.w} height={s.h} rx={10} fill="var(--color-panel)" stroke={n.kind === "wake" ? "var(--color-warn)" : "var(--color-line-strong)"} strokeDasharray={n.kind === "settings" ? "4 3" : undefined} />
              <text x={p.x + s.w / 2} y={p.y + 27} textAnchor="middle" fontSize="13" fontWeight="600" fill="var(--color-ink)">{n.kind === "wake" ? "Wake word" : "Board settings"}</text>
              <text x={p.x + s.w / 2} y={p.y + 46} textAnchor="middle" fontSize="11" fill="var(--color-faint)">{n.kind === "wake" ? "voice event" : "built-in Wi-Fi page"}</text>
            </g>;
            const pg = design.pages[n.page!];
            return <g key={n.key} className="cursor-pointer" onClick={() => onOpen(n.page!)}>
              <text x={p.x} y={p.y - 8} fontSize="12.5" fontWeight="600" fill="var(--color-ink)">{pg.title || pg.id}
                <tspan fill="var(--color-faint)" fontWeight="400">{n.page === 0 ? "  · first page" : ""}</tspan></text>
              <rect x={p.x - 3} y={p.y - 3} width={CW + 6} height={CH + 6} rx={8} fill="var(--color-well)" stroke={n.page === current ? "var(--color-ok)" : "var(--color-line)"} strokeWidth={n.page === current ? 2 : 1} />
              {thumbs[n.page!] ? <image href={thumbs[n.page!]!} x={p.x} y={p.y} width={CW} height={CH} style={{ imageRendering: "pixelated" }} />
                : <text x={p.x + CW / 2} y={p.y + CH / 2} textAnchor="middle" fontSize="11" fill="var(--color-faint)">rendering…</text>}
            </g>;
          })}
          {arrows.map(({ e, i, lx, ly }) => <g key={`l${i}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
            onClick={() => e.path && onPick(e.path)} className={e.path ? "cursor-pointer" : ""}>
            <rect x={lx - e.label.length * 3.4 - 7} y={ly - 13} width={e.label.length * 6.8 + 14} height={19} rx={9.5} fill="var(--color-panel)" stroke={color(e.kind)} strokeWidth={hover === i ? 1.5 : 1} />
            <text x={lx} y={ly + 0.5} textAnchor="middle" fontSize="11" fill="var(--color-ink)">{e.label}</text>
          </g>)}
        </svg>
      </div>
      <div className="border-t border-line px-3 py-1.5 text-[11.5px] text-faint">
        <span style={{ color: "var(--color-ok)" }}>━</span> tap · <span style={{ color: "var(--color-warn)" }}>━</span> wake word · <span>┅</span> back by itself.
        Click a page to edit it, click a tap label to select that box.
      </div>
    </div>
  );
}
