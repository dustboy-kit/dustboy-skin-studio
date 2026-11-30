import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SkinHost, EV, dryRun, type SimState, type Frame } from "./lib/host";
import Flow from "./Flow";
import { BoardSwitch, GalleryButton, ResetButton, START } from "./BoardSwitch";
import { packBundle, patchEngine, imageToAsset, checkSkin, boardFontProblems, KIND, type Asset } from "./lib/skinfile";

const ROOT = new URL("../../", location.href);   // skin/ folder (dist/, designs/)
const W = 320, H = 240;

type Widget = Record<string, any> & { type?: string; children?: Widget[] };
type Page = Record<string, any> & { id: string; widgets: Widget[] };
type Design = Record<string, any> & { pages: Page[]; palette?: Record<string, string> };
type Path = number[];   // [page, i, child, ...]

const PRESETS: { label: string; s: Partial<SimState>; wake?: boolean }[] = [
  { label: "Excellent", s: { pm25: 9, pm10: 13, temp: 29.4, hum: 71, wifi: 1, clock: "23:18" } },
  { label: "Good", s: { pm25: 21, pm10: 29, temp: 30.2, hum: 68, wifi: 1, clock: "23:18" } },
  { label: "Moderate", s: { pm25: 33, pm10: 46, temp: 31, hum: 65, wifi: 1, clock: "23:18" } },
  { label: "Unhealthy", s: { pm25: 58, pm10: 81, temp: 32.1, hum: 62, wifi: 1, clock: "23:19" } },
  { label: "Very unhealthy", s: { pm25: 112, pm10: 157, temp: 33, hum: 59, wifi: 1, clock: "23:19" } },
  { label: "Wi-Fi down", s: { wifi: 0, countdown: 42 } },
  { label: "Hotspot", s: { wifi: 2 } },
];

// ------------------------------------------------------------------ tree helpers
function flatten(d: Design): Path[] {
  const out: Path[] = [];
  const walk = (ws: Widget[] | undefined, base: Path) => (ws || []).forEach((w, i) => { out.push([...base, i]); walk(w.children, [...base, i]); });
  d.pages.forEach((p, pi) => walk(p.widgets, [pi]));
  return out;
}
function getW(d: Design, path: Path): Widget | null {
  let list: Widget[] | undefined = d.pages[path[0]]?.widgets, w: Widget | null = null;
  for (const i of path.slice(1)) { w = list?.[i] ?? null; if (!w) return null; list = w.children; }
  return w;
}
function listAt(d: Design, path: Path): Widget[] {   // the array that holds path's last index
  let list = d.pages[path[0]].widgets;
  for (const i of path.slice(1, -1)) list = (list[i].children ??= []);
  return list;
}
const clone = <T,>(x: T): T => structuredClone(x);
const samePath = (a: Path | null, b: Path | null) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);

// ------------------------------------------------------------------ icons (authored, 1.5 stroke)
const I = {
  box: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z",
  text: "M5 6h14M12 6v13M9 19h6",
  rain: "M7 4v5M7 13v2M12 4v9M12 17v3M17 4v3M17 11v6",
  image: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM4 16l4.5-4.5 4 4 2.5-2.5L20 18M15.5 9.5h.01",
  plus: "M12 5v14M5 12h14",
  trash: "M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  upload: "M12 20V9M7 14l5-5 5 5M5 4h14",
  open: "M4 7.5A2.5 2.5 0 0 1 6.5 5H10l2 2h5.5A2.5 2.5 0 0 1 20 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z",
  cursor: "M6 4l12 7-5.5 1.5L10 18z",
  hand: "M9 11V5.5a1.5 1.5 0 0 1 3 0V10m0-1.5a1.5 1.5 0 0 1 3 0V11m0-1a1.5 1.5 0 0 1 3 0v4.5A5.5 5.5 0 0 1 12.5 20h-1A5.5 5.5 0 0 1 6 14.5V12a1.5 1.5 0 0 1 3 0",
  wave: "M7 12a5 5 0 0 1 10 0M4 12a8 8 0 0 1 16 0M12 12v.01",
  check: "M5 12.5l4.5 4.5L19 7.5",
  undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  redo: "M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
  flow: "M5 6.5h4v4H5zM15 13.5h4v4h-4zM9 8.5h3a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2M5 17.5h4",
  alert: "M12 8v5M12 16.5v.01M10.3 4.6 3.4 17a2 2 0 0 0 1.7 3h13.8a2 2 0 0 0 1.7-3L13.7 4.6a2 2 0 0 0-3.4 0z",
};
function Icon({ d, className = "size-4" }: { d: string; className?: string }) {
  return <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}

