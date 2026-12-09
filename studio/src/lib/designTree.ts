// The design as a tree the Studio edits: paths, lookups, copies, and the assets a design names.
import type { Design, Widget } from "./model";
import type { SimState } from "./host";
import { imageToAsset, KIND, type Asset } from "./skinfile";

export const ROOT = new URL("../../", location.href);   // skin/ folder (dist/, designs/)
export { W, H } from "./boards";   // the current board's screen (boards/index.json)

export type Path = number[];   // [page, i, child, ...]

export const PRESETS: { label: string; s: Partial<SimState>; wake?: boolean }[] = [
  { label: "Excellent", s: { pm25: 9, pm10: 13, temp: 29.4, hum: 71, wifi: 1, clock: "23:18" } },
  { label: "Good", s: { pm25: 21, pm10: 29, temp: 30.2, hum: 68, wifi: 1, clock: "23:18" } },
  { label: "Moderate", s: { pm25: 33, pm10: 46, temp: 31, hum: 65, wifi: 1, clock: "23:18" } },
  { label: "Unhealthy", s: { pm25: 58, pm10: 81, temp: 32.1, hum: 62, wifi: 1, clock: "23:19" } },
  { label: "Very unhealthy", s: { pm25: 112, pm10: 157, temp: 33, hum: 59, wifi: 1, clock: "23:19" } },
  { label: "Wi-Fi down", s: { wifi: 0, countdown: 42 } },
  { label: "Hotspot", s: { wifi: 2 } },
];

export function flatten(d: Design): Path[] {
  const out: Path[] = [];
  const walk = (ws: Widget[] | undefined, base: Path) => (ws || []).forEach((w, i) => { out.push([...base, i]); walk(w.children, [...base, i]); });
  d.pages.forEach((p, pi) => walk(p.widgets, [pi]));
  return out;
}
export function getW(d: Design, path: Path): Widget | null {
  let list: Widget[] | undefined = d.pages[path[0]]?.widgets, w: Widget | null = null;
  for (const i of path.slice(1)) { w = list?.[i] ?? null; if (!w) return null; list = w.children; }
  return w;
}
export function listAt(d: Design, path: Path): Widget[] {   // the array that holds path's last index
  let list = d.pages[path[0]].widgets;
  for (const i of path.slice(1, -1)) list = (list[i].children ??= []);
  return list;
}
export const clone = <T,>(x: T): T => structuredClone(x);
export const samePath = (a: Path | null, b: Path | null) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
export const freeId = (d: Design, base: string) => { const ids = new Set(d.pages.map((p) => p.id)); let k = 1; while (ids.has(`${base}${k}`)) k++; return `${base}${k}`; };

/** every font and image file a design names */
export function assetNames(d: Design): Set<string> {
  const names = new Set<string>();
  const walk = (ws?: Widget[]) => ws?.forEach((w) => { if (w.font) names.add(w.font); if (w.src) names.add(w.src); walk(w.children); });
  d.pages.forEach((p) => { if (p.font) names.add(p.font); walk(p.widgets); });
  return names;
}
/** a ready-made design's asset files (a missing one is left out: an asset you opened yourself is not autosaved) */
export async function loadAssets(folder: string, names: Iterable<string>): Promise<Asset[]> {
  const loaded = await Promise.all([...names].map(async (n) => {
    const r = await fetch(new URL(`designs/${folder}/assets/${n}`, ROOT));
    if (!r.ok) return null;
    const blob = await r.blob();
    return /\.(png|jpe?g|gif|bmp)$/i.test(n) ? imageToAsset(n, blob) : ({ name: n, kind: KIND.FONT, w: 0, h: 0, data: new Uint8Array(await blob.arrayBuffer()) } as Asset);
  }));
  return loaded.filter(Boolean) as Asset[];
}
