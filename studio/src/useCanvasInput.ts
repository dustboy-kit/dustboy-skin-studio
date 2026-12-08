// The canvas under the mouse: pick and drag widgets (Select), or be a finger on the screen (Touch); keys
// nudge, delete, undo.
import { useEffect, useMemo, useRef, type RefObject } from "react";
import type { SkinHost } from "./lib/host";
import type { Design } from "./lib/model";
import { flatten, getW, W, H, type Path } from "./lib/designTree";

export type Rect = { path: Path; x1: number; y1: number; x2: number; y2: number };

export function useCanvasInput(s: {
  design: Design | null; geom: number[] | null; sel: Path | null; setSel: (p: Path | null) => void; mode: "select" | "touch" | "pan";
  canvas: RefObject<HTMLCanvasElement | null>; host: RefObject<SkinHost>;
  update: (path: Path, patch: Record<string, unknown>) => void; removeSel: () => void; undo: () => void; redo: () => void;
}) {
  const { design, geom, sel, setSel, mode, canvas, host, update, removeSel, undo, redo } = s;
  const drag = useRef<{ path: Path; x0: number; y0: number; bx: number; by: number } | null>(null);
  const paths = useMemo(() => (design ? flatten(design) : []), [design]);
  const rects = useMemo(() => {
    if (!geom) return [] as Rect[];
    const n = geom[0], out: Rect[] = [];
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
    if (mode === "pan") return;   // the Hand tool pans the view (usePan)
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
  return { rects, onDown, onMove, onUp };
}
