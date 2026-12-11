// Board profiles (boards/index.json, beside designs/): which boards the Studio designs for, each one's screen
// and the engine build that draws it. Like an Arduino boards index: add an entry and the board is in the list.
// Loaded once, before the first render (main.tsx). W and H are the current board's screen.
import { LIMITS } from "./skinfile";
import { LIMITS as DESIGN_LIMITS } from "./validate";

export type BoardProfile = {
  id: string; name: string; label: string; mcu?: string;
  studio: "skin" | "kit";                        // which editor: the LVGL design engine, or the Kit's OLED
  screen: { w: number; h: number; inches?: number; colour?: string; touch?: boolean };
  engine?: { file: string; memory_pages?: number };
  starter?: string;                              // the design a new session opens (designs/<starter>)
  status?: string; note?: string;
  limits?: { pages?: number; widgets?: number; text?: number };   // what its engine build allows (build.sh)
};

const ROOT = new URL("../../", location.href);
const BUILTIN: BoardProfile[] = [   // used when boards/index.json cannot be read
  { id: "nc28", name: "DustBoy NC28", label: "NC28 · 320×240 colour", studio: "skin", screen: { w: 320, h: 240 }, engine: { file: "dist/engine.skin.wasm", memory_pages: 32 }, starter: "isense" },   // starter = the design the board has built in
  { id: "kit", name: "DustBoy Kit", label: "Kit · OLED 128×32", studio: "kit", screen: { w: 128, h: 32 } },
];

export let BOARDS: BoardProfile[] = BUILTIN;
export let BOARD: BoardProfile = BUILTIN[0];
export let W = 320, H = 240;

const ok = (b: BoardProfile) => /^[a-z0-9-]{1,24}$/.test(b?.id ?? "") && (b.studio === "skin" || b.studio === "kit")
  && Number.isInteger(b.screen?.w) && Number.isInteger(b.screen?.h) && b.screen.w > 0 && b.screen.h > 0 && b.screen.w <= 480 && b.screen.h <= 480
  && (b.studio !== "skin" || /^dist\/[\w.-]+\.wasm$/.test(b.engine?.file ?? ""));

/** the board in the address (?board=), else the last one used, else the first */
export function currentBoardId(): string {
  const want = new URLSearchParams(location.search).get("board") || localStorage.getItem("dustboy.board") || "";
  return BOARDS.some((b) => b.id === want) ? want : BOARDS[0].id;
}

/** read the index and make `id` (or the address's board) the current one */
export async function loadBoards(id?: string): Promise<BoardProfile> {
  try {
    const j = await (await fetch(new URL("boards/index.json", ROOT))).json();
    const list = (Array.isArray(j?.boards) ? j.boards : []).filter(ok) as BoardProfile[];
    if (list.length) BOARDS = list;
  } catch { /* offline or an old site: the built-in two */ }
  BOARD = BOARDS.find((b) => b.id === (id ?? currentBoardId())) ?? BOARDS[0];
  W = BOARD.screen.w; H = BOARD.screen.h;
  const pages = BOARD.engine?.memory_pages ?? 32;
  LIMITS.maxPages = pages; LIMITS.maxModule = pages * 65536;
  const l = BOARD.limits ?? {};
  DESIGN_LIMITS.pages = l.pages ?? 12; DESIGN_LIMITS.widgets = l.widgets ?? 400; DESIGN_LIMITS.text = l.text ?? 32768;
  return BOARD;
}

/** the engine build for the current board */
export const engineFile = () => BOARD.engine?.file ?? "dist/engine.skin.wasm";
/** a design of the Gallery list belongs to the NC28 unless it names another board */
export const forBoard = (e: { board?: string }) => (e.board ?? "nc28") === BOARD.id;
/** browser storage per board: the NC28 keeps its old keys */
export const skey = (k: string) => `${BOARD.id === "nc28" ? "nc28" : BOARD.id}.${k}`;
