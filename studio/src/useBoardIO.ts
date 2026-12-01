// Files in and out: Build (the board's own checks), Download, Upload to a board, Open a design, a font,
// an image, or a .skin.wasm to check it.
import type { MutableRefObject } from "react";
import { dryRun } from "./lib/host";
import type { Design } from "./lib/model";
import { patchEngine, imageToAsset, checkSkin, boardFontProblems, KIND, type Asset } from "./lib/skinfile";
import type { Path } from "./lib/designTree";
import type { Engine, Status } from "./usePreview";
import { sendSelectedIfNeeded } from "./lib/wakewords";
import type { Result } from "./lib/aiActions";

export type Report = { ok: boolean; lines: string[] } | null;
type SetDesign = (u: Design | null | ((d: Design | null) => Design | null)) => void;

export function useBoardIO(s: {
  engine: MutableRefObject<Engine | null>; bundle: Uint8Array | Error | null; design: Design | null; setDesign: SetDesign;
  setBase: (json: string, name: string) => void; setPage: (i: number) => void; setSel: (p: Path | null) => void;
  setAssets: (u: (a: Asset[]) => Asset[]) => void; setStatus: (st: Status) => void;
  setReport: (u: Report | ((p: Report) => Report)) => void; setBusy: (b: string) => void; device: string; addLog: (s: string) => void;
}) {
  const { engine, bundle, design, setDesign, setBase, setPage, setSel, setAssets, setStatus, setReport, setBusy, device, addLog } = s;
  /** the board's own checks on the built file: the file when they pass, and the report lines either way */
  const buildFile = async (): Promise<{ file: Uint8Array | null } & Result> => {
    if (!engine.current || !bundle || bundle instanceof Error) return { file: null, ok: false, lines: [bundle instanceof Error ? bundle.message : "the engine or the design is not loaded yet"] };
    setBusy("checking…");
    try {
      const file = patchEngine(engine.current.bytes, bundle);
      const r = await dryRun(await WebAssembly.compile(file as BufferSource), file);
      const fonts = boardFontProblems(bundle);
      const note = fonts.length ? [`board: will refuse font ${fonts.join(", ")} (the board draws Kanit 400/500/600 and MDI icons only; preview still works)`] : ["board: draws this design natively"];
      const lines = [`${(file.length / 1024).toFixed(0)} KB · ${design!.name ?? "skin"} v${design!.version ?? "?"}`, ...r.report, ...note];
      setReport({ ok: r.ok, lines });
      return { file: r.ok ? file : null, ok: r.ok, lines };
    } catch (e) { const lines = [(e as Error).message]; setReport({ ok: false, lines }); return { file: null, ok: false, lines }; }
    finally { setBusy(""); }
  };
  const check = async (): Promise<Result> => { const { ok, lines } = await buildFile(); return { ok, lines }; };
  const download = async () => {
    const { file: f } = await buildFile(); if (!f) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([f as BlobPart], { type: "application/wasm" }));
    a.download = `${(design!.name || "skin").replace(/[^\w.-]+/g, "-")}.skin.wasm`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    addLog(`downloaded ${a.download}`);
  };
  const upload = async (): Promise<Result> => {
    const addr = device.trim(); if (!addr) return { ok: false, lines: ["no board address"] };
    localStorage.setItem("nc28.device", addr);
    const built = await buildFile(), f = built.file; if (!f) return { ok: false, lines: built.lines };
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
      if (r.ok) await sendSelectedIfNeeded(addr, addLog);   // the wake word chosen in the Studio goes with it
      return { ok: r.ok, lines: [...built.lines, line] };
    } catch (e) {
      const why = (e as Error).name === "AbortError" ? "no answer in 20 s" : "could not reach the board (wrong address, not on this network, or firmware without skin upload)";
      setReport((p) => ({ ok: false, lines: [...(p?.lines ?? []), `upload failed: ${why}`] }));
      return { ok: false, lines: [...built.lines, `upload failed: ${why}`] };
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
  return { download, upload, check, build: buildFile, openFile };
}
