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
