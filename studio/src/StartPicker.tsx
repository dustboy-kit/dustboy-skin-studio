// "Start from…": every ready-made design as a live preview (drawn by the real engine, like the Gallery).
// Click one to start from it. The previews come from lib/thumbs.ts's queue: drawn in the background after
// the Studio opens, kept for the page, and a design that could not be drawn says why and can be retried.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { drawMainPages, mainThumb, onThumbs, thumbsVersion } from "./lib/thumbs";
import type { SimState } from "./lib/host";

export default function StartPicker({ designs, sim, onPick }: {
  designs: { name: string; title: string }[];
  sim: SimState;
  onPick: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  useSyncExternalStore(onThumbs, thumbsVersion);   // re-render as each preview arrives
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    drawMainPages(designs.map((d) => d.name), sim);
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open, designs]);   // not sim: a preview keeps the reading it was drawn with
  const state = designs.map((d) => mainThumb(d.name));
  const drawn = state.filter((t) => t?.state === "ok").length;
  const failed = designs.filter((_, i) => state[i]?.state === "failed").map((d) => d.name);
  const drawing = state.some((t) => !t || t.state === "drawing");
  return <div ref={box} className="relative">
    <button aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} title="Start from a ready-made design"
      className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 ${open ? "border-ok/60 bg-raise text-ink" : "border-line bg-raise text-ink hover:border-line-strong"}`}>
      Start from…<svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden><path d="M7 10l5 5 5-5" /></svg>
    </button>
    {open && <div role="dialog" aria-label="start from a design"
      className="absolute right-0 top-9 z-50 w-[min(720px,92vw)] rounded-[10px] border border-line bg-panel p-3 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.8)]">
      <div className="mb-2 flex items-baseline gap-3">
        <span className="font-medium text-ink">Start from a design</span>
        <span aria-live="polite" className="text-[12px] text-faint">
          {drawing ? `drawing previews ${drawn} of ${designs.length}…` : null}
          {!drawing && failed.length ? <>
            <span className="text-warn">{failed.length === 1 ? "1 preview" : `${failed.length} previews`} could not be drawn</span>
            <button onClick={() => drawMainPages(failed, sim, true)} className="ml-2 rounded border border-line bg-raise px-1.5 py-px text-ink hover:border-line-strong">Try again</button>
          </> : null}
        </span>
        <span className="ml-auto text-[12px] text-faint">Your current design is replaced (Save design first to keep it)</span>
      </div>
      <div className="grid max-h-[70vh] grid-cols-4 gap-2 overflow-y-auto pr-1">
        {designs.map((d, i) => {
          const t = state[i];
          return <button key={d.name} onClick={() => { setOpen(false); onPick(d.name); }} title={t?.state === "failed" ? `Start from ${d.title} (no preview: ${t.why})` : `Start from ${d.title}`}
            className="group rounded-md border border-line bg-well p-1.5 text-left hover:border-ok/70 focus-visible:border-ok focus-visible:outline-none">
            <div className="aspect-[4/3] w-full overflow-hidden rounded-[4px] bg-ground">
              {t?.state === "ok" ? <img src={t.url} alt="" className="size-full [image-rendering:pixelated]" />
                : t?.state === "failed" ? <div className="flex size-full flex-col items-center justify-center gap-1 px-2 text-center text-[11px] leading-snug">
                  <span className="text-warn">no preview</span>
                  <span className="line-clamp-3 break-words text-faint">{t.why}</span>
                </div>
                : <div className="flex size-full items-center justify-center text-[11px] text-faint">drawing…</div>}
            </div>
            <div className="mt-1 truncate text-[12.5px] text-mute group-hover:text-ink">{d.title}</div>
          </button>;
        })}
      </div>
    </div>}
  </div>;
}
