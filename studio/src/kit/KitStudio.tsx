// Kit mode: design the DustBoy Kit's 128x32 one-colour OLED. Output = a packages/oled.yaml for
// dustboy-kit/esp32c3-pm25-monitor. The preview runs the generated lambda itself (run.ts).
import { Footer } from "../Version";
import { useEffect, useMemo, useRef, useState } from "react";
import { BoardSwitch, GalleryButton, ResetButton, START } from "../BoardSwitch";
import { KIT_H, KIT_W, SRC_LABEL, WHEN_LABEL, makeWidget, pageMs, type Align, type KitDesign, type KitType, type KitWidget, type Src, type When } from "./model";
import { KIT_TEMPLATES, starterKit } from "./templates";
import { segGeom, glyphProblems, kitLambda, kitPackageYaml, pageStarts } from "./codegen";
import { ENGINE_SELFTEST, FONTS, GLYPHS, OLED, compile, renderKit, type KitState } from "./run";
import { KIT_ACTIONS, type KitPort } from "./kitActions";
import Timeline, { paint, stateFor } from "./Timeline";
import SpriteEditor from "./SpriteEditor";
import { hasBluetooth, kitWasm, sendToKit } from "./kitWasm";
import { usePeerLink } from "../usePeerLink";
import PairPanel from "../PairPanel";
import type { Port } from "../lib/aiActions";

