// Small shared controls: icons, fields, rows, buttons. Used by App and the rule builder.
import type { Design } from "./lib/model";

// ------------------------------------------------------------------ icons (authored, 1.5 stroke)
export const I = {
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
  code: "M9 7.5 4.5 12 9 16.5M15 7.5l4.5 4.5-4.5 4.5",
};
export function Icon({ d, className = "size-4" }: { d: string; className?: string }) {
  return <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}

// ------------------------------------------------------------------ small controls
export const field = "h-7 w-full rounded-md border border-line bg-well px-2 text-ink placeholder:text-faint hover:border-line-strong focus:border-ok focus:outline-none";
export function Row({ label, children, compact }: { label: string; children: React.ReactNode; compact?: boolean }) {
  return <label className={`grid ${compact ? "grid-cols-[38px_1fr]" : "grid-cols-[76px_1fr]"} items-center gap-2`}><span className="truncate text-mute">{label}</span>{children}</label>;
}
export function Num({ v, on, step = 1 }: { v: unknown; on: (n: number | undefined) => void; step?: number }) {
  return <input className={`${field} num`} type="number" step={step} value={typeof v === "number" ? v : ""} placeholder="auto" onChange={(e) => on(e.target.value === "" ? undefined : +e.target.value)} />;
}
export const BAND_DEFAULT = ["#00BFF3", "#00A651", "#FDC04E", "#F26522", "#CD0000"];
export const BAND_NAMES = ["Excellent", "Good", "Moderate", "Unhealthy", "Very unhealthy"];
/** a colour value: "#RRGGBB", "band" (follows PM2.5), "band1".."band5", or "$name" from the palette */
export function resolveColor(v: string | undefined, d: Design, pm25: number): string | null {
  if (!v) return null;
  const bands: string[] = d.bands?.colors ?? BAND_DEFAULT;
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  if (v === "band") { const lim: number[] = d.bands?.limits ?? [15, 25, 37.5, 75]; let b = lim.findIndex((l) => pm25 <= l); if (b < 0) b = 4; return bands[b]; }
  const m = /^band([1-5])$/.exec(v); if (m) return bands[+m[1] - 1];
  if (v.startsWith("$")) { const c = d.palette?.[v.slice(1)]; return c && /^#[0-9a-f]{6}$/i.test(c) ? c : null; }
  return null;
}
export function ColorField({ v: raw, on, ph, design, pm25 }: { v: unknown; on: (s: string | undefined) => void; ph?: string; design: Design; pm25: number }) {
  const v = typeof raw === "string" ? raw : undefined;
  const hex = resolveColor(v, design, pm25);
  return <div className="flex gap-2">
    <label className="relative h-7 w-9 shrink-0 cursor-pointer rounded border border-line" style={{ background: hex ?? "transparent" }} title="pick a fixed colour">
      <input type="color" className="absolute inset-0 cursor-pointer opacity-0" value={hex ?? "#000000"} onChange={(e) => on(e.target.value.toUpperCase())} />
    </label>
    <input className={field} list="color-tokens" value={v ?? ""} placeholder={ph} onChange={(e) => on(e.target.value || undefined)} />
  </div>;
}
export function Txt({ v, on, ph }: { v: unknown; on: (s: string | undefined) => void; ph?: string }) {
  return <input className={field} value={typeof v === "string" || typeof v === "number" ? v : ""} placeholder={ph} onChange={(e) => on(e.target.value === "" ? undefined : e.target.value)} />;
}
export function Btn({ children, onClick, kind = "plain", disabled, title }: { children: React.ReactNode; onClick?: () => void; kind?: "plain" | "primary" | "quiet"; disabled?: boolean; title?: string }) {
  const k = kind === "primary" ? "bg-ok text-well hover:brightness-110 border-transparent font-medium"
    : kind === "quiet" ? "border-transparent text-mute hover:text-ink hover:bg-raise" : "border-line bg-raise text-ink hover:border-line-strong";
  return <button title={title} disabled={disabled} onClick={onClick} className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${k}`}>{children}</button>;
}
export function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return <section className="border-b border-line px-3 py-3"><div className="mb-2 flex items-center justify-between"><h2 className="text-[12px] font-medium text-mute">{title}</h2>{right}</div><div className="space-y-2">{children}</div></section>;
}

