// The agent's hand while it drags (lib/aiDrag.ts): an open hand gliding in, a closed fist carrying, over the
// whole page (the canvas or the Fusion room), so the person sees a drag the way they would do it themselves.
import { useEffect, useState } from "react";
import { DRAG_EVENT, type DragPt } from "./lib/aiDrag";

const OPEN = "M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-1V4a1.5 1.5 0 0 1 3 0v7m0-.5V5.5a1.5 1.5 0 0 1 3 0V12m0-4.5a1.5 1.5 0 0 1 3 0V15a7 7 0 0 1-7 7h-1.2a7 7 0 0 1-5.6-2.8L3.6 15.2a1.6 1.6 0 0 1 2.4-2.1L8 15";
const FIST = "M7 11V9.5a1.5 1.5 0 0 1 3 0V11m0-2a1.5 1.5 0 0 1 3 0v2m0-1.5a1.5 1.5 0 0 1 3 0V12m0-1a1.5 1.5 0 0 1 3 0v4a7 7 0 0 1-7 7h-1a6 6 0 0 1-6-6v-3a1.5 1.5 0 0 1 3 0";

export default function DragGhost() {
  const [pt, setPt] = useState<DragPt>(null);
  useEffect(() => {
    const on = (e: Event) => setPt((e as CustomEvent<DragPt>).detail);
    window.addEventListener(DRAG_EVENT, on);
    return () => window.removeEventListener(DRAG_EVENT, on);
  }, []);
  if (!pt) return null;
  return <div className="pointer-events-none fixed left-0 top-0 z-[60] transition-transform duration-[40ms] ease-linear motion-reduce:transition-none"
    style={{ transform: `translate(${pt.x - 11}px, ${pt.y - 8}px)` }} aria-hidden>
    <svg width="26" height="26" viewBox="0 0 24 24" className={`drop-shadow-[0_2px_3px_rgb(0_0_0/0.7)] ${pt.grab ? "scale-90" : ""}`}>
      <path d={pt.grab ? FIST : OPEN} fill="#FDE68A" stroke="#1B1530" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
    <span className="ml-5 -mt-1 inline-block whitespace-nowrap rounded-[4px] bg-[#FDE68A] px-1.5 text-[11px] font-medium leading-[18px] text-[#1B1530]">{pt.label}</span>
  </div>;
}
