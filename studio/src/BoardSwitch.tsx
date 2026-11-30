// Which board the Studio designs for. Kept in the URL (?board=kit) and in localStorage.
export type Board = "nc28" | "kit";
export const BOARDS: { id: Board; label: string; hint: string }[] = [
  { id: "nc28", label: "NC28 · 320×240 colour", hint: "DustBoy NC28 (ESP32-S3), colour touch screen" },
  { id: "kit", label: "Kit · OLED 128×32", hint: "DustBoy Kit (ESP32-C3), one-colour OLED" },
];

// ?start=<design> (from the Gallery): read once for the whole app, then dropped from the address so
// a refresh keeps the autosaved work instead of starting over.
export const START = new URLSearchParams(location.search).get("start");
if (START) { const u = new URL(location.href); u.searchParams.delete("start"); history.replaceState(null, "", u); }

export function currentBoard(): Board {
  const q = new URLSearchParams(location.search).get("board");
  if (q === "kit" || q === "nc28") return q;
  const s = localStorage.getItem("dustboy.board");
  return s === "kit" ? "kit" : "nc28";
}

export function BoardSwitch({ board }: { board: Board }) {
  const go = (b: Board) => {
    if (b === board) return;
    localStorage.setItem("dustboy.board", b);
    const u = new URL(location.href);
    u.searchParams.set("board", b);
    location.href = u.toString();
  };
  return (
    <select aria-label="board" title={BOARDS.find((b) => b.id === board)?.hint}
      className="h-7 rounded-md border border-line bg-well px-2 text-ink hover:border-line-strong focus:border-ok focus:outline-none"
      value={board} onChange={(e) => go(e.target.value as Board)}>
      {BOARDS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
    </select>
  );
}

/** Back to the Gallery: the first thing on the left of every Studio screen. Work is autosaved. */
export function GalleryButton() {
  return (
    <a href="?view=gallery" title="Back to the Gallery: pick another ready-made design (your work here is saved)"
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-ok px-3 text-[13px] font-semibold text-well shadow-sm hover:brightness-110 focus-visible:outline-offset-2">
      <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true">
        <rect x="3" y="3" width="8" height="8" rx="2" /><rect x="13" y="3" width="8" height="8" rx="2" />
        <rect x="3" y="13" width="8" height="8" rx="2" /><rect x="13" y="13" width="8" height="8" rx="2" />
      </svg>
      Gallery
    </a>
  );
}

/** Undo every change since the design was picked (from the Gallery, "Start from…" or a file). */
export function ResetButton({ dirty, name, onReset }: { dirty: boolean; name: string; onReset: () => void }) {
  return (
    <button disabled={!dirty} onClick={() => { if (confirm(`Throw away your changes and go back to "${name}" as it was?`)) onReset(); }}
      title={dirty ? `Back to "${name}" as you picked it (asks first)` : `No changes since you picked "${name}"`}
      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[13px] transition-colors ${dirty
        ? "border-warn bg-warn/15 font-semibold text-warn hover:bg-warn/25"
        : "border-line bg-raise text-faint opacity-50"}`}>
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" />
      </svg>
      {dirty ? "Reset changes" : "Reset"}
    </button>
  );
}