// ------------------------------------------------------------------ small controls
const field = "h-7 w-full rounded-md border border-line bg-well px-2 text-ink placeholder:text-faint hover:border-line-strong focus:border-ok focus:outline-none";
function Row({ label, children, compact }: { label: string; children: React.ReactNode; compact?: boolean }) {
  return <label className={`grid ${compact ? "grid-cols-[38px_1fr]" : "grid-cols-[76px_1fr]"} items-center gap-2`}><span className="truncate text-mute">{label}</span>{children}</label>;
}
function Num({ v, on, step = 1 }: { v: any; on: (n: number | undefined) => void; step?: number }) {
  return <input className={`${field} num`} type="number" step={step} value={v ?? ""} placeholder="auto" onChange={(e) => on(e.target.value === "" ? undefined : +e.target.value)} />;
}
const BAND_DEFAULT = ["#3BCCFF", "#92D050", "#FFFF00", "#FFA200", "#FF3A37"];
const BAND_NAMES = ["Excellent", "Good", "Moderate", "Unhealthy", "Very unhealthy"];
/** a colour value: "#RRGGBB", "band" (follows PM2.5), "band1".."band5", or "$name" from the palette */
function resolveColor(v: string | undefined, d: Design, pm25: number): string | null {
  if (!v) return null;
  const bands: string[] = d.bands?.colors ?? BAND_DEFAULT;
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  if (v === "band") { const lim: number[] = d.bands?.limits ?? [15, 25, 37.5, 75]; let b = lim.findIndex((l) => pm25 <= l); if (b < 0) b = 4; return bands[b]; }
  const m = /^band([1-5])$/.exec(v); if (m) return bands[+m[1] - 1];
  if (v.startsWith("$")) { const c = d.palette?.[v.slice(1)]; return c && /^#[0-9a-f]{6}$/i.test(c) ? c : null; }
  return null;
}
function ColorField({ v, on, ph, design, pm25 }: { v: any; on: (s: string | undefined) => void; ph?: string; design: Design; pm25: number }) {
  const hex = resolveColor(v, design, pm25);
  return <div className="flex gap-2">
    <label className="relative h-7 w-9 shrink-0 cursor-pointer rounded border border-line" style={{ background: hex ?? "transparent" }} title="pick a fixed colour">
      <input type="color" className="absolute inset-0 cursor-pointer opacity-0" value={hex ?? "#000000"} onChange={(e) => on(e.target.value.toUpperCase())} />
    </label>
    <input className={field} list="color-tokens" value={v ?? ""} placeholder={ph} onChange={(e) => on(e.target.value || undefined)} />
  </div>;
}
function Txt({ v, on, ph }: { v: any; on: (s: string | undefined) => void; ph?: string }) {
  return <input className={field} value={v ?? ""} placeholder={ph} onChange={(e) => on(e.target.value === "" ? undefined : e.target.value)} />;
}
function Btn({ children, onClick, kind = "plain", disabled, title }: { children: React.ReactNode; onClick?: () => void; kind?: "plain" | "primary" | "quiet"; disabled?: boolean; title?: string }) {
  const k = kind === "primary" ? "bg-ok text-well hover:brightness-110 border-transparent font-medium"
    : kind === "quiet" ? "border-transparent text-mute hover:text-ink hover:bg-raise" : "border-line bg-raise text-ink hover:border-line-strong";
  return <button title={title} disabled={disabled} onClick={onClick} className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${k}`}>{children}</button>;
}
function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return <section className="border-b border-line px-3 py-3"><div className="mb-2 flex items-center justify-between"><h2 className="text-[12px] font-medium text-mute">{title}</h2>{right}</div><div className="space-y-2">{children}</div></section>;
}

// ------------------------------------------------------------------ app
export default function App() {
  const [design, setDesignRaw] = useState<Design | null>(null);
  // the design as it was picked (Gallery, "Start from…", a file): Reset goes back to it
  const [base, setBaseRaw] = useState<{ json: string; name: string } | null>(null);
  const setBase = (json: string, name: string) => { setBaseRaw({ json, name }); try { localStorage.setItem("nc28.base", JSON.stringify({ json, name })); } catch { /* full */ } };
  const hist = useRef<{ past: Design[]; future: Design[]; last: number }>({ past: [], future: [], last: 0 });
  // every edit goes through here; edits within 400 ms (a drag, typing) merge into one undo step
  const setDesign = useCallback((u: Design | null | ((d: Design | null) => Design | null)) => {
    setDesignRaw((prev) => {
      const next = typeof u === "function" ? (u as (d: Design | null) => Design | null)(prev) : u;
      if (prev && next && next !== prev) {
        const h = hist.current, now = Date.now();
        if (now - h.last > 400) { h.past.push(prev); if (h.past.length > 100) h.past.shift(); }
        h.last = now; h.future = [];
      }
      return next;
    });
  }, []);
  const undo = () => { const h = hist.current; const p = h.past.pop(); if (!p) return; setDesignRaw((cur) => { if (cur) h.future.push(cur); return p; }); h.last = 0; };
  const redo = () => { const h = hist.current; const f = h.future.pop(); if (!f) return; setDesignRaw((cur) => { if (cur) h.past.push(cur); return f; }); h.last = 0; };
  const [assets, setAssets] = useState<Asset[]>([]);
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<Path | null>(null);
  const [mode, setMode] = useState<"select" | "touch">("select");
  const [zoom, setZoom] = useState(2);
  const [sim, setSim] = useState<SimState>({ pm25: 33, pm10: 46, temp: 31, hum: 65, wifi: 1, countdown: 42, clock: "23:18", device: "NC-901", nodata: false });
  const [status, setStatus] = useState<{ ok: boolean; text: string }>({ ok: true, text: "starting engine…" });
  const [geom, setGeom] = useState<number[] | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [report, setReport] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const [device, setDevice] = useState(() => localStorage.getItem("nc28.device") || "");
  const [busy, setBusy] = useState("");
  const [theme, setTheme] = useState(() => localStorage.getItem("nc28.theme") || "graphite");
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem("nc28.theme", theme); }, [theme]);
  const [whenText, setWhenText] = useState("");
  const [whenErr, setWhenErr] = useState("");
  const [view, setView] = useState<"edit" | "flow">("edit");
  const [thumbs, setThumbs] = useState<(string | null)[]>([]);
  const pendingSel = useRef<Path | null>(null);
  const [gallery, setGallery] = useState<{ name: string; title: string }[]>([
    { name: "classic", title: "Classic" }, { name: "night", title: "Night" }, { name: "vfd", title: "VFD" }, { name: "retro-blue", title: "Retro Blue" }]);
  useEffect(() => { fetch(new URL("designs/index.json", ROOT)).then((r) => r.json()).then((l) => { if (Array.isArray(l) && l.length) setGallery(l); }).catch(() => {}); }, []);

  const engine = useRef<{ module: WebAssembly.Module; bytes: Uint8Array } | null>(null);
  const host = useRef(new SkinHost());
  const canvas = useRef<HTMLCanvasElement>(null);
  const loadGen = useRef(0);
  const [restart, setRestart] = useState(0);
  const lastRestart = useRef(0);
  const simRef = useRef(sim); simRef.current = sim;
  const pageRef = useRef(page); pageRef.current = page;
  const drag = useRef<{ path: Path; x0: number; y0: number; bx: number; by: number } | null>(null);

  const addLog = (s: string) => setLog((l) => [`${new Date().toLocaleTimeString()}  ${s}`, ...l].slice(0, 40));

  // ---- boot: engine + starter design
  useEffect(() => {
    (async () => {
      try {
        const eb = new Uint8Array(await (await fetch(new URL("dist/engine.skin.wasm", ROOT))).arrayBuffer());
        engine.current = { module: await WebAssembly.compile(eb), bytes: eb };
        // ?start=<name> (from the Gallery) opens that ready-made design; otherwise the autosave
        const start = START;
        const folder = start && /^[a-z0-9-]{1,40}$/.test(start) ? start : "classic";
        let d: Design = await (await fetch(new URL(`designs/${folder}/design.json`, ROOT))).json();
        const picked = JSON.stringify(d);
        let usedAutosave = false;
        if (folder === "classic") try {   // the last design edited in this browser (autosaved), if any
          const saved = JSON.parse(localStorage.getItem("nc28.design") || "null");
          if (saved && Array.isArray(saved.pages) && saved.pages.length) { d = saved; usedAutosave = true; }
        } catch { /* broken autosave: start from the starter design */ }
        const names = new Set<string>();
        const walk = (ws?: Widget[]) => ws?.forEach((w) => { if (w.font) names.add(w.font); if (w.src) names.add(w.src); walk(w.children); });
        d.pages.forEach((p) => { if (p.font) names.add(p.font); walk(p.widgets); });
        const loaded = await Promise.all([...names].map(async (n) => {
          const r = await fetch(new URL(`designs/${folder}/assets/${n}`, ROOT));
          if (!r.ok) return null;   // an asset you opened yourself is not autosaved: open it again
          const blob = await r.blob();
          return /\.(png|jpe?g|gif|bmp)$/i.test(n) ? imageToAsset(n, blob) : ({ name: n, kind: KIND.FONT, w: 0, h: 0, data: new Uint8Array(await blob.arrayBuffer()) } as Asset);
        }));
        setAssets(loaded.filter(Boolean) as Asset[]);
        setDesign(d);
        let b: { json: string; name: string } | null = null;
        if (usedAutosave) try { b = JSON.parse(localStorage.getItem("nc28.base") || "null"); } catch { /* none */ }
        if (b && typeof b.json === "string") setBaseRaw(b); else setBase(usedAutosave ? picked : JSON.stringify(d), folder);
        if (start) addLog(`opened the ${folder} design from the Gallery`);
      } catch (e) { setStatus({ ok: false, text: `could not load the engine: ${(e as Error).message}` }); }
    })();
  }, []);

  const designJson = useMemo(() => (design ? JSON.stringify(design) : ""), [design]);
  useEffect(() => {   // autosave: a refresh keeps your work
    if (!designJson) return;
    const t = setTimeout(() => { try { localStorage.setItem("nc28.design", designJson); } catch { /* storage full */ } }, 400);
    return () => clearTimeout(t);
  }, [designJson]);
  const startFrom = async (name: string) => {
    if (!confirm(`Start from the "${name}" design? Your current design is replaced (Save design first to keep it).`)) return;
    const d: Design = await (await fetch(new URL(`designs/${name}/design.json`, ROOT))).json();
    // fetch any font or image this template uses that is not loaded yet
    const need = new Set<string>();
    const walk = (ws?: Widget[]) => ws?.forEach((w) => { if (w.font) need.add(w.font); if (w.src) need.add(w.src); walk(w.children); });
    d.pages.forEach((p) => { if (p.font) need.add(p.font); walk(p.widgets); });
    const have = new Set(assets.map((a) => a.name));
    const extra = await Promise.all([...need].filter((n) => !have.has(n)).map(async (n) => {
      const r = await fetch(new URL(`designs/${name}/assets/${n}`, ROOT));
      if (!r.ok) return null;
      const blob = await r.blob();
      return /\.(png|jpe?g|gif|bmp)$/i.test(n) ? imageToAsset(n, blob) : ({ name: n, kind: KIND.FONT, w: 0, h: 0, data: new Uint8Array(await blob.arrayBuffer()) } as Asset);
    }));
    if (extra.some(Boolean)) setAssets((a) => [...a, ...(extra.filter(Boolean) as Asset[])]);
    setDesign(d); setBase(JSON.stringify(d), name); setPage(0); setSel(null); setView("edit"); addLog(`started from the ${name} design`);
  };
  const bundle = useMemo(() => {
    if (!design) return null;
    try { return packBundle(designJson, assets); } catch (e) { return e as Error; }
  }, [designJson, assets]);

  // ---- preview: (re)load the engine with the design, debounced
  useEffect(() => {
    if (!engine.current || !bundle) return;
    if (bundle instanceof Error) { setStatus({ ok: false, text: bundle.message }); return; }
    const gen = ++loadGen.current;
    const t = setTimeout(async () => {
      const h = host.current;
      h.onFail = (r) => {
        if (gen !== loadGen.current) return;
        setStatus({ ok: false, text: `skin stopped: ${r}` }); addLog(`stopped: ${r}`);
        // the preview restarts by itself (at most once every 5 s), so one slow moment doesn't leave it dead
        const now = Date.now();
        if (now - lastRestart.current > 5000) { lastRestart.current = now; setTimeout(() => { addLog("preview restarted"); setRestart((k) => k + 1); }, 600); }
      };
      try {
        const r = await h.load(engine.current!.module, null, bundle);
        if (gen !== loadGen.current) return;
        h.setSim(simRef.current);
        h.page(pageRef.current);
        await paint(true);
        setStatus({ ok: true, text: `running · init ${r.initMs.toFixed(1)} ms · bundle ${(bundle.length / 1024).toFixed(0)} KB` });
      } catch (e) { if (gen === loadGen.current) setStatus({ ok: false, text: (e as Error).message }); }
    }, 90);
    return () => clearTimeout(t);
  }, [bundle, restart]);

  useEffect(() => { if (host.current.alive) host.current.setSim(sim); }, [sim]);
  useEffect(() => { if (host.current.alive) { host.current.page(page); paint(true); } setSel(pendingSel.current); pendingSel.current = null; }, [page]);

  // ---- frame loop
  const painting = useRef(false);
  const frameN = useRef(0);
  const paint = useCallback(async (full = false) => {
    if (painting.current || !host.current.alive) return;
    painting.current = true;
    try {
      const wantGeom = full || frameN.current++ % 8 === 0;
      const r = await host.current.tick(33, full, wantGeom);
      const g = canvas.current?.getContext("2d");
      if (r.f && g) g.putImageData(new ImageData(new Uint8ClampedArray(r.f.rgba), r.f.w, r.f.h), r.f.x, r.f.y);
      if (r.geom) setGeom(r.geom);
      for (const a of r.actions) addLog(a === 1 ? "action: SETTINGS (the board opens its own Wi-Fi page)" : "action: CLICK (the board plays its click sound)");
    } catch { /* reported by onFail */ } finally { painting.current = false; }
  }, []);
  useEffect(() => { const id = setInterval(() => { if (!document.hidden) paint(false); }, 33); return () => clearInterval(id); }, [paint]);

  // ---- flow view: one real render per page (the frame loop pauses while it runs)
  const frameURL = (f: Frame) => {
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(f.rgba), f.w, f.h), f.x, f.y);
    return c.toDataURL();
  };
  useEffect(() => {
    if (view !== "flow" || !design || !status.ok) return;
    const n = design.pages.length;
    const t = setTimeout(async () => {
      const h = host.current;
      if (!h.alive) return;
      for (let k = 0; painting.current && k < 50; k++) await new Promise((r) => setTimeout(r, 10));
      painting.current = true;
      const out: (string | null)[] = [];
      try {
        for (let i = 0; i < n; i++) { h.page(i); await h.tick(50, false, false); const r = await h.tick(50, true, false); out.push(r.f ? frameURL(r.f) : null); }   // dt > refresh period, or LVGL does not redraw the new page
      } catch { /* reported by onFail */ } finally {
        if (h.alive) { h.page(pageRef.current); }
        painting.current = false;
      }
      setThumbs(out);
    }, 250);
    return () => clearTimeout(t);
  }, [view, bundle, sim, status.text]);
  useEffect(() => { if (view === "edit" && host.current.alive) paint(true); }, [view]);

  // ---- editing
  const update = (path: Path, patch: Record<string, any>) => setDesign((d) => {
    if (!d) return d;
    const n = clone(d), w = getW(n, path);
    if (!w) return d;
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete w[k]; else w[k] = v; }
    return n;
  });
  const updatePage = (patch: Record<string, any>) => setDesign((d) => {
    if (!d) return d;
    const n = clone(d);
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete n.pages[page][k]; else n.pages[page][k] = v; }
    return n;
  });
  const addWidget = (type: "box" | "text" | "image" | "rain") => {
    if (!design) return;
    const fonts = assets.filter((a) => a.kind === KIND.FONT).map((a) => a.name);
    const img = assets.find((a) => a.kind === KIND.IMAGE)?.name;
    const w: Widget = type === "text" ? { type, x: 20, y: 20, font: fonts.find((f) => f.includes("600")) || fonts[0], size: 22, text: "{pm25}", color: "#172326" }
      : type === "image" ? { type, x: 20, y: 20, src: img || "" }
      : type === "rain" ? { type, x: 0, y: 0, w: 320, h: 240, font: fonts.find((f) => f.includes("500")) || fonts[0], size: 13, color: "#00FF41", speed: 12, density: 0.7, trail: 9, chars: "0123456789ABCDEF" }
      : { type, x: 20, y: 20, w: 120, h: 60, radius: 8, bg: "band" };
    const parentBox = sel && getW(design, sel)?.type === "box" ? sel : null;
    setDesign((d) => {
      const n = clone(d!);
      if (parentBox) { const p = getW(n, parentBox)!; (p.children ??= []).push(w); setSel([...parentBox, p.children.length - 1]); }
      else { n.pages[page].widgets.push(w); setSel([page, n.pages[page].widgets.length - 1]); }
      return n;
    });
  };
  const removeSel = () => { if (!sel) return; setDesign((d) => { const n = clone(d!); listAt(n, sel).splice(sel[sel.length - 1], 1); return n; }); setSel(null); };
  const moveSel = (dir: -1 | 1) => {
    if (!sel || !design) return;
    const i = sel[sel.length - 1], list = listAt(design, sel), j = i + dir;
    if (j < 0 || j >= list.length) return;
    setDesign((d) => { const n = clone(d!), l = listAt(n, sel); [l[i], l[j]] = [l[j], l[i]]; return n; });
    setSel([...sel.slice(0, -1), j]);
  };
  const addPage = () => setDesign((d) => { const n = clone(d!); n.pages.push({ id: `page${n.pages.length + 1}`, title: `Page ${n.pages.length + 1}`, bg: "#19282C", widgets: [] }); setPage(n.pages.length - 1); return n; });
  const removePage = () => { if (!design || design.pages.length < 2 || page === 0) return; setDesign((d) => { const n = clone(d!); n.pages.splice(page, 1); return n; }); setPage(0); };

  const selW = design && sel ? getW(design, sel) : null;
  useEffect(() => { setWhenText(selW?.when ? JSON.stringify(selW.when, null, 1) : ""); setWhenErr(""); }, [sel?.join(","), design && sel ? JSON.stringify(getW(design, sel)?.when) : ""]);

  // ---- canvas interaction
  const paths = useMemo(() => (design ? flatten(design) : []), [design]);
  const rects = useMemo(() => {
    if (!geom) return [] as { path: Path; x1: number; y1: number; x2: number; y2: number }[];
    const n = geom[0], out = [];
    for (let i = 0; i < n && i < paths.length; i++) {
      const [pg, x1, y1, x2, y2, hidden] = geom.slice(2 + i * 6, 8 + i * 6);
      if (pg === geom[1] && !hidden) out.push({ path: paths[i], x1, y1, x2, y2 });
    }
    return out;
  }, [geom, paths]);
  const toScreen = (e: React.PointerEvent) => { const b = canvas.current!.getBoundingClientRect(); return { x: Math.floor((e.clientX - b.left) * W / b.width), y: Math.floor((e.clientY - b.top) * H / b.height) }; };
  const onDown = (e: React.PointerEvent) => {
    const p = toScreen(e);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    if (mode === "touch") { host.current.touch(p.x, p.y, true); return; }
    // deepest (last in order) widget under the pointer
    const hit = [...rects].reverse().find((r) => p.x >= r.x1 && p.x <= r.x2 && p.y >= r.y1 && p.y <= r.y2);
    setSel(hit ? hit.path : null);
    if (hit && design) { const w = getW(design, hit.path)!; drag.current = { path: hit.path, x0: p.x, y0: p.y, bx: w.x ?? 0, by: w.y ?? 0 }; }
  };
  const onMove = (e: React.PointerEvent) => {
    const p = toScreen(e);
    if (mode === "touch") { if (e.buttons) host.current.touch(p.x, p.y, true); return; }
    const d = drag.current;
    if (d && e.buttons) {
      const nx = d.bx + p.x - d.x0, ny = d.by + p.y - d.y0;
      const w = design && getW(design, d.path);
      if (w && (w.x !== nx || w.y !== ny)) update(d.path, { x: nx, y: ny });
    }
  };
  const onUp = (e: React.PointerEvent) => { const p = toScreen(e); if (mode === "touch") host.current.touch(p.x, p.y, false); drag.current = null; };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !(e.target as HTMLElement).closest("input,textarea")) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (!sel || !design || (e.target as HTMLElement).closest("input,textarea,select")) return;
      const w = getW(design, sel); if (!w) return;
      const step = e.shiftKey ? 8 : 1;
      const mv: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (mv[e.key]) { e.preventDefault(); update(sel, { x: (w.x ?? 0) + mv[e.key][0], y: (w.y ?? 0) + mv[e.key][1] }); }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeSel(); }
      if (e.key === "Escape") setSel(null);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  // ---- build / download / upload
  const buildFile = async (): Promise<Uint8Array | null> => {
    if (!engine.current || !bundle || bundle instanceof Error) return null;
    setBusy("checking…");
    try {
      const file = patchEngine(engine.current.bytes, bundle);
      const r = await dryRun(await WebAssembly.compile(file as BufferSource), file);
      const fonts = boardFontProblems(bundle);
      const note = fonts.length ? [`board: will refuse font ${fonts.join(", ")} (the board draws Kanit 400/500/600 and MDI icons only; preview still works)`] : ["board: draws this design natively"];
      setReport({ ok: r.ok, lines: [`${(file.length / 1024).toFixed(0)} KB · ${design!.name ?? "skin"} v${design!.version ?? "?"}`, ...r.report, ...note] });
      return r.ok ? file : null;
    } catch (e) { setReport({ ok: false, lines: [(e as Error).message] }); return null; }
    finally { setBusy(""); }
  };
  const download = async () => {
    const f = await buildFile(); if (!f) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([f as BlobPart], { type: "application/wasm" }));
    a.download = `${(design!.name || "skin").replace(/[^\w.-]+/g, "-")}.skin.wasm`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    addLog(`downloaded ${a.download}`);
  };
  const upload = async () => {
    const addr = device.trim(); if (!addr) return;
    localStorage.setItem("nc28.device", addr);
    const f = await buildFile(); if (!f) return;
    const url = (/^https?:\/\//.test(addr) ? addr : `http://${addr}`).replace(/\/$/, "") + "/skin";
    setBusy("uploading…");
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(url, { method: "POST", body: f as BodyInit, headers: { "Content-Type": "application/wasm" }, signal: ctl.signal });
      const text = await r.text();
      let line = r.ok ? `board accepted: ${text.slice(0, 200) || r.status}` : `board refused (${r.status}): ${text.slice(0, 300)}`;
      try {
        const j = JSON.parse(text);
        if (r.ok && j.ok) {
          let name = ""; try { const i = JSON.parse(j.info); name = `${i.title ?? i.name} v${i.version ?? "?"}`; } catch { /* keep blank */ }
          line = `board accepted ${name}: drawn in ${j.check_ms} ms${j.stored ? ", saved for next boot" : ", NOT saved (no skin partition)"}`;
        } else if (j.reason) line = `board refused: ${j.reason}`;
      } catch { /* not JSON: show raw */ }
      setReport((p) => ({ ok: r.ok, lines: [...(p?.lines ?? []), line] }));
      addLog(r.ok ? `uploaded to ${addr}` : `upload refused by ${addr}`);
    } catch (e) {
      const why = (e as Error).name === "AbortError" ? "no answer in 20 s" : "could not reach the board (wrong address, not on this network, or firmware without skin upload)";
      setReport((p) => ({ ok: false, lines: [...(p?.lines ?? []), `upload failed: ${why}`] }));
    } finally { clearTimeout(t); setBusy(""); }
  };
  const openFile = async (f: File) => {
    const b = new Uint8Array(await f.arrayBuffer());
    if (f.name.endsWith(".json")) {
      try { const d = JSON.parse(new TextDecoder().decode(b)); if (!Array.isArray(d.pages) || !d.pages.length) throw new Error("no pages"); setDesign(d); setBase(JSON.stringify(d), f.name); setPage(0); setSel(null); addLog(`opened ${f.name}`); }
      catch (e) { setStatus({ ok: false, text: `${f.name}: ${(e as Error).message}` }); }
    } else if (/\.(ttf|otf|png|jpe?g|gif|bmp)$/i.test(f.name)) {
      try {
        const a = /\.(ttf|otf)$/i.test(f.name) ? ({ name: f.name, kind: KIND.FONT, w: 0, h: 0, data: b } as Asset) : await imageToAsset(f.name, f);
        setAssets((l) => [...l.filter((x) => x.name !== a.name), a]); addLog(`added ${f.name}`);
      } catch (e) { setStatus({ ok: false, text: `${f.name}: ${(e as Error).message}` }); }
    } else {
      const c = checkSkin(b);
      if (!c.ok) { setReport({ ok: false, lines: [`${f.name}: rejected`, ...c.problems] }); return; }
      const r = await dryRun(await WebAssembly.compile(b as BufferSource), b);
      setReport({ ok: r.ok, lines: [`${f.name}`, ...r.report] });
    }
  };

  // ------------------------------------------------------------------ render
  if (!design) return <div className="grid h-full place-items-center text-mute">{status.text}</div>;
  const pg = design.pages[page];
  const fonts = assets.filter((a) => a.kind === KIND.FONT).map((a) => a.name);
  const images = assets.filter((a) => a.kind === KIND.IMAGE).map((a) => a.name);
  const selRect = rects.find((r) => samePath(r.path, sel));
  const set = (k: string) => (v: any) => sel && update(sel, { [k]: v });

  const Tree = ({ ws, base, depth }: { ws: Widget[]; base: Path; depth: number }) => <>{ws.map((w, i) => {
    const p = [...base, i], on = samePath(p, sel);
    const raw = w.type === "text" ? (w.text || "text").replace(/\n/g, " ") : w.type === "image" ? w.src : w.type === "rain" ? "rain" : "box";
    const label = w.id || (/^[\u{F0000}-\u{FFFFF}]+$/u.test(raw) ? "icon" : raw);
    return <div key={p.join(".")}>
      <button onClick={() => setSel(p)} style={{ paddingLeft: 8 + depth * 14 }}
        className={`flex h-7 w-full items-center gap-2 rounded-md pr-2 text-left ${on ? "bg-raise text-ink" : "text-mute hover:bg-raise/60 hover:text-ink"}`}>
        <Icon d={I[(w.type as keyof typeof I) || "box"] || I.box} className="size-3.5 shrink-0 opacity-80" />
        <span className="truncate">{label}</span>
        {w.when && <span className="ml-auto text-[11px] text-faint">when</span>}
      </button>
      {w.children && <Tree ws={w.children} base={p} depth={depth + 1} />}
    </div>;
  })}</>;

  return (
    <div className="grid h-full grid-rows-[48px_1fr]">
      {/* ---------------- top bar */}
      <header className="flex items-center gap-3 border-b border-line bg-panel px-3">
        <GalleryButton />
        <ResetButton dirty={!!base && !!design && designJson !== base.json} name={base?.name ?? ""}
          onReset={() => { if (!base) return; setDesign(JSON.parse(base.json)); setPage(0); setSel(null); addLog(`reset to ${base.name}`); }} />
        <div className="flex items-baseline gap-2 pr-2">
          <a href="?view=gallery" title="Home: the Gallery (your work in the Studio is saved)" className="whitespace-nowrap rounded text-[15px] font-semibold tracking-tight hover:text-ok">DustBoy Skin Studio</a>
          <BoardSwitch board="nc28" />
        </div>
        <div className="w-36 shrink-0"><input aria-label="skin name" className={field} value={design.name ?? ""} onChange={(e) => setDesign({ ...design, name: e.target.value })} /></div>
        <div className="w-20 shrink-0"><input aria-label="version" className={`${field} num`} value={design.version ?? ""} onChange={(e) => setDesign({ ...design, version: e.target.value })} /></div>
        <span className={`inline-flex min-w-0 flex-1 items-center gap-1.5 truncate text-[12px] ${status.ok ? "text-ok" : "text-bad"}`} title={status.text}>
          <Icon d={status.ok ? I.check : I.alert} className="size-3.5 shrink-0" />{status.text}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <div className="inline-flex rounded-md border border-line p-0.5" role="group" aria-label="theme">
            {([["graphite", "#17191d", "#3bccff"], ["ocean", "#101a2c", "#5eead4"], ["paper", "#faf7ef", "#0b6e78"]] as const).map(([t, bg, ac]) =>
              <button key={t} title={`${t} theme`} onClick={() => setTheme(t)} className={`grid size-6 place-items-center rounded ${theme === t ? "bg-raise ring-1 ring-line-strong" : ""}`}>
                <span className="size-3.5 rounded-full ring-1 ring-black/20" style={{ background: `linear-gradient(135deg, ${bg} 50%, ${ac} 50%)` }} /></button>)}
          </div>
          <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-line bg-raise px-2.5 hover:border-line-strong">
            <Icon d={I.open} />Open
            <input type="file" className="hidden" accept=".json,.wasm,.ttf,.otf,.png,.jpg,.jpeg" onChange={(e) => { const f = e.target.files?.[0]; if (f) openFile(f); e.target.value = ""; }} />
          </label>
          <select aria-label="start from a design" title="Start from a ready-made design" className="h-7 rounded-md border border-line bg-raise px-2 text-ink hover:border-line-strong" value="" onChange={(e) => { if (e.target.value) startFrom(e.target.value); e.target.value = ""; }}>
            <option value="">Start from…</option>
            {gallery.map((g) => <option key={g.name} value={g.name}>{g.title}</option>)}
          </select>
          <Btn title="Download design.json" onClick={() => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(design, null, 1)], { type: "application/json" })); a.download = `${design.name || "design"}.json`; a.click(); }}>Save design</Btn>
          <Btn kind="primary" onClick={download} disabled={!!busy}><Icon d={I.download} />{busy || "Build .skin.wasm"}</Btn>
          <div className="flex items-center">
            <input aria-label="board address" className={`${field} !w-44 rounded-r-none`} placeholder="board IP, e.g. 192.168.1.57" value={device} onChange={(e) => setDevice(e.target.value)} />
            <button onClick={upload} disabled={!device.trim() || !!busy} className="inline-flex h-7 items-center gap-1.5 rounded-r-md border border-l-0 border-line bg-raise px-2.5 hover:border-line-strong disabled:opacity-40"><Icon d={I.upload} />Upload</button>
          </div>
        </div>
      </header>

      <div className="grid min-h-0 grid-cols-[232px_minmax(0,1fr)_300px]">
        {/* ---------------- left: layers + assets */}
        <aside className="min-h-0 overflow-y-auto border-r border-line bg-panel">
          <Section title="Layers" right={<div className="flex gap-0.5">
            <Btn kind="quiet" title="Add box (inside the selected box)" onClick={() => addWidget("box")}><Icon d={I.box} /></Btn>
            <Btn kind="quiet" title="Add text" onClick={() => addWidget("text")}><Icon d={I.text} /></Btn>
            <Btn kind="quiet" title="Add image" onClick={() => addWidget("image")} disabled={!images.length}><Icon d={I.image} /></Btn>
            <Btn kind="quiet" title="Add digital rain (falling letters that move)" onClick={() => addWidget("rain")}><Icon d={I.rain} /></Btn>
          </div>}>
            <div className="-mx-1">{pg.widgets.length ? <Tree ws={pg.widgets} base={[page]} depth={0} /> : <p className="px-2 py-3 text-faint">Empty page. Add a box or a text above.</p>}</div>
          </Section>
          <Section title="Assets" right={<span className="num text-[12px] text-faint">{(assets.reduce((a, x) => a + x.data.length, 0) / 1024).toFixed(0)} KB</span>}>
            <ul className="space-y-1">{assets.map((a) => <li key={a.name} className="flex items-center justify-between gap-2">
              <span className="truncate">{a.name}</span>
              <span className="num shrink-0 text-[12px] text-faint">{a.kind === KIND.IMAGE ? `${a.w}×${a.h}` : `${(a.data.length / 1024).toFixed(0)} KB`}</span>
            </li>)}</ul>
            <p className="text-[12px] text-faint">Open a PNG or TTF to add it. Images are packed as RGB565 + alpha, fonts render at any size.</p>
          </Section>
        </aside>

        {/* ---------------- center: page tabs + canvas */}
        <main className="flex min-h-0 min-w-0 flex-col bg-ground">
          <nav className="flex items-end gap-1 border-b border-line bg-panel px-3 pt-2" role="tablist">
            <button role="tab" aria-selected={view === "flow"} onClick={() => setView("flow")} title="Storyboard: how the pages connect"
              className={`mr-2 inline-flex h-8 items-center gap-1.5 rounded-t-md border border-b-0 px-3 font-medium ${view === "flow" ? "border-ok bg-ground text-ok" : "border-line text-ok hover:bg-raise"}`}>
              <Icon d={I.flow} className="size-4" />Flow</button>
            {design.pages.map((p, i) => <button key={i} role="tab" aria-selected={view === "edit" && i === page} onClick={() => { setView("edit"); setPage(i); }}
              className={`h-8 rounded-t-md border border-b-0 px-3 ${view === "edit" && i === page ? "border-line bg-ground text-ink" : "border-transparent text-mute hover:text-ink"}`}>
              {p.title || p.id}{p.show_on === "wake" && <span className="ml-1.5 text-[11px] text-faint">wake</span>}
            </button>)}
            <Btn kind="quiet" title="Add page" onClick={addPage}><Icon d={I.plus} /></Btn>
          </nav>
          {view === "flow" ? <Flow design={design} thumbs={thumbs} current={page}
            onOpen={(i) => { setView("edit"); setPage(i); }}
            onPick={(p) => { setView("edit"); if (p[0] === page) setSel(p); else { pendingSel.current = p; setPage(p[0]); } }}
            onLink={(l) => { update(l.path, { on_click: l.target || undefined }); addLog(l.target ? `link: ${l.target}` : "link removed"); }}
            onAddPage={() => { addPage(); setView("flow"); }} /> : <>
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <div className="inline-flex rounded-md border border-line p-0.5">
              {(["select", "touch"] as const).map((m) => <button key={m} onClick={() => setMode(m)} className={`inline-flex h-6 items-center gap-1.5 rounded px-2 ${mode === m ? "bg-raise text-ink" : "text-mute hover:text-ink"}`}>
                <Icon d={m === "select" ? I.cursor : I.hand} className="size-3.5" />{m === "select" ? "Select" : "Touch"}</button>)}
            </div>
            <div className="inline-flex rounded-md border border-line p-0.5">
              {[1, 2, 3].map((z) => <button key={z} onClick={() => setZoom(z)} className={`num h-6 rounded px-2 ${zoom === z ? "bg-raise text-ink" : "text-mute hover:text-ink"}`}>{z}×</button>)}
            </div>
            <div className="inline-flex gap-0.5">
              <Btn kind="quiet" title="Undo (Ctrl/⌘ Z)" onClick={undo} disabled={!hist.current.past.length}><Icon d={I.undo} /></Btn>
              <Btn kind="quiet" title="Redo (Shift Ctrl/⌘ Z)" onClick={redo} disabled={!hist.current.future.length}><Icon d={I.redo} /></Btn>
            </div>
            <span className="truncate text-[12px] text-faint">{mode === "select" ? "Click a widget to edit it, drag to move, arrows nudge (Shift = 8 px)." : "Mouse is a finger: tap buttons as on the board."}</span>
          </div>
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto p-6">
            <div className="relative rounded-[10px] bg-well p-3 shadow-[0_10px_30px_-12px_rgb(0_0_0/0.7)]">
              <div className="relative" style={{ width: W * zoom, height: H * zoom }}>
                <canvas ref={canvas} width={W} height={H} className="block size-full [image-rendering:pixelated]"
                  onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} style={{ cursor: mode === "touch" ? "pointer" : "default" }} />
                {mode === "select" && selRect && <div className="pointer-events-none absolute rounded-[2px] outline outline-2 outline-white shadow-[0_0_0_4px_#0d1517]"
                  style={{ left: selRect.x1 * zoom - 1, top: selRect.y1 * zoom - 1, width: (selRect.x2 - selRect.x1 + 1) * zoom + 2, height: (selRect.y2 - selRect.y1 + 1) * zoom + 2 }}>
                  <span className="num absolute -top-6 left-0 rounded bg-well px-1.5 text-[11px] leading-5 text-ink ring-1 ring-white/70">{selRect.x1},{selRect.y1} · {selRect.x2 - selRect.x1 + 1}×{selRect.y2 - selRect.y1 + 1}</span>
                </div>}
              </div>
              <div className="num mt-2 flex justify-between text-[11px] text-faint"><span>320 × 240 · RGB565</span><span>{pg.id}</span></div>
            </div>
            <div className="mt-4 flex max-w-full flex-wrap justify-center gap-1" role="group" aria-label="sensor state">
              {PRESETS.map((p, i) => {
                const on = !sim.nodata && Object.entries(p.s).every(([k, v]) => (sim as any)[k] === v);
                const sw = i < 5 ? ["#3BCCFF", "#92D050", "#FFFF00", "#FFA200", "#FF3A37"][i] : null;
                return <button key={p.label} onClick={() => setSim({ ...sim, ...(i < 5 ? { wifi: 1 } : {}), ...p.s, nodata: false })}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 ${on ? "border-ink/80 bg-raise text-ink" : "border-line text-mute hover:border-line-strong hover:text-ink"}`}>
                  {sw && <span className="size-2.5 rounded-full" style={{ background: sw }} />}{p.label}</button>;
              })}
              <button onClick={() => setSim({ ...sim, nodata: !sim.nodata })} className={`h-7 rounded-full border px-2.5 ${sim.nodata ? "border-ink/80 bg-raise text-ink" : "border-line text-mute hover:text-ink"}`}>No data</button>
              <button onClick={() => { host.current.event(EV.WAKE); const w = design.pages.findIndex((p) => p.show_on === "wake"); if (w >= 0) setPage(w); }} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-mute hover:text-ink"><Icon d={I.wave} className="size-3.5" />Wake word</button>
            </div>
          </div></>}
          <div className="h-28 shrink-0 overflow-y-auto border-t border-line bg-panel px-3 py-2 font-mono text-[11.5px] leading-5 text-mute">
            {report && <div className={report.ok ? "text-ok" : "text-bad"}>{report.lines.map((l, i) => <div key={i}>{l}</div>)}</div>}
            {log.map((l, i) => <div key={i}>{l}</div>)}
            {!report && !log.length && <div className="text-faint">Build runs the same checks the board runs before it accepts a skin: file rules, then a dry run of every state with time limits.</div>}
          </div>
        </main>

        {/* ---------------- right: inspector + simulator */}
        <aside className="min-h-0 overflow-y-auto border-l border-line bg-panel">
          {selW ? <Section title={`${selW.type ?? "box"}${selW.id ? ` · ${selW.id}` : ""}`} right={<div className="flex gap-0.5">
            <Btn kind="quiet" title="Move up" onClick={() => moveSel(-1)}><Icon d={I.up} /></Btn>
            <Btn kind="quiet" title="Move down" onClick={() => moveSel(1)}><Icon d={I.down} /></Btn>
            <Btn kind="quiet" title="Delete" onClick={removeSel}><Icon d={I.trash} /></Btn>
          </div>}>
            <Row label="id"><Txt v={selW.id} on={set("id")} ph="optional" /></Row>
            <div className="grid grid-cols-2 gap-2">
              <Row compact label="x"><Num v={selW.x} on={set("x")} /></Row><Row compact label="y"><Num v={selW.y} on={set("y")} /></Row>
              {selW.type !== "image" && <><Row compact label="w"><Num v={selW.w} on={set("w")} /></Row><Row compact label="h"><Num v={selW.h} on={set("h")} /></Row></>}
            </div>
            <Row label="align"><select className={field} value={selW.align ?? ""} onChange={(e) => set("align")(e.target.value || undefined)}>
              <option value="">top-left (x, y)</option>{["top-mid", "top-right", "left-mid", "center", "right-mid", "bottom-left", "bottom-mid", "bottom-right"].map((a) => <option key={a}>{a}</option>)}</select></Row>
            {selW.type === "text" && <>
              <Row label="text"><textarea className={`${field} h-14 py-1`} value={selW.text ?? ""} onChange={(e) => set("text")(e.target.value)} /></Row>
              <p className="pl-[84px] text-[11.5px] text-faint">{"{pm25} {pm10} {temp} {hum} {band_th} {band_en} {clock} {device}"}</p>
              <Row label="font"><select className={field} value={selW.font ?? ""} onChange={(e) => set("font")(e.target.value || undefined)}><option value="">inherit</option>{fonts.map((f) => <option key={f}>{f}</option>)}</select></Row>
              <div className="grid grid-cols-2 gap-2"><Row compact label="size"><Num v={selW.size} on={set("size")} /></Row><Row compact label="align"><select className={field} value={selW.text_align ?? ""} onChange={(e) => set("text_align")(e.target.value || undefined)}><option value="">left</option><option>center</option><option>right</option></select></Row></div>
              <Row label="color"><ColorField v={selW.color} on={set("color")} ph="#RRGGBB, band, $name" design={design} pm25={sim.pm25} /></Row>
              <Row label="typing"><Num v={selW.typing_ms} on={set("typing_ms")} step={10} /></Row>
              <Row label="again after"><Num v={selW.typing_repeat_ms} on={set("typing_repeat_ms")} step={100} /></Row>
              <p className="pl-[84px] text-[11.5px] text-faint">typing: ms per letter, types itself each time its page shows (20…1000). again after: once typed, wait this many ms and type it again (empty = once).</p>
            </>}
            {selW.type === "rain" && <>
              <Row label="letters"><Txt v={selW.chars} on={set("chars")} ph="0123456789ABCDEF" /></Row>
              <Row label="font"><select className={field} value={selW.font ?? ""} onChange={(e) => set("font")(e.target.value || undefined)}><option value="">inherit</option>{fonts.map((f) => <option key={f}>{f}</option>)}</select></Row>
              <div className="grid grid-cols-2 gap-2"><Row compact label="size"><Num v={selW.size} on={set("size")} /></Row><Row compact label="speed"><Num v={selW.speed} on={set("speed")} /></Row></div>
              <div className="grid grid-cols-2 gap-2"><Row compact label="dense"><Num v={selW.density} on={set("density")} step={0.1} /></Row><Row compact label="trail"><Num v={selW.trail} on={set("trail")} /></Row></div>
              <Row label="color"><ColorField v={selW.color} on={set("color")} ph="#00FF41, band, $name" design={design} pm25={sim.pm25} /></Row>
              <p className="pl-[84px] text-[11.5px] text-faint">Falling letters. speed 2…20 rows a second, density 0…1, trail 2…16 letters. Max 4 per design.</p>
            </>}
            {selW.type === "image" && <Row label="image"><select className={field} value={selW.src ?? ""} onChange={(e) => set("src")(e.target.value)}>{images.map((f) => <option key={f}>{f}</option>)}</select></Row>}
            {(selW.type ?? "box") === "box" && <>
              <Row label="fill"><ColorField v={selW.bg} on={set("bg")} ph="#RRGGBB, band, band1…5, $name" design={design} pm25={sim.pm25} /></Row>
              <div className="grid grid-cols-2 gap-2"><Row compact label="radius"><Num v={selW.radius} on={set("radius")} /></Row><Row compact label="border"><Num v={selW.border_w} on={set("border_w")} /></Row></div>
              <Row label="border col"><ColorField v={selW.border_color} on={set("border_color")} ph="#RRGGBB" design={design} pm25={sim.pm25} /></Row>
              <Row label="on tap"><select className={field} value={selW.on_click ?? ""} onChange={(e) => set("on_click")(e.target.value || undefined)}>
                <option value="">nothing</option><option value="settings">open board settings</option><option value="home">go to first page</option>
                {design.pages.map((p) => <option key={p.id} value={`page:${p.id}`}>go to {p.title || p.id}</option>)}</select></Row>
            </>}
            <Row label="blink"><Num v={selW.blink_ms} on={set("blink_ms")} step={50} /></Row>
            <Row label="when"><textarea className={`${field} h-20 py-1 font-mono text-[11.5px] ${whenErr ? "border-bad" : ""}`} value={whenText} placeholder='[{"if":"band==3","y":188}]'
              onChange={(e) => { setWhenText(e.target.value); try { const v = e.target.value.trim() ? JSON.parse(e.target.value) : undefined; if (v !== undefined && !Array.isArray(v)) throw new Error("must be a list"); setWhenErr(""); set("when")(v); } catch (er) { setWhenErr((er as Error).message); } }} /></Row>
            {whenErr ? <p className="pl-[84px] text-[11.5px] text-bad">{whenErr}</p> : <p className="pl-[84px] text-[11.5px] text-faint">Override x y w h fill color border text hidden blink_ms when band==N, wifi==N, pm25&gt;=N, nodata.</p>}
          </Section> : <Section title={`Page · ${pg.title || pg.id}`} right={page > 0 ? <Btn kind="quiet" title="Delete page" onClick={removePage}><Icon d={I.trash} /></Btn> : undefined}>
            <Row label="title"><Txt v={pg.title} on={(v) => updatePage({ title: v })} /></Row>
            <Row label="id"><Txt v={pg.id} on={(v) => updatePage({ id: v || pg.id })} /></Row>
            <Row label="background"><ColorField v={pg.bg} on={(v) => updatePage({ bg: v })} ph="#RRGGBB or $name" design={design} pm25={sim.pm25} /></Row>
            {page > 0 && <>
              <Row label="show on"><select className={field} value={pg.show_on ?? ""} onChange={(e) => updatePage({ show_on: e.target.value || undefined })}><option value="">only by a tap</option><option value="wake">wake word heard</option></select></Row>
              <Row label="back after"><Num v={pg.timeout_ms} on={(v) => updatePage({ timeout_ms: v })} step={500} /></Row>
            </>}
            <p className="text-[12px] text-faint">Select a widget on the canvas or in Layers to edit it.</p>
          </Section>}

          <datalist id="color-tokens">
            <option value="band">follows PM2.5</option>
            {BAND_NAMES.map((n, i) => <option key={i} value={`band${i + 1}`}>{n}</option>)}
            {Object.keys(design.palette ?? {}).map((k) => <option key={k} value={`$${k}`}>palette</option>)}
          </datalist>
          <Section title="Band colours (PM2.5)">
            {BAND_NAMES.map((n, i) => {
              const cols: string[] = design.bands?.colors ?? BAND_DEFAULT, c = cols[i] ?? BAND_DEFAULT[i];
              const setBand = (val: string) => { const next = [...cols]; next[i] = val; setDesign({ ...design, bands: { ...(design.bands ?? {}), colors: next } }); };
              return <Row key={i} label={`band${i + 1}`}>
                <div className="flex gap-2"><input type="color" value={/^#[0-9a-f]{6}$/i.test(c) ? c : "#000000"} onChange={(e) => setBand(e.target.value.toUpperCase())} className="h-7 w-9 shrink-0 cursor-pointer rounded border border-line bg-well" />
                  <input className={`${field} num`} value={c} onChange={(e) => setBand(e.target.value)} title={n} /></div>
              </Row>;
            })}
            <p className="text-[12px] text-faint">"band" in a fill or colour uses the colour of the current PM2.5 band; band1…band5 always use that one.</p>
          </Section>
          <Section title="Palette">
            {Object.entries(design.palette ?? {}).map(([k, v]) => <Row key={k} label={`$${k}`}>
              <div className="flex gap-2"><input type="color" value={/^#[0-9a-f]{6}$/i.test(v) ? v : "#000000"} onChange={(e) => setDesign({ ...design, palette: { ...design.palette, [k]: e.target.value.toUpperCase() } })} className="h-7 w-9 shrink-0 cursor-pointer rounded border border-line bg-well" />
                <input className={`${field} num`} value={v} onChange={(e) => setDesign({ ...design, palette: { ...design.palette, [k]: e.target.value } })} /></div>
            </Row>)}
          </Section>

          <Section title="Fine-tune values (preview only)">
            {([["pm25", "PM2.5", 200, 1], ["pm10", "PM10", 250, 1], ["temp", "Temp °C", 45, 0.1], ["hum", "Humidity", 100, 1]] as const).map(([k, l, max, st]) =>
              <Row key={k} label={l}><div className="flex items-center gap-2"><input type="range" min={0} max={max} step={st} value={sim[k]} onChange={(e) => setSim({ ...sim, [k]: +e.target.value, nodata: false })} className="w-full" /><span className="num w-9 text-right">{sim[k]}</span></div></Row>)}
            <Row label="Wi-Fi"><select className={field} value={sim.wifi} onChange={(e) => setSim({ ...sim, wifi: +e.target.value as 0 | 1 | 2 })}><option value={1}>connected</option><option value={0}>down (countdown)</option><option value={2}>hotspot</option></select></Row>
            <div className="grid grid-cols-2 gap-2"><Row compact label="clock"><Txt v={sim.clock} on={(v) => setSim({ ...sim, clock: v ?? "" })} ph="live" /></Row><Row compact label="device"><Txt v={sim.device} on={(v) => setSim({ ...sim, device: v ?? "" })} /></Row></div>
          </Section>
        </aside>
      </div>
    </div>
  );
}
