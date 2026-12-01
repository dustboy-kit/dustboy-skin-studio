// Wake words in the Studio: the ready-made models on this site (wakewords/index.json), models you add yourself
// (kept in this browser, IndexedDB), and sending one to a board through its /wakeword API. The board checks every
// model again itself (sha256, the TFLite file, one test run) before it listens for it.
import { ROOT } from "./designTree";
import { isObj } from "./model";

export type WakeModel = {
  name: string; title: string; word: string;
  cutoff: number; window: number; arena: number; step: number;   // the manifest's "micro" numbers
  source: "builtin" | "site" | "mine"; path?: string; sha256?: string; size?: number;
};
export type MyModel = WakeModel & { bytes: Uint8Array };
export type BoardWake = { name: string; title: string; word: string; source: string; sensitivity: string; cutoff: number };

export const BUILTIN: WakeModel = { name: "builtin", title: "Dust Boy (built in)", word: "dust boy", cutoff: 0.98, window: 5, arena: 30000, step: 10, source: "builtin" };
export const SENSITIVITY = ["normal", "higher", "highest"] as const;
const SELECTED = "nc28.wakeword";   // the model chosen in the Studio (its name)
export const selected = () => localStorage.getItem(SELECTED);
export const select = (name: string | null) => { if (name) localStorage.setItem(SELECTED, name); else localStorage.removeItem(SELECTED); };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
/** the numbers micro_wake_word needs: "" when usable */
function paramsWhy(cutoff: number, window: number, arena: number, step: number): string {
  if (!(cutoff > 0 && cutoff < 1)) return "probability_cutoff must be between 0 and 1";
  if (!(window >= 1 && window <= 50)) return "sliding_window_size must be 1..50";
  if (!(arena >= 1024 && arena <= 200000)) return "tensor_arena_size must be 1024..200000";
  if (step !== 10) return `feature_step_size is ${step}: the board listens in 10 ms steps`;
  return "";
}

export async function siteModels(): Promise<WakeModel[]> {
  const r = await fetch(new URL("wakewords/index.json", ROOT));
  if (!r.ok) return [];
  const list: unknown = await r.json();
  if (!Array.isArray(list)) return [];
  const out: WakeModel[] = [];
  for (const e of list) {
    if (!isObj(e) || typeof e.name !== "string" || typeof e.path !== "string" || typeof e.wake_word !== "string") continue;
    const m: WakeModel = { name: e.name, title: typeof e.title === "string" ? e.title : e.wake_word, word: e.wake_word, source: "site", path: e.path,
      sha256: typeof e.sha256 === "string" ? e.sha256 : undefined, size: num(e.size) || undefined,
      cutoff: num(e.probability_cutoff), window: num(e.sliding_window_size), arena: num(e.tensor_arena_size), step: num(e.feature_step_size) };
    if (!paramsWhy(m.cutoff, m.window, m.arena, m.step)) out.push(m);
  }
  return out;
}

/** an ESPHome micro_wake_word manifest (.json) and its .tflite file: a model, or why not */
export function readModel(manifest: string, fileName: string, bytes: Uint8Array): WakeModel | string {
  let j: unknown;
  try { j = JSON.parse(manifest); } catch { return "the manifest is not JSON"; }
  if (!isObj(j) || !isObj(j.micro) || typeof j.wake_word !== "string" || !j.wake_word.trim()) return "the manifest needs wake_word and a micro part";
  const mi = j.micro;
  const m: WakeModel = { name: fileName.replace(/\.tflite$/i, "").toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 31) || "my_word",
    title: j.wake_word.replace(/\b\w/g, (c) => c.toUpperCase()), word: j.wake_word.trim(), source: "mine", size: bytes.length,
    cutoff: num(mi.probability_cutoff), window: num(mi.sliding_window_size), arena: num(mi.tensor_arena_size), step: num(mi.feature_step_size) };
  const why = paramsWhy(m.cutoff, m.window, m.arena, m.step);
  if (why) return why;
  if (bytes.length < 8 || String.fromCharCode(...bytes.slice(4, 8)) !== "TFL3") return "the model file is not a TFLite model";
  if (bytes.length > 256 * 1024) return "the model is larger than 256 KB, the board's limit";
  if (m.name === "builtin") return "that name is the built-in wake word's";
  return m;
}

