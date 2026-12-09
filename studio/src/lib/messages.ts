// What the Studio page and the skin worker say to each other (lib/host.ts <-> lib/skin.worker.ts).
export type Frame = { x: number; y: number; w: number; h: number; rgba: ArrayBuffer };
export type AssetInfo = { name: string; size: number };

export type ToWorker =
  | { t: "load"; id: number; module: WebAssembly.Module; bundle: Uint8Array | null; w: number; h: number }
  | { t: "num"; k: number; v: number }
  | { t: "str"; k: number; s: string }
  | { t: "event"; ev: number }
  | { t: "page"; i: number }
  | { t: "touch"; x: number; y: number; p: boolean }
  | { t: "tick"; id: number; dt: number; full: boolean; geom: boolean };

export type FromWorker =
  | { t: "ready"; id: number; info: Record<string, unknown>; initMs: number; assets: AssetInfo[] }
  | { t: "frame"; id: number; f: Frame | null; ms: number; actions: number[]; geom: number[] | null }
  | { t: "fail"; id?: number; phase: string; reason: string };
