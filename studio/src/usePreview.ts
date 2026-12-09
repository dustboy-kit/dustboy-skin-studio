// The live preview: the real engine in a sandboxed worker, reloaded (debounced) with every change of the
// design, painting about 30 frames a second, and one real render per page for the Flow view.
import { useCallback, useEffect, useRef, useState } from "react";
import { SkinHost, type SimState } from "./lib/host";
import { frameURL } from "./lib/thumbs";
import { ROOT } from "./lib/designTree";
import { engineFile } from "./lib/boards";

export type Status = { ok: boolean; text: string };
export type Engine = { module: WebAssembly.Module; bytes: Uint8Array };

export function usePreview(opts: {
  bundle: Uint8Array | Error | null; sim: SimState; page: number; view: "edit" | "flow"; pages: number;
  addLog: (s: string) => void;
}) {
  const { bundle, sim, page, view, pages, addLog } = opts;
  const engine = useRef<Engine | null>(null);
  const host = useRef(new SkinHost());
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<Status>({ ok: true, text: "starting engine…" });
  const [geom, setGeom] = useState<number[] | null>(null);
  const [thumbs, setThumbs] = useState<(string | null)[]>([]);
  const [engineReady, setEngineReady] = useState(false);
  const loadGen = useRef(0);
  const [restart, setRestart] = useState(0);
  const lastRestart = useRef(0);
  const simRef = useRef(sim); simRef.current = sim;
  const pageRef = useRef(page); pageRef.current = page;
  const logRef = useRef(addLog); logRef.current = addLog;

  /** the engine wasm, once (the design loads after it) */
  const loadEngine = useCallback(async () => {
    const eb = new Uint8Array(await (await fetch(new URL(engineFile(), ROOT))).arrayBuffer());
    engine.current = { module: await WebAssembly.compile(eb), bytes: eb };
    setEngineReady(true);
  }, []);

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
      for (const a of r.actions) logRef.current(a === 1 ? "action: SETTINGS (the board opens its own Wi-Fi page)" : "action: CLICK (the board plays its click sound)");
    } catch { /* reported by onFail */ } finally { painting.current = false; }
  }, []);
  useEffect(() => { const id = setInterval(() => { if (!document.hidden) paint(false); }, 33); return () => clearInterval(id); }, [paint]);

  // ---- (re)load the engine with the design, debounced
  useEffect(() => {
    if (!engine.current || !bundle) return;
    if (bundle instanceof Error) { setStatus({ ok: false, text: bundle.message }); return; }
    const gen = ++loadGen.current;
    const t = setTimeout(async () => {
      const h = host.current;
      h.onFail = (r) => {
        if (gen !== loadGen.current) return;
        setStatus({ ok: false, text: `skin stopped: ${r}` }); logRef.current(`stopped: ${r}`);
        // the preview restarts by itself (at most once every 5 s), so one slow moment doesn't leave it dead
        const now = Date.now();
        if (now - lastRestart.current > 5000) { lastRestart.current = now; setTimeout(() => { logRef.current("preview restarted"); setRestart((k) => k + 1); }, 600); }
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
  }, [bundle, restart, engineReady]);   // eslint-style note: paint is stable

  useEffect(() => { if (host.current.alive) host.current.setSim(sim); }, [sim]);
  useEffect(() => { if (host.current.alive) { host.current.page(page); paint(true); } }, [page]);

  // ---- Flow view: one real render per page (the frame loop pauses while it runs)
  useEffect(() => {
    if (view !== "flow" || !pages || !status.ok) return;
    const t = setTimeout(async () => {
      const h = host.current;
      if (!h.alive) return;
      for (let k = 0; painting.current && k < 50; k++) await new Promise((r) => setTimeout(r, 10));
      painting.current = true;
      const out: (string | null)[] = [];
      try {
        for (let i = 0; i < pages; i++) { h.page(i); await h.tick(50, false, false); const r = await h.tick(50, true, false); out.push(r.f ? frameURL(r.f) : null); }   // dt > refresh period, or LVGL does not redraw the new page
      } catch { /* reported by onFail */ } finally {
        if (h.alive) { h.page(pageRef.current); }
        painting.current = false;
      }
      setThumbs(out);
    }, 250);
    return () => clearTimeout(t);
  }, [view, bundle, sim, status.text]);
  useEffect(() => { if (view === "edit" && host.current.alive) paint(true); }, [view]);

  return { engine, host, canvas, status, setStatus, geom, thumbs, paint, loadEngine };
}