// ------------------------------------------------------------------ yours, in this browser
const open = () => new Promise<IDBDatabase>((resolve, reject) => {
  const rq = indexedDB.open("nc28-wakewords", 1);
  rq.onupgradeneeded = () => { rq.result.createObjectStore("models", { keyPath: "name" }); };
  rq.onsuccess = () => resolve(rq.result);
  rq.onerror = () => reject(rq.error);
});
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await open();
  return new Promise<T>((resolve, reject) => {
    const rq = run(d.transaction("models", mode).objectStore("models"));
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
}
export const myModels = async (): Promise<MyModel[]> => ((await tx("readonly", (s) => s.getAll())) as MyModel[]) ?? [];
export const saveMine = (m: MyModel) => tx("readwrite", (s) => s.put(m));
export const removeMine = (name: string) => tx("readwrite", (s) => s.delete(name));

// ------------------------------------------------------------------ the board
const base = (addr: string) => (/^https?:\/\//.test(addr) ? addr : `http://${addr}`).replace(/\/$/, "");
async function boardJson(addr: string, path: string, init?: RequestInit): Promise<unknown> {
  return (await fetch(base(addr) + path, { ...init, signal: AbortSignal.timeout(init?.body ? 20000 : 5000) })).json();
}
export async function boardWake(addr: string): Promise<BoardWake | null> {
  try {
    const j = await boardJson(addr, "/wakeword.json");
    if (!isObj(j) || !isObj(j.active)) return null;
    const a = j.active;
    return { name: String(a.name ?? ""), title: String(a.title ?? ""), word: String(a.wake_word ?? ""), source: String(a.source ?? ""),
      sensitivity: String(j.sensitivity ?? "normal"), cutoff: num(j.cutoff) };
  } catch { return null; }
}
export async function sendSensitivity(addr: string, level: string): Promise<string> {
  try {
    const j = await boardJson(addr, `/wakeword/sensitivity/${level}`, { method: "POST" });
    return isObj(j) && j.ok ? "" : isObj(j) ? String(j.reason ?? "refused") : "refused";
  } catch { return "could not reach the board"; }
}
/** after Upload: send the wake word chosen in the Studio if the board listens for another one */
export async function sendSelectedIfNeeded(addr: string, log: (s: string) => void): Promise<void> {
  const name = selected();
  if (!name) return;   // nothing chosen in the Studio: the board keeps its own
  const b = await boardWake(addr);
  if (!b || b.name === name) return;
  const mine = await myModels().catch(() => [] as MyModel[]);
  const m = [BUILTIN, ...(await siteModels().catch(() => [] as WakeModel[])), ...mine].find((x) => x.name === name);
  if (!m) return;
  const why = await sendModel(addr, m, mine, () => {});
  log(why ? `wake word not sent: ${why}` : `wake word on ${addr}: ${m.title}`);
}

/** put a model on the board and wait until it listens for it: "" = done, otherwise why not */
export async function sendModel(addr: string, m: WakeModel, mine: MyModel[], onStep: (s: string) => void): Promise<string> {
  try {
    if (m.source === "builtin") {
      const j = await boardJson(addr, "/wakeword/pick/0", { method: "POST" });
      return isObj(j) && j.ok ? "" : isObj(j) ? String(j.reason ?? "refused") : "refused";
    }
    let bytes = mine.find((x) => x.name === m.name)?.bytes;
    if (!bytes && m.path) { onStep("reading the model…"); const r = await fetch(new URL(m.path, ROOT)); if (r.ok) bytes = new Uint8Array(await r.arrayBuffer()); }
    if (!bytes) return "the model file is missing";
    const q = new URLSearchParams({ name: m.name, title: m.title, word: m.word, cutoff: String(m.cutoff), window: String(m.window), arena: String(m.arena), step: String(m.step) });
    if (m.sha256) q.set("sha256", m.sha256);
    onStep("sending to the board…");
    const j = await boardJson(addr, `/wakeword/upload?${q}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: bytes as BodyInit });
    if (!isObj(j) || !j.ok) return isObj(j) ? String(j.reason ?? "refused") : "refused";
    for (let i = 0; i < 40; i++) {   // the board checks it, saves it and starts listening
      await new Promise((r) => setTimeout(r, 1000));
      const s = await boardJson(addr, "/wakeword.json");
      const job = isObj(s) && isObj(s.job) ? s.job : null;
      if (job?.state === "done") return "";
      if (job?.state === "failed") return String(job.reason ?? "refused");
      onStep(`the board is ${String(job?.state ?? "working")}…`);
    }
    return "no answer from the board in 40 s";
  } catch { return "could not reach the board (address, network, or a page served over https)"; }
}
