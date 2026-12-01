// The code view and the canvas, kept in sync: Studio paths [page, i, child…] <-> code paths
// ["widgets", i, "children", j…], applying the code to the design, and Compile (the board's own check).
import type { MutableRefObject } from "react";
import { dryRun } from "./lib/host";
import { isObj, type Design, type Page } from "./lib/model";
import { packBundle, patchEngine, boardFontProblems, type Asset } from "./lib/skinfile";
import { samePath, type Path } from "./lib/designTree";
import type { Engine } from "./usePreview";

export type YPath = (string | number)[];
type SetDesign = (u: Design | null | ((d: Design | null) => Design | null)) => void;

const pageProblem = (p: unknown, where: string) => !isObj(p) ? `${where} must be a map (id:, widgets:)`
  : typeof p.id !== "string" || !p.id ? `${where} needs an id` : !Array.isArray(p.widgets) ? `${where} needs widgets: (a list)`
  : p.widgets.some((w: unknown) => !isObj(w)) ? `every widget in ${where} must be a map (type: …)` : null;

export function useCodeBridge(s: {
  design: Design | null; setDesign: SetDesign; page: number; setPage: (i: number) => void; codeScope: "page" | "design";
  sel: Path | null; setSel: (p: Path | null) => void; pendingSel: MutableRefObject<Path | null>;
  engine: MutableRefObject<Engine | null>; assets: Asset[];
}) {
  const { design, setDesign, page, setPage, codeScope, sel, setSel, pendingSel, engine, assets } = s;
  const toYPath = (p: Path | null): YPath | null => {
    if (!p) return null;
    if (codeScope === "page" && p[0] !== page) return null;
    const out: YPath = codeScope === "page" ? ["widgets", p[1]] : ["pages", p[0], "widgets", p[1]];
    for (const i of p.slice(2)) out.push("children", i);
    return out;
  };
  const fromYPath = (y: YPath): Path | null => {
    let k = 0, pg = page;
    if (codeScope === "design") { if (y[0] !== "pages" || typeof y[1] !== "number") return null; pg = y[1]; k = 2; }
    if (y[k] !== "widgets" || typeof y[k + 1] !== "number") return null;
    const out: Path = [pg, y[k + 1] as number];
    for (k += 2; y[k] === "children" && typeof y[k + 1] === "number"; k += 2) out.push(y[k + 1] as number);
    return out;
  };
  const applyYaml = (v: unknown): string | null => {
    if (codeScope === "page") {
      const why = pageProblem(v, "the page"); if (why) return why;
      setDesign((d) => d && { ...d, pages: d.pages.map((p, i) => (i === page ? (v as Page) : p)) });
      return null;
    }
    if (!isObj(v) || !Array.isArray(v.pages) || !v.pages.length) return "the design needs pages: (a list)";
    for (let i = 0; i < v.pages.length; i++) { const why = pageProblem(v.pages[i], `page ${i + 1}`); if (why) return why; }
    setDesign(v as Design);
    if (page >= v.pages.length) setPage(0);
    return null;
  };
  // Compile: the code's design, packed and run through the board's own acceptance test (like Build, no download)
  const verifyDesign = async (v: unknown): Promise<{ ok: boolean; lines: string[] }> => {
    if (!engine.current || !design) return { ok: false, lines: ["the engine is still loading: try again in a moment"] };
    const full: Design = codeScope === "page" ? { ...design, pages: design.pages.map((p, i) => (i === page ? (v as Page) : p)) } : (v as Design);
    try {
      const b = packBundle(JSON.stringify(full), assets);
      const file = patchEngine(engine.current.bytes, b);
      const r = await dryRun(await WebAssembly.compile(file as BufferSource), file);
      const fontsOff = boardFontProblems(b);
      return { ok: r.ok && !fontsOff.length, lines: [`${(file.length / 1024).toFixed(0)} KB .skin.wasm`, ...r.report, ...(fontsOff.length ? [`board: will refuse font ${fontsOff.join(", ")}`] : [])] };
    } catch (e) { return { ok: false, lines: [(e as Error).message] }; }
  };
  const yamlCursor = (y: YPath) => {
    const p = fromYPath(y);
    if (!p || samePath(p, sel)) return;
    if (p[0] === page) setSel(p); else { pendingSel.current = p; setPage(p[0]); }
  };
  return { toYPath, applyYaml, verifyDesign, yamlCursor };
}