const SCALE = 6;
const STORE = "dustboy.kit.design";
const field = "h-7 w-full rounded-md border border-line bg-well px-2 text-ink placeholder:text-faint hover:border-line-strong focus:border-ok focus:outline-none";
const ALIGNS: Align[] = ["TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "CENTER_LEFT", "CENTER", "CENTER_RIGHT"];
const ADD: { t: KitType; label: string }[] = [
  { t: "text", label: "Text" }, { t: "value", label: "Number" }, { t: "big", label: "Big number" }, { t: "bigclock", label: "Big clock" },
  { t: "bar", label: "Bar" }, { t: "rect", label: "Box" }, { t: "line", label: "Line" }, { t: "circle", label: "Circle" },
  { t: "clock", label: "Clock" }, { t: "wifi", label: "Wi-Fi icon" }, { t: "mqtt", label: "Online dot" }, { t: "status", label: "Top bar" },
  { t: "sprite", label: "Sprite" },
];
const TYPE_LABEL = Object.fromEntries(ADD.map((a) => [a.t, a.label])) as Record<KitType, string>;
const PRESETS: { label: string; s: Partial<KitState> }[] = [
  { label: "Good", s: { pm1: 6, pm25: 12, pm10: 18, phase: "running", wifi: true } },
  { label: "Fair", s: { pm1: 21, pm25: 38, pm10: 55, phase: "running", wifi: true } },
  { label: "Bad", s: { pm1: 60, pm25: 112, pm10: 157, phase: "running", wifi: true } },
  { label: "Wi-Fi off", s: { wifi: false, wifiDownS: 42, phase: "running" } },
  { label: "Boot splash", s: { phase: "splash" } },
  { label: "Checking sensor", s: { phase: "warmup" } },
  { label: "Sensor error", s: { phase: "error" } },
];

function load(): KitDesign {
  const t = KIT_TEMPLATES.find((x) => x.id === START);
  if (t) return t.make();
  try {
    const d = JSON.parse(localStorage.getItem(STORE) || "null");
    if (d?.kind === "dustboy-kit-oled" && Array.isArray(d.pages)) return d;
  } catch { /* fall through */ }
  return starterKit();
}

// Widget box on the canvas (for selection and dragging), in OLED pixels.
function bounds(w: KitWidget): { x: number; y: number; w: number; h: number } | null {
  const ta = (a: Align) => OLED.TA[a];
  switch (w.type) {
    case "text": case "value": case "clock": {
      const f = FONTS[`font_${w.font}` as keyof typeof FONTS];
      const s = w.type === "text" ? w.text.replace(/\{(pm1|pm25|pm10)\}/g, "88").replace("{device}", "DBK-001")
        : w.type === "value" ? "88" : "12:34";
      const b = OLED.getTextBounds(w.x, w.y, s || " ", f, ta(w.align));
      return { x: b.x1, y: b.y1, w: Math.max(2, b.width), h: Math.max(2, b.height) };
    }
    case "big": { const g = segGeom(w.h); return { x: w.x - 3 * g.dw - 2 * g.gap, y: w.y, w: 3 * g.dw + 2 * g.gap, h: g.h }; }
    case "bigclock": { const g = segGeom(w.h); return { x: w.x, y: w.y, w: 4 * (g.dw + g.gap) + Math.max(2, g.th) + 2 * g.gap, h: g.h }; }
    case "bar": case "rect": return { x: w.x, y: w.y, w: w.w, h: w.h };
    case "line": return { x: Math.min(w.x, w.x2), y: Math.min(w.y, w.y2), w: Math.abs(w.x2 - w.x) + 1, h: Math.abs(w.y2 - w.y) + 1 };
    case "circle": return { x: w.x - w.r, y: w.y - w.r, w: 2 * w.r + 1, h: 2 * w.r + 1 };
    case "wifi": return { x: w.x, y: w.y, w: 10, h: 10 };
    case "mqtt": return { x: w.x - 3, y: w.y - 3, w: 7, h: 7 };
    case "status": return { x: 0, y: 0, w: 128, h: 12 };
    case "sprite": return { x: w.x, y: w.y, w: w.w, h: w.h };
  }
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="grid grid-cols-[76px_1fr] items-center gap-2"><span className="truncate text-mute">{label}</span>{children}</label>;
}
function N({ v, on, min, max }: { v: number; on: (n: number) => void; min?: number; max?: number }) {
  return <input className={`${field} num`} type="number" min={min} max={max} value={v} onChange={(e) => on(Math.round(+e.target.value || 0))} />;
}
function Sel<T extends string>({ v, on, opts }: { v: T; on: (x: T) => void; opts: [T, string][] }) {
  return <select className={field} value={v} onChange={(e) => on(e.target.value as T)}>{opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
}
function Btn({ children, onClick, primary, title, disabled }: { children: React.ReactNode; onClick?: (e?: React.MouseEvent) => void; primary?: boolean; title?: string; disabled?: boolean }) {
  return <button title={title} disabled={disabled} onClick={onClick} className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 transition-colors disabled:opacity-40 ${primary ? "border-transparent bg-ok font-medium text-well hover:brightness-110" : "border-line bg-raise text-ink hover:border-line-strong"}`}>{children}</button>;
}
function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return <section className="border-b border-line px-3 py-3"><div className="mb-2 flex items-center justify-between"><h2 className="text-[12px] font-medium text-mute">{title}</h2>{right}</div><div className="space-y-2">{children}</div></section>;
}
function save(name: string, text: string | Uint8Array, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text as BlobPart], { type }));
  a.download = name;
  a.click();
}

export default function KitStudio() {
  const [theme] = useState(() => localStorage.getItem("nc28.theme") || "graphite");
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const [design, setDesign] = useState<KitDesign>(load);
  // the screen as it was picked (Gallery, "Start from…", a file): Reset goes back to it
  const [base, setBaseRaw] = useState<{ json: string; name: string }>(() => {
    const fromGallery = KIT_TEMPLATES.find((x) => x.id === START);
    if (!fromGallery) try { const b = JSON.parse(localStorage.getItem("dustboy.kit.base") || "null"); if (b && typeof b.json === "string") return b; } catch { /* none */ }
    return { json: JSON.stringify(design), name: fromGallery?.label ?? design.name };
  });
  const setBase = (d: KitDesign, name: string) => setBaseRaw({ json: JSON.stringify(d), name });
  useEffect(() => { try { localStorage.setItem("dustboy.kit.base", JSON.stringify(base)); } catch { /* full */ } }, [base]);
  const [pi, setPiRaw] = useState(0);
  const [playMs, setPlayMs] = useState<number | null>(null);
  const [bt, setBt] = useState("");
  // picking a page that its "show when" leaves out right now: pretend the values that show it
  const setPi = (i: number) => { setPiRaw(i); setPlayMs(null); setSt((s) => stateFor(now.current.design.pages[i]?.when, s)); };
  const [sel, setSel] = useState<number | null>(null);
  const [st, setSt] = useState<KitState>({ pm1: 6, pm25: 12, pm10: 18, wifi: true, mqtt: true, hh: 9, mm: 41, device: "DBK-001", phase: "running", wifiDownS: 42 });
  const [tab, setTab] = useState<"yaml" | "lambda">("yaml");
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ i: number; sx: number; sy: number; w: KitWidget } | null>(null);

  useEffect(() => { localStorage.setItem(STORE, JSON.stringify(design)); }, [design]);
  const page = design.pages[Math.min(pi, design.pages.length - 1)];
  const lambda = useMemo(() => kitLambda(design), [design]);
  const yaml = useMemo(() => kitPackageYaml(design), [design]);
  const problems = useMemo(() => glyphProblems(design, GLYPHS), [design]);
  const run = useMemo(() => { try { return { fn: compile(lambda, st.device), err: "" }; } catch (e) { return { fn: null, err: String(e) }; } }, [lambda, st.device]);

  // draw: the page being edited, or the running cycle while the Timeline plays
  useEffect(() => {
    if (!run.fn) return;
    const { starts, total } = pageStarts(design, st);
    try { paint(canvas.current, playMs != null ? renderKit(run.fn, st, 0, total, playMs) : renderKit(run.fn, st, starts[pi] ?? 0, total)); } catch { /* shown in the header */ }
  }, [run, st, design, pi, playMs]);

  const send = async (what: "design" | "CLEAR") => {
    try { setBt("pick your Kit…"); setBt(await sendToKit(what === "CLEAR" ? "CLEAR" : kitWasm(design), "dbk", setBt)); }
    catch (e) { setBt(`not sent: ${(e as Error).message}`); }
  };

  // the AI link: the same room and code as the other views; the agent works on this view's own state
  const now = useRef({ design, pi, st, yaml, problems, err: run.err }); now.current = { design, pi, st, yaml, problems, err: run.err };
  const port = useMemo<KitPort>(() => ({
    design: () => now.current.design, setDesign: (d, name) => { setDesign(d); if (name) setBase(d, name); setSel(null); },
    page: () => Math.min(now.current.pi, now.current.design.pages.length - 1), setPage: (i) => { setPi(i); setSel(null); },
    state: () => now.current.st, setState: (p) => setSt((s) => ({ ...s, ...p })),
    shot: () => {
      const c = canvas.current; if (!c) return null;
      const k = 4, o = document.createElement("canvas"); o.width = KIT_W * k; o.height = KIT_H * k;
      const x = o.getContext("2d")!; x.imageSmoothingEnabled = false; x.drawImage(c, 0, 0, o.width, o.height);
      return o.toDataURL("image/png");
    },
    yaml: () => now.current.yaml, problems: () => now.current.problems, error: () => now.current.err,
  }), []);   // eslint-disable-line react-hooks/exhaustive-deps
  const link = usePeerLink(port as unknown as Port, () => {}, KIT_ACTIONS as never, "dustboy-kit-studio");
  const [pairOpen, setPairOpen] = useState(false);
  useEffect(() => { if (link.agent) setPairOpen(false); }, [link.agent]);

  const edit = (fn: (d: KitDesign) => void) => setDesign((d) => { const n = structuredClone(d); fn(n); return n; });
  const setW = (i: number, patch: Partial<KitWidget>) => edit((d) => { Object.assign(d.pages[pi].widgets[i], patch); });
  const w = sel != null ? page.widgets[sel] : null;

  const at = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: Math.floor((e.clientX - r.left) / SCALE), y: Math.floor((e.clientY - r.top) / SCALE) };
  };
  const onDown = (e: React.PointerEvent) => {
    const p = at(e);
    let hit: number | null = null;
    page.widgets.forEach((wd, i) => { const b = bounds(wd); if (b && p.x >= b.x && p.x < b.x + b.w && p.y >= b.y && p.y < b.y + b.h && wd.type !== "status") hit = i; });
    setSel(hit);
    if (hit != null) { drag.current = { i: hit, sx: p.x, sy: p.y, w: structuredClone(page.widgets[hit]) }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }
  };
  const onMove = (e: React.PointerEvent) => {
    const g = drag.current; if (!g) return;
    const p = at(e), dx = p.x - g.sx, dy = p.y - g.sy;
    const o = g.w as KitWidget & { x?: number; y?: number; x2?: number; y2?: number };
    if (o.x === undefined) return;
    const patch: Record<string, number> = { x: o.x + dx, y: (o.y ?? 0) + dy };
    if (o.x2 !== undefined) { patch.x2 = o.x2 + dx; patch.y2 = (o.y2 ?? 0) + dy; }
    setW(g.i, patch as Partial<KitWidget>);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (sel == null || !w || !("x" in w)) return;
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (k) {
      e.preventDefault();
      const o = w as KitWidget & { x: number; y: number; x2?: number; y2?: number };
      const patch: Record<string, number> = { x: o.x + k[0], y: o.y + k[1] };
      if (o.x2 !== undefined) { patch.x2 = o.x2 + k[0]; patch.y2 = (o.y2 ?? 0) + k[1]; }
      setW(sel, patch as Partial<KitWidget>);
    }
    if (e.key === "Delete" || e.key === "Backspace") { edit((d) => { d.pages[pi].widgets.splice(sel, 1); }); setSel(null); }
  };

  const selBox = w ? bounds(w) : null;
  const openFile = async (f: File) => {
    try {
      const d = JSON.parse(await f.text());
      if (d?.kind !== "dustboy-kit-oled") throw new Error("not a Kit design");
      setDesign(d); setBase(d, d.name || "your file"); setPi(0); setSel(null);
    } catch (e) { alert(`Could not open ${f.name}: ${e}`); }
  };

  return (
    <div className="grid h-full grid-rows-[48px_1fr_22px]">
      <PairPanel open={pairOpen} onClose={() => setPairOpen(false)} link={link} />
      <header className="flex items-center gap-3 border-b border-line bg-panel px-3">
        <GalleryButton />
        <ResetButton dirty={JSON.stringify(design) !== base.json} name={base.name}
          onReset={() => { setDesign(JSON.parse(base.json)); setPi(0); setSel(null); }} />
        <a href="?view=gallery" title="Home: the Gallery (your work in the Studio is saved)" className="whitespace-nowrap rounded text-[15px] font-semibold tracking-tight hover:text-ok">DustBoy Skin Studio</a>
        <BoardSwitch board="kit" />
        <input aria-label="design name" className={`${field} !w-44`} value={design.name} onChange={(e) => edit((d) => { d.name = e.target.value.replace(/[^\w .-]/g, ""); })} />
        <span className={`truncate text-[12px] ${run.err || problems.length ? "text-warn" : "text-ok"}`}>
          {run.err ? `code error: ${run.err}` : problems.length ? `${problems.length} glyph warning${problems.length > 1 ? "s" : ""}` : `preview = firmware code · engine ${ENGINE_SELFTEST.pass}/${ENGINE_SELFTEST.total}`}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Btn onClick={() => setPairOpen(true)} title="Let an AI agent (Claude Code, Codex, any MCP client) work on this screen while you watch">{link.code ? `AI · ${link.agents.length} paired` : "Pair AI"}</Btn>
          <label className="inline-flex h-7 cursor-pointer items-center rounded-md border border-line bg-raise px-2.5 hover:border-line-strong">Open
            <input type="file" className="hidden" accept=".json" onChange={(e) => { const f = e.target.files?.[0]; if (f) openFile(f); e.target.value = ""; }} />
          </label>
          <select aria-label="start from a design" title="Start from a ready-made screen" className="h-7 rounded-md border border-line bg-raise px-2 text-ink hover:border-line-strong" value="" onChange={(e) => { const t = KIT_TEMPLATES.find((x) => x.id === e.target.value); e.target.value = ""; if (t && confirm(`Start from "${t.label}"? Your current design is replaced.`)) { const d = t.make(); setDesign(d); setBase(d, t.label); setPi(0); setSel(null); } }}>
            <option value="">Start from…</option>
            {KIT_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <Btn onClick={() => save(`${design.name || "kit"}.kit.json`, JSON.stringify(design, null, 1), "application/json")}>Save design</Btn>
          {bt && <span className="max-w-64 truncate text-[12px] text-mute" title={bt}>{bt}</span>}
          <Btn disabled={!!run.err} title="The design as a .kit.wasm: a Kit with the screen engine takes it over Bluetooth or Wi-Fi (POST /kit), no flashing" onClick={() => save(`${design.name || "kit"}.kit.wasm`, kitWasm(design), "application/wasm")}>.kit.wasm</Btn>
          {hasBluetooth() && <Btn primary disabled={!!run.err} title="Send this screen to a Kit over Bluetooth (Kit firmware with the screen engine). Shift-click: back to the Kit's built-in screen" onClick={(e) => send(e?.shiftKey ? "CLEAR" : "design")}>Send to Kit</Btn>}
          <Btn disabled={!!run.err} title="packages/oled.yaml for dustboy-kit/esp32c3-pm25-monitor" onClick={() => save("oled.yaml", yaml, "text/yaml")}>Download oled.yaml</Btn>
        </div>
      </header>

      <div className="grid min-h-0 grid-cols-[232px_minmax(0,1fr)_300px]">
        <aside className="min-h-0 overflow-y-auto border-r border-line bg-panel">
          <Section title="Pages" right={<button className="text-mute hover:text-ink" title="add a page" onClick={() => { edit((d) => { d.pages.push({ id: `p${Date.now().toString(36)}`, title: `Page ${d.pages.length + 1}`, seconds: 5, widgets: [makeWidget("status")] }); }); setPi(design.pages.length); setSel(null); }}>+ Page</button>}>
            {design.pages.map((p, i) => (
              <button key={p.id} onClick={() => { setPi(i); setSel(null); }} className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left ${i === pi ? "bg-raise text-ink" : "text-mute hover:bg-raise/60"}`}>
                <span className="truncate">{p.title || `Page ${i + 1}`}</span><span className="num text-faint">{p.when && p.when !== "always" ? "◐ " : ""}{(pageMs(p) / 1000).toFixed(1)}s</span>
              </button>
            ))}
            <p className="text-[11px] text-faint">The Kit has no touch screen: pages take turns, each for its time (the strip under the screen).</p>
          </Section>
          <Section title="On this page">
            {page.widgets.map((wd, i) => (
              <button key={wd.id} onClick={() => setSel(i)} className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left ${i === sel ? "bg-raise text-ink" : "text-mute hover:bg-raise/60"}`}>
                <span className="truncate">{TYPE_LABEL[wd.type]}{wd.type === "text" ? ` "${wd.text}"` : "src" in wd ? ` ${SRC_LABEL[wd.src]}` : ""}</span>
                {wd.when !== "always" && <span className="text-[11px] text-faint">{WHEN_LABEL[wd.when]}</span>}
              </button>
            ))}
          </Section>
          <Section title="Add">
            <div className="flex flex-wrap gap-1.5">
              {ADD.map((a) => <button key={a.t} className="rounded-md border border-line bg-raise px-2 py-0.5 text-[12px] hover:border-line-strong" onClick={() => { edit((d) => { d.pages[pi].widgets.push(makeWidget(a.t)); }); setSel(page.widgets.length); }}>{a.label}</button>)}
            </div>
          </Section>
        </aside>

        <main className="grid min-h-0 grid-rows-[1fr_auto_auto_180px] bg-ground">
          <div className="grid place-items-center p-6">
            <div>
              <div className="rounded-lg bg-black p-3 shadow-lg ring-1 ring-line">
                <div tabIndex={0} onKeyDown={onKey} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => { drag.current = null; }}
                  className="relative cursor-crosshair outline-none" style={{ width: KIT_W * SCALE, height: KIT_H * SCALE }}>
                  <canvas ref={canvas} width={KIT_W} height={KIT_H} style={{ width: KIT_W * SCALE, height: KIT_H * SCALE, imageRendering: "pixelated" }} />
                  {selBox && <div className="pointer-events-none absolute border border-dashed border-ok" style={{ left: selBox.x * SCALE - 1, top: selBox.y * SCALE - 1, width: selBox.w * SCALE + 2, height: selBox.h * SCALE + 2 }} />}
                </div>
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-faint"><span>128 × 32 · SSD1306 · 1 bit</span><span>{page.title}</span></div>
            </div>
          </div>
          <div className="flex flex-wrap justify-center gap-1.5 px-4 pb-3">
            {PRESETS.map((p) => <button key={p.label} onClick={() => setSt((s) => ({ ...s, ...p.s }))} className="rounded-full border border-line bg-panel px-3 py-1 text-[12px] hover:border-line-strong">{p.label}</button>)}
          </div>
          <Timeline design={design} st={st} run={run.fn} pi={pi} onPick={(i) => { setPi(i); setSel(null); }} playMs={playMs} setPlayMs={setPlayMs} />
          <div className="min-h-0 border-t border-line bg-panel">
            <div className="flex items-center gap-3 border-b border-line px-3 py-1.5 text-[12px]">
              <button className={tab === "yaml" ? "text-ink" : "text-mute"} onClick={() => setTab("yaml")}>oled.yaml</button>
              <button className={tab === "lambda" ? "text-ink" : "text-mute"} onClick={() => setTab("lambda")}>display lambda (C++)</button>
              <span className="text-faint">Save it over <code>packages/oled.yaml</code> in esp32c3-pm25-monitor, then <code>esphome run dbk.yaml</code>.</span>
              <button className="ml-auto text-mute hover:text-ink" onClick={() => navigator.clipboard.writeText(tab === "yaml" ? yaml : lambda)}>Copy</button>
            </div>
            <pre className="h-[calc(100%-31px)] overflow-auto p-3 font-mono text-[11px] leading-snug text-mute">{problems.map((p) => `⚠ ${p}\n`).join("")}{tab === "yaml" ? yaml : lambda}</pre>
          </div>
        </main>

        <aside className="min-h-0 overflow-y-auto border-l border-line bg-panel">
          <Section title={`Page · ${page.title}`}>
            <Row label="title"><input className={field} value={page.title} onChange={(e) => edit((d) => { d.pages[pi].title = e.target.value; })} /></Row>
            <Row label="seconds"><input className={`${field} num`} type="number" step={0.1} min={0.1} max={600} value={pageMs(page) / 1000}
              onChange={(e) => edit((d) => { const ms = Math.max(100, Math.min(600000, Math.round((+e.target.value || 0) * 10) * 100)); d.pages[pi].ms = ms; d.pages[pi].seconds = Math.max(1, Math.round(ms / 1000)); })} /></Row>
            <Row label="show when"><Sel<When> v={page.when ?? "always"} on={(v) => { edit((d) => { d.pages[pi].when = v; }); setSt((s) => stateFor(v, s)); }} opts={Object.entries(WHEN_LABEL) as [When, string][]} /></Row>
            <p className="text-[11px] text-faint">0.1 s steps: a page can be one frame of an animation. "show when" makes a page play only for that air or Wi-Fi.</p>
            {design.pages.length > 1 && <Btn onClick={() => { edit((d) => { d.pages.splice(pi, 1); }); setPi(0); setSel(null); }}>Delete page</Btn>}
          </Section>
          {w && sel != null && (
            <Section title={TYPE_LABEL[w.type]} right={<button className="text-mute hover:text-bad" onClick={() => { edit((d) => { d.pages[pi].widgets.splice(sel, 1); }); setSel(null); }}>Delete</button>}>
              <Row label="show when"><Sel<When> v={w.when} on={(v) => setW(sel, { when: v })} opts={Object.entries(WHEN_LABEL) as [When, string][]} /></Row>
              {"x" in w && <div className="grid grid-cols-2 gap-2"><Row label="x"><N v={w.x} on={(v) => setW(sel, { x: v } as Partial<KitWidget>)} /></Row><Row label="y"><N v={w.y} on={(v) => setW(sel, { y: v } as Partial<KitWidget>)} /></Row></div>}
              {w.type === "text" && <>
                <Row label="text"><input className={field} value={w.text} onChange={(e) => setW(sel, { text: e.target.value })} /></Row>
                <p className="text-[11px] text-faint">Values: {"{pm1}"} {"{pm25}"} {"{pm10}"} {"{device}"}</p>
              </>}
              {(w.type === "text" || w.type === "clock") && <Row label="font"><Sel v={w.font} on={(v) => setW(sel, { font: v })} opts={[["header", "Roboto Mono 10"], ["label", "Roboto Mono 7"]]} /></Row>}
              {w.type === "value" && <Row label="font"><Sel v={w.font} on={(v) => setW(sel, { font: v })} opts={[["value", "Open Sans 10 (digits)"], ["header", "Roboto Mono 10"], ["label", "Roboto Mono 7"]]} /></Row>}
              {(w.type === "text" || w.type === "value" || w.type === "clock") && <Row label="anchor"><Sel<Align> v={w.align} on={(v) => setW(sel, { align: v })} opts={ALIGNS.map((a) => [a, a.toLowerCase().replace("_", " ")])} /></Row>}
              {"src" in w && <Row label="value"><Sel<Src> v={w.src} on={(v) => setW(sel, { src: v })} opts={Object.entries(SRC_LABEL) as [Src, string][]} /></Row>}
              {w.type === "bigclock" && <><Row label="height"><N v={w.h} min={7} max={32} on={(v) => setW(sel, { h: v })} /></Row><Row label="blink :"><input type="checkbox" checked={w.blink} onChange={(e) => setW(sel, { blink: e.target.checked })} /></Row><p className="text-[11px] text-faint">Shows -- -- until the clock has synced over Wi-Fi.</p></>}
              {w.type === "big" && <><Row label="height"><N v={w.h} min={7} max={32} on={(v) => setW(sel, { h: v })} /></Row><p className="text-[11px] text-faint">x is the right edge of the number.</p></>}
              {(w.type === "bar" || w.type === "rect") && <div className="grid grid-cols-2 gap-2"><Row label="w"><N v={w.w} on={(v) => setW(sel, { w: v })} /></Row><Row label="h"><N v={w.h} on={(v) => setW(sel, { h: v })} /></Row></div>}
              {w.type === "bar" && <Row label="full at"><N v={w.max} min={1} on={(v) => setW(sel, { max: v })} /></Row>}
              {(w.type === "rect" || w.type === "circle") && <Row label="filled"><input type="checkbox" checked={w.fill} onChange={(e) => setW(sel, { fill: e.target.checked })} /></Row>}
              {w.type === "circle" && <Row label="radius"><N v={w.r} min={1} max={32} on={(v) => setW(sel, { r: v })} /></Row>}
              {w.type === "line" && <div className="grid grid-cols-2 gap-2"><Row label="x2"><N v={w.x2} on={(v) => setW(sel, { x2: v })} /></Row><Row label="y2"><N v={w.y2} on={(v) => setW(sel, { y2: v })} /></Row></div>}
              {w.type === "sprite" && <SpriteEditor w={w} set={(p) => setW(sel, p)} />}
              {w.type === "status" && <p className="text-[11px] text-faint">The firmware's own top bar: clock (or the Wi-Fi hotspot countdown), online dot, Wi-Fi icon and device name.</p>}
              <p className="text-[11px] text-faint">Drag on the screen or use the arrow keys to move.</p>
            </Section>
          )}
          <Section title="Pretend values (preview only)">
            {(["pm1", "pm25", "pm10"] as Src[]).map((k) => (
              <Row key={k} label={SRC_LABEL[k]}><div className="flex items-center gap-2"><input type="range" min={0} max={250} value={st[k]} onChange={(e) => setSt((s) => ({ ...s, [k]: +e.target.value, phase: "running" }))} className="w-full" /><span className="num w-8 text-right">{st[k]}</span></div></Row>
            ))}
            <Row label="Wi-Fi"><input type="checkbox" checked={st.wifi} onChange={(e) => setSt((s) => ({ ...s, wifi: e.target.checked }))} /></Row>
            <Row label="online"><input type="checkbox" checked={st.mqtt} onChange={(e) => setSt((s) => ({ ...s, mqtt: e.target.checked }))} /></Row>
            <Row label="device"><input className={field} value={st.device} onChange={(e) => setSt((s) => ({ ...s, device: e.target.value }))} /></Row>
            <p className="text-[11px] text-faint">PM2.5 bands: good ≤ 25, fair ≤ 50, bad above (the firmware's good_limit / fair_limit).</p>
          </Section>
        </aside>
      </div>
      <Footer />
    </div>
  );
}
