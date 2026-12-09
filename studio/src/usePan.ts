// Pan the canvas area the way a design tool does (Paper, Figma): the Hand tool drags the view; in any tool a
// right-button or middle-button drag pans, and so does holding Space while dragging. Double-click the empty
// area with the Hand tool (or the "centre the view" button) to bring the board back to the middle.
// Wheel: Cmd/Ctrl + scroll (and a trackpad pinch) zooms around the pointer; a plain scroll pans.
import { useEffect, useRef, useState } from "react";

export type Pan = { x: number; y: number };
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export const ZOOM_MIN = 0.5, ZOOM_MAX = 5;
export function usePan(handTool: boolean, zoom: number, setZoom: (z: number) => void) {
  const [pan, setPan] = useState<Pan>({ x: 0, y: 0 });
  const root = useRef<HTMLDivElement>(null);
  const live = useRef({ pan, zoom }); live.current = { pan, zoom };
  useEffect(() => {   // a native listener: React's wheel handler is passive and cannot stop the page zooming
    const el = root.current; if (!el) return;
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest("[data-no-pan]")) return;
      e.preventDefault();
      const { pan: p, zoom: z } = live.current;
      if (!(e.metaKey || e.ctrlKey)) { setPan({ x: p.x - e.deltaX, y: p.y - e.deltaY }); return; }
      const nz = Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z * Math.exp(-e.deltaY * (e.ctrlKey && !e.metaKey ? 0.01 : 0.0025)))) * 100) / 100;
      if (nz === z) return;
      const r = el.getBoundingClientRect(), cx = e.clientX - (r.left + r.width / 2 + p.x), cy = e.clientY - (r.top + r.height / 2 + p.y), k = nz / z;
      setPan({ x: e.clientX - r.left - r.width / 2 - cx * k, y: e.clientY - r.top - r.height / 2 - cy * k });   // the point under the pointer stays put
      setZoom(nz);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const [space, setSpace] = useState(false);
  const [grabbing, setGrabbing] = useState(false);
  const from = useRef<{ x: number; y: number; px: number; py: number; moved: boolean } | null>(null);
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.code === "Space" && !typing(e.target)) { if (!e.repeat) setSpace(true); e.preventDefault(); } };
    const up = (e: KeyboardEvent) => { if (e.code === "Space") setSpace(false); };
    const blur = () => setSpace(false);
    window.addEventListener("keydown", down); window.addEventListener("keyup", up); window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", blur); };
  }, []);
  const panning = handTool || space;
  const handlers = {
    onPointerDownCapture: (e: React.PointerEvent) => {
      if (!(panning || e.button === 1 || e.button === 2)) return;
      if (e.button === 0 && !panning) return;
      if ((e.target as HTMLElement).closest("button, input, select, textarea, a, [data-no-pan]")) return;   // the bars stay usable
      e.stopPropagation(); e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      from.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, moved: false };
      setGrabbing(true);
    },
    onPointerMoveCapture: (e: React.PointerEvent) => {
      const f = from.current; if (!f) return;
      e.stopPropagation();
      const dx = e.clientX - f.x, dy = e.clientY - f.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) f.moved = true;
      setPan({ x: f.px + dx, y: f.py + dy });
    },
    onPointerUpCapture: (e: React.PointerEvent) => { if (from.current) { e.stopPropagation(); from.current = null; setGrabbing(false); } },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),   // right button pans; no menu over the canvas
    onDoubleClick: (e: React.MouseEvent) => { if (panning && e.target === e.currentTarget) setPan({ x: 0, y: 0 }); },
  };
  const cursor = grabbing ? "grabbing" : panning ? "grab" : undefined;
  return { pan, setPan, handlers, cursor, panning, root };
}
