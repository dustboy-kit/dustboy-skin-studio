// The design being edited: every change goes through setDesign (undo steps, autosave), and the design as it
// was picked (Gallery, "Start from…", a file), which Reset goes back to.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Design } from "./lib/model";
import { skey } from "./lib/boards";

export type Base = { json: string; name: string };

export function useDesignState() {
  const [design, setDesignRaw] = useState<Design | null>(null);
  const [base, setBaseRaw] = useState<Base | null>(null);
  const setBase = (json: string, name: string) => { setBaseRaw({ json, name }); try { localStorage.setItem(skey("base"), JSON.stringify({ json, name })); } catch { /* full */ } };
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

  const designJson = useMemo(() => (design ? JSON.stringify(design) : ""), [design]);
  useEffect(() => {   // autosave: a refresh keeps your work
    if (!designJson) return;
    const save = () => { try { localStorage.setItem(skey("design"), designJson); } catch { /* storage full */ } };
    const t = setTimeout(save, 400);
    window.addEventListener("pagehide", save);   // a reload inside the 400 ms keeps the last change too
    return () => { clearTimeout(t); window.removeEventListener("pagehide", save); };
  }, [designJson]);

  return { design, setDesign, designJson, base, setBase, setBaseRaw, undo, redo, canUndo: hist.current.past.length > 0, canRedo: hist.current.future.length > 0 };
}
