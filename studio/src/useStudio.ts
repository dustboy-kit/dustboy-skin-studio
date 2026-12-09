// Everything the NC28 Studio holds, in one place: the design and its history, the page and selection, the
// simulated sensors, the preview, edits, the code view bridge and files in and out. App and its panels read it.
import { useEffect, useMemo, useRef, useState } from "react";
import type { SimState } from "./lib/host";
import type { Design } from "./lib/model";
import { packBundle, type Asset } from "./lib/skinfile";
import { drawMainPages } from "./lib/thumbs";
import { START } from "./BoardSwitch";
import { ROOT, W, assetNames, loadAssets, type Path } from "./lib/designTree";
import { BOARD, forBoard, skey } from "./lib/boards";
import { useDesignState } from "./useDesignState";
import { usePreview } from "./usePreview";
import { useEdits } from "./useEdits";
import { useCodeBridge } from "./useCodeBridge";
import { useBoardIO, type Report } from "./useBoardIO";
import { useCanvasInput } from "./useCanvasInput";

export type Layout = "visual" | "split" | "code";

export function useStudio() {
  const ds = useDesignState();
  const { design, setDesign, designJson, setBase, setBaseRaw } = ds;
  const [assets, setAssets] = useState<Asset[]>([]);
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<Path | null>(null);
  const [mode, setMode] = useState<"select" | "touch" | "pan">("select");
  const [zoom, setZoom] = useState(W > 400 ? 1 : 2);   // a 480 px screen at 2x does not fit beside the panels
  const [sim, setSim] = useState<SimState>({ pm25: 33, pm10: 46, temp: 31, hum: 65, wifi: 1, countdown: 42, clock: "23:18", device: "NC-901", nodata: false });
  const [log, setLog] = useState<string[]>([]);
  const [report, setReport] = useState<Report>(null);
  const [device, setDevice] = useState(() => localStorage.getItem("nc28.device") || "");
  const [busy, setBusy] = useState("");
  const [theme, setTheme] = useState(() => localStorage.getItem("nc28.theme") || "graphite");
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem("nc28.theme", theme); }, [theme]);
  // the code view beside the canvas (two-way); remembered across visits
  const [layout, setLayoutRaw] = useState<Layout>(() => {
    const s = localStorage.getItem("nc28.layout");
    return s === "visual" || s === "split" || s === "code" ? s : localStorage.getItem("nc28.code") === "1" ? "split" : "visual";
  });
  const setLayout = (l: Layout) => { setLayoutRaw(l); localStorage.setItem("nc28.layout", l); };
  const [codeScope, setCodeScope] = useState<"page" | "design">("page");
  const [view, setView] = useState<"edit" | "flow">("edit");
  const pendingSel = useRef<Path | null>(null);
  const [gallery, setGallery] = useState<{ name: string; title: string }[]>(BOARD.id !== "nc28" ? [{ name: BOARD.starter || "classic", title: BOARD.name }] : [
    { name: "classic", title: "Classic" }, { name: "night", title: "Night" }, { name: "vfd", title: "VFD" }, { name: "retro-blue", title: "Retro Blue" }]);
  useEffect(() => { fetch(new URL("designs/index.json", ROOT)).then((r) => r.json()).then((l) => { const mine = Array.isArray(l) ? l.filter(forBoard) : []; if (mine.length) setGallery(mine); }).catch(() => {}); }, []);
  const simNow = useRef(sim);
  simNow.current = sim;
  useEffect(() => {   // the "Start from…" previews, drawn in the background so the picker opens ready
    const t = window.setTimeout(() => drawMainPages(gallery.map((d) => d.name), simNow.current), 2500);
    return () => clearTimeout(t);
  }, [gallery]);
  const addLog = (s: string) => setLog((l) => [`${new Date().toLocaleTimeString()}  ${s}`, ...l].slice(0, 40));

  const bundle = useMemo(() => {
    if (!design) return null;
    // only the fonts and images the design uses go to the board: an asset left over from another design (or one
    // added and never used) would take engine memory for nothing (a 1236 KB bundle for a 740 KB design, 2026-12-08)
    const used = assetNames(design);
    try { return packBundle(designJson, assets.filter((a) => used.has(a.name))); } catch (e) { return e as Error; }
  }, [designJson, assets]);
  const pv = usePreview({ bundle, sim, page, view, pages: design?.pages.length ?? 0, addLog });
  useEffect(() => { setSel(pendingSel.current); pendingSel.current = null; }, [page]);   // a pick on another page

  // ---- boot: engine + starter design (?start=<name> from the Gallery; otherwise the autosave)
  useEffect(() => {
    (async () => {
      try {
        await pv.loadEngine();
        const start = START, starter = BOARD.starter || "classic";
        const folder = start && /^[a-z0-9-]{1,40}$/.test(start) ? start : starter;
        let d: Design = await (await fetch(new URL(`designs/${folder}/design.json`, ROOT))).json();
        const picked = JSON.stringify(d);
        let usedAutosave = false;
        if (folder === starter) try {   // the last design edited in this browser (autosaved), if any
          const saved = JSON.parse(localStorage.getItem(skey("design")) || "null");
          if (saved && Array.isArray(saved.pages) && saved.pages.length) { d = saved; usedAutosave = true; }
        } catch { /* broken autosave: start from the starter design */ }
        // an autosaved design takes its images from the Gallery design it started from (nc28.base), fonts from classic
        let from = folder;
        if (usedAutosave) try { const b = JSON.parse(localStorage.getItem(skey("base")) || "null"); if (b && /^[a-z0-9-]{1,40}$/.test(b.name)) from = b.name; } catch { /* no base */ }
        const names = [...assetNames(d)], got = await loadAssets(from, names);
        const have = new Set(got.map((a) => a.name));
        setAssets(from === "classic" ? got : [...got, ...(await loadAssets("classic", names.filter((n) => !have.has(n))))]);
        setDesign(d);
        let b: { json: string; name: string } | null = null;
        if (usedAutosave) try { b = JSON.parse(localStorage.getItem(skey("base")) || "null"); } catch { /* none */ }
        if (b && typeof b.json === "string") setBaseRaw(b); else setBase(usedAutosave ? picked : JSON.stringify(d), folder);
        if (start) addLog(`opened the ${folder} design from the Gallery`);
      } catch (e) { pv.setStatus({ ok: false, text: `could not load the engine: ${(e as Error).message}` }); }
    })();
  }, []);
  const startFrom = async (name: string, ask = true) => {
    if (ask && !confirm(`Start from the "${name}" design? Your current design is replaced (Save design first to keep it).`)) return;
    const d: Design = await (await fetch(new URL(`designs/${name}/design.json`, ROOT))).json();
    // the new design's own files, fresh (two designs may each have an image called frame1.png); fonts it does not
    // ship come from classic. Files you added yourself and the design does not use stay in the list.
    const names = [...assetNames(d)], got = await loadAssets(name, names), have = new Set(got.map((a) => a.name));
    const fonts = await loadAssets("classic", names.filter((n) => !have.has(n)));
    const mine = new Set([...got, ...fonts].map((a) => a.name));
    setAssets((a) => [...a.filter((x) => !mine.has(x.name)), ...got, ...fonts]);
    setDesign(d); setBase(JSON.stringify(d), name); setPage(0); setSel(null); setView("edit"); addLog(`started from the ${name} design`);
  };

  const ed = useEdits({ design, setDesign, page, setPage, sel, setSel, assets, addLog });
  const cb = useCodeBridge({ design, setDesign, page, setPage, codeScope, sel, setSel, pendingSel, engine: pv.engine, assets });
  const io = useBoardIO({ engine: pv.engine, bundle, design, setDesign, setBase, setPage, setSel, setAssets, setStatus: pv.setStatus,
    setReport, setBusy, device, addLog });
  const ci = useCanvasInput({ design, geom: pv.geom, sel, setSel, mode, canvas: pv.canvas, host: pv.host, update: ed.update,
    removeSel: ed.removeSel, undo: ds.undo, redo: ds.redo });

  return { ...ds, assets, setAssets, page, setPage, sel, setSel, mode, setMode, zoom, setZoom, sim, setSim, log, report, device, setDevice,
    busy, theme, setTheme, layout, setLayout, codeScope, setCodeScope, view, setView, pendingSel, gallery, addLog, bundle, ...pv,
    startFrom, ...ed, ...cb, ...io, ...ci };
}
export type Studio = ReturnType<typeof useStudio>;
